import { type Broadcast, languageNames } from "./eibi";
import type { Mode } from "./radio-types";
import { buildShareLink } from "./share-link";
import { SIGNAL_STATIONS, type SignalStation } from "./signal-stations";
import { stationNamed } from "./on-air";
import { clickMode, fold } from "./station-search";

/**
 * Broadcaster pages (#129): one page per station in EiBi's season schedule, at
 * /stations/<slug>. Pure, so the server pages and the listening page's links
 * (Find a station, the readout) share one slug rule.
 *
 * Which names share a page (owner, #129): EiBi's "X DIGITAL" listings are X's
 * DRM rows, a leading "#" is dropped, and names that fold to the same slug
 * ("Radio Nova Int." and "Radio Nova Int,", "Rádio" and "Radio") are one
 * station. Numbered channels ("China National Radio 6") stay their own pages.
 * A catalog station (WWV, E07...) has its page at /signals instead.
 */

/** EiBi's mark for a DRM listing: "BBC DIGITAL", "China Radio Int.DIGITAL". Upper case only, so "Radio Digital" isn't one. */
const DRM_SUFFIX = /\s*DIGITAL$/;

/** The name a listing's page goes by, and whether the listing is DRM: "#BBC DIGITAL" is BBC's, in DRM. */
export function groupName(station: string): { name: string; drm: boolean } {
  const trimmed = station.trim().replace(/^#+\s*/, "");
  const base = trimmed.replace(DRM_SUFFIX, "").trim();
  // "DIGITAL" alone is a name, not a mark.
  return base && base !== trimmed ? { name: base, drm: true } : { name: trimmed || station.trim(), drm: false };
}

/** FNV-1a, 32 bits, base 36 and 7 characters: a short stable tag for what ASCII can't spell. */
function hashTag(text: string): string {
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    h ^= byte;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(7, "0");
}

const SLUG_MAX = 80;

/**
 * A station's slug: its page name folded to ASCII ("Rádio Bjørnøya" is
 * radio-bjornoya), each run of anything else one hyphen. Never empty, only
 * [a-z0-9-], no hyphen at either end. A name with letters ASCII can't spell
 * (Cyrillic, CJK) gets a hash of the name after what ASCII kept, so
 * "Радио России" and "Голос России" stay apart and "Radio Тест" isn't "Radio".
 */
export function stationSlug(station: string): string {
  const folded = fold(groupName(station).name).normalize("NFC");
  const ascii = folded
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/, "");
  // A letter or digit outside ASCII was dropped (punctuation like "–" doesn't count).
  const lossy = /[\p{L}\p{N}]/u.test(folded.replace(/[\x00-\x7f]/g, ""));
  return lossy || !ascii ? `${ascii || "s"}-${hashTag(folded)}` : ascii;
}

/**
 * Whether stationSlug could have made this slug: hyphen-joined [a-z0-9] runs,
 * at most SLUG_MAX plus a hash tag. Anything else is a 404 without asking the
 * database who it was.
 */
export function couldBeStationSlug(slug: string): boolean {
  return slug.length <= SLUG_MAX + 8 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}

/** One row of a station's page: EiBi's listings of one slot, merged across transmitters and targets. */
export type StationRow = {
  khz: number;
  /** UTC minutes from midnight, as Broadcast's. */
  start: number;
  end: number;
  days: string;
  from?: string;
  to?: string;
  lang: string;
  /** Target-area codes, in the order first listed, each once. */
  targets: string[];
  /** A DRM listing ("DIGITAL"): a KiwiSDR can't decode it, so it gets no Listen. */
  drm: boolean;
  /** The mode Listen tunes, as Find a station picks it. */
  mode: Mode;
};

export type StationGroup = {
  slug: string;
  /** The name the page shows: the most-listed spelling, without "#" or DIGITAL. */
  name: string;
  /** Every EiBi name listed under it, as EiBi writes them. */
  names: string[];
  rows: StationRow[];
  /** The catalog station it is, when it has a /signals page. */
  catalog?: SignalStation;
};

/** The catalog station a name is: by an EiBi name it has, or by its own name (merged-schedule rows carry that). */
function catalogFor(name: string): SignalStation | undefined {
  const named = stationNamed(name);
  if (named) return named;
  const key = fold(name.trim());
  return SIGNAL_STATIONS.find((s) => fold(s.name) === key);
}

/** Where a station's page is: /signals/<slug> for a catalog station, else /stations/<slug>. */
export function stationPageHref(name: string): string {
  const catalog = catalogFor(name);
  return catalog ? `/signals/${catalog.slug}` : `/stations/${stationSlug(name)}`;
}

/**
 * Whether a schedule row is the held station's: its own spelling, or (an EiBi row)
 * another spelling one station page covers, as stationSlug folds them. A station
 * page's Pick best holds the first spelling on the air, so the rest must count too
 * (owner, 2026-12-05). A DRM listing ("BBC DIGITAL") shares its page but isn't one
 * of an analogue hold's spellings, nor the reverse: a KiwiSDR can't decode DRM, so
 * a run ranked for it would be ranked for a station the listener can't hear (#61).
 */
export function heldStationRow(row: { station: string; source?: string }, held: string): boolean {
  if (row.station === held) return true;
  if (row.source !== "eibi" || groupName(row.station).drm !== groupName(held).drm) return false;
  return stationSlug(row.station) === stationSlug(held);
}

/**
 * Listen on a page row: opens skywave tuned to it, offering Pick best (`pick=1`);
 * nothing plays until a click. `slug` names the page's station (`st`), so on a
 * frequency several share, Pick best judges this one.
 */
export function stationListenHref(row: Pick<StationRow, "khz" | "mode">, slug: string): string {
  return buildShareLink("/", { freqKhz: row.khz, mode: row.mode, pick: true, station: slug });
}

/** What makes a row one slot: everything it shows but its targets, which merge. Unique within a station. */
export function rowKey(r: Pick<StationRow, "khz" | "start" | "end" | "days" | "from" | "to" | "lang" | "drm">): string {
  return [r.khz, r.start, r.end, r.days, r.from ?? "", r.to ?? "", r.lang, r.drm].join("|");
}

const groupsBySchedule = new WeakMap<readonly Broadcast[], Map<string, StationGroup>>();

/**
 * The season's stations by slug, worked out once per schedule (the server keeps
 * one array per refresh). Rows sorted by frequency, then start.
 */
export function groupStations(broadcasts: readonly Broadcast[]): Map<string, StationGroup> {
  const known = groupsBySchedule.get(broadcasts);
  if (known) return known;
  const building = new Map<string, { names: Map<string, number>; raw: Set<string>; rows: Map<string, StationRow> }>();
  for (const b of broadcasts) {
    const slug = stationSlug(b.station);
    const { name, drm } = groupName(b.station);
    let g = building.get(slug);
    if (!g) building.set(slug, (g = { names: new Map(), raw: new Set(), rows: new Map() }));
    g.raw.add(b.station);
    if (!drm) g.names.set(name, (g.names.get(name) ?? 0) + 1);
    const key = rowKey({ ...b, drm });
    const row = g.rows.get(key);
    if (row) {
      if (b.target && !row.targets.includes(b.target)) row.targets.push(b.target);
    } else {
      g.rows.set(key, {
        khz: b.khz,
        start: b.start,
        end: b.end,
        days: b.days,
        ...(b.from !== undefined && { from: b.from }),
        ...(b.to !== undefined && { to: b.to }),
        lang: b.lang,
        targets: b.target ? [b.target] : [],
        drm,
        mode: clickMode(b.khz, b.lang, name),
      });
    }
  }
  const groups = new Map<string, StationGroup>();
  for (const [slug, g] of building) {
    // A station listed only in DRM is named by its DRM listings.
    const counted = g.names.size ? g.names : new Map([...g.raw].map((n) => [groupName(n).name, 1]));
    const name = [...counted].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
    const names = [...g.raw].sort();
    const catalog = names.map(catalogFor).find(Boolean);
    groups.set(slug, {
      slug,
      name,
      names,
      rows: [...g.rows.values()].sort((a, b) => a.khz - b.khz || a.start - b.start),
      ...(catalog && { catalog }),
    });
  }
  groupsBySchedule.set(broadcasts, groups);
  return groups;
}

/** "a26" as "summer 2026", "b26" as "winter 2026–27"; anything else as given. */
export function seasonName(season: string): string {
  const m = /^([ab])(\d\d)$/.exec(season);
  if (!m) return season;
  const year = 2000 + Number(m[2]);
  return m[1] === "a" ? `summer ${year}` : `winter ${year}–${String((year + 1) % 100).padStart(2, "0")}`;
}

/** A station's languages, most-listed first: ["English", "French"]. */
function languagesOf(group: Pick<StationGroup, "rows">): string[] {
  const count = new Map<string, number>();
  for (const r of group.rows)
    for (const l of languageNames(r.lang).split(", ").filter(Boolean)) count.set(l, (count.get(l) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([l]) => l);
}

/** How many frequencies a station uses. */
const frequencyCount =(group: Pick<StationGroup, "rows">) => new Set(group.rows.map((r) => r.khz)).size;

const frequencies = (n: number) => `${n} frequenc${n === 1 ? "y" : "ies"}`;

/** "42 frequencies in EiBi's winter 2026–27 schedule, in English, French." */
export function stationLede(group: Pick<StationGroup, "rows">, season: string): string {
  const langs = languagesOf(group);
  return `${frequencies(frequencyCount(group))} in EiBi's ${seasonName(season)} schedule${langs.length ? `, in ${langs.join(", ")}` : ""}.`;
}

/** A page's description for search and link previews; languages past three are counted. */
export function stationDescription(group: Pick<StationGroup, "name" | "rows">, season: string): string {
  const langs = languagesOf(group);
  const inLangs = !langs.length
    ? ""
    : langs.length <= 3
      ? `, in ${langs.join(", ")}`
      : `, in ${langs.slice(0, 2).join(", ")} and ${langs.length - 2} more`;
  return `${group.name} on shortwave: ${frequencies(frequencyCount(group))} in EiBi's ${seasonName(season)} schedule${inLangs}. Times in UTC and your own, what's on now, and Listen through receivers around the world.`;
}

/**
 * What a page says of a station the schedule no longer lists. Only "this
 * season" when that's sure: the live schedule is a later season than the one
 * it was last listed in. Otherwise (dropped mid-season, or the server is on
 * its bundled copy) it says only what's known.
 */
export function offAirText(lastSeason: string, current: { season: string; bundled: boolean }): string {
  const last = seasonName(lastSeason);
  return lastSeason !== current.season && !current.bundled
    ? `Not on the air this season. EiBi last listed it in its ${last} schedule.`
    : `Not in the schedule skywave has now. EiBi last listed it in its ${last} schedule.`;
}

const DAY_MS = 24 * 60 * 60_000;
const pad = (n: number) => String(n).padStart(2, "0");

/** A frequency as a page shows it: "9,410 kHz". */
export const khzText = (khz: number) => `${khz.toLocaleString("en-US", { maximumFractionDigits: 2 })} kHz`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "DDMM" as "1 Nov"; as given if it isn't one. */
const dayMonth = (ddmm: string) => {
  const month = MONTHS[Number(ddmm.slice(2)) - 1];
  return month ? `${Number(ddmm.slice(0, 2))} ${month}` : ddmm;
};

/** A row's date window, as "1 Nov to 31 Mar", "from 15 Dec" or "until 31 Mar"; blank for none. */
export function datesText(row: { from?: string; to?: string }): string {
  if (row.from && row.to) return `${dayMonth(row.from)} to ${dayMonth(row.to)}`;
  if (row.from) return `from ${dayMonth(row.from)}`;
  if (row.to) return `until ${dayMonth(row.to)}`;
  return "";
}

/** UTC minutes from midnight as EiBi writes them: 360 is "0600". */
export const hhmm = (m: number) => `${pad(Math.floor(m / 60))}${pad(m % 60)}`;

/** A row's UTC window: "0600–0700 UTC". */
export function utcWindow(row: Pick<StationRow, "start" | "end">): string {
  return `${hhmm(row.start)}–${hhmm(row.end)} UTC`;
}

/** localWindow's formatters, made once per zone: a big station's table redraws every row each minute. */
const zoneFormats = new Map<string, { format: Intl.DateTimeFormat; day: Intl.DateTimeFormat }>();
function formatsFor(timeZone: string | undefined) {
  const key = timeZone ?? "";
  let formats = zoneFormats.get(key);
  if (!formats) {
    formats = {
      format: new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
        timeZoneName: "short",
        timeZone,
      }),
      day: new Intl.DateTimeFormat("en-CA", { timeZone }),
    };
    zoneFormats.set(key, formats);
  }
  return formats;
}

/**
 * A row's window in the device's time today: "2:00–3:00 am EST", with "(day
 * before)" or "(day after)" when it starts on another date than UTC's, since
 * EiBi's days are UTC days. `timeZone` is for tests.
 */
export function localWindow(row: Pick<StationRow, "start" | "end">, nowMs: number, timeZone?: string): string {
  const midnight = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const startMs = midnight + row.start * 60_000;
  const endMs = midnight + (row.end <= row.start ? row.end + 1440 : row.end) * 60_000;
  const { format, day } = formatsFor(timeZone);
  const time = (ms: number) => {
    const parts = format.formatToParts(new Date(ms));
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
    return { clock: `${get("hour")}:${get("minute")} ${get("dayPeriod").toLowerCase()}`, zone: get("timeZoneName") };
  };
  const from = time(startMs);
  const to = time(endMs);
  const localDate = day.format(new Date(startMs));
  const utcDate = new Date(startMs).toISOString().slice(0, 10);
  const shift = localDate < utcDate ? " (day before)" : localDate > utcDate ? " (day after)" : "";
  return `${from.clock}–${to.clock} ${to.zone}${shift}`;
}

/** The letter a station is filed under in the index: A to Z, or "#" for anything else. */
export function indexLetter(name: string): string {
  const c = fold(name).charAt(0).toUpperCase();
  return c >= "A" && c <= "Z" ? c : "#";
}
