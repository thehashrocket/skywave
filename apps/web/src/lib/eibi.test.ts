import { describe, expect, it } from "vitest";
import snapshot from "@/server/eibi-snapshot.json";
import {
  type Broadcast,
  describe as describeBroadcast,
  forPage,
  languageChoices,
  languageNames,
  onAirAt,
  onDay,
  parseEibi,
  previewWindow,
  rankBroadcasts,
  scheduledBetween,
  scheduledOn,
  seasonFor,
  seasonLong,
  seasonStartMs,
  listedOn,
  shortLabel,
  speaks,
  stationLine,
} from "./eibi";

const HEADER = "kHz:75;Time(UTC):93;Days:59;ITU:49;Station:201;Lng:49;Target:62;Remarks:135;P:35;Start:60;Stop:60;";
const csv = (...rows: string[]) => [HEADER, ...rows].join("\r\n");
const at = (iso: string) => Date.parse(iso);
const day = (iso: string) => new Date(iso);
const b = (over: Partial<Broadcast>): Broadcast => ({
  khz: 9_580,
  start: 0,
  end: 1440,
  days: "",
  station: "Radio X",
  lang: "E",
  target: "Eu",
  ...over,
});

describe("EiBi schedule", () => {
  // Value: protects=each parsed row keeps its country (ITU column) and site key from Remarks (own country, "/ABC-x" relay, blank as the country, non-codes as none), and the page's copy keeps the broadcaster's ITU country and a relay's host country (only when it differs) while forPage still drops the site key; fails_when=a relay site is keyed to the station's country, the country is lost on the page's copy, a domestic row gets a site country, or a site key leaks unplaced; why_new=#72 sites; #263 reverses the #72 country strip; seam=forPage and parseEibi on fixture rows; no_claim=EiBi's own accuracy
  it("keeps each row's country for the page and its transmitter site for the server", () => {
    const parsed = parseEibi(
      csv(
        "9580;0000-2400;;KOR;KBS World Radio;E;NAm;k;1;;",
        "9600;0000-2400;;G;BBC;E;Eu;/RUS-s;1;;",
        "9610;0000-2400;;TWN;Sound of Hope;M;CHN;;1;;",
        "9620;0000-2400;;USA;Unknown note;E;NAm;[0923];1;;",
      ),
      "b26",
    );
    expect(parsed.map((p) => [p.country, p.site])).toEqual([
      ["KOR", "KOR-k"],
      ["G", "RUS-s"],
      ["TWN", "TWN"],
      ["USA", undefined],
    ]);
    expect(forPage(parsed[1]!)).toEqual({
      khz: 9600,
      start: 0,
      end: 1440,
      days: "",
      station: "BBC",
      lang: "E",
      target: "Eu",
      country: "G",
      siteCountry: "RUS",
    });
    // Its own country's site, or a blank or non-site remark: no site country.
    expect([parsed[0], parsed[2], parsed[3]].map((p) => forPage(p!))).not.toContainEqual(expect.objectContaining({ siteCountry: expect.anything() }));
    expect(forPage(parsed[0]!)).not.toHaveProperty("site");
  });

  // Value: protects=the season names EiBi publishes under switch on the last Sundays of March and October, and January to March belongs to the winter that began the year before; fails_when=the server fetches a file that doesn't exist (wrong letter or year) around a switch; why_new=station names; seam=none; no_claim=EiBi publishing on time
  it("names the season by EiBi's dates", () => {
    expect(seasonFor(at("2026-11-10T00:00:00Z"))).toBe("b26");
    expect(seasonFor(at("2027-02-01T00:00:00Z"))).toBe("b26");
    expect(seasonFor(at("2027-03-27T23:59:00Z"))).toBe("b26");
    expect(seasonFor(at("2027-03-28T00:00:00Z"))).toBe("a27");
    expect(seasonFor(at("2026-10-24T23:59:00Z"))).toBe("a26");
    expect(seasonFor(at("2026-10-25T00:00:00Z"))).toBe("b26");
  });

  // Value: protects=#130 the next-season preview opens exactly 28 days before each change (March and October, across New Year), closes at the change itself, and names the season coming with when it starts; fails_when=the preview shows (or HFCC is fetched) outside its four weeks, lingers after the change, or names the wrong season; why_new=#130 owner: four weeks; seam=none; no_claim=when HFCC publishes
  it("opens the next-season window four weeks before each change", () => {
    const a27 = at("2027-03-28T00:00:00Z");
    expect(seasonStartMs("a27")).toBe(a27);
    expect(seasonStartMs("b26")).toBe(at("2026-10-25T00:00:00Z"));
    expect(previewWindow(at("2026-11-28T12:00:00Z"))).toBeNull();
    expect(previewWindow(a27 - 28 * 86_400_000 - 1)).toBeNull();
    expect(previewWindow(a27 - 28 * 86_400_000)).toEqual({ season: "a27", switchMs: a27 });
    expect(previewWindow(a27 - 1)).toEqual({ season: "a27", switchMs: a27 });
    expect(previewWindow(a27)).toBeNull();
    expect(previewWindow(at("2026-10-01T00:00:00Z"))).toEqual({ season: "b26", switchMs: at("2026-10-25T00:00:00Z") });
    // A change early in the year, seen from December: none yet, it's months away.
    expect(previewWindow(at("2026-12-31T23:59:00Z"))).toBeNull();
  });

  // Value: protects=parsing keeps live broadcasts sorted by frequency and drops inactive (P 8), other-season (P 4/5), alternative and spurious entries, and keeps only real date limits (both dates on any row, a start alone only on P 6, and the "Ended" row off in the winter after it ended, an end with or without a "[last heard]" note after it, never the note alone); fails_when=a dead or summer-only entry names a station, or a last-heard note hides a live one; why_new=station names; seam=none; no_claim=EiBi's own accuracy
  it("keeps what's live this season", () => {
    const parsed = parseEibi(
      csv(
        "9580;1200-1300;;KOR;KBS World Radio;E;FE;k;4;;",
        "6070;0900-1300;;KRE;Voice of Korea;J;J;k;1;;[1026]",
        "6070;0700-1400;;D;SM Radio Dessau;D;Eu;r;6;2810;3012",
        "6070;0700-1400;;D;Ended;D;Eu;r;1;0103;3110",
        "2514;2235-2315;;CAN;VFF Iqaluit Radio;E;ENA;k;1;0107;2012[1121]",
        "7000;0000-2400;;X;Inactive;E;Eu;;8;;",
        "7000;0000-2400;;X;Summer only;E;Eu;;5;;",
        "7000;0000-2400;alt;X;Alternative;E;Eu;;1;;",
        "7000;0000-2400;spur;X;Spurious;E;Eu;;1;;",
        "not;a;row",
      ),
      "b26",
    );
    expect(parsed.map((p) => p.station)).toEqual([
      "VFF Iqaluit Radio",
      "Voice of Korea",
      "SM Radio Dessau",
      "Ended",
      "KBS World Radio",
    ]);
    // An end date with a last-heard note after it still ends the entry.
    expect(parsed[0]).toMatchObject({ to: "2012" });
    expect(parsed[1]).toEqual({
      khz: 6_070,
      start: 540,
      end: 780,
      days: "",
      station: "Voice of Korea",
      lang: "J",
      target: "J",
      country: "KRE",
      site: "KRE-k",
    });
    expect(parsed[2]).toMatchObject({ from: "2810", to: "3012" });
    expect(parsed[3]).toMatchObject({ from: "0103", to: "3110" });
    // Ended on 31 Oct, so off in the winter; dates carry no year, so the window comes round again in March.
    expect(onAirAt(parsed[3]!, at("2026-11-10T08:00:00Z"))).toBe(false);
    expect(onAirAt(parsed[3]!, at("2027-01-15T08:00:00Z"))).toBe(false);
    expect(onAirAt(parsed[3]!, at("2027-03-15T08:00:00Z"))).toBe(true);
    expect(parseEibi(csv("7000;0000-2400;;X;Summer only;E;Eu;;5;;"), "a26")).toHaveLength(1);
  });

  // Value: protects=a row with both a start and an end date keeps the window whatever its persistence (#149), unless the end is the season's last day (then the start is when it began), a window ending 28 Feb covers a leap year's 29th, a start date alone counts only on P 6, an end date alone and a P 6 row behave as before; fails_when=a Mar-Apr month row shows in November beside the Nov-Feb one, or a lasting entry's start date hides it for most of the season; why_new=#149; seam=none; no_claim=EiBi's windows being right
  it("keeps a month window on any row with both dates", () => {
    const row = (dates: string, persistence = 1) =>
      parseEibi(csv(`7000;0000-2400;;X;Row;E;Eu;;${persistence};${dates}`), "b26")[0]!;
    const novFeb = row("0111;2802");
    expect(onAirAt(novFeb, at("2026-12-15T12:00:00Z"))).toBe(true);
    expect(onAirAt(novFeb, at("2027-03-15T12:00:00Z"))).toBe(false);
    // A leap year's 29 Feb is still February's, not a day between windows.
    expect(onAirAt(novFeb, at("2028-02-29T12:00:00Z"))).toBe(true);
    expect(onAirAt(novFeb, at("2028-03-01T12:00:00Z"))).toBe(false);
    const marApr = row("0103;3004");
    expect(onAirAt(marApr, at("2026-11-25T12:00:00Z"))).toBe(false);
    expect(onAirAt(marApr, at("2027-03-15T12:00:00Z"))).toBe(true);
    // An end date alone, as before: on until it, off once it's past.
    const endOnly = row(";3004");
    expect(endOnly.from).toBeUndefined();
    expect(onAirAt(endOnly, at("2026-11-25T12:00:00Z"))).toBe(true);
    expect(onAirAt(endOnly, at("2027-05-15T12:00:00Z"))).toBe(false);
    // A start date alone on a lasting entry is when it began, not a window.
    const startOnly = row("0111;");
    expect(startOnly.from).toBeUndefined();
    expect(onAirAt(startOnly, at("2027-03-15T12:00:00Z"))).toBe(true);
    const p6 = row("2810;3012", 6);
    expect(p6).toMatchObject({ from: "2810", to: "3012" });
    expect(onAirAt(p6, at("2026-11-25T12:00:00Z"))).toBe(true);
    expect(onAirAt(p6, at("2027-01-05T12:00:00Z"))).toBe(false);
    // An end on the season's last day (B26 ends 27 Mar 2027, A26 24 Oct 2026) runs
    // the season out: the start date is when it began, not a window's start.
    const sinceJanuary = row("0101;2803");
    expect(sinceJanuary.from).toBeUndefined();
    expect(onAirAt(sinceJanuary, at("2026-11-10T12:00:00Z"))).toBe(true);
    const sinceOctober = parseEibi(csv("7000;0000-2400;;X;Row;E;Eu;;1;1510;2410"), "a26")[0]!;
    expect(sinceOctober.from).toBeUndefined();
    expect(onAirAt(sinceOctober, at("2026-06-15T12:00:00Z"))).toBe(true);
    // A month window ending on the 31st is still one.
    const march = row("0103;3103");
    expect(march).toMatchObject({ from: "0103", to: "3103" });
    expect(onAirAt(march, at("2026-11-25T12:00:00Z"))).toBe(false);
  });

  // Value: protects=on B26's real Pip rows (four month windows per frequency), only the Nov-Feb hours count on 2026-11-25, so The Pip is named on 3756 or 5448 kHz, never both; fails_when=the Mar-Apr rows count too and both frequencies name it 04:30-05:30 and 14:00-16:00 UTC; why_new=#149 acceptance; seam=rows copied from the bundled B26 snapshot; no_claim=the dial's day/night pick (signal-stations.ts)
  it("names The Pip on one frequency at a time in November", () => {
    const pip = parseEibi(
      csv(
        "3756;1400-0530;;RUS;The Pip (Kaplya) Rostov;-TS;EEu;rp;1;0111;2802[1125]",
        "3756;1600-0430;;RUS;The Pip (Kaplya) Rostov;-TS;EEu;rp;1;0103;3004[0324]",
        "3756;1630-0430;;RUS;The Pip (Kaplya) Rostov;-TS;EEu;rp;1;0109;3110[1019]",
        "3756;1730-0300;;RUS;The Pip (Kaplya) Rostov;-TS;EEu;rp;1;0105;3108[0626]",
        "5448;0300-1730;;RUS;The Pip (Kaplya) Rostov;-TS;EEu;rp;1;0105;3108",
        "5448;0430-1600;;RUS;The Pip (Kaplya) Rostov;-TS;EEu;rp;1;0103;3004[0321]",
        "5448;0430-1630;;RUS;The Pip (Kaplya) Rostov;-TS;EEu;rp;1;0109;3110",
        "5448;0530-1400;;RUS;The Pip (Kaplya) Rostov;-TS;EEu;rp;1;0111;2802[0118]",
      ),
      "b26",
    );
    const on = (khz: number, iso: string) => scheduledOn(pip, khz, at(iso)).length > 0;
    expect([on(3756, "2026-11-25T15:00:00Z"), on(5448, "2026-11-25T15:00:00Z")]).toEqual([true, false]);
    expect([on(3756, "2026-11-25T05:00:00Z"), on(5448, "2026-11-25T05:00:00Z")]).toEqual([true, false]);
    expect([on(3756, "2026-11-25T06:00:00Z"), on(5448, "2026-11-25T06:00:00Z")]).toEqual([false, true]);
  });

  // Value: protects=a page that isn't the schedule (moved file, error page, empty) throws instead of parsing to nothing, so the server keeps its good copy; fails_when=an HTML error page replaces the schedule and every name vanishes; why_new=station names; seam=none; no_claim=none
  it("throws on anything but the schedule", () => {
    expect(() => parseEibi("<html>moved</html>", "b26")).toThrow(/header/);
    expect(() => parseEibi(HEADER, "b26")).toThrow(/no broadcasts/);
  });

  // Value: protects=the bundled copy parses to a full season, so the fallback names stations; fails_when=a bad snapshot ships and the server's fallback throws or is empty; why_new=owner decision: a bundled snapshot fallback; seam=the committed snapshot file; no_claim=the snapshot is the current season
  it("parses the bundled copy", () => {
    expect(parseEibi(snapshot.csv, snapshot.season).length).toBeGreaterThan(5_000);
  });

  // Value: protects=every days form EiBi uses is read: daily, names, ranges that wrap, runs, digits, nth and last weekdays, single dates, and unknown forms count as on; fails_when=a weekday-only station is named every day, or a daily one never; why_new=station names; seam=none; no_claim=Ramadan or holiday schedules
  it("reads the days field", () => {
    const tue = day("2026-11-10T12:00:00Z");
    const wed = day("2026-11-11T12:00:00Z");
    const sat = day("2026-11-07T12:00:00Z");
    const sun = day("2026-11-08T12:00:00Z");
    expect(onDay("", wed)).toBe(true);
    expect(onDay("Tu,Th", tue)).toBe(true);
    expect(onDay("Tu,Th", wed)).toBe(false);
    expect(onDay("Mo-Fr", sat)).toBe(false);
    expect(onDay("Fr-Mo", sun)).toBe(true);
    expect(onDay("Fr-Mo", wed)).toBe(false);
    expect(onDay("SaSu", sat)).toBe(true);
    expect(onDay("SaSu", tue)).toBe(false);
    expect(onDay("1245", tue)).toBe(true);
    expect(onDay("1245", wed)).toBe(false);
    expect(onDay("1.Sa", sat)).toBe(true);
    expect(onDay("2.Sa", sat)).toBe(false);
    expect(onDay("Last7", day("2026-11-29T12:00:00Z"))).toBe(true);
    expect(onDay("Last7", sun)).toBe(false);
    expect(onDay("10Nov", tue)).toBe(true);
    expect(onDay("3Nov", tue)).toBe(false);
    expect(onDay("irr", tue)).toBe(true);
  });

  // Value: protects=a broadcast is on inside its hours and on its days, one over midnight counts from the day it began, and date limits (both ends, wrapping New Year, or an end alone) are kept; fails_when=a station shows outside its hours, the after-midnight part checks the wrong day, or an ended entry keeps showing; why_new=station names; seam=none; no_claim=none
  it("knows when a broadcast is on", () => {
    const evening = b({ start: 1170, end: 1230 }); // 1930-2030
    expect(onAirAt(evening, at("2026-11-10T19:30:00Z"))).toBe(true);
    expect(onAirAt(evening, at("2026-11-10T20:30:00Z"))).toBe(false);
    // 2330-0450 on Mondays: Tuesday 02:00 is Monday's broadcast, Monday 02:00 isn't.
    const overnight = b({ start: 1410, end: 290, days: "Mo" });
    expect(onAirAt(overnight, at("2026-11-10T02:00:00Z"))).toBe(true);
    expect(onAirAt(overnight, at("2026-11-09T02:00:00Z"))).toBe(false);
    expect(onAirAt(overnight, at("2026-11-09T23:45:00Z"))).toBe(true);
    const winterOnly = b({ from: "2810", to: "3012" });
    expect(onAirAt(winterOnly, at("2026-11-10T12:00:00Z"))).toBe(true);
    expect(onAirAt(winterOnly, at("2027-01-05T12:00:00Z"))).toBe(false);
    const overNewYear = b({ from: "1512", to: "1001" });
    expect(onAirAt(overNewYear, at("2027-01-05T12:00:00Z"))).toBe(true);
    expect(onAirAt(overNewYear, at("2026-11-10T12:00:00Z"))).toBe(false);
    expect(onAirAt(b({ to: "3110" }), at("2026-11-10T12:00:00Z"))).toBe(false);
    expect(onAirAt(b({ to: "3110" }), at("2026-10-20T12:00:00Z"))).toBe(true);
    expect(onAirAt(b({ to: "3004" }), at("2026-11-10T12:00:00Z"))).toBe(true);
  });

  // Value: protects=lookups find what's on within half a kHz, nearest first, one per station and language however many transmitter sites, and a range groups by frequency; fails_when=a neighbour 1 kHz off is named, the same station repeats, or a range misses its ends; why_new=station names; seam=none; no_claim=none
  it("finds what's on a frequency and in a range", () => {
    const schedule = [
      b({ khz: 9_579, station: "Neighbour" }),
      b({ khz: 9_580, station: "KBS World Radio" }),
      b({ khz: 9_580, station: "KBS World Radio" }),
      b({ khz: 9_580, station: "KBS World Radio", lang: "K" }),
      b({ khz: 9_580.4, station: "Off grid" }),
      b({ khz: 9_580, station: "Not now", start: 0, end: 60 }),
      b({ khz: 9_590, station: "Next" }),
    ];
    const noon = at("2026-11-10T12:00:00Z");
    expect(scheduledOn(schedule, 9_580.3, noon).map((x) => x.station)).toEqual([
      "Off grid",
      "KBS World Radio",
      "KBS World Radio",
    ]);
    expect(scheduledBetween(schedule, 9_579, 9_590, noon).map((c) => [c.khz, c.broadcasts.length])).toEqual([
      [9_579, 1],
      [9_580, 2],
      [9_580.4, 1],
      [9_590, 1],
    ]);
  });

  // Value: protects=on a shared frequency, the broadcast aimed at the region the audio comes from leads the readout line and the waterfall label, ties and the no-region case keep EiBi's order, and nearer listings still come first; fails_when=a North American listener on 5,935 kHz is told it's Xizang RTV, not WWCR; why_new=#115; seam=none; no_claim=the reception prompt (reception.test.ts) or which region the page passes; propagation: an aimed broadcast may still not be the one heard
  it("puts what's aimed at the audio's region first on a shared frequency", () => {
    const schedule = [
      b({ khz: 5_935, station: "Xizang RTV", lang: "M", target: "CHN" }),
      b({ khz: 5_935, station: "Other Asia", lang: "M", target: "As" }),
      b({ khz: 5_935, station: "WWCR 2", target: "NAm" }),
      b({ khz: 5_935.4, station: "Off grid", target: "Eu" }),
    ];
    const t = at("2026-11-24T05:56:00Z");
    const names = (region?: "na" | "as") => scheduledOn(schedule, 5_935.3, t, region).map((x) => x.station);
    expect(names("na")).toEqual(["Off grid", "WWCR 2", "Xizang RTV", "Other Asia"]);
    expect(names("as")).toEqual(["Off grid", "Xizang RTV", "Other Asia", "WWCR 2"]);
    expect(names()).toEqual(["Off grid", "Xizang RTV", "Other Asia", "WWCR 2"]);
    const channel = schedule.slice(0, 3);
    expect(stationLine(rankBroadcasts(channel, "na"))?.text).toBe("WWCR 2 · English +2 more");
    expect(shortLabel(rankBroadcasts(channel, "na"))).toBe("WWCR 2 +2");
    expect(rankBroadcasts(channel)).toEqual(channel);
  });

  // Value: protects=a station with several sites on one frequency counts as aimed at a region when any of its on-air rows is, keeping its place in EiBi's order, and with no region the first row is kept as before; fails_when=a station's site aimed elsewhere is listed first and hides its North American row, so another station leads; why_new=#115 review; seam=none; no_claim=none
  it("keeps a station's row aimed at the region when it has several sites", () => {
    const schedule = [
      b({ khz: 5_935, station: "Two sites", target: "As" }),
      b({ khz: 5_935, station: "Other", target: "NAm" }),
      b({ khz: 5_935, station: "Two sites", target: "NAm" }),
    ];
    const t = at("2026-11-24T05:56:00Z");
    const rows = (region?: "na") => scheduledOn(schedule, 5_935, t, region).map((x) => `${x.station}/${x.target}`);
    expect(rows("na")).toEqual(["Two sites/NAm", "Other/NAm"]);
    expect(rows()).toEqual(["Two sites/As", "Other/NAm"]);
    expect(scheduledBetween(schedule, 5_935, 5_935, t, "na")[0]!.broadcasts.map((x) => x.target)).toEqual(["NAm", "NAm"]);
  });

  // Value: protects=a season row standing in for Priyom's says so in words on both surfaces (owner, #148): "E11 (unconfirmed)" on the waterfall, "(season schedule, not confirmed)" on the readout line; fails_when=the mark is dropped or turned into a bare symbol nothing explains; why_new=owner's waterfall wording; seam=none; no_claim=how the canvas fits the longer label
  it("marks an unconfirmed row in words", () => {
    const e11 = b({ station: "E11", lang: "E", unconfirmed: true });
    // Value: protects=a station listed on two frequencies within MATCH_KHZ of the dial (XSV Tianjin Radio on 16,808 and 16,808.5 kHz) is named once, with no "+1 more" for itself, while a different station or language sharing the dial still counts; fails_when=stationLine or shortLabel counts listedOn's rows as they come; why_new=whole-repo review 2026-12-22 (56 such pairs in the bundled schedule); seam=none; no_claim=listedOn itself, which still returns both rows for the server's checks
    const tianjin = [b({ khz: 16_808, station: "XSV Tianjin Radio", lang: "-TY" }), b({ khz: 16_808.5, station: "XSV Tianjin Radio", lang: "-TY" })];
    expect(listedOn(tianjin, 16_808.25, Date.UTC(2026, 0, 1, 12))).toHaveLength(2);
    expect(stationLine(tianjin)?.text).not.toContain("more");
    expect(stationLine(tianjin)?.all.split("\n")).toHaveLength(1);
    expect(shortLabel(tianjin)).toBe("XSV Tianjin Radio");
    expect(stationLine([...tianjin, b({ khz: 16_808, station: "Other" })])?.text).toContain("+1 more");
    expect(shortLabel([e11])).toBe("E11 (unconfirmed)");
    expect(shortLabel([e11, b({ station: "BBC" })])).toBe("E11 (unconfirmed) +1");
    expect(stationLine([e11])!.text).toBe("E11 · English (season schedule, not confirmed)");
  });

  // Value: protects=a line names the first broadcast and its languages, counts the rest, lists all for the tooltip, and leaves out language codes it doesn't know; the waterfall's short label is the name and a count only; fails_when=a shared frequency hides that others share it, or a raw code like "M" shows; why_new=plan: "9,580 · Radio Australia · English"; seam=none; no_claim=none
  it("words a frequency's line", () => {
    expect(shortLabel([])).toBeNull();
    expect(shortLabel([b({ station: "Voice of Turkey" })])).toBe("Voice of Turkey");
    expect(shortLabel([b({ station: "Voice of Turkey" }), b({ station: "BBC" }), b({})])).toBe("Voice of Turkey +2");
    expect(languageNames("F,E")).toBe("French, English");
    expect(languageNames("-TS")).toBe("Time signal");
    expect(languageNames("ZZZ")).toBe("");
    expect(stationLine([])).toBeNull();
    expect(stationLine([b({ lang: "ZZZ" })])).toEqual({ text: "Radio X", all: "Radio X", station: "Radio X" });
    expect(stationLine([b({}), b({ station: "Radio Y", lang: "M" })])).toEqual({
      text: "Radio X · English +1 more",
      all: "Radio X · English\nRadio Y · Mandarin",
      station: "Radio X",
    });
  });

  // Value: protects=#263 the readout shows the broadcaster's country and, separately, the transmitter's country when it differs (the BBC from Cyprus, placed or not), a domestic broadcaster's country once, and no country for a row without one or a code with no name; fails_when=the site country is shown as the station's, a raw ITU code or "undefined" shows, or a row with no country gets one; why_new=new copy; seam=stationLine/describe; no_claim=that the station is on the air
  it("names the broadcaster's country and a relay site's", () => {
    const names = { countryNames: { G: "United Kingdom", CYP: "Cyprus", ROU: "Romania", J: "Japan" } };
    const bbc = b({ station: "BBC", country: "G", siteCountry: "CYP" });
    expect(stationLine([bbc], names)!.text).toBe("BBC (United Kingdom) · English · from Cyprus");
    // A domestic broadcaster: its country once.
    expect(describeBroadcast(b({ station: "Radio Romania", country: "ROU" }), names)).toBe("Radio Romania (Romania) · English");
    // A transmitter country with no name: the broadcaster's alone.
    expect(describeBroadcast(b({ station: "NHK World", country: "J", siteCountry: "XYZ" }), names)).toBe("NHK World (Japan) · English");
    // No country (a Priyom or catalog row), or a code with no name: none, never the code.
    expect(describeBroadcast(b({ station: "E11" }), names)).toBe("E11 · English");
    expect(describeBroadcast(b({ country: "KRE" }), names)).toBe("Radio X · English");
    // Every listing on the frequency, for the tooltip and "+1 more".
    expect(stationLine([bbc, b({ station: "Radio Y", lang: "M", country: "J" })], names)!.all).toBe(
      "BBC (United Kingdom) · English · from Cyprus\nRadio Y (Japan) · Mandarin",
    );
    // Without names (an older server), the line is as before.
    expect(describeBroadcast(bbc)).toBe("BBC · English");
  });

  // Value: protects=a broadcast matches a picked language if any of its codes is picked ("F,E" and " E" both count for English), one with no language only under Any, and a non-voice one follows the toggle with or without a language picked; fails_when=the whole field is compared, a blank language slips through a pick, or the toggle is ignored under Any; why_new=#110 Done-when, eng D7; seam=none; no_claim=none beyond protects
  it.each([
    ["F,E", ["E"], true, true],
    ["F, E", ["E"], true, true],
    ["F", ["E"], true, false],
    ["", [], true, true],
    ["", ["E"], true, false],
    ["-TS", ["E"], true, true],
    ["-TS", ["E"], false, false],
    ["-TS", [], false, false],
    ["-CW,-TY", [], true, true],
    ["E", [], false, true],
  ])("matches %j against %j (non-voice %s)", (lang, codes, nonVoice, match) => {
    expect(speaks(lang, { codes, nonVoice })).toBe(match);
  });

  // Value: protects=the picker offers the schedule's languages once per name (Hmong covers HM and HMQ), the common ones first in the issue's order and the rest A to Z, without programme names or non-voice codes, an unnamed code as itself, and a saved language the schedule lacks kept at the end as stale; fails_when=dead, duplicate or programme entries appear, the order breaks, or a saved pick disappears (eng D8); why_new=#110 eng D5, D8; seam=none; no_claim=README name accuracy
  it("lists the schedule's languages for the picker", () => {
    const rows = ["Z", "E", "HMQ", "S,F", "-TS", "Ros", "Tig", "M", "E"].map((lang) => b({ lang }));
    const choices = languageChoices(rows);
    expect(choices.map((c) => c.name)).toEqual(["English", "Spanish", "French", "Mandarin", "Hmong", "Tig", "Zulu"]);
    expect(choices.find((c) => c.name === "Hmong")!.codes).toEqual(["HM", "HMQ"]);
    expect(choices.some((c) => c.stale)).toBe(false);
    const saved = languageChoices(rows, ["E", "HM", "VN"]);
    expect(saved.at(-1)).toEqual({ name: "Vietnamese", codes: ["VN"], stale: true });
    expect(saved).toHaveLength(choices.length + 1);
  });

  // Value: protects=a language code that is also a key on Object's prototype ("constructor", from tampered storage or an odd EiBi code) names itself, never Object's function, so the picker's filter and the status line don't break; fails_when=the LANGUAGES lookup loses its own-key guard; why_new=/ship adversarial review (native #1, owner granted the fix-check); seam=none; no_claim=none beyond protects
  it("names prototype-key language codes as themselves", () => {
    const choices = languageChoices([b({ lang: "E,constructor" })], ["toString"]);
    expect(choices.map((c) => [c.name, typeof c.name, c.stale])).toEqual([
      ["English", "string", false],
      ["constructor", "string", false],
      ["toString", "string", true],
    ]);
    expect(languageNames("constructor,E")).toBe("English");
  });
});

describe("seasonLong (#130)", () => {
  // Value: protects=#130 final review: a row EiBi dates to its season's first week and last day runs the whole season (B26 began 25 Oct and ends 27 Mar), while a month window or a start weeks in doesn't; fails_when=a season-long row is taken for a window, or a December window for the season; why_new=the next-season checks took any date as a window; seam=none; no_claim=EiBi's slips (a wrong month)
  it("tells a season-long row from a window", () => {
    expect(seasonLong({}, "b26")).toBe(true);
    expect(seasonLong({ from: "2810", to: "2703" }, "b26")).toBe(true);
    expect(seasonLong({ to: "2603" }, "b26")).toBe(true);
    expect(seasonLong({ from: "0112", to: "3112" }, "b26")).toBe(false);
    expect(seasonLong({ from: "1511" }, "b26")).toBe(false);
    expect(seasonLong({ to: "3103" }, "b26")).toBe(false);
  });

  // Value: protects=#130 final review: a season's first week runs past a month's end (A27 begins Sun 28 Mar 2027, B27 Sun 31 Oct 2027), so "0104" in A27 and "0111" in B27 are first-week starts; fails_when=the B27 preview (Oct 2027) reads April-dated A27 rows as windows and calls a change of days "same"; why_new=the first check compared the day of the month only; seam=none; no_claim=none
  it("counts a first week that crosses into the next month", () => {
    expect(seasonLong({ from: "0104", to: "3010" }, "a27")).toBe(true);
    expect(seasonLong({ from: "0111" }, "b27")).toBe(true);
    expect(seasonLong({ from: "0711" }, "b27")).toBe(true);
    expect(seasonLong({ from: "1504" }, "a27")).toBe(false);
    expect(seasonLong({ from: "2703" }, "a27")).toBe(false);
  });
});

describe("onAirAt with bounds (#148)", () => {
  // Value: protects=a bounded row (a Priyom slot, a fallback row) is on only inside [validFromMs, validToMs); fails_when=the bounds are ignored, inclusive at the end, or applied to EiBi's own rows; why_new=bounds added for #148; seam=none; no_claim=none beyond protects
  it("is on only inside the bounds", () => {
    const b: Broadcast = { khz: 1, start: 0, end: 1440, days: "", station: "x", lang: "", target: "", validFromMs: 1_000, validToMs: 2_000 };
    expect([999, 1_000, 1_999, 2_000].map((ms) => onAirAt(b, ms))).toEqual([false, true, true, false]);
  });
});
