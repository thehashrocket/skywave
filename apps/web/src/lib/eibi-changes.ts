import type { Broadcast } from "./eibi";
import { groupStations, hhmm, seasonName } from "./station-pages";

/**
 * What changed between two refreshes of EiBi's schedule (#127). EiBi has no
 * change feed, so the server keeps the copy it last recorded and compares each
 * live refresh with it: broadcasts added, dropped, or moved to another
 * frequency, time or language, by station. Pure; server/eibi-changes.ts
 * stores the copy and the changes.
 */

/**
 * One slot of a station: everything EiBi lists for it on one frequency at one
 * start time. `end`, `days`, `lang`, `target` and `mode` hold every distinct
 * value of the slot's rows, sorted and joined by "|" (ends as numbers), so two
 * rows at the same start (Mo-Fr and Sa-Su, say) are one slot whatever order
 * the file lists them in. Dates ("from-to", DDMM) are part of `days`; `mode`
 * is "AM" or "DRM" (EiBi's DIGITAL listings).
 */
export type SlotTuple = [khz: number, start: number, end: string, days: string, lang: string, target: string, mode: string];

/** A station's slots in a copy, sorted by frequency, then start. `n` is the page's name. */
export type StationCopy = { n: string; s: SlotTuple[] };

/**
 * The stored copy's format. Bump it whenever toCopy, or the slugs and names
 * it takes from lib/station-pages.ts, would build a different copy from the
 * same file: a copy of another version is replaced, never compared, so a
 * deploy can't publish changes EiBi never made (#127 ship review).
 */
export const COPY_VERSION = 2;

/** The schedule as the server stores it to compare with: by station slug, slugs sorted. */
export type ScheduleCopy = { v: typeof COPY_VERSION; season: string; stations: Record<string, StationCopy> };

export type Slot = { khz: number; start: number; end: string; days: string; lang: string; target: string; mode: string };

/** A slot field that changed in place. */
export type FieldChange = { field: "end" | "days" | "lang" | "target" | "mode"; from: string; to: string };

/** One change to a station that is in both copies. */
export type SlotChange =
  | { kind: "added"; slot: Slot }
  | { kind: "removed"; slot: Slot }
  | { kind: "edited"; khz: number; start: number; fields: FieldChange[] }
  /** The same time on another frequency. */
  | { kind: "moved"; fromKhz: number; toKhz: number; start: number; end: string }
  /** The same frequency at another time. */
  | { kind: "retimed"; khz: number; from: { start: number; end: string }; to: { start: number; end: string } };

/** What happened to a station, without its name (the stored detail). */
export type StationChangeDetail =
  | { kind: "new"; slots: number; freqs: number[] }
  | { kind: "dropped"; slots: number; freqs: number[] }
  | { kind: "changed"; changes: SlotChange[] };

export type StationChange = StationChangeDetail & { slug: string; name: string };

/** A new season's file: almost every row differs, so it's counted, not listed. */
export type SeasonSwitch = {
  from: string;
  to: string;
  stationsBefore: number;
  stationsAfter: number;
  stationsNew: number;
  stationsDropped: number;
};

export type ScheduleDiff = { season: SeasonSwitch; stations: [] } | { season: null; stations: StationChange[] };

const join = (values: Iterable<string>) => [...new Set(values)].sort().join("|");

/** A row's days with its date window, if any: "Mo-Fr 0101-3103". */
const daysOf = (r: { days: string; from?: string; to?: string }) =>
  r.from !== undefined || r.to !== undefined ? `${r.days} ${r.from ?? ""}-${r.to ?? ""}`.trim() : r.days;

/** The copy to store and compare: stations as the station pages group them (same slugs, DIGITAL folded in). */
export function toCopy(broadcasts: readonly Broadcast[], season: string): ScheduleCopy {
  const groups = groupStations(broadcasts);
  const stations: Record<string, StationCopy> = {};
  for (const slug of [...groups.keys()].sort()) {
    const g = groups.get(slug)!;
    const slots = new Map<
      string,
      { khz: number; start: number; end: Set<number>; days: Set<string>; lang: Set<string>; target: Set<string>; mode: Set<string> }
    >();
    for (const r of g.rows) {
      const key = `${r.khz}|${r.start}`;
      let s = slots.get(key);
      if (!s)
        slots.set(
          key,
          (s = { khz: r.khz, start: r.start, end: new Set(), days: new Set(), lang: new Set(), target: new Set(), mode: new Set() }),
        );
      s.end.add(r.end);
      s.days.add(daysOf(r));
      s.lang.add(r.lang);
      s.mode.add(r.drm ? "DRM" : "AM");
      for (const t of r.targets) s.target.add(t);
    }
    stations[slug] = {
      n: g.name,
      s: [...slots.values()]
        .sort((a, b) => a.khz - b.khz || a.start - b.start)
        .map((s) => [
          s.khz,
          s.start,
          // Ends in time order: "420|1000", never the text order "1000|420".
          [...s.end].sort((a, b) => a - b).join("|"),
          join(s.days),
          join(s.lang),
          join(s.target),
          join(s.mode),
        ]),
    };
  }
  return { v: COPY_VERSION, season, stations };
}

const isTuple = (t: unknown): t is SlotTuple =>
  Array.isArray(t) &&
  t.length === 7 &&
  typeof t[0] === "number" &&
  typeof t[1] === "number" &&
  t.slice(2).every((x) => typeof x === "string");

/** A stored copy, or null when it isn't one this version can compare with. */
export function parseCopy(json: unknown): ScheduleCopy | null {
  if (!json || typeof json !== "object") return null;
  const c = json as Partial<ScheduleCopy>;
  if (c.v !== COPY_VERSION || typeof c.season !== "string" || !c.stations || typeof c.stations !== "object") return null;
  for (const s of Object.values(c.stations))
    if (!s || typeof s.n !== "string" || !Array.isArray(s.s) || !s.s.every(isTuple)) return null;
  return c as ScheduleCopy;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === "string";
const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const isSlot = (s: unknown): s is Slot =>
  rec(s) && num(s.khz) && num(s.start) && str(s.end) && str(s.days) && str(s.lang) && str(s.target) && str(s.mode);
const isWindow = (w: unknown) => rec(w) && num(w.start) && str(w.end);
const isField = (f: unknown): f is FieldChange =>
  rec(f) && (SLOT_FIELDS as readonly unknown[]).includes(f.field) && str(f.from) && str(f.to);

function isSlotChange(c: unknown): c is SlotChange {
  if (!rec(c)) return false;
  switch (c.kind) {
    case "added":
    case "removed":
      return isSlot(c.slot);
    case "edited":
      return num(c.khz) && num(c.start) && Array.isArray(c.fields) && c.fields.length > 0 && c.fields.every(isField);
    case "moved":
      return num(c.fromKhz) && num(c.toKhz) && num(c.start) && str(c.end);
    case "retimed":
      return num(c.khz) && isWindow(c.from) && isWindow(c.to);
    default:
      return false;
  }
}

/**
 * A stored station change this version can show, or null. Rows come from a
 * database other builds share (previews, a rolled-back deploy), so one this
 * build doesn't know is skipped rather than breaking the page (#127 ship review).
 */
export function parseStationDetail(json: unknown): StationChangeDetail | null {
  if (!rec(json)) return null;
  if (json.kind === "new" || json.kind === "dropped")
    return num(json.slots) && Array.isArray(json.freqs) && json.freqs.every(num)
      ? { kind: json.kind, slots: json.slots, freqs: json.freqs }
      : null;
  if (json.kind === "changed")
    return Array.isArray(json.changes) && json.changes.length > 0 && json.changes.every(isSlotChange)
      ? { kind: "changed", changes: json.changes }
      : null;
  return null;
}

/** A stored season switch this version can show, or null (parseStationDetail). */
export function parseSeasonSwitch(json: unknown): SeasonSwitch | null {
  if (!rec(json)) return null;
  const { from, to, stationsBefore, stationsAfter, stationsNew, stationsDropped } = json;
  return str(from) && str(to) && num(stationsBefore) && num(stationsAfter) && num(stationsNew) && num(stationsDropped)
    ? { from, to, stationsBefore, stationsAfter, stationsNew, stationsDropped }
    : null;
}

const slotOf = ([khz, start, end, days, lang, target, mode]: SlotTuple): Slot => ({ khz, start, end, days, lang, target, mode });

/** What a slot can change in place, keeping its frequency and start. */
const SLOT_FIELDS = ["end", "days", "lang", "target", "mode"] as const;

type Leftovers = { removed: Slot[]; added: Slot[] };

/**
 * Pairs what was dropped with what was added: `bucket` says which may pair,
 * nearest `distance` first. Returns the pairs and what's left of each list.
 */
function pair(
  { removed, added }: Leftovers,
  bucket: (s: Slot) => string,
  distance: (a: Slot, b: Slot) => number,
): { pairs: [Slot, Slot][] } & Leftovers {
  const pairs: [Slot, Slot][] = [];
  const unpaired: Slot[] = [];
  let open = added;
  for (const r of removed) {
    const candidates = open.filter((a) => bucket(a) === bucket(r));
    if (!candidates.length) {
      unpaired.push(r);
      continue;
    }
    const best = candidates.reduce((x, y) => (distance(r, y) < distance(r, x) ? y : x));
    pairs.push([r, best]);
    open = open.filter((a) => a !== best);
  }
  return { pairs, removed: unpaired, added: open };
}

/** Where a change sits in the station's list: the frequency and start it is at now. */
function placeOf(c: SlotChange): { khz: number; start: number } {
  switch (c.kind) {
    case "added":
    case "removed":
      return c.slot;
    case "moved":
      return { khz: c.toKhz, start: c.start };
    case "retimed":
      return { khz: c.khz, start: c.to.start };
    case "edited":
      return c;
  }
}

/** A station in both copies: what changed in its slots, by frequency, then start. */
function slotChanges(prev: StationCopy, next: StationCopy): SlotChange[] {
  const key = (s: Slot) => `${s.khz}|${s.start}`;
  const before = new Map(prev.s.map(slotOf).map((s) => [key(s), s]));
  const after = new Map(next.s.map(slotOf).map((s) => [key(s), s]));
  const changes: SlotChange[] = [];
  for (const [k, s] of after) {
    const old = before.get(k);
    if (!old) continue;
    const fields = SLOT_FIELDS.filter((f) => old[f] !== s[f]).map((field) => ({ field, from: old[field], to: s[field] }));
    if (fields.length) changes.push({ kind: "edited", khz: s.khz, start: s.start, fields });
  }
  const unmatched: Leftovers = {
    removed: [...before].filter(([k]) => !after.has(k)).map(([, s]) => s),
    added: [...after].filter(([k]) => !before.has(k)).map(([, s]) => s),
  };
  // Same window, another frequency: moved.
  const moves = pair(unmatched, (s) => `${s.start}|${s.end}`, (x, y) => Math.abs(x.khz - y.khz));
  for (const [r, a] of moves.pairs) changes.push({ kind: "moved", fromKhz: r.khz, toKhz: a.khz, start: a.start, end: a.end });
  // Same frequency, another time: retimed.
  const retimes = pair(moves, (s) => String(s.khz), (x, y) => Math.abs(x.start - y.start));
  for (const [r, a] of retimes.pairs)
    changes.push({ kind: "retimed", khz: a.khz, from: { start: r.start, end: r.end }, to: { start: a.start, end: a.end } });
  for (const slot of retimes.added) changes.push({ kind: "added", slot });
  for (const slot of retimes.removed) changes.push({ kind: "removed", slot });
  return changes.sort((a, b) => placeOf(a).khz - placeOf(b).khz || placeOf(a).start - placeOf(b).start);
}

const freqsOf = (s: StationCopy) => [...new Set(s.s.map(([khz]) => khz))].sort((a, b) => a - b);

/**
 * What changed from `prev` to `next`, by station slug. A new season is one
 * SeasonSwitch with counts, not thousands of changes. A station only in
 * `next` is "new", one only in `prev` "dropped"; within a station, a slot is
 * matched by frequency and start time, and what's left over is paired: the
 * same window on another frequency is "moved", the same frequency at another
 * time "retimed".
 */
export function diffSchedules(prev: ScheduleCopy, next: ScheduleCopy): ScheduleDiff {
  const before = Object.keys(prev.stations);
  const after = Object.keys(next.stations);
  if (prev.season !== next.season) {
    const had = new Set(before);
    const has = new Set(after);
    return {
      season: {
        from: prev.season,
        to: next.season,
        stationsBefore: before.length,
        stationsAfter: after.length,
        stationsNew: after.filter((s) => !had.has(s)).length,
        stationsDropped: before.filter((s) => !has.has(s)).length,
      },
      stations: [],
    };
  }
  const stations: StationChange[] = [];
  for (const slug of new Set([...before, ...after])) {
    // Own keys only: a slug like "constructor" must not find Object.prototype's (#127 ship review).
    const p = Object.hasOwn(prev.stations, slug) ? prev.stations[slug] : undefined;
    const n = Object.hasOwn(next.stations, slug) ? next.stations[slug] : undefined;
    if (!p) stations.push({ slug, name: n!.n, kind: "new", slots: n!.s.length, freqs: freqsOf(n!) });
    else if (!n) stations.push({ slug, name: p.n, kind: "dropped", slots: p.s.length, freqs: freqsOf(p) });
    else {
      const changes = slotChanges(p, n);
      if (changes.length) stations.push({ slug, name: n.n, kind: "changed", changes });
    }
  }
  return { season: null, stations: stations.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0)) };
}

/**
 * More than this share of the last copy's stations, or of its broadcasts
 * (slots), gone at once in the same season reads as a short or broken file
 * rather than EiBi's own edit (owner, #127): nothing is recorded, and the next
 * good file is compared with the last good copy. Broadcasts count too because
 * EiBi's file is sorted by frequency: a download cut short loses every
 * station's higher frequencies but few whole stations (ship QA, #127). The
 * same file still coming back HOLD_MS after it was first refused is taken as
 * real and recorded, so a real drop can't freeze the log until the next
 * season (owner, #127).
 */
export const MAX_DROPPED_SHARE = 0.2;
export const HOLD_MS = 48 * 60 * 60_000;

/** Whether `diff` drops too many of `prev`'s stations or broadcasts to be believed (MAX_DROPPED_SHARE). */
export function looksTruncated(prev: ScheduleCopy, diff: ScheduleDiff): boolean {
  if (diff.season) return false;
  const stations = Object.values(prev.stations);
  const slots = stations.reduce((n, s) => n + s.s.length, 0);
  let droppedStations = 0;
  let droppedSlots = 0;
  for (const s of diff.stations) {
    if (s.kind === "dropped") {
      droppedStations++;
      droppedSlots += s.slots;
    } else if (s.kind === "changed") droppedSlots += s.changes.filter((c) => c.kind === "removed").length;
  }
  return (
    (stations.length > 0 && droppedStations / stations.length > MAX_DROPPED_SHARE) ||
    (slots > 0 && droppedSlots / slots > MAX_DROPPED_SHARE)
  );
}

/** A stored end, which may be several ("420|480"): "0700/0800". */
const ends = (end: string) =>
  end
    .split("|")
    .map((e) => hhmm(Number(e)))
    .join("/");
const span = (start: number, end: string) => `${hhmm(start)}–${ends(end)} UTC`;
/** A stored set of values for reading: "a/b", or `empty` when there are none. */
const values = (v: string, empty: string) =>
  v
    .split("|")
    .map((x) => x || empty)
    .join("/");
const frequencies = (n: number) => `${n} frequenc${n === 1 ? "y" : "ies"}`;

const FIELD_TEXT: Record<FieldChange["field"], (c: FieldChange) => string> = {
  end: (c) => `ends ${ends(c.from)} → ${ends(c.to)}`,
  days: (c) => `days ${values(c.from, "daily")} → ${values(c.to, "daily")}`,
  lang: (c) => `language ${values(c.from, "none")} → ${values(c.to, "none")}`,
  target: (c) => `target ${values(c.from, "none")} → ${values(c.to, "none")}`,
  mode: (c) => `${values(c.from, "none")} → ${values(c.to, "none")}`,
};

/** One change to a station's slots, for its page and the change list. */
export function slotChangeText(c: SlotChange): string {
  switch (c.kind) {
    case "added":
      return `Added ${c.slot.khz} kHz, ${span(c.slot.start, c.slot.end)}`;
    case "removed":
      return `Dropped ${c.slot.khz} kHz, ${span(c.slot.start, c.slot.end)}`;
    case "moved":
      return `Moved from ${c.fromKhz} to ${c.toKhz} kHz, ${span(c.start, c.end)}`;
    case "retimed":
      return `${c.khz} kHz moved from ${span(c.from.start, c.from.end)} to ${span(c.to.start, c.to.end)}`;
    case "edited":
      return `${c.khz} kHz at ${hhmm(c.start)} UTC: ${c.fields.map((f) => FIELD_TEXT[f.field](f)).join("; ")}`;
  }
}

/** Every line a station's change reads as. */
export function stationChangeLines(c: StationChangeDetail): string[] {
  if (c.kind === "new") return [`New in the schedule, on ${frequencies(c.freqs.length)}`];
  if (c.kind === "dropped") return [`No longer in the schedule (was on ${frequencies(c.freqs.length)})`];
  return c.changes.map(slotChangeText);
}

/** "EiBi's winter 2026–27 schedule replaced its summer 2026 one: 1,204 stations, 31 new, 20 no longer listed." */
export function seasonSwitchText(s: SeasonSwitch): string {
  return `EiBi's ${seasonName(s.to)} schedule replaced its ${seasonName(s.from)} one: ${s.stationsAfter.toLocaleString("en-US")} stations, ${s.stationsNew} new, ${s.stationsDropped} no longer listed.`;
}

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The UTC day a change was seen: "3 Dec 2026". */
export function changeDate(ms: number): string {
  return DATE.format(new Date(ms));
}

/** When a refresh was seen, to the minute: "3 Dec 2026, 14:05 UTC" (two refreshes can share a day). */
export function changeTime(ms: number): string {
  return `${changeDate(ms)}, ${new Date(ms).toISOString().slice(11, 16)} UTC`;
}

const LOGGED_STATIONS = 10;

/** One line for the server log: "new season a26 → b26: ..." or "2 new, 1 dropped, 3 changed: BBC (1 moved, 2 added); ...". */
export function describeDiff(diff: ScheduleDiff): string {
  if (diff.season) {
    const s = diff.season;
    return `new season ${s.from} → ${s.to}: ${s.stationsAfter} stations (was ${s.stationsBefore}), ${s.stationsNew} new, ${s.stationsDropped} dropped`;
  }
  if (!diff.stations.length) return "";
  const count = (k: StationChange["kind"]) => diff.stations.filter((s) => s.kind === k).length;
  const totals = (["new", "dropped", "changed"] as const).map((k) => `${count(k)} ${k}`).join(", ");
  const each = diff.stations.slice(0, LOGGED_STATIONS).map((s) => {
    if (s.kind !== "changed") return `${s.name} ${s.kind}`;
    const kinds = new Map<string, number>();
    for (const c of s.changes) kinds.set(c.kind, (kinds.get(c.kind) ?? 0) + 1);
    return `${s.name} (${[...kinds].map(([k, n]) => `${n} ${k}`).join(", ")})`;
  });
  const more = diff.stations.length > LOGGED_STATIONS ? `; and ${diff.stations.length - LOGGED_STATIONS} more` : "";
  return `${totals}: ${each.join("; ")}${more}`;
}
