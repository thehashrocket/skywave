// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addListen,
  durationText,
  HISTORY_KEY,
  HISTORY_MAX,
  historyStation,
  historyStationText,
  readHistory,
  roundSeconds,
  setSeconds,
  writeHistory,
  type HistoryEntry,
} from "./listen-history";

const entry = (over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id: "a",
  at: Date.UTC(2026, 11, 12, 8, 0),
  host: "kiwi.example.org",
  port: 8073,
  name: "Tremolat KiwiSDR",
  location: "Tremolat, France",
  freqKhz: 9_535,
  mode: "am",
  station: { name: "Radio Japan" },
  country: { code: "J", name: "Japan" },
  seconds: 30,
  ...over,
});

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("readHistory", () => {
  // Value: protects=bad or foreign localStorage content never breaks the page; fails_when=readHistory throws or keeps a malformed entry; why_new=new key (#258); seam=readHistory with stubbed storage; no_claim=storage quotas
  it("keeps good entries, drops malformed ones and never throws", () => {
    const good = entry();
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify([
        good,
        { ...good, id: "b", mode: "fm" },
        { ...good, id: "c", freqKhz: "9535" },
        { ...good, id: "d", port: 80.5 },
        null,
        "junk",
        { ...good, id: "e", station: { name: 4 }, country: { code: "J" }, seconds: -5, name: "" },
        good,
      ]),
    );
    const list = readHistory()!;
    expect(list.map((e) => e.id)).toEqual(["a", "e"]);
    expect(list[1]).toMatchObject({ station: null, country: null, seconds: 0 });
    expect(list[1]).not.toHaveProperty("name");

    localStorage.setItem(HISTORY_KEY, "{not json");
    expect(readHistory()).toEqual([]);
    localStorage.setItem(HISTORY_KEY, JSON.stringify({ a: 1 }));
    expect(readHistory()).toEqual([]);
  });

  // Value: protects=blocked storage reads as "can't keep", not as an empty history, and writes report failure; fails_when=a throwing getItem/setItem escapes or reads as []; why_new=new key; seam=Storage.prototype stubbed to throw; no_claim=which browsers block
  it("returns null and false where storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(readHistory()).toBeNull();
    expect(writeHistory([entry()])).toBe(false);
  });
});

describe("addListen", () => {
  // Value: protects=the oldest entries drop at HISTORY_MAX; fails_when=the list grows past the cap or drops the newest; why_new=new cap; seam=addListen; no_claim=storage size in bytes
  it("puts the new listen first and drops the oldest past the cap", () => {
    let list: HistoryEntry[] = [];
    for (let i = 0; i < HISTORY_MAX + 3; i++) list = addListen(list, entry({ id: `l${i}`, at: i }));
    expect(list).toHaveLength(HISTORY_MAX);
    expect(list[0]!.id).toBe(`l${HISTORY_MAX + 2}`);
    expect(list.at(-1)!.id).toBe("l3");
  });

  // Value: protects=a listen's length updates in place and a cleared list stays cleared; fails_when=setSeconds re-adds a cleared listen or rounding drifts; why_new=new; seam=setSeconds, roundSeconds; no_claim=none
  it("updates a listen's length, rounded and capped, and leaves a missing one alone", () => {
    const list = [entry()];
    expect(setSeconds(list, "a", roundSeconds(94_000))[0]!.seconds).toBe(90);
    expect(setSeconds(list, "gone", 90)).toBe(list);
    expect(roundSeconds(3 * 24 * 3600_000)).toBe(24 * 3600);
    expect(durationText(30)).toBe("1 min");
    expect(durationText(20)).toBe("under a minute");
    expect(durationText(4_800)).toBe("1 h 20 min");
  });
});

describe("historyStation", () => {
  const names = { countryNames: { G: "United Kingdom", J: "Japan", CYP: "Cyprus" } };
  const rows = [
    { station: "Radio Japan", country: "J", source: "eibi", site: "yam" },
    { station: "BBC", country: "G", siteCountry: "CYP", source: "eibi", site: "lim" },
  ];
  const sites = { yam: { name: "Yamata" } };

  // Value: protects=a held pick on a shared frequency is logged as that station, marked picked, with its country and transmitter country; fails_when=the first listed row wins over the pick or the relay country is lost; why_new=#258 with #264's held station; seam=historyStation; no_claim=what was really on the air
  it("names the held station on a shared frequency, else the first listed", () => {
    const held = historyStation(rows, { station: "BBC" }, names, sites);
    expect(held).toEqual({ station: { name: "BBC", held: true }, country: { code: "G", name: "United Kingdom" }, siteCountry: "Cyprus" });
    expect(historyStationText(held)).toBe("You picked: BBC (United Kingdom) · from Cyprus");

    const listed = historyStation(rows, null, names, sites);
    expect(listed).toEqual({ station: { name: "Radio Japan" }, country: { code: "J", name: "Japan" }, siteName: "Yamata" });
    expect(historyStationText(listed)).toBe("Scheduled: Radio Japan (Japan) · from Yamata");

    // A held station that isn't listed there falls back to the first listed, unmarked.
    expect(historyStation(rows, { station: "VOA" }, names, sites).station).toEqual({ name: "Radio Japan" });
    expect(historyStation([{ station: "WWV", slug: "wwv", source: "catalog" }], { slug: "wwv" }, names, sites)).toEqual({
      station: { name: "WWV", slug: "wwv", held: true },
      country: null,
    });
    expect(historyStation([], null, names, sites)).toEqual({ station: null, country: null });
  });

  // Value: protects=history copy never claims a station was heard or on the air (hard rule: schedules are hints); fails_when=the station text says heard or on the air; why_new=new copy; seam=historyStationText; no_claim=the list's other lines
  it("never says heard or on the air", () => {
    for (const held of [true, false]) {
      const text = historyStationText({ station: { name: "BBC", ...(held && { held: true as const }) }, country: null })!;
      expect(text).not.toMatch(/heard|on the air|on air/i);
    }
    expect(historyStationText({ station: null, country: null })).toBeNull();
  });
});
