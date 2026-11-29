/**
 * HFCC's public coordination schedule (#130): what broadcasters have filed for
 * a season, published by the High Frequency Coordination Conference
 * (https://new.hfcc.org/data/) months before the season starts. Skywave shows
 * the next season's file in the four weeks before a change, as filed plans,
 * never as the live schedule: EiBi stays that (lib/eibi.ts).
 *
 * Reuse with credit checked by the owner (#130). Each season's zip holds the
 * schedule in ITU's fixed-width format ("A27all00.TXT") and reference tables:
 * sites with coordinates (site.txt), broadcasters (broadcas.txt) and languages
 * (language.txt). Pure, so the parse runs in tests on the real files
 * (lib/fixtures/hfcc: a slice of B26 as published on 2026-11-28, the rows of
 * BBC, NHK, RNZ, RFI, NEW and AGM and the first 60 of MBR; language.txt cut to
 * the codes those rows use).
 */

import type { StationRow } from "./station-pages";

/** Where a season's zip is published ("a27" → .../a27/a27allx2.zip). 404 until HFCC opens that season. */
export function hfccZipUrl(season: string): string {
  return `https://new.hfcc.org/data/${season}/${season}allx2.zip`;
}

/** HFCC's own page for its data, for the credit line. */
export const HFCC_PAGE = "https://new.hfcc.org/data/";

/** One filed requirement: a frequency from one site at one time. */
export type HfccRow = {
  khz: number;
  /** UTC minutes from midnight; `end` is 1440 for "2400", and may be below `start` (2130–0700). */
  start: number;
  end: number;
  /** HFCC's days, digits 1 (Sunday) to 7 (Saturday): "1234567" is daily. See hfccWeekdays. */
  days: string;
  /** FDATE and TDATE, 00:00 UTC. */
  fromMs: number;
  toMs: number;
  /** Site code (site.txt). */
  loc: string;
  /** Language code (language.txt), several run together for a mixed slot ("EngSpa"). */
  lang: string;
  /** Broadcaster code (broadcas.txt). */
  brc: string;
  /** MOD "N": digital (DRM); "D" is ordinary AM. */
  drm: boolean;
};

export type HfccSite = { name: string; lat: number; lon: number };

/** One season's file and the tables it needs. */
export type HfccData = {
  season: string;
  rows: HfccRow[];
  sites: ReadonlyMap<string, HfccSite>;
  broadcasters: ReadonlyMap<string, string>;
  languages: ReadonlyMap<string, string>;
};

/** Fewer rows than this and a file is treated as broken: the real B26 file has over 3,000. */
export const MIN_ROWS = 500;

/** Below this share of data lines parsing, the layout has changed under the parser. */
const MIN_PARSED_SHARE = 0.98;

const COLUMNS = [
  "FREQ",
  "STRT",
  "STOP",
  "CIRAF",
  "LOC",
  "POWR",
  "DAYS",
  "FDATE",
  "TDATE",
  "MOD",
  "AFRQ",
  "LANGUAGE",
  "ADM",
  "BRC",
  "FMO",
] as const;
type Column = (typeof COLUMNS)[number];

/** "HHMM" as minutes from midnight, 2400 included; NaN if it isn't a time. */
function minutes(hhmm: string): number {
  if (!/^\d{4}$/.test(hhmm)) return NaN;
  const h = Number(hhmm.slice(0, 2));
  const m = Number(hhmm.slice(2));
  return m < 60 && (h < 24 || (h === 24 && m === 0)) ? h * 60 + m : NaN;
}

/** "DDMMYY" as 00:00 UTC; NaN if it isn't a date. */
function dateMs(ddmmyy: string): number {
  const m = /^(\d\d)(\d\d)(\d\d)$/.exec(ddmmyy);
  if (!m) return NaN;
  const [day, month, year] = [Number(m[1]), Number(m[2]), 2000 + Number(m[3])];
  const ms = Date.UTC(year, month - 1, day);
  return new Date(ms).getUTCDate() === day && month >= 1 && month <= 12 ? ms : NaN;
}

/**
 * A season's schedule file as rows. Fields are cut where the ";FREQ STRT ..."
 * header puts its columns, never split on spaces: the zones and language
 * columns can be blank. Throws if the file isn't that season's schedule (no
 * header, another season, a layout this can't read, or too few rows), so a
 * moved or broken file never stands in for the plans.
 */
export function parseHfccSchedule(text: string, season: string, minRows = MIN_ROWS): HfccRow[] {
  const lines = text.split(/\r?\n/);
  const named = /^;\s*([AB]\d\d)\b/i.exec(lines[0] ?? "")?.[1];
  if (named?.toLowerCase() !== season.toLowerCase())
    throw new Error(`Not HFCC's ${season} schedule: the file names ${named ?? "no season"}.`);
  const header = lines.find((l) => l.startsWith(";FREQ"));
  if (!header) throw new Error("Not an HFCC schedule: the column header is missing.");
  // Where each column starts. FREQ's numbers run under the header's ";" (right-aligned,
  // five digits), so it starts at 0. A field runs to the next listed column.
  const starts = COLUMNS.map((c) => (c === "FREQ" ? 0 : header.search(new RegExp(` ${c}( |$)`)) + 1));
  COLUMNS.forEach((c, i) => {
    if (i > 0 && starts[i]! <= starts[i - 1]!)
      throw new Error(`HFCC schedule layout changed: no ${c} column where expected.`);
  });
  const field = (line: string, c: Column) => {
    const i = COLUMNS.indexOf(c);
    return line.slice(starts[i], starts[i + 1]).trim();
  };
  const rows: HfccRow[] = [];
  let data = 0;
  for (const line of lines) {
    if (!line.trim() || line.startsWith(";")) continue;
    data++;
    const khz = Number(field(line, "FREQ"));
    const start = minutes(field(line, "STRT"));
    const end = minutes(field(line, "STOP"));
    const days = field(line, "DAYS");
    const fromMs = dateMs(field(line, "FDATE"));
    const toMs = dateMs(field(line, "TDATE"));
    const loc = field(line, "LOC");
    const brc = field(line, "BRC");
    if (!(khz > 0) || Number.isNaN(start) || Number.isNaN(end) || !/^[1-7]+$/.test(days)) continue;
    if (Number.isNaN(fromMs) || Number.isNaN(toMs) || !loc || !brc) continue;
    rows.push({
      khz,
      start,
      end,
      days,
      fromMs,
      toMs,
      loc,
      lang: field(line, "LANGUAGE"),
      brc,
      drm: field(line, "MOD") === "N",
    });
  }
  if (rows.length < data * MIN_PARSED_SHARE)
    throw new Error(`HFCC schedule refused: only ${rows.length} of ${data} rows could be read.`);
  if (rows.length < minRows) throw new Error(`HFCC schedule refused: ${rows.length} rows, under ${minRows}.`);
  return rows;
}

// "AAR Alphen aan den Rijn            HOL 52N08 004E38": code, name, administration, degrees and
// minutes. Some lines write longitude degrees with two digits ("ANK ... 52N32 06E15").
const SITE_LINE = /^(\S{1,3})\s+(.+?)\s+\S{1,3}\s+(\d{1,2})([NS])(\d{2})\s+(\d{1,3})([EW])(\d{2})\s*$/;

/** site.txt as sites by code. Lines without coordinates are left out. */
export function parseHfccSites(text: string): Map<string, HfccSite> {
  const sites = new Map<string, HfccSite>();
  for (const line of text.split(/\r?\n/)) {
    const m = SITE_LINE.exec(line);
    if (!m || line.startsWith(";")) continue;
    const [, code, name, latD, ns, latM, lonD, ew, lonM] = m;
    const lat = (Number(latD) + Number(latM) / 60) * (ns === "S" ? -1 : 1);
    const lon = (Number(lonD) + Number(lonM) / 60) * (ew === "W" ? -1 : 1);
    sites.set(code!, { name: name!, lat, lon });
  }
  if (!sites.size) throw new Error("HFCC site table refused: no sites.");
  return sites;
}

/** A "CODE Name" reference table (broadcas.txt, language.txt) as names by code. */
export function parseHfccTable(text: string, what: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const line of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const m = /^(\S{1,3}) +(\S.*?)\s*$/.exec(line);
    if (m && !line.startsWith(";")) names.set(m[1]!, m[2]!);
  }
  if (!names.size) throw new Error(`HFCC ${what} table refused: no entries.`);
  return names;
}

/**
 * A language code's names: "Eng" → "English"; a mixed slot's codes run
 * together ("EngSpa") → "English, Spanish". A code the table doesn't know is
 * shown as HFCC gives it.
 */
export function hfccLanguageNames(code: string, languages: ReadonlyMap<string, string>): string {
  const whole = languages.get(code);
  if (whole) return whole;
  const parts = code.match(/.{3}/g);
  if (code.length % 3 === 0 && parts?.every((p) => languages.has(p)))
    return parts.map((p) => languages.get(p)).join(", ");
  return code;
}

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * HFCC's days as ISO weekdays (1 Monday to 7 Sunday). HFCC counts from Sunday:
 * "1" is Sunday, "2" Monday ... "7" Saturday, so "23456" is Monday to Friday
 * (checked against EiBi on B26: BBC's and USAGM's weekly slots agree only this way).
 */
export function hfccWeekdays(digits: string): Set<number> {
  return new Set([...digits].map((d) => (d === "1" ? 7 : Number(d) - 1)));
}

/** HFCC's days in words: "" for daily, "Mon–Fri" for a run, "Mon, Wed, Fri" otherwise. */
export function hfccDaysText(digits: string): string {
  const days = [...hfccWeekdays(digits)].sort((a, b) => a - b);
  if (days.length === 7) return "";
  const run = days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1]! + 1);
  return run
    ? `${DAY_NAMES[days[0]! - 1]}–${DAY_NAMES[days.at(-1)! - 1]}`
    : days.map((d) => DAY_NAMES[d - 1]).join(", ");
}

/** The parsed zip: the schedule and the tables, each checked. */
export function parseHfcc(
  files: { schedule: string; sites: string; broadcasters: string; languages: string },
  season: string,
  minRows = MIN_ROWS,
): HfccData {
  return {
    season,
    rows: parseHfccSchedule(files.schedule, season, minRows),
    sites: parseHfccSites(files.sites),
    broadcasters: parseHfccTable(files.broadcasters, "broadcaster"),
    languages: parseHfccTable(files.languages, "language"),
  };
}

/** How a filed slot compares with what the station broadcasts now (#130). */
export type FiledChange = "same" | "days-dates" | "retimed" | "new-time" | "new-frequency";

/** A filed slot as a page shows it: merged across sites and antennas. Names, not codes. */
export type FiledEntry = {
  khz: number;
  start: number;
  end: number;
  /** In words (hfccDaysText): "" for daily. */
  days: string;
  /** The date window, "DDMM" each, only where the entry doesn't run the whole season. */
  from?: string;
  to?: string;
  /** Language names. */
  lang: string;
  /** Site names. */
  sites: string[];
  drm: boolean;
  /** The broadcaster as HFCC names it. */
  broadcaster: string;
  /**
   * HFCC's broadcaster code (BRC): the filing's identity. Names aren't unique
   * (LeSea Broadcasting has four codes), so entries merge and compare by this.
   */
  brc: string;
};

export type PlanEntry = FiledEntry & {
  change: FiledChange;
  /** For "retimed": the station's windows on that frequency now, as minutes. */
  was?: { start: number; end: number }[];
};

/** One station's next season as filed (#130): never the live schedule. */
export type StationPlan = {
  planSeason: string;
  switchMs: number;
  entries: PlanEntry[];
  /**
   * This season's rows (the live table's own) with no filed slot on their
   * frequency at an overlapping time: maybe dropping out, maybe filed under
   * a code skywave couldn't tie to the station. Never shown as certain.
   */
  notFiled: StationRow[];
  /** Entries that aren't "same", plus notFiled. */
  changes: number;
};

/** What the listening page gets: which stations have a plan, and how much changes. No sites. */
export type NextSeasonHints = { planSeason: string; switchMs: number; changes: Record<string, number> };
