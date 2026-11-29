import {
  MATCH_KHZ,
  seasonAfter,
  seasonFor,
  seasonLong,
  seasonStartMs,
  weekdaySet,
  type ListedBroadcast,
} from "@/lib/eibi";
import type { SiteTable } from "@/lib/eibi-sites";
import { distanceKm } from "@/lib/great-circle";
import {
  hfccDaysText,
  hfccLanguageNames,
  hfccWeekdays,
  type FiledEntry,
  type HfccData,
  type HfccRow,
  type NextSeasonHints,
  type PlanEntry,
  type StationPlan,
} from "@/lib/hfcc";
import { groupName, groupStations, rowKey, stationSlug, type StationRow } from "@/lib/station-pages";

/**
 * Ties HFCC's next-season filings to this season's EiBi stations (#130).
 * Server-only: it reads transmitter coordinates, which never reach the page
 * (#72 D7); pages get site names only.
 *
 * HFCC names broadcasters by its own codes (BRC), not EiBi's station names, so
 * a station's code is learned from evidence: a filed row on a frequency the
 * station uses now (within MATCH_KHZ), from the same site (HFCC's and EiBi's
 * coordinates within SITE_KM), at an overlapping time on a shared weekday.
 * Time matters: a site rents one frequency to different broadcasters at
 * different hours, or on different days. A slot on a pattern of days EiBi
 * gives no weekdays for ("2.Su", "15Sep") skips the weekday check. Dates
 * aren't checked: HFCC's are next season's and EiBi's this season's.
 *
 * - A station learns a code from at least min(3, 20% of its slots) slots of
 *   evidence, so one coincidence can't hand a big station someone else's code.
 * - A code only one station learned is wholly that station's when most of its
 *   rows are on frequencies the station uses now. Otherwise the code is wider
 *   than the station (other services EiBi lists under other names, a relay
 *   operator), and only its rows on those frequencies, and its evidence, are.
 * - A code several stations learned (AGM: VOA, RFA, Radio Martí...) gives each
 *   only the rows that are its own evidence.
 * - Every other filed row is unmatched, listed as HFCC gives it.
 *
 * A station whose every slot moves (frequency or site) teaches nothing, so its
 * rows land unmatched; a station with no learned code gets no plan at all.
 */

/** How far apart HFCC's and EiBi's coordinates for one site may be. */
const SITE_KM = 25;
/** The share of a station's slots that must agree before it learns a code (capped at three slots). */
const EVIDENCE_SHARE = 0.2;
const EVIDENCE_CAP = 3;
/** Slot edges this close count as the same time: HFCC files in five-minute steps around EiBi's exact times. */
const EDGE_SLACK_MIN = 15;
/** A code one station learned is wholly its own when this share of its rows are on the station's frequencies now. */
const OWN_CODE_SHARE = 0.5;
const DAY_MS = 86_400_000;
/** A filed row on the air fewer days than this is a one-off (a holiday special), not the season's schedule. */
const ONE_OFF_MS = 28 * DAY_MS;
/** HFCC's dates for a whole-season row are a few days off the change days. */
const SEASON_SLACK_MS = 7 * DAY_MS;

export type NextSeasonPlans = {
  planSeason: string;
  switchMs: number;
  /** By station slug; only stations with a learned code. */
  byStation: Map<string, StationPlan>;
  /** Filed rows tied to no station, by frequency then time. */
  unmatched: FiledEntry[];
};

/** A UTC window in minutes from midnight; `end` at or below `start` runs past midnight. */
type Window = { start: number; end: number };

/** Minutes a window covers, as [from, to) pieces within one day: 2130–0700 is two. */
function pieces({ start, end }: Window): [number, number][] {
  if (end > start) return [[start, end]];
  if (end === start) return [[0, 1440]];
  return [
    [start, 1440],
    [0, end],
  ];
}

/** A window widened by `slack` minutes at each end, wrapping midnight; the whole day once it covers it. */
function widen({ start, end }: Window, slack: number): Window {
  const length = (end - start + 1440) % 1440 || 1440;
  if (length + 2 * slack >= 1440) return { start: 0, end: 1440 };
  return { start: (start - slack + 1440) % 1440, end: (end + slack) % 1440 };
}

/** The minutes a set of windows covers, each widened by `slack` minutes. */
function minuteMask(windows: readonly Window[], slack = 0): Uint8Array {
  const mask = new Uint8Array(1440);
  for (const w of windows) for (const [from, to] of pieces(slack ? widen(w, slack) : w)) mask.fill(1, from, to);
  return mask;
}
const inside = (w: Window, mask: Uint8Array) => pieces(w).every(([from, to]) => mask.subarray(from, to).every(Boolean));
const touches = (w: Window, mask: Uint8Array) => pieces(w).some(([from, to]) => mask.subarray(from, to).some(Boolean));

/** Whether two windows share a minute. */
export function timesOverlap(a: Window, b: Window): boolean {
  return pieces(a).some(([a0, a1]) => pieces(b).some(([b0, b1]) => a0 < b1 && b0 < a1));
}

const near = (a: number, b: number) => Math.abs(a - b) <= MATCH_KHZ;

/** A weekly slot: a window on some ISO weekdays (1 Monday to 7 Sunday), each start day running past midnight into the next. */
type WeeklySlot = Window & { days: ReadonlySet<number> };
const WEEK = 7 * 1440;

/** The minutes of the week a set of weekly slots covers, each widened by `slack` minutes. */
function weekMask(slots: readonly WeeklySlot[], slack = 0): Uint8Array {
  const mask = new Uint8Array(WEEK);
  for (const s of slots)
    for (const [from, to] of weekSpans(s, slack)) for (let m = from; m < to; m++) mask[m % WEEK] = 1;
  return mask;
}
/** A weekly slot's [from, to) minutes of the week, one span per day, past WEEK where Sunday runs into Monday. */
function weekSpans({ start, end, days }: WeeklySlot, slack = 0): [number, number][] {
  const length = end > start ? end - start : end === start ? 1440 : end + 1440 - start;
  return [...days].map((d) => {
    const base = (d - 1) * 1440 + WEEK;
    return length + 2 * slack >= 1440 ? [base, base + 1440] : [base + start - slack, base + start + length + slack];
  });
}
/** Whether two weekly slots share a minute of the week (a slot past midnight runs into the next day, Sunday into Monday). */
function weeksOverlap(a: WeeklySlot, b: WeeklySlot): boolean {
  return weekSpans(a).some(([a0, a1]) =>
    weekSpans(b).some(([b0, b1]) => [-WEEK, 0, WEEK].some((shift) => a0 < b1 + shift && b0 + shift < a1)),
  );
}
const insideWeek = (s: WeeklySlot, mask: Uint8Array) =>
  weekSpans(s).every(([from, to]) => {
    for (let m = from; m < to; m++) if (!mask[m % WEEK]) return false;
    return true;
  });

/** The minutes the slots on one frequency cover. */
const maskOn = (slots: readonly (Window & { khz: number })[], khz: number, slack = 0) =>
  minuteMask(
    slots.filter((s) => near(s.khz, khz)),
    slack,
  );

/** "DDMM" for a moment. */
const ddmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getUTCDate()).padStart(2, "0")}${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

/** Appends to a map of lists. */
function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export function matchNextSeason({
  planSeason,
  switchMs,
  listed,
  hfcc,
  eibiSites,
}: {
  planSeason: string;
  switchMs: number;
  /** This season's EiBi rows, with sites. */
  listed: readonly ListedBroadcast[];
  hfcc: HfccData;
  eibiSites: SiteTable;
}): NextSeasonPlans {
  const seasonEnd = seasonStartMs(seasonAfter(planSeason));
  // This season, whose EiBi rows are compared: a row dated to its own first and last days runs all of it.
  const thisSeason = seasonFor(switchMs - 1);
  // The season's own rows: not one-offs, not ended before it starts. HFCC's end date is the
  // last day on the air, so a row runs a day longer than its dates are apart.
  const rows = hfcc.rows.filter(
    (h) => h.toMs + DAY_MS - h.fromMs >= ONE_OFF_MS && h.toMs >= switchMs && h.fromMs < seasonEnd,
  );
  const filedWeekdays = rows.map((h) => hfccWeekdays(h.days));
  // Filed rows by whole kHz, so each EiBi row looks at a few candidates, not thousands.
  const byKhz = new Map<number, number[]>();
  rows.forEach((h, i) => push(byKhz, Math.round(h.khz), i));
  const candidatesNear = (khz: number) =>
    [-1, 0, 1].flatMap((d) => byKhz.get(Math.round(khz) + d) ?? []).filter((i) => near(rows[i]!.khz, khz));

  const siteMemo = new Map<string, boolean>();
  const sameSite = (loc: string, key: string): boolean => {
    const memo = `${loc}|${key}`;
    let same = siteMemo.get(memo);
    if (same === undefined) {
      const h = hfcc.sites.get(loc);
      const e = eibiSites.get(key);
      same = !!h && !!e && e.coords.some(([lat, lon]) => distanceKm(h, { lat, lon }) <= SITE_KM);
      siteMemo.set(memo, same);
    }
    return same;
  };

  // Per station: its EiBi rows, and the filed rows that are its evidence, by code.
  const groups = groupStations(listed);
  type Learning = { slots: Set<string>; evidence: Map<string, Set<string>>; direct: Set<number> };
  const learning = new Map<string, Learning>();
  const listedBySlug = new Map<string, ListedBroadcast[]>();
  for (const b of listed) {
    const slug = stationSlug(b.station);
    if (groups.get(slug)?.catalog) continue;
    push(listedBySlug, slug, b);
    if (!b.site) continue;
    const days = weekdaySet(b.days);
    let l = learning.get(slug);
    if (!l) learning.set(slug, (l = { slots: new Set(), evidence: new Map(), direct: new Set() }));
    const slot = `${b.khz}|${b.start}|${b.end}|${b.site}`;
    l.slots.add(slot);
    for (const i of candidatesNear(b.khz)) {
      const h = rows[i]!;
      // The same hours on other days are someone else's: a site leases one frequency by the day too.
      if (!timesOverlap(h, b) || (days && !weeksOverlap({ ...h, days: filedWeekdays[i]! }, { ...b, days }))) continue;
      if (!sameSite(h.loc, b.site)) continue;
      l.direct.add(i);
      const slots = l.evidence.get(h.brc) ?? new Set();
      slots.add(slot);
      l.evidence.set(h.brc, slots);
    }
  }

  // Who learned each code.
  const learners = new Map<string, string[]>();
  for (const [slug, l] of learning) {
    const needed = Math.min(EVIDENCE_CAP, Math.ceil(l.slots.size * EVIDENCE_SHARE));
    for (const [brc, slots] of l.evidence) if (slots.size >= needed) push(learners, brc, slug);
  }
  const rowsByCode = new Map<string, number[]>();
  rows.forEach((h, i) => push(rowsByCode, h.brc, i));

  // Attribute filed rows to stations.
  const attributed = new Map<string, Set<number>>();
  const taken = new Set<number>();
  const give = (slug: string, i: number) => {
    const set = attributed.get(slug) ?? new Set();
    set.add(i);
    attributed.set(slug, set);
    taken.add(i);
  };
  const onFreqNow = (slug: string, i: number) => groups.get(slug)!.rows.some((r) => near(r.khz, rows[i]!.khz));
  for (const [brc, slugs] of learners) {
    const code = rowsByCode.get(brc) ?? [];
    if (slugs.length === 1) {
      const slug = slugs[0]!;
      const own = code.filter((i) => onFreqNow(slug, i)).length >= code.length * OWN_CODE_SHARE;
      for (const i of code) if (own || onFreqNow(slug, i) || learning.get(slug)!.direct.has(i)) give(slug, i);
    } else {
      for (const i of code) for (const slug of slugs) if (learning.get(slug)!.direct.has(i)) give(slug, i);
    }
  }

  // Filed rows as a page shows them: merged across sites and antennas. Each entry's
  // weekdays are kept aside for comparing with this season's.
  const filedDays = new WeakMap<FiledEntry, Set<number>>();
  const entryOf = (h: HfccRow): FiledEntry => {
    const entry: FiledEntry = {
      khz: h.khz,
      start: h.start,
      // A slot to midnight is sometimes filed as ending 0000.
      end: h.end === 0 && h.start > 0 ? 1440 : h.end,
      days: hfccDaysText(h.days),
      ...(h.fromMs > switchMs + SEASON_SLACK_MS && { from: ddmm(h.fromMs) }),
      ...(h.toMs < seasonEnd - SEASON_SLACK_MS && { to: ddmm(h.toMs) }),
      lang: hfccLanguageNames(h.lang, hfcc.languages),
      sites: [hfcc.sites.get(h.loc)?.name ?? h.loc],
      drm: h.drm,
      broadcaster: hfcc.broadcasters.get(h.brc) ?? h.brc,
      brc: h.brc,
    };
    filedDays.set(entry, hfccWeekdays(h.days));
    return entry;
  };
  const merged = (indices: Iterable<number>): FiledEntry[] => {
    const out = new Map<string, FiledEntry>();
    for (const i of indices) {
      const e = entryOf(rows[i]!);
      // By code, never by name: HFCC gives one name to several codes.
      const key = [e.khz, e.start, e.end, e.days, e.from ?? "", e.to ?? "", e.lang, e.drm, e.brc].join("|");
      const had = out.get(key);
      if (!had) out.set(key, e);
      else if (!had.sites.includes(e.sites[0]!)) had.sites.push(e.sites[0]!);
    }
    return [...out.values()].sort((a, b) => a.khz - b.khz || a.start - b.start);
  };

  const sharedCodes = new Set([...learners].filter(([, slugs]) => slugs.length > 1).map(([brc]) => brc));
  const byStation = new Map<string, StationPlan>();
  for (const [slug, indices] of attributed) {
    const now = groups.get(slug)!.rows;
    const entries = merged(indices);
    // Slots compare by the minutes they cover on a frequency, not by their edges: EiBi
    // and HFCC cut the same airtime differently (one 0600–0900 row against three hourly).
    const planned: PlanEntry[] = entries.map((e) => {
      const onFreq = now.filter((r) => near(r.khz, e.khz));
      if (!onFreq.length) return { ...e, change: "new-frequency" };
      if (!touches(e, maskOn(now, e.khz))) return { ...e, change: "new-time" };
      const overlapping = onFreq.filter((r) => timesOverlap(r, e));
      // The station's airtime is all still filed, and the filed slot adds none, unless it's
      // a shared code's (a relay's block holds other broadcasters' hours too).
      const kept = overlapping.every((r) => inside(r, maskOn(entries, e.khz, EDGE_SLACK_MIN)));
      if (!kept || (!sharedCodes.has(e.brc) && !inside(e, maskOn(now, e.khz, EDGE_SLACK_MIN))))
        return {
          ...e,
          change: "retimed",
          was: [...new Map(overlapping.map((r) => [`${r.start}|${r.end}`, { start: r.start, end: r.end }])).values()],
        };
      // Same times. The same weekdays too, compared the same way by minute of the week
      // against this season's weekly, season-long rows (EiBi's windowed or one-day rows,
      // "0112;3112", "2.Su", are no pattern to compare); and not a filing for part of the
      // season where the station now runs all of it. Else the days or dates change.
      const weekly = overlapping.flatMap((r) => {
        const days = seasonLong(r, thisSeason) ? weekdaySet(r.days) : null;
        return days ? [{ ...r, days }] : [];
      });
      const filed = { ...e, days: filedDays.get(e)! };
      const filedWeek = weekMask(
        entries.filter((x) => near(x.khz, e.khz)).map((x) => ({ ...x, days: filedDays.get(x)! })),
        EDGE_SLACK_MIN,
      );
      const daysKept = weekly.every((r) => insideWeek(r, filedWeek));
      const daysAdded =
        weekly.length > 0 && !sharedCodes.has(e.brc) && !insideWeek(filed, weekMask(weekly, EDGE_SLACK_MIN));
      const datesCut = !!(e.from || e.to) && overlapping.some((r) => seasonLong(r, thisSeason));
      return { ...e, change: !daysKept || daysAdded || datesCut ? "days-dates" : "same" };
    });
    // Not filed: a row with no filed minute on its frequency, from a site the station files
    // from (a site that files nothing, Taiwan's or a jammer's, says nothing either way). A
    // row that ends on its own date (a month window, an event) isn't expected next season;
    // one ending on the season's last day runs the season out, so it is.
    const filedLocs = [...new Set([...indices].map((i) => rows[i]!.loc))];
    const filesFrom = (site: string | undefined) => !!site && filedLocs.some((loc) => sameSite(loc, site));
    const eligible = new Set(
      (listedBySlug.get(slug) ?? [])
        .filter((b) => filesFrom(b.site))
        .map((b) => rowKey({ ...b, drm: groupName(b.station).drm })),
    );
    const notFiled = now.filter(
      (r: StationRow) =>
        seasonLong({ to: r.to }, thisSeason) && eligible.has(rowKey(r)) && !touches(r, maskOn(entries, r.khz)),
    );
    byStation.set(slug, {
      planSeason,
      switchMs,
      entries: planned,
      notFiled,
      changes: planned.filter((e) => e.change !== "same").length + notFiled.length,
    });
  }

  const unmatched = merged(rows.flatMap((_, i) => (taken.has(i) ? [] : [i])));
  return { planSeason, switchMs, byStation, unmatched };
}

/** The listening page's share: slugs with a plan and how many slots differ. No sites, no rows. */
export function hintsOf(plans: NextSeasonPlans): NextSeasonHints {
  const changes: Record<string, number> = {};
  for (const [slug, plan] of plans.byStation) changes[slug] = plan.changes;
  return { planSeason: plans.planSeason, switchMs: plans.switchMs, changes };
}
