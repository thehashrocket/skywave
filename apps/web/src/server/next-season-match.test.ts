import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEibi, seasonStartMs, type ListedBroadcast } from "@/lib/eibi";
import { sitesFromJson, type SiteTable } from "@/lib/eibi-sites";
import { parseHfcc, type HfccData, type HfccRow } from "@/lib/hfcc";
import { hintsOf, matchNextSeason, timesOverlap } from "./next-season-match";
import snapshot from "./eibi-snapshot.json";

const SWITCH = seasonStartMs("a27");
const END = seasonStartMs("b27");
const hhmm = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(2));

/** A filed row for the whole of A27 from site `loc` under code `brc`. */
const h = (khz: number, times: string, loc: string, brc: string, over: Partial<HfccRow> = {}): HfccRow => {
  const [start, end] = times.split("-").map(hhmm) as [number, number];
  return {
    khz,
    start,
    end,
    days: "1234567",
    fromMs: SWITCH,
    toMs: END - 86_400_000,
    loc,
    lang: "Eng",
    brc,
    drm: false,
    ...over,
  };
};
/** A B26 EiBi row of `station` from site key `site`. */
const e = (station: string, khz: number, times: string, site?: string): ListedBroadcast => {
  const [start, end] = times.split("-").map(hhmm) as [number, number];
  return { khz, start, end, days: "", station, lang: "E", target: "Eu", country: "X", ...(site && { site }) };
};

// HFCC's sites and EiBi's: AAA and X-a are one place 7 km apart, BBB and X-b another; FAR is elsewhere.
const hfccOf = (rows: HfccRow[]): HfccData => ({
  season: "a27",
  rows,
  sites: new Map([
    ["AAA", { name: "Alpha Site", lat: 50, lon: 10 }],
    ["BBB", { name: "Beta Site", lat: 40, lon: 20 }],
    ["FAR", { name: "Far Site", lat: 0, lon: 0 }],
  ]),
  broadcasters: new Map([
    ["ONE", "Radio One Corp"],
    ["SHR", "Shared Relay"],
  ]),
  languages: new Map([["Eng", "English"]]),
});
const eibiSites: SiteTable = new Map([
  ["X-a", { country: "X", coords: [[50.05, 10.05]] }],
  ["X-b", { country: "X", coords: [[40, 20]] }],
]);
const match = (listed: ListedBroadcast[], rows: HfccRow[]) =>
  matchNextSeason({ planSeason: "a27", switchMs: SWITCH, listed, hfcc: hfccOf(rows), eibiSites });

describe("matchNextSeason (#130)", () => {
  // Value: protects=#130 "learn the code": a filed row on a station's frequency, from its site (coordinates within 25 km), at an overlapping time teaches the station its HFCC code, and then all that code's rows are its plan, compared with what it airs now by the minutes they cover: same (edges within 15 minutes agree), times change, new time, new frequency, and this season's slots with nothing filed; fails_when=a station misses its plan, a 5-minute filing step reads as a change, or a change is called the same; why_new=#130 owner: learn the code; seam=hand-built tables; no_claim=HFCC's accuracy
  it("learns a station's code and compares its plan with this season", () => {
    const listed = [
      e("Radio One", 6000, "0600-0700", "X-a"),
      e("Radio One", 7000, "0759-0901", "X-a"),
      e("Radio One", 8000, "1000-1100", "X-a"),
      e("Radio One", 5000, "1200-1300", "X-a"),
      // A site HFCC has no filing from: says nothing either way.
      e("Radio One", 4000, "1200-1300", "X-z"),
    ];
    const plans = match(listed, [
      h(6000, "0600-0700", "AAA", "ONE"),
      h(7000, "0800-0900", "AAA", "ONE"),
      h(8000, "1000-1200", "AAA", "ONE"),
      h(9000, "0600-0700", "AAA", "ONE"),
      h(6000, "1800-1900", "AAA", "ONE"),
    ]);
    const plan = plans.byStation.get("radio-one")!;
    expect(plan.entries.map((x) => [x.khz, x.start, x.change])).toEqual([
      [6000, 360, "same"],
      [6000, 1080, "new-time"],
      [7000, 480, "same"],
      [8000, 600, "retimed"],
      [9000, 360, "new-frequency"],
    ]);
    expect(plan.entries.find((x) => x.khz === 8000)?.was).toEqual([{ start: 600, end: 660 }]);
    expect(plan.entries[0]).toMatchObject({
      sites: ["Alpha Site"],
      lang: "English",
      broadcaster: "Radio One Corp",
      days: "",
    });
    expect(plan.notFiled.map((r) => r.khz)).toEqual([5000]);
    expect(plan.changes).toBe(4);
    expect(plans.unmatched).toEqual([]);
    expect(hintsOf(plans)).toEqual({ planSeason: "a27", switchMs: SWITCH, changes: { "radio-one": 4 } });
  });

  // Value: protects=#130 nothing is learned from a coincidence: the same frequency and site at other hours (a site rents a frequency out by the hour), a site over 25 km away, or one stray match against a station with many slots; such stations get no plan (never "not filed" guesses) and the rows go to the unmatched list; fails_when=a station is handed another broadcaster's schedule; why_new=#130 eng review: over-matching; seam=hand-built tables; no_claim=sites neither table places
  it("learns nothing from a coincidence", () => {
    const busy = Array.from({ length: 10 }, (_, i) => e("Busy Radio", 9000 + i * 10, "0000-0100", "X-b"));
    const plans = match(
      [e("Night Radio", 7100, "0000-0100", "X-b"), e("Away Radio", 7200, "0600-0700", "X-a"), ...busy],
      [
        h(7100, "1200-1300", "BBB", "DAY"),
        h(7200, "0600-0700", "FAR", "AWY"),
        h(9000, "0000-0100", "BBB", "CO"),
        h(15000, "0000-0100", "BBB", "CO"),
      ],
    );
    expect(plans.byStation.size).toBe(0);
    expect(plans.unmatched.map((x) => x.khz)).toEqual([7100, 7200, 9000, 15000]);
    expect(plans.unmatched[0]?.broadcaster).toBe("DAY");
  });

  // Value: protects=#130 a code several stations learn (USAGM's for VOA and Radio Martí, a relay's) gives each only the rows that are its own evidence, and a relay's block holding a station's slot counts as the same; the code's other rows are unmatched, not dumped on either; fails_when=VOA's plan shows Radio Martí's frequencies, or a relay block reads as a change; why_new=#130 eng review: shared codes; seam=hand-built tables; no_claim=which station a shared code's new frequency belongs to
  it("splits a shared code by evidence", () => {
    const plans = match(
      [e("Alpha", 6100, "0100-0130", "X-a"), e("Beta", 6200, "0200-0300", "X-b")],
      [h(6100, "0000-0300", "AAA", "SHR"), h(6200, "0200-0300", "BBB", "SHR"), h(9999, "0000-0100", "AAA", "SHR")],
    );
    expect(plans.byStation.get("alpha")!.entries.map((x) => [x.khz, x.change])).toEqual([[6100, "same"]]);
    expect(plans.byStation.get("beta")!.entries.map((x) => [x.khz, x.change])).toEqual([[6200, "same"]]);
    expect(plans.unmatched.map((x) => [x.khz, x.broadcaster])).toEqual([[9999, "Shared Relay"]]);
  });

  // Value: protects=#130 a code one station learned but that mostly files elsewhere (other services EiBi lists under other names, a transmitter operator) gives the station only rows on its frequencies, so it isn't shown a dozen "new frequencies" that aren't its own; one-off filings (a holiday special) are left out everywhere; fails_when=IRIB's whole schedule lands on one IRIB station's page, or a two-day special shows as next season; why_new=#130 calibration (B26 against B26); seam=hand-built tables; no_claim=a station whose own code really does add many frequencies at once
  it("keeps a wider code's other frequencies off a station", () => {
    const plans = match(
      [e("Gamma", 6300, "0600-0700", "X-a")],
      [
        h(6300, "0600-0700", "AAA", "BIG"),
        h(6300, "1200-1300", "AAA", "BIG"),
        h(11000, "0600-0700", "AAA", "BIG"),
        h(12000, "0600-0700", "AAA", "BIG"),
        h(13000, "0600-0700", "AAA", "BIG"),
        h(14000, "0600-0700", "AAA", "BIG"),
        h(6300, "2000-2100", "AAA", "BIG", { fromMs: SWITCH + 86_400_000 * 270, toMs: SWITCH + 86_400_000 * 272 }),
      ],
    );
    expect(plans.byStation.get("gamma")!.entries.map((x) => [x.khz, x.change])).toEqual([
      [6300, "same"],
      [6300, "new-time"],
    ]);
    expect(plans.unmatched.map((x) => x.khz)).toEqual([11000, 12000, 13000, 14000]);
  });

  // Value: protects=#130 review: a slot with the same times but other weekdays, or filed for only part of the season where the station runs all of it, is tagged "days or dates change", never "same" (so the page can't say the plans match); a slot both split the same way by weekday (EiBi Sa-Th and Fr, HFCC the same in its Sunday-first digits) stays "same"; fails_when=fewer days or a month's filing hides behind "same", or EiBi's and HFCC's day numbering disagree; why_new=#130 review finding (days and dates ignored); seam=hand-built tables; no_claim=EiBi day patterns that aren't weekly ("2.Su", "15Sep")
  it("tags a change of days or dates", () => {
    const daily = e("Radio One", 6000, "0600-0700", "X-a");
    const split = [
      { ...e("Radio One", 7000, "1900-2000", "X-a"), days: "Sa-Th" },
      { ...e("Radio One", 7000, "1900-2030", "X-a"), days: "Fr" },
    ];
    const plans = match(
      [daily, e("Radio One", 8000, "0600-0700", "X-a"), ...split],
      [
        // HFCC's days count from Sunday: "246" is Monday, Wednesday, Friday.
        h(6000, "0600-0700", "AAA", "ONE", { days: "246" }),
        h(8000, "0600-0700", "AAA", "ONE", { toMs: SWITCH + 40 * 86_400_000 }),
        h(7000, "1900-2000", "AAA", "ONE", { days: "123457" }),
        h(7000, "1900-2030", "AAA", "ONE", { days: "6" }),
      ],
    );
    const entries = plans.byStation.get("radio-one")!.entries;
    expect(entries.map((x) => [x.khz, x.days, x.to ?? "", x.change])).toEqual([
      [6000, "Mon, Wed, Fri", "", "days-dates"],
      [7000, "Mon, Tue, Wed, Thu, Sat, Sun", "", "same"],
      [7000, "Fri", "", "same"],
      [8000, "", "0705", "days-dates"],
    ]);
  });

  // Value: protects=#130 final review (Codex): a station learns a code only from a filing on a weekday it airs that slot, so a broadcaster leasing the same frequency, site and hours on other days isn't shown as the station's plans; a slot past midnight shares the next day (Saturday 2300–0100 meets a Sunday 0000–0100 filing); a slot whose end date is the season's last day, or on a day pattern EiBi gives no weekdays for ("2.Su"), still teaches; fails_when=a weekend station's page lists a weekday leaseholder's filings as its own, a night slot never matches its own code, or a season-long dated slot stops teaching; why_new=evidence checked only frequency, site and hours; seam=hand-built tables; no_claim=filings for part of next season (their dates can't be compared with this season's)
  it("learns nothing from the same hours on other days", () => {
    const plans = match(
      [
        { ...e("Weekend Radio", 7300, "0600-0700", "X-b"), days: "Sa,Su" },
        { ...e("Night Owl", 7400, "2300-0100", "X-b"), days: "Sa" },
        { ...e("Season Radio", 7500, "0600-0700", "X-b"), from: "2810", to: "2703" },
        { ...e("Monthly Radio", 7600, "0600-0700", "X-b"), days: "2.Su" },
      ],
      [
        // HFCC's days count from Sunday: "23456" is Monday to Friday, "1" Sunday.
        h(7300, "0600-0700", "BBB", "WKD", { days: "23456" }),
        h(7400, "0000-0100", "BBB", "OWL", { days: "1" }),
        h(7500, "0600-0700", "BBB", "SEA"),
        h(7600, "0600-0700", "BBB", "MON", { days: "1" }),
      ],
    );
    expect([...plans.byStation.keys()].sort()).toEqual(["monthly-radio", "night-owl", "season-radio"]);
    expect(plans.unmatched.map((x) => [x.khz, x.broadcaster])).toEqual([[7300, "WKD"]]);
  });

  // Value: protects=#130 final review: a slot EiBi dates to the season's own first week and last day ("2810;2703" in B26) runs the season out, so it is listed when nothing is filed for it, its weekdays are compared, and a filing for part of next season against it reads as a change of dates; a real window ("0112;3112") still isn't expected next season; fails_when=a dropped season-long slot goes unlisted, or its change of days or dates reads "same"; why_new=the three checks took any end date as a window; seam=hand-built tables; no_claim=none
  it("counts a slot dated to the season's ends as the whole season", () => {
    const season = { from: "2810", to: "2703" };
    const plans = match(
      [
        { ...e("Radio One", 6000, "0600-0700", "X-a"), ...season },
        { ...e("Radio One", 7000, "0600-0700", "X-a"), ...season },
        { ...e("Radio One", 8000, "0600-0700", "X-a"), ...season },
        { ...e("Radio One", 5000, "0600-0700", "X-a"), ...season },
        { ...e("Radio One", 4000, "0600-0700", "X-a"), from: "0112", to: "3112" },
      ],
      [
        h(6000, "0600-0700", "AAA", "ONE"),
        h(7000, "0600-0700", "AAA", "ONE", { days: "246" }),
        h(8000, "0600-0700", "AAA", "ONE", { toMs: SWITCH + 40 * 86_400_000 }),
      ],
    );
    const plan = plans.byStation.get("radio-one")!;
    expect(plan.entries.map((x) => [x.khz, x.change])).toEqual([
      [6000, "same"],
      [7000, "days-dates"],
      [8000, "days-dates"],
    ]);
    expect(plan.notFiled.map((r) => r.khz)).toEqual([5000]);
  });

  // Value: protects=#130 final review (Codex): HFCC's end date is the last day on the air, so a filing of exactly 28 days (1 to 28 of a month) is the season's, not a one-off; 27 days is still a one-off; fails_when=a month-long filing vanishes from station plans and the unmatched list; why_new=the one-off cut compared the dates' gap, a day short; seam=hand-built tables; no_claim=none
  it("counts a filing's last day when telling a one-off", () => {
    const from = SWITCH + 100 * 86_400_000;
    const plans = match(
      [],
      [
        h(7600, "0600-0700", "FAR", "ONE", { fromMs: from, toMs: from + 27 * 86_400_000 }),
        h(7700, "0600-0700", "FAR", "ONE", { fromMs: from, toMs: from + 26 * 86_400_000 }),
      ],
    );
    expect(plans.unmatched.map((x) => x.khz)).toEqual([7600]);
  });

  // Value: protects=#130 a catalog station (WWV), whose page is /signals and has no plans section, never gets a plan or a readout hint; its filings stay in the unmatched list; fails_when=the catalog skip goes and the readout links WWV to a /stations page that redirects away from the plans; why_new=every other case uses EiBi-only stations; seam=none; no_claim=which names count as catalog (signal-stations.ts)
  it("gives a catalog station no plan", () => {
    const plans = match(
      [e("WWV", 10000, "0000-2400", "X-a"), e("WWV", 15000, "0000-2400", "X-a")],
      [h(10000, "0000-2400", "AAA", "NIS"), h(15000, "0000-2400", "AAA", "NIS")],
    );
    expect(plans.byStation.size).toBe(0);
    expect(hintsOf(plans).changes).toEqual({});
    expect(plans.unmatched.map((x) => x.khz)).toEqual([10000, 15000]);
  });

  // Value: protects=#130 review (Codex blocker): filings are keyed by HFCC's code, not its name, which isn't unique (LeSea has four codes): a code two stations share never makes another code with the same name "shared", so that code's longer filing still reads as a change, and identical slots from two codes stay two; fails_when=matching keys by broadcaster name again and a real change hides behind a namesake's relay rule; why_new=#130 adversarial review; seam=hand-built tables; no_claim=which code HFCC files a station under
  it("keys filings by HFCC code, not by a name codes share", () => {
    const rows = [
      // SHR: Alpha and Beta both learn it (shared).
      h(6100, "0100-0130", "AAA", "SHR"),
      h(6200, "0200-0300", "BBB", "SHR"),
      // ONE: only Gamma learns it; its 0600-0900 filing outruns Gamma's 0600-0700 now.
      h(7100, "0600-0900", "AAA", "ONE"),
      // Two more codes of that name filing one slot no station learned: two filings, not one.
      h(9900, "1200-1300", "FAR", "TWO"),
      h(9900, "1200-1300", "FAR", "SIX"),
    ];
    const plans = matchNextSeason({
      planSeason: "a27",
      switchMs: SWITCH,
      listed: [
        e("Alpha", 6100, "0100-0130", "X-a"),
        e("Beta", 6200, "0200-0300", "X-b"),
        e("Gamma", 7100, "0600-0700", "X-a"),
      ],
      hfcc: {
        ...hfccOf(rows),
        broadcasters: new Map(["SHR", "ONE", "TWO", "SIX"].map((code) => [code, "Same Name Inc."])),
      },
      eibiSites,
    });
    expect(plans.byStation.get("gamma")!.entries.map((x) => [x.khz, x.brc, x.change])).toEqual([
      [7100, "ONE", "retimed"],
    ]);
    expect(plans.byStation.get("alpha")!.entries.map((x) => [x.khz, x.brc])).toEqual([[6100, "SHR"]]);
    expect(plans.unmatched.map((x) => [x.khz, x.brc, x.broadcaster])).toEqual([
      [9900, "TWO", "Same Name Inc."],
      [9900, "SIX", "Same Name Inc."],
    ]);
  });

  // Value: protects=#130 UTC windows across midnight overlap correctly (2130–0700 against 0600–0700, and against 2300–2400), which the evidence and the comparisons rely on; fails_when=a night slot never matches or always does; why_new=#130; seam=none; no_claim=none
  it("compares windows across midnight", () => {
    expect(timesOverlap({ start: 1290, end: 420 }, { start: 360, end: 420 })).toBe(true);
    expect(timesOverlap({ start: 1290, end: 420 }, { start: 1380, end: 1440 })).toBe(true);
    expect(timesOverlap({ start: 1290, end: 420 }, { start: 600, end: 700 })).toBe(false);
    expect(timesOverlap({ start: 0, end: 1440 }, { start: 600, end: 700 })).toBe(true);
  });

  // Value: protects=#130 the rule holds on real data: HFCC's B26 file tied to EiBi's B26 schedule (the same season, so nearly everything should read "same"), with USAGM's shared code split between VOA, Radio Martí and Radio Farda by evidence and NHK learning its own; fails_when=a change to the matching rule makes real stations show invented changes or swaps services; why_new=#130 eng review: calibrate before shipping; seam=real HFCC slice and an EiBi slice on the same frequencies, both B26 as of 2026-11-28; no_claim=next season's accuracy
  it("reads a season against itself as mostly unchanged", () => {
    const read = (name: string, encoding: BufferEncoding) =>
      readFileSync(new URL(`../lib/fixtures/hfcc/${name}`, import.meta.url)).toString(encoding);
    const hfcc = parseHfcc(
      {
        schedule: read("B26all00.TXT", "latin1"),
        sites: read("site.txt", "latin1"),
        broadcasters: read("broadcas.txt", "latin1"),
        languages: read("language.txt", "utf8"),
      },
      "b26",
    );
    const listed = parseEibi(read("eibi-b26-slice.csv", "utf8"), "b26");
    const plans = matchNextSeason({
      planSeason: "b26",
      switchMs: seasonStartMs("b26"),
      listed,
      hfcc,
      eibiSites: sitesFromJson(snapshot.sites),
    });
    const all = [...plans.byStation.values()];
    const entries = all.flatMap((p) => p.entries);
    expect(entries.filter((x) => x.change === "same").length / entries.length).toBeGreaterThan(0.8);
    expect(all.reduce((n, p) => n + p.notFiled.length, 0)).toBeLessThan(30);
    const usagm = "United States Agency for Global Media (USAGM)";
    for (const slug of ["voice-of-america", "radio-marti", "radio-farda"]) {
      const plan = plans.byStation.get(slug)!;
      expect(plan.entries.every((x) => x.broadcaster === usagm)).toBe(true);
      expect(plan.entries.filter((x) => x.change === "same").length / plan.entries.length).toBeGreaterThan(0.9);
    }
    const marti = new Set(plans.byStation.get("radio-marti")!.entries.map((x) => x.khz));
    expect(plans.byStation.get("voice-of-america")!.entries.some((x) => marti.has(x.khz))).toBe(false);
    expect(plans.byStation.get("nhk-radio-japan")!.entries.every((x) => x.broadcaster === "Nippon Hoso Kyokai")).toBe(
      true,
    );
  });
});
