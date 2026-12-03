/**
 * The world map's station layer, kept apart from MapLibre and React so it can
 * be tested: which transmitter sites have a broadcast scheduled on the air now,
 * what each one airs, which are scheduled on the dial's frequency, and the
 * caption that names them (world map eng review T1).
 *
 * Every input is something the page already holds: the merged schedule
 * (on-air.ts onAirSchedule, D2/X3), the placed EiBi sites the schedule query
 * carries (stations.ts forPageSchedule) and the signal-station catalog. Nothing
 * here fetches, and nothing reads the clock: `now` is always passed in (the
 * page's server-corrected minute).
 *
 * Grouping is by transmitter site first (D35): two sites airing the same
 * programme on one frequency (VAJ Prince Rupert Radio on 4,125 kHz, from
 * CAN-ap and CAN-di) are two sites, each lit. eibi.ts's station+language merge
 * (scheduledBetween) is never used here; the dial's own lookup keeps it for its
 * other uses.
 */

import { type Broadcast, languageNames, MATCH_KHZ, onAirAt, onAirBetween } from "./eibi";
import { type OnAirRow, stationNamed } from "./on-air";
import type { Mode } from "./radio-types";
import { SIGNAL_STATIONS, type SignalStation } from "./signal-stations";
import { groupName, stationPageHref } from "./station-pages";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * A placed EiBi site as the page's schedule carries it (stations.ts PageSite).
 * `name` (the place, "Nauen") and `country` (a display name, "Germany") come
 * with the site-names data task (T10, D31); both are optional so this compiles
 * before and after it lands.
 */
export type MapSite = { lat: number; lon: number; group?: true; name?: string; country?: string };

/** The placed sites by key, as the schedule query sends them. */
export type SiteTable = Readonly<Record<string, MapSite>>;

/**
 * How sure the mark's position is (D16, D25): "known", a published site;
 * "approx", an EiBi group of transmitters (drawn at its centre) or a catalog
 * station's reported area; "country", the catalog knows only the country.
 */
export type Confidence = "known" | "approx" | "country";

/** One broadcast on the air now from a site, as a card or list row shows it. */
export type StationRow = {
  /** Unique across the whole layer: the site's key, then the broadcast's. What focus and mergeEndedRows go by. */
  key: string;
  khz: number;
  /** The name to show: EiBi's DRM mark ("DIGITAL") and a leading "#" dropped. */
  station: string;
  /** The name as the schedule lists it ("#Radio X"), for matching the row back to the schedule on Tune. */
  listed: string;
  /** The language codes ("F,E") and their names ("French, English"; empty when none is known). */
  lang: string;
  language: string;
  /**
   * Whole minutes until the slot ends, rounded up; null for a broadcast that
   * never ends (a catalog station on the air all day, every day), where a
   * countdown to midnight would be wrong.
   */
  minutesLeft: number | null;
  /** A DRM listing: a KiwiSDR can't decode it, so the row gets no Tune (X5, StationSchedule's wording). */
  drm: boolean;
  /** The station's page (D22): /signals/<slug> for a catalog station, else /stations/<slug>. */
  href: string;
  /** The mode to tune, when the source gives one (Priyom, the catalog); else the page guesses. */
  mode?: Mode;
  /** The catalog station it is, for Tune to set the signal pick (X5). */
  slug?: string;
  /** Shown only by mergeEndedRows: the slot is over, but focus is on the row (DD10). */
  ended?: true;
};

/** A transmitter site with at least one broadcast on the air now. */
export type StationSite = {
  /** "eibi:<site key>" or "catalog:<slug>": the map feature's id. */
  key: string;
  source: "eibi" | "catalog";
  lat: number;
  lon: number;
  confidence: Confidence;
  /** The short name, for a caption listing several ("Nauen"); the country, or the site's code, when the place isn't known. */
  name: string;
  /** The full name, for one site or a list heading ("Nauen, Germany"). */
  label: string;
  /** For sorting the list by country (DD5); a catalog site sorts by its label. */
  country?: string;
  /** Every broadcast on the air from it, in schedule order (frequency first). */
  rows: StationRow[];
};

/** The catalog stations by slug, worked out once per catalog. */
const bySlug = new WeakMap<readonly SignalStation[], Map<string, SignalStation>>();
function catalogSlug(catalog: readonly SignalStation[], slug: string): SignalStation | undefined {
  let map = bySlug.get(catalog);
  if (!map) bySlug.set(catalog, (map = new Map(catalog.map((s) => [s.slug, s]))));
  return map.get(slug);
}

/**
 * Where a row's broadcast comes from, as a map site: the catalog station's
 * own transmitter when it has one (it wins over an EiBi site for the same
 * station, X3: a WWV row EiBi lists keeps WWV's Fort Collins), else the EiBi
 * site the schedule places, else nothing (listed but unplaced, D36).
 */
function siteOf(
  row: Broadcast & { slug?: string },
  table: SiteTable | undefined,
  catalog: readonly SignalStation[],
): Omit<StationSite, "rows"> | null {
  const st = row.slug ? catalogSlug(catalog, row.slug) : stationNamed(row.station, catalog);
  if (st?.tx) {
    const { lat, lon, label, confidence } = st.tx;
    return { key: `catalog:${st.slug}`, source: "catalog", lat, lon, confidence, name: label, label };
  }
  const code = row.site;
  if (code === undefined || !table || !Object.hasOwn(table, code)) return null;
  const s = table[code]!;
  // Before the site names arrive (T10), or for a site the README doesn't
  // name: the country alone, else the site's own code ("CAN-ap").
  const name = s.name ?? s.country ?? code;
  const label = s.name && s.country ? `${s.name}, ${s.country}` : name;
  return {
    key: `eibi:${code}`,
    source: "eibi",
    lat: s.lat,
    lon: s.lon,
    confidence: s.group ? "approx" : "known",
    name,
    label,
    ...(s.country !== undefined && { country: s.country }),
  };
}

/** Minutes left in a slot on the air at `now`, rounded up; null for one on all day, every day. */
export function minutesLeft(b: Broadcast, now: number): number | null {
  const forever = b.start === 0 && b.end === 1440 && !b.days && b.validToMs === undefined && !b.to;
  if (forever) return null;
  const dayStart = now - (((now % DAY) + DAY) % DAY);
  const minute = Math.floor((now - dayStart) / MINUTE);
  let endMs = dayStart + b.end * MINUTE;
  // Over midnight ("2330-0450"), before midnight: it ends tomorrow.
  if (b.start > b.end && minute >= b.start) endMs += DAY;
  if (b.validToMs !== undefined) endMs = Math.min(endMs, b.validToMs);
  return Math.max(0, Math.ceil((endMs - now) / MINUTE));
}

/** A schedule row as a card or list row from the site keyed `siteKey`. */
function rowFor(siteKey: string, b: OnAirRow, now: number): StationRow {
  const { name, drm } = groupName(b.station);
  return {
    key: `${siteKey}|${b.khz}|${b.station}|${b.lang}`,
    khz: b.khz,
    station: name,
    listed: b.station,
    lang: b.lang,
    language: languageNames(b.lang),
    minutesLeft: minutesLeft(b, now),
    drm,
    href: stationPageHref(b.station),
    ...(b.mode && { mode: b.mode }),
    ...(b.slug && { slug: b.slug }),
  };
}

type Built = {
  table: SiteTable | undefined;
  catalog: readonly SignalStation[];
  minute: number;
  sites: StationSite[];
  /** Broadcasts on the air, placed or not (D36). */
  listed: number;
};
const builtFor = new WeakMap<readonly OnAirRow[], Built>();

/**
 * Every site with a broadcast scheduled on the air at `now`, one per site
 * (D2), each listing its on-air rows. Rows are grouped by site before anything
 * merges (D35); within one site, the same station in the same language on the
 * same frequency (EiBi listing it for two target areas) is one row. Sorted by
 * key, so the order (and the feature order) holds from minute to minute.
 *
 * Referentially stable within a minute (P1): asked again with the same
 * schedule, sites and catalog in the same UTC minute, it returns the same array.
 * No schedule yet: no sites.
 */
export function onAirSites(
  schedule: readonly OnAirRow[] | undefined,
  table: SiteTable | undefined,
  now: number,
  catalog: readonly SignalStation[] = SIGNAL_STATIONS,
): StationSite[] {
  if (!schedule) return [];
  const minute = Math.floor(now / MINUTE);
  const held = builtFor.get(schedule);
  if (held && held.table === table && held.catalog === catalog && held.minute === minute) return held.sites;

  const sites = new Map<string, StationSite>();
  let listed = 0;
  for (const b of schedule) {
    if (!onAirAt(b, now)) continue;
    listed++;
    const place = siteOf(b, table, catalog);
    if (!place) continue;
    let site = sites.get(place.key);
    if (!site) sites.set(place.key, (site = { ...place, rows: [] }));
    const row = rowFor(site.key, b, now);
    if (!site.rows.some((r) => r.key === row.key)) site.rows.push(row);
  }
  const out = [...sites.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  builtFor.set(schedule, { table, catalog, minute, sites: out, listed });
  return out;
}

/**
 * The station layer as GeoJSON points (promoteId "key"). Whether a site is on
 * the dial, or hidden by the Stations toggle, is feature state the adapter sets
 * (X6): a dial move changes states, never this data. Same sites, same object.
 */
const featuresFor = new WeakMap<readonly StationSite[], ReturnType<typeof buildFeatures>>();
function buildFeatures(sites: readonly StationSite[]) {
  return {
    type: "FeatureCollection" as const,
    features: sites.map((s) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [s.lon, s.lat] as [number, number] },
      properties: { key: s.key, kind: "station" as const, confidence: s.confidence },
    })),
  };
}
export function stationFeatures(sites: readonly StationSite[]) {
  let fc = featuresFor.get(sites);
  if (!fc) featuresFor.set(sites, (fc = buildFeatures(sites)));
  return fc;
}

/**
 * What's scheduled on the dial's frequency now (A5: the one owner of
 * "scheduled on the dial"; marks, caption, list order and legend all read
 * it). The frequency rule is the readout's (eibi.ts listedOn: within MATCH_KHZ,
 * on the air now), applied to raw rows so two sites with the same programme
 * both count (D35).
 */
export type DialSummary = {
  khz: number;
  /** False until the page has the schedule: the caption then claims nothing about stations. */
  loaded: boolean;
  /** Keys of the sites with a broadcast on the dial (the lit marks, DD14). */
  siteKeys: ReadonlySet<string>;
  /** Those sites, nearest listing first, then in schedule order. */
  sites: readonly StationSite[];
  /** Broadcasts listed on the dial now, placed or not (D36). */
  listed: number;
  /** Station names listed there, once each, nearest listing first (catalog rows lead, as on the readout). */
  stations: readonly string[];
};

/**
 * The dial summary for `khz` at `now`. Cheap (a binary search into the
 * sorted schedule), so the page can work it out on every dial move; the
 * sites come from `onAirSites`, so their keys match the layer's.
 */
export function dialSummary(
  schedule: readonly OnAirRow[] | undefined,
  table: SiteTable | undefined,
  khz: number,
  now: number,
  catalog: readonly SignalStation[] = SIGNAL_STATIONS,
): DialSummary {
  if (!schedule) return { khz, loaded: false, siteKeys: new Set(), sites: [], listed: 0, stations: [] };
  const rows = onAirBetween(schedule, khz - MATCH_KHZ, khz + MATCH_KHZ, now)
    .map((b, i) => ({ b, i }))
    .sort((x, y) => Math.abs(x.b.khz - khz) - Math.abs(y.b.khz - khz) || x.i - y.i)
    .map(({ b }) => b);
  const byKey = new Map(onAirSites(schedule, table, now, catalog).map((s) => [s.key, s]));
  const sites: StationSite[] = [];
  const stations: string[] = [];
  for (const b of rows) {
    const name = groupName(b.station).name;
    if (!stations.includes(name)) stations.push(name);
    const key = siteOf(b, table, catalog)?.key;
    const site = key === undefined ? undefined : byKey.get(key);
    if (site && !sites.includes(site)) sites.push(site);
  }
  return { khz, loaded: true, siteKeys: new Set(sites.map((s) => s.key)), sites, listed: rows.length, stations };
}

/** Whether a row is on the dial's frequency: the same rule as dialSummary. */
export const rowOnDial = (row: Pick<StationRow, "khz">, khz: number) => Math.abs(row.khz - khz) <= MATCH_KHZ;

/** A site's rows for a card or the list (D21): those on the dial's frequency first, then by frequency. */
export function siteRows(site: StationSite, khz: number): StationRow[] {
  return site.rows
    .map((r, i) => ({ r, i, dial: rowOnDial(r, khz) ? 0 : 1 }))
    .sort((a, b) => a.dial - b.dial || a.r.khz - b.r.khz || a.i - b.i)
    .map(({ r }) => r);
}

/** A site as the on-air list shows it: its rows in card order, and whether it's lit. */
export type ListSite = StationSite & { onDial: boolean };

const collator = new Intl.Collator("en", { sensitivity: "base" });

/**
 * The on-air list's order (DD5): sites with a broadcast on the dial first,
 * then by country and site name; rows in each as siteRows. Called when the
 * list opens and at each minute tick, never on a dial move (D37), so Tune
 * doesn't reshuffle the list under the listener.
 */
export function listOrder(sites: readonly StationSite[], dial: DialSummary): ListSite[] {
  return sites
    .map((s) => ({ ...s, rows: siteRows(s, dial.khz), onDial: dial.siteKeys.has(s.key) }))
    .sort(
      (a, b) =>
        Number(b.onDial) - Number(a.onDial) ||
        collator.compare(a.country ?? a.label, b.country ?? b.label) ||
        collator.compare(a.name, b.name) ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
}

/**
 * The list after a minute refresh, with focus held (DD10, D37, Q5). With
 * nothing focused it's `next` as is. With focus on a row (or a site's
 * heading, by its site key):
 * - its group keeps the place it had in `prev`, so it doesn't jump away;
 * - a focused row whose slot has ended stays, marked `ended`, where it was in
 *   its group; its group comes back with that row alone if nothing else airs there;
 * - every other ended row drops, as in `next`.
 */
export function mergeEndedRows(
  prev: readonly ListSite[],
  next: readonly ListSite[],
  focusedKey: string | null,
): ListSite[] {
  if (focusedKey === null) return [...next];
  const from = prev.findIndex((s) => s.key === focusedKey || s.rows.some((r) => r.key === focusedKey));
  if (from < 0) return [...next];
  const was = prev[from]!;
  const rowAt = was.rows.findIndex((r) => r.key === focusedKey);
  let group: ListSite | undefined = next.find((s) => s.key === was.key);
  if (rowAt >= 0 && !group?.rows.some((r) => r.key === focusedKey)) {
    const ended: StationRow = { ...was.rows[rowAt]!, minutesLeft: 0, ended: true };
    const rows = [...(group?.rows ?? [])];
    rows.splice(Math.min(rowAt, rows.length), 0, ended);
    group = { ...(group ?? was), rows };
  }
  if (!group) return [...next];
  const rest = next.filter((s) => s.key !== was.key);
  rest.splice(Math.min(from, rest.length), 0, group);
  return rest;
}

/** "9,535 kHz", as the readout writes it. */
export const khzText = (khz: number) => `${khz.toLocaleString("en-US", { maximumFractionDigits: 2 })} kHz`;

/**
 * The receiver the audio comes through, for the caption's "heard via": its
 * place name and, when the list places it, where to pan. Null while nothing
 * plays (D27: no "heard via"). A receiver with no location names its host,
 * with no pan target.
 */
export type HeardVia = { name: string; lat?: number; lon?: number } | null;

/**
 * One piece of the caption (DD4, DD8): plain text, a site or the receiver to
 * pan to (never zoom, D14), or "+N more", which opens the on-air list at the
 * dial's sites.
 */
export type CaptionPart =
  | { kind: "text"; text: string }
  | { kind: "site"; text: string; siteKey: string; lat: number; lon: number }
  | { kind: "receiver"; text: string; lat: number; lon: number }
  | { kind: "more"; text: string; count: number };

/** Most sites the caption names before "+N more" (DD8). */
export const CAPTION_SITES = 3;

/** "A", "A or B", "A, B or C" with `or` for the last (DD8: "Nauen, Issoudun or Kranji"). */
function orList<T>(items: readonly T[], part: (t: T) => CaptionPart): CaptionPart[] {
  return items.flatMap((t, i) => [
    ...(i === 0 ? [] : [{ kind: "text" as const, text: i === items.length - 1 ? " or " : ", " }]),
    part(t),
  ]);
}

/**
 * The caption under the map's toolbar, as parts the panel renders (text, or
 * a link-button that pans). Wording says "scheduled", never "identified"
 * (DD4): a schedule says who should be on, not who is heard.
 * - one site: "9,535 kHz: scheduled from Nauen, Germany"
 * - two or three: "… scheduled from Nauen, Issoudun or Kranji" (short names)
 * - four or more: the first three, then "+N more" (DD8)
 * - listed, none placed (D36): "9,535 kHz: Deutsche Welle scheduled · transmitter location unknown"
 * - nothing listed: "9,535 kHz: no station listed on the air now"
 * then " · heard via <place>" while a receiver plays (D27). Before the
 * schedule arrives, only the frequency (and "heard via").
 */
export function captionParts(dial: DialSummary, via: HeardVia): CaptionPart[] {
  const khz = khzText(dial.khz);
  const parts: CaptionPart[] = [];
  const text = (t: string) => parts.push({ kind: "text", text: t });
  const site = (s: StationSite, t: string): CaptionPart => ({
    kind: "site",
    text: t,
    siteKey: s.key,
    lat: s.lat,
    lon: s.lon,
  });
  if (!dial.loaded) text(khz);
  else if (dial.sites.length === 1) {
    text(`${khz}: scheduled from `);
    parts.push(site(dial.sites[0]!, dial.sites[0]!.label));
  } else if (dial.sites.length > 1 && dial.sites.length <= CAPTION_SITES) {
    text(`${khz}: scheduled from `);
    parts.push(...orList(dial.sites, (s) => site(s, s.name)));
  } else if (dial.sites.length > CAPTION_SITES) {
    // Four or more: commas throughout, then the count left (no "or" before "+N more").
    text(`${khz}: scheduled from `);
    dial.sites.slice(0, CAPTION_SITES).forEach((s, i) => {
      if (i > 0) text(", ");
      parts.push(site(s, s.name));
    });
    const more = dial.sites.length - CAPTION_SITES;
    text(" ");
    parts.push({ kind: "more", text: `+${more} more`, count: more });
  } else if (dial.listed > 0) {
    text(`${khz}: ${orNames(dial.stations)} scheduled · transmitter location unknown`);
  } else text(`${khz}: no station listed on the air now`);

  if (via) {
    text(" · heard via ");
    if (via.lat !== undefined && via.lon !== undefined)
      parts.push({ kind: "receiver", text: via.name, lat: via.lat, lon: via.lon });
    else text(via.name);
  }
  return mergeText(parts);
}

/** "A", "A or B", "A, B or C". */
function orNames(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}

/** Joins neighbouring text parts, so the caption is as few nodes as it needs. */
function mergeText(parts: CaptionPart[]): CaptionPart[] {
  const out: CaptionPart[] = [];
  for (const p of parts) {
    const last = out.at(-1);
    if (p.kind === "text" && last?.kind === "text") out[out.length - 1] = { kind: "text", text: last.text + p.text };
    else out.push(p);
  }
  return out;
}

/** The caption as one string, for an accessible name or a test. */
export const captionText = (parts: readonly CaptionPart[]) => parts.map((p) => p.text).join("");

/**
 * The counts the panel shows (D36): broadcasts on the air now, placed or not,
 * and how many sites the placed ones come from; a schedule with every
 * broadcast unplaced reads as listed, not as silence. Read from onAirSites'
 * pass, so no second scan.
 */
export function onAirCounts(
  schedule: readonly OnAirRow[] | undefined,
  table: SiteTable | undefined,
  now: number,
  catalog: readonly SignalStation[] = SIGNAL_STATIONS,
): { listed: number; placed: number } {
  if (!schedule) return { listed: 0, placed: 0 };
  const sites = onAirSites(schedule, table, now, catalog);
  return { listed: builtFor.get(schedule)!.listed, placed: sites.length };
}
