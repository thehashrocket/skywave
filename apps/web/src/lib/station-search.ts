import { COAST_STATIONS, COAST_USB_KHZ } from "./coast-stations";
import { type Broadcast, isNonVoice, type LanguageFilter, onAirAt, seasonFor, speaks } from "./eibi";
import { type BroadRegion, regionsOf } from "./eibi-targets";
import { BROADCAST_BANDS, guessMode, HAM_BANDS, type Mode } from "./radio-types";

/**
 * Find a station by name in the schedule (a listener's request; station search
 * eng review D1-D11, design review, re-check): EiBi's, or since #148 the merged
 * one (on-air.ts), whose rows can carry a mode and other names. Pure: the page
 * passes the schedule and its own clock, the same one the station names use (D6).
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** One broadcast found: one per frequency, time, station and language (EiBi lists each transmitter). */
export type FoundBroadcast = {
  khz: number;
  station: string;
  lang: string;
  /** Target codes of every listing merged into this one, in schedule order, blanks left out (re-check D4). */
  targets: string[];
  /** On the air at the time searched. */
  onNow: boolean;
  /** When it next starts, ms, within the coming 24 h and this season (D1, D7); absent when on now. */
  startsAt?: number;
  /** The mode to tune, when the merged schedule's row gives one (Priyom, the catalog, #148). */
  mode?: Mode;
  /** A season-schedule row standing in for Priyom's (#148): shown marked. */
  unconfirmed?: true;
  /** Priyom's listed frequency for an RTTY slot (#148), shown before the dial. */
  listedKhz?: number;
  /**
   * The broadcaster's ITU country code and the transmitter's when it's another
   * (#263), when every listing merged into this row gives the same one; absent
   * otherwise, so a row never names a country one of its listings doesn't have.
   */
  country?: string;
  siteCountry?: string;
};

/**
 * A row as search reads it: an EiBi broadcast, or a row of the merged schedule
 * (on-air.ts, #148) with its source, the mode it tunes and the station's other
 * names, which search finds it by too ("The Buzzer" finds UVB-76).
 */
export type SearchRow = Broadcast & { source?: "eibi" | "priyom" | "catalog"; mode?: Mode; aka?: readonly string[]; listedKhz?: number };

export type SearchResult = {
  /**
   * A typed name: on now first, lowest frequency first; then the rest by start
   * time. No name (what's on now, eng D1): the shortwave broadcast bands
   * first, then everything else, each lowest frequency first (design 5A).
   */
  found: FoundBroadcast[];
  /** Every station whose name matches, found or not, so an empty list can say why (design 4A). */
  names: string[];
  /** How many rows there were before the filters, so an empty list can say they hid them (eng D6). */
  unfiltered: number;
};

/** The area filter: a broad region, one target code, or neither (Any). */
export type AreaFilter = { region: BroadRegion } | { code: string } | null;

/** Both filters, ANDed (#109, #110). */
export type Filters = { area: AreaFilter; language: LanguageFilter };

export const NO_FILTERS: Filters = { area: null, language: { codes: [], nonVoice: true } };

/** Whether any filter would hide something. */
export const filtering = (f: Filters) => f.area !== null || f.language.codes.length > 0 || !f.language.nonVoice;

/** Whether a row aimed at `targets` passes the area filter: any of them in the region, or the very code. */
export function aimedAt(targets: readonly string[], area: AreaFilter): boolean {
  if (area === null) return true;
  if ("code" in area) return targets.includes(area.code);
  return targets.some((t) => regionsOf(t).includes(area.region));
}

/**
 * EiBi's short forms and what they stand for, so "radio triunfal" finds
 * "R.Triunfal Evangélica" (D8). Applied to the station's name only; the
 * original stays searchable too.
 */
const SHORT_FORMS: [RegExp, string][] = [
  [/(^|[\s.,(/-])R\.\s?/g, "$1Radio "],
  [/\bVoA\b/g, "Voice of America"],
  [/\bInt\./g, "International "],
  [/\bExt\./g, "External "],
  [/\bSce\b/g, "Service"],
  [/\bBC\b/g, "Broadcasting"],
  [/\bBc\./g, "Broadcasting "],
];

/** Letters NFD leaves alone ("Bjørnøya"), spelled as a listener would type them. */
const LETTERS: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", ð: "d", þ: "th" };

/** Lowercase, without accents or the letters above: "Rádio Bjørnøya" reads "radio bjornoya". */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[øæœßłđðþ]/g, (c) => LETTERS[c]!);
}

/** What a name is searched as: its own folded text, plus the short forms spelled out. */
function searchText(name: string): string {
  const long = SHORT_FORMS.reduce((text, [form, word]) => text.replace(form, word), name);
  return long === name ? fold(name) : `${fold(name)} ${fold(long)}`;
}

/** A row's search text: its name's, and each of its other names'. */
function rowText(b: SearchRow): string {
  return [b.station, ...(b.aka ?? [])].map(searchText).join(" | ");
}

// One search text per station name (and its other names), kept per schedule (8,973 rows, 548 names in b26).
const textsBySchedule = new WeakMap<readonly SearchRow[], Map<string, string>>();
function textFor(schedule: readonly SearchRow[], b: SearchRow): string {
  let texts = textsBySchedule.get(schedule);
  if (!texts) textsBySchedule.set(schedule, (texts = new Map()));
  const key = b.aka?.length ? `${b.station}\u0000${b.aka.join("\u0000")}` : b.station;
  let text = texts.get(key);
  if (text === undefined) texts.set(key, (text = rowText(b)));
  return text;
}

/** The query's words, folded: every one must appear somewhere in the name, in any order. */
export function queryWords(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean);
}

/**
 * The next start of a broadcast after `ms`, within the coming day, on a day
 * its days and dates allow. With `season` set, a later row past the season
 * change is left out, since the next season lists other frequencies (D7).
 */
function nextStart(b: Broadcast, ms: number, season: string | null): number | undefined {
  const midnight = Math.floor(ms / DAY) * DAY;
  for (const day of [0, 1]) {
    const at = midnight + day * DAY + b.start * MINUTE;
    if (at > ms && at <= ms + DAY && onAirAt(b, at) && (season === null || seasonFor(at) === season)) return at;
  }
  return undefined;
}

/**
 * Broadcasts whose station name holds every word of the query: on the air at
 * `ms`, or starting in the next 24 h. With no query, every broadcast on the
 * air at `ms` (eng D1), 49 m to 19 m first, then the other broadcast bands (#293). Each listing is checked on its own before merging,
 * since two listings alike but for their days or dates can be on at different
 * times (eng re-check, dedupe after onAirAt); a row keeps the targets of the
 * listings on at its own time only, so a weekend target doesn't join a
 * weekday row (eng D10). The filters apply last, to whole rows.
 */
export function findBroadcasts(
  schedule: readonly SearchRow[],
  query: string,
  ms: number,
  season: string,
  filters: Filters = NO_FILTERS,
): SearchResult {
  const words = queryWords(query);
  const browsing = words.length === 0;
  // The season cut only applies to this season's schedule: a fallback copy from
  // the season before (eibispace.de down at a switch) would lose every later row.
  const cutAt = season === seasonFor(ms) ? season : null;
  const names = new Set<string>();
  // Listings alike but for days, dates or target, each with when it's on.
  type Listing = { target: string; onNow: boolean; startsAt?: number; country?: string; siteCountry?: string };
  type Merged = { khz: number; station: string; lang: string; mode?: Mode; unconfirmed?: true; listedKhz?: number; listings: Listing[] };
  const merged = new Map<string, Merged>();
  for (const b of schedule) {
    if (!browsing) {
      const text = textFor(schedule, b);
      if (!words.every((w) => text.includes(w))) continue;
      names.add(b.station);
    }
    const onNow = onAirAt(b, ms);
    // A Priyom slot's time is its own, not the EiBi season's (#148); every other row's
    // hours come from this season's file (EiBi's, the day/night stations' retagged ones)
    // or run all day (the catalog's), so the season cut applies.
    const startsAt = onNow || browsing ? undefined : nextStart(b, ms, b.source === "priyom" ? null : cutAt);
    if (!onNow && startsAt === undefined) continue;
    const key = `${b.khz}|${b.start}|${b.end}|${b.station}|${b.lang}|${b.unconfirmed ? "?" : ""}`;
    let m = merged.get(key);
    if (!m)
      merged.set(
        key,
        (m = {
          khz: b.khz,
          station: b.station,
          lang: b.lang,
          listings: [],
          ...(b.mode && { mode: b.mode }),
          ...(b.unconfirmed && { unconfirmed: true as const }),
          ...(b.listedKhz !== undefined && { listedKhz: b.listedKhz }),
        }),
      );
    m.listings.push({ target: b.target.trim(), onNow, startsAt, country: b.country, siteCountry: b.siteCountry });
  }
  // One row per frequency, station, language and "on now" or start time, as the
  // page keys them; listings that overlap but differ in their times share it.
  const rows = new Map<string, FoundBroadcast>();
  /** Rows whose listings disagree on a country (#263): those stay unnamed. */
  const mixed = { country: new Set<FoundBroadcast>(), siteCountry: new Set<FoundBroadcast>() };
  const agree = (row: FoundBroadcast, field: "country" | "siteCountry", value: string | undefined, first: boolean) => {
    if (first) {
      if (value !== undefined) row[field] = value;
      else mixed[field].add(row);
    } else if (!mixed[field].has(row) && row[field] !== value) {
      delete row[field];
      mixed[field].add(row);
    }
  };
  for (const m of merged.values()) {
    const onNow = m.listings.some((l) => l.onNow);
    const startsAt = onNow ? undefined : Math.min(...m.listings.map((l) => l.startsAt!));
    const atThen = m.listings.filter((l) => (onNow ? l.onNow : l.startsAt === startsAt));
    const key = `${m.khz}|${m.station}|${m.lang}|${startsAt ?? "now"}|${m.unconfirmed ? "?" : ""}`;
    let row = rows.get(key);
    const first = !row;
    if (!row) {
      row = { khz: m.khz, station: m.station, lang: m.lang, targets: [], onNow };
      if (m.mode) row.mode = m.mode;
      if (m.unconfirmed) row.unconfirmed = true;
      if (m.listedKhz !== undefined) row.listedKhz = m.listedKhz;
      if (startsAt !== undefined) row.startsAt = startsAt;
      rows.set(key, row);
    }
    atThen.forEach((l, i) => {
      agree(row, "country", l.country, first && i === 0);
      agree(row, "siteCountry", l.siteCountry, first && i === 0);
    });
    for (const { target } of atThen) if (target && !row.targets.includes(target)) row.targets.push(target);
  }
  const all = [...rows.values()];
  const found = all.filter((f) => aimedAt(f.targets, filters.area) && speaks(f.lang, filters.language));
  found.sort(
    browsing
      ? (a, b) =>
          Number(inMainBands(b.khz)) - Number(inMainBands(a.khz)) ||
          Number(inBroadcastBand(b.khz)) - Number(inBroadcastBand(a.khz)) ||
          a.khz - b.khz ||
          a.station.localeCompare(b.station)
      : (a, b) =>
          Number(b.onNow) - Number(a.onNow) ||
          (a.startsAt ?? 0) - (b.startsAt ?? 0) ||
          a.khz - b.khz ||
          a.station.localeCompare(b.station),
  );
  return { found, names: [...names], unfiltered: all.length };
}

type Range = readonly { startKhz: number; endKhz: number }[];
const inBand = (khz: number, bands: Range) => bands.some((b) => khz >= b.startKhz && khz <= b.endKhz);

/** Inside one of the shortwave broadcast bands the dial marks in brass (120 m to 11 m). */
export const inBroadcastBand = (khz: number) => inBand(khz, BROADCAST_BANDS);

/** 49 m to 19 m: the broadcast bands most likely to carry to a listener at most hours, so they lead. */
const MAIN_BANDS = BROADCAST_BANDS.filter((b) => b.startKhz >= 5_900 && b.endKhz <= 15_800);
export const inMainBands = (khz: number) => inBand(khz, MAIN_BANDS);

/**
 * The HF aeronautical (R and OR) and maritime mobile allocations of the ITU
 * Radio Regulations, Article 5, where Volmet, coast stations and their kin
 * talk in USB. Kept short of every broadcast band the dial knows.
 */
const MOBILE_BANDS: Range = [
  [2850, 3155],
  [3400, 3500],
  [4063, 4438],
  [4650, 4750],
  [5450, 5730],
  [6200, 6765],
  [8195, 9040],
  [10005, 10100],
  [11175, 11400],
  [12230, 13360],
  [15010, 15100],
  [16360, 17410],
  [17900, 18030],
  [18780, 18900],
  [19680, 19800],
  [21924, 22855],
  [23200, 23350],
  [25070, 25210],
].map(([startKhz, endKhz]) => ({ startKhz: startKhz!, endKhz: endKhz! }));

/**
 * AM broadcasters that b26 lists inside the aeronautical, maritime or ham
 * bands, where the band rule would tune a sideband and garble them (/ship
 * adversarial review, owner's choice: a named list). Matched on the folded
 * station name; add a name here when a season moves another one in.
 */
const BAND_BROADCASTERS =
  /\b(sound of hope|firedrake|voice of korea|radio tury|star-star bc|presidential pirate)\b/;

/**
 * The mode a result tunes in (D11, reopened at build: "USB outside the
 * broadcast bands" put 42% of b26's rows in USB, broadcasters included). AM
 * on long and medium wave and in the shortwave broadcast bands; in a ham band
 * what the dial would pick; USB in the aeronautical and maritime mobile bands;
 * AM anywhere else, where out-of-band broadcasters are. Morse rows tune CW,
 * and the AM broadcasters EiBi lists inside the mobile and ham bands tune AM.
 *
 * EiBi has no mode field, so that is a guess, and what the name says beats it:
 * "USB" in it ("WJHR Milton, FL (USB)"), or a coast station or Volmet speaking
 * anywhere in the marine bands, most of them outside MOBILE_BANDS (Shetland
 * Coastguard on 1770 kHz). Not their fax and data rows.
 */
export function clickMode(khz: number, lang = "", station = ""): Mode {
  // EiBi's "-CW" language marks Morse (navy, channel markers): CW wherever it is.
  if (lang.split(",").some((c) => c.trim() === "-CW")) return "cw";
  const name = fold(station);
  if (BAND_BROADCASTERS.test(name)) return "am";
  if (/\busb\b/.test(name)) return "usb";
  const voice = lang.trim() !== "" && !isNonVoice(lang);
  if (voice && inBand(khz, [COAST_USB_KHZ]) && (COAST_STATIONS.test(name) || name.includes("volmet"))) return "usb";
  if (khz < 1800 || inBand(khz, BROADCAST_BANDS)) return "am";
  if (inBand(khz, HAM_BANDS)) return guessMode(khz);
  return inBand(khz, MOBILE_BANDS) ? "usb" : "am";
}

const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);

/** How long until `at`: "in 40 min", "in 3 h", "in 3 h 20 min". */
function until(at: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((at - now) / MINUTE));
  if (minutes < 60) return `in ${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `in ${h} h ${m} min` : `in ${h} h`;
}

/**
 * When a later broadcast starts, as a row shows it (design 7A): the time, and
 * how long until then under it ("in 40 min", or "tomorrow, in 9 h" once it's
 * past midnight UTC), two short lines rather than one too long for a row.
 */
export function startsParts(at: number, now: number): { time: string; until: string } {
  const tomorrow = Math.floor(at / DAY) > Math.floor(now / DAY);
  return { time: `${hhmm(at)} UTC`, until: `${tomorrow ? "tomorrow, " : ""}${until(at, now)}` };
}

/** The same start for a sentence: "starts at 19:00 UTC, in 40 min" (design 7A's note). */
export function startsSentence(at: number, now: number): string {
  const tomorrow = Math.floor(at / DAY) > Math.floor(now / DAY);
  return `starts ${tomorrow ? "tomorrow " : ""}at ${hhmm(at)} UTC, ${until(at, now)}`;
}
