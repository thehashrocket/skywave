import { describe, expect, it } from "vitest";
import type { Broadcast } from "./eibi";
import {
  describeDiff,
  diffSchedules,
  looksTruncated,
  parseCopy,
  seasonSwitchText,
  stationChangeLines,
  toCopy,
  type ScheduleDiff,
} from "./eibi-changes";

const b = (station: string, over: Partial<Broadcast> = {}): Broadcast => ({
  khz: 9410,
  start: 360,
  end: 420,
  days: "",
  station,
  lang: "E",
  target: "Eu",
  ...over,
});

const diff = (prev: Broadcast[], next: Broadcast[], seasons: [string, string] = ["b26", "b26"]) =>
  diffSchedules(toCopy(prev, seasons[0]), toCopy(next, seasons[1]));

/** The one station's slot changes in a diff. */
const changesOf = (d: ScheduleDiff) => {
  expect(d.stations).toHaveLength(1);
  const s = d.stations[0]!;
  if (s.kind !== "changed") throw new Error(`expected changed, got ${s.kind}`);
  return s.changes;
};

describe("diffSchedules (#127)", () => {
  // Value: protects=#127 acceptance (moved frequency): the same window on another frequency is one "moved" line, not a dropped and an added broadcast; fails_when=the pairing pass is dropped or pairs across windows; why_new=#127 diff; seam=none; no_claim=what EiBi meant by the edit
  it("reports a frequency move as moved", () => {
    const changes = changesOf(diff([b("BBC"), b("BBC", { khz: 5875 })], [b("BBC", { khz: 9420 }), b("BBC", { khz: 5875 })]));
    expect(changes).toEqual([{ kind: "moved", fromKhz: 9410, toKhz: 9420, start: 360, end: "420" }]);
    expect(stationChangeLines({ kind: "changed", changes })).toEqual(["Moved from 9410 to 9420 kHz, 0600–0700 UTC"]);
  });

  // Value: protects=#127 a move pairs with the nearest new frequency, and a slot with the same start but another end is not a move; fails_when=pairing picks the first candidate or ignores the end; why_new=#127 owner: pair moves on same start and end; seam=none; no_claim=none
  it("pairs a move with the nearest frequency, and only in the same window", () => {
    const near = changesOf(diff([b("BBC")], [b("BBC", { khz: 15400 }), b("BBC", { khz: 9415 })]));
    expect(near.map((c) => c.kind).sort()).toEqual(["added", "moved"]);
    expect(near.find((c) => c.kind === "moved")).toMatchObject({ toKhz: 9415 });
    const other = changesOf(diff([b("BBC")], [b("BBC", { khz: 9420, end: 480 })]));
    expect(other.map((c) => c.kind).sort()).toEqual(["added", "removed"]);
  });

  // Value: protects=#127 acceptance (new station): a station only in the new file is "new" with its frequencies; fails_when=a new station is reported as slot additions or missed; why_new=#127 diff; seam=none; no_claim=none
  it("reports a new station", () => {
    const d = diff([b("BBC")], [b("BBC"), b("Radio Y", { khz: 6000 }), b("Radio Y", { khz: 7000 })]);
    expect(d.stations).toEqual([{ slug: "radio-y", name: "Radio Y", kind: "new", slots: 2, freqs: [6000, 7000] }]);
  });

  // Value: protects=#127 acceptance (dropped station): a station gone from the new file is "dropped", under its last name, with what it had; fails_when=a dropped station is missed or listed slot by slot; why_new=#127 diff (and later closures view); seam=none; no_claim=whether it is off the air
  it("reports a dropped station", () => {
    const d = diff([b("BBC"), b("Radio Y", { khz: 6000 })], [b("BBC")]);
    expect(d.stations).toEqual([{ slug: "radio-y", name: "Radio Y", kind: "dropped", slots: 1, freqs: [6000] }]);
    expect(stationChangeLines(d.stations[0]!)).toEqual(["No longer in the schedule (was on 1 frequency)"]);
  });

  // Value: protects=#127 acceptance (time change): the same frequency at another time is one "retimed" line; a new end at the same start is an edit in place; fails_when=a time change shows as drop plus add, or an end change as a move; why_new=#127 diff; seam=none; no_claim=none
  it("reports a time change", () => {
    const retimed = changesOf(diff([b("BBC")], [b("BBC", { start: 390, end: 450 })]));
    expect(retimed).toEqual([{ kind: "retimed", khz: 9410, from: { start: 360, end: "420" }, to: { start: 390, end: "450" } }]);
    expect(stationChangeLines({ kind: "changed", changes: retimed })).toEqual([
      "9410 kHz moved from 0600–0700 UTC to 0630–0730 UTC",
    ]);
    const ends = changesOf(diff([b("BBC")], [b("BBC", { end: 450 })]));
    expect(ends).toEqual([{ kind: "edited", khz: 9410, start: 360, fields: [{ field: "end", from: "420", to: "450" }] }]);
  });

  // Value: protects=#127 acceptance (season switch): a new season's file is one count, not thousands of changes; fails_when=a season switch lists every station; why_new=#127 issue: report it as "new season"; seam=none; no_claim=none
  it("reports a season switch as one new season", () => {
    const d = diff([b("BBC"), b("Radio Y")], [b("BBC", { khz: 6195 }), b("Radio Z")], ["a26", "b26"]);
    expect(d).toEqual({
      season: { from: "a26", to: "b26", stationsBefore: 2, stationsAfter: 2, stationsNew: 1, stationsDropped: 1 },
      stations: [],
    });
    expect(seasonSwitchText(d.season!)).toBe(
      "EiBi's winter 2026–27 schedule replaced its summer 2026 one: 2 stations, 1 new, 1 no longer listed.",
    );
    expect(describeDiff(d)).toBe("new season a26 → b26: 2 stations (was 2), 1 new, 1 dropped");
  });

  // Value: protects=#127 a language, days or target change is reported in place with what it was and is; fails_when=an edit is missed or reads as a new broadcast; why_new=#127 issue: moved to another language; seam=none; no_claim=none
  it("reports language, days and target changes in place", () => {
    const changes = changesOf(diff([b("BBC")], [b("BBC", { lang: "F", days: "Mo-Fr", target: "Af" })]));
    expect(stationChangeLines({ kind: "changed", changes })).toEqual([
      "9410 kHz at 0600 UTC: days daily → Mo-Fr; language E → F; target Eu → Af",
    ]);
  });

  // Value: protects=#127 rows sharing station, frequency and start (two day sets, several targets, a DIGITAL listing) are one slot whatever order EiBi lists them in, so a reshuffled file changes nothing; fails_when=row order or DRM/"#" spellings produce false changes; why_new=#127 duplicate-row case; seam=none; no_claim=none
  it("finds nothing in a reordered file, and folds name variants", () => {
    const rows = [b("BBC", { days: "Mo-Fr" }), b("BBC", { days: "Sa,Su", target: "Af" }), b("BBC DIGITAL", { khz: 3955 }), b("#BBC", { khz: 6195 })];
    expect(diff(rows, [...rows].reverse())).toEqual({ season: null, stations: [] });
    expect(describeDiff(diff(rows, rows))).toBe("");
  });

  // Value: protects=#127 the words a station page and /stations/changes show for an added or dropped slot, a slot with several ends, and a date-window edit; fails_when=added/removed text swaps, several ends read as one, or a changed date window (from/to) is missed; why_new=other tests cover moved, retimed and edited text only, never a slot's added/removed lines, "|" ends or from/to; seam=none; no_claim=how EiBi writes dates in its file
  it("words added and dropped slots, several ends and date-window edits", () => {
    const later = b("BBC", { khz: 15400, start: 900, end: 960 });
    expect(stationChangeLines({ kind: "changed", changes: changesOf(diff([b("BBC")], [b("BBC"), later])) })).toEqual([
      "Added 15400 kHz, 1500–1600 UTC",
    ]);
    expect(stationChangeLines({ kind: "changed", changes: changesOf(diff([b("BBC"), later], [b("BBC")])) })).toEqual([
      "Dropped 15400 kHz, 1500–1600 UTC",
    ]);
    const weekdays = b("BBC", { days: "Mo-Fr" });
    const ends = changesOf(diff([weekdays, b("BBC", { days: "Sa", end: 480 })], [weekdays, b("BBC", { days: "Sa", end: 450 })]));
    expect(stationChangeLines({ kind: "changed", changes: ends })).toEqual(["9410 kHz at 0600 UTC: ends 0700/0800 → 0700/0730"]);
    const dates = changesOf(diff([b("BBC", { from: "0101", to: "3103" })], [b("BBC", { from: "0101", to: "3003" })]));
    expect(stationChangeLines({ kind: "changed", changes: dates })).toEqual(["9410 kHz at 0600 UTC: days 0101-3103 → 0101-3003"]);
  });

  // Value: protects=#127 the log line counts each kind and names the stations; fails_when=the summary drops a station or miscounts; why_new=#127 one line per refresh like signals.priyom; seam=none; no_claim=none
  it("summarises a refresh in one line", () => {
    const d = diff([b("BBC"), b("Radio Y")], [b("BBC", { khz: 9420 }), b("Radio Z")]);
    expect(describeDiff(d)).toBe("1 new, 1 dropped, 1 changed: BBC (1 moved); Radio Y dropped; Radio Z new");
  });

  // Value: protects=#127 a big refresh's log line names the first ten stations (by slug) and counts the rest, so one line stays one line; fails_when=the LOGGED_STATIONS cut or its "and N more" count is dropped or off by one; why_new=the summary test has three stations only; seam=none; no_claim=what the log store does with long lines
  it("names ten stations in the log line and counts the rest", () => {
    const eleven = "ABCDEFGHIJK".split("").map((c, i) => b(`Radio ${c}`, { khz: 6000 + i }));
    const line = describeDiff(diff([], eleven));
    expect(line.startsWith("11 new, 0 dropped, 0 changed: Radio A new; ")).toBe(true);
    expect(line.endsWith("; Radio J new; and 1 more")).toBe(true);
    expect(line).not.toContain("Radio K");
  });

  // Value: protects=#127 a station's changes read in the order of its schedule now: by the frequency and start each change is at after it (a move's new frequency, a retime's new start), whatever kind it is; fails_when=the final sort is dropped (changes come out grouped by kind) or sorts on where a change came from; why_new=every other diff test yields one or two changes, never an order across kinds; seam=none; no_claim=none
  it("orders a station's changes by where each one is now", () => {
    const prev = [b("BBC"), b("BBC", { khz: 15000, start: 120, end: 180 })];
    const next = [
      b("BBC", { start: 900, end: 960 }),
      b("BBC", { start: 600, end: 660 }),
      b("BBC", { khz: 6000, start: 120, end: 180 }),
      b("BBC", { khz: 5000, start: 60, end: 120 }),
    ];
    expect(stationChangeLines({ kind: "changed", changes: changesOf(diff(prev, next)) })).toEqual([
      "Added 5000 kHz, 0100–0200 UTC",
      "Moved from 15000 to 6000 kHz, 0200–0300 UTC",
      "9410 kHz moved from 0600–0700 UTC to 1000–1100 UTC",
      "Added 9410 kHz, 1500–1600 UTC",
    ]);
  });

  // Value: protects=#127 ship review: a slot's several end times read in time order ("0700/1640"), not text order ("1640/0700"); fails_when=ends are joined with a string sort again; why_new=#127 red-team finding; seam=none; no_claim=none
  it("lists a slot's end times in time order", () => {
    const changes = changesOf(diff([b("BBC")], [b("BBC", { end: 1000 }), b("BBC", { days: "Sa" })]));
    expect(stationChangeLines({ kind: "changed", changes })).toEqual([
      "9410 kHz at 0600 UTC: ends 0700 → 0700/1640; days daily → daily/Sa",
    ]);
  });

  // Value: protects=#127 ship review: a broadcast switching between analog and DRM on the same frequency and time is a change, read as "AM → DRM"; fails_when=the mode is dropped from the slot and the switch goes unlogged; why_new=#127 red-team finding; seam=none; no_claim=none
  it("reports a switch between analog and DRM", () => {
    const changes = changesOf(diff([b("BBC")], [b("BBC DIGITAL")]));
    expect(stationChangeLines({ kind: "changed", changes })).toEqual(["9410 kHz at 0600 UTC: AM → DRM"]);
  });

  // Value: protects=#127 ship review: a station whose slug matches a built-in object property ("constructor") is a plain new or dropped station, never a crash that stops the log for the season; fails_when=stations are looked up without Object.hasOwn; why_new=#127 adversarial finding; seam=none; no_claim=other prototype names (slugs are [a-z0-9-] only)
  it("handles a station slugged like a built-in property", () => {
    expect(diff([b("BBC")], [b("BBC"), b("Constructor")]).stations).toMatchObject([{ slug: "constructor", kind: "new" }]);
    expect(diff([b("BBC"), b("Constructor")], [b("BBC")]).stations).toMatchObject([{ slug: "constructor", kind: "dropped" }]);
  });
});

describe("looksTruncated (#127)", () => {
  // Value: protects=#127 owner: over 20% of stations gone in one same-season refresh reads as a short file; at most 20%, or a season switch, doesn't; fails_when=the threshold is off or a season switch is refused; why_new=#127 owner: short-file guard; seam=none; no_claim=the 48 h hold (server test)
  it("flags a refresh that drops more than a fifth of the stations", () => {
    const five = ["A", "B", "C", "D", "E"].map((s) => b(`Radio ${s}`));
    const prev = toCopy(five, "b26");
    const one = diffSchedules(prev, toCopy(five.slice(1), "b26"));
    const two = diffSchedules(prev, toCopy(five.slice(2), "b26"));
    expect(looksTruncated(prev, one)).toBe(false);
    expect(looksTruncated(prev, two)).toBe(true);
    expect(looksTruncated(prev, diffSchedules(prev, toCopy(five.slice(4), "a27")))).toBe(false);
  });

  // Value: protects=#127 ship QA: a download cut short by lines, which EiBi's frequency-sorted file turns into every station losing its higher frequencies but few whole stations, reads as short; a station losing one of five broadcasts doesn't; fails_when=the guard counts only whole stations again (QA reproduced 25 of 533 stations dropped, 175 cut, on the real file); why_new=ship QA ISSUE-001; seam=none; no_claim=the real file (QA probe 002 covers it)
  it("flags a refresh that drops more than a fifth of the broadcasts", () => {
    const freqs = [5000, 6000, 7000, 8000, 9000];
    const rows = ["Radio A", "Radio B"].flatMap((s) => freqs.map((khz) => b(s, { khz })));
    const prev = toCopy(rows, "b26");
    const cut = rows.filter((r) => r.khz < 8000);
    expect(looksTruncated(prev, diffSchedules(prev, toCopy(cut, "b26")))).toBe(true);
    const oneGone = rows.filter((r) => !(r.station === "Radio A" && r.khz === 9000));
    expect(looksTruncated(prev, diffSchedules(prev, toCopy(oneGone, "b26")))).toBe(false);
  });
});

describe("parseCopy (#127)", () => {
  // Value: protects=#127 a stored copy this version can't read is refused (so it's replaced, never compared), and a good one comes back as is; fails_when=a malformed copy is diffed and logs nonsense; why_new=#127 versioned copy; seam=none; no_claim=none
  it("reads only a copy of this version", () => {
    const copy = toCopy([b("BBC")], "b26");
    expect(parseCopy(JSON.parse(JSON.stringify(copy)))).toEqual(copy);
    expect(parseCopy(null)).toBeNull();
    expect(parseCopy({ ...copy, v: 1 })).toBeNull();
    expect(parseCopy({ ...copy, stations: { bbc: { n: "BBC", s: [[9410, "0600"]] } } })).toBeNull();
  });
});
