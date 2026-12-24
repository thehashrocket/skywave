import { describe, expect, it } from "vitest";
import snapshot from "../server/eibi-snapshot.json";
import { type Broadcast, forPage, parseEibi } from "./eibi";
import { onAirSchedule } from "./on-air";
import { signalKind } from "./signal-kind";

/** The page's merged schedule, with EiBi's rows standing in for Priyom's. */
const ROWS = onAirSchedule(parseEibi(snapshot.csv, snapshot.season).map(forPage), null);
const kindOf = (station: string, lang = "E", schedule: readonly Broadcast[] = ROWS) =>
  signalKind({ station, lang }, schedule);

const row = (station: string, khz: number, lang = "E"): Broadcast => ({
  khz,
  start: 0,
  end: 1440,
  days: "",
  station,
  lang,
  target: "",
});

describe("signalKind", () => {
  // Value: protects=stations whose frequency or name points the wrong way are sorted right: a broadcaster in a ham or aircraft band, ships and aircraft stations named "… Radio" (some at the top of medium wave), hams in a broadcast band, a numbers station named like a broadcaster, an experimental US call that looks like a ham's; fails_when=the kind goes by frequency, a "Radio" in the name reads as a broadcaster, or a catalog name (UVB-76) isn't known; why_new=Jason asked for a way to tell broadcasters from ham and utility signals (2026-12-23); seam=the bundled B26 snapshot; no_claim=every station in it
  it.each([
    ["BBC", "E", "broadcast"],
    ["Voice of Korea", "K", "broadcast"], // 3,560 kHz too, in the 80 m ham band
    ["WINB", "E", "broadcast"], // never in a broadcast band
    ["Presidential Pirate", "E", "broadcast"], // 9,025 kHz, among aircraft
    ["Radio DARC", "D", "broadcast"], // about ham radio, from a broadcast transmitter
    ["PBS Yunnan Minority Sce", "-MX", "broadcast"],
    ["Tokyo Radio", "E", "utility"],
    ["Las Palmas Radio", "S", "utility"], // 1,644 kHz, medium wave
    ["Hue Radio", "VN", "utility"],
    ["Shannon Volmet", "E", "utility"],
    ["SingaporeVolmet x20,x50", "E", "utility"],
    ["Riverhead HFDL (ID4)", "-HF", "utility"],
    ["VMC Charleville Met Fax", "", "utility"],
    ["WWV", "-TS", "utility"],
    ["UVB-76", "", "utility"],
    ["E06", "E", "utility"],
    ["Star-Star Bc.Station", "M", "utility"],
    ["WO2XPY HF Trading", "", "utility"],
    ["WA0RCR Gateway Newsltr.", "E", "ham"],
    ["OK0EU Beacon D", "-CW", "ham"],
    ["NZART Official Broadc.", "E", "ham"], // 3,900 kHz, in the 75 m broadcast band
  ])("%s (%s) is %s", (station, lang, kind) => {
    expect(kindOf(station, lang)).toBe(kind);
  });

  // Value: protects=nothing is claimed for what the schedule can't settle: jammers (one relays a real broadcaster in a broadcast band), rows EiBi can't name, and a new name with no other evidence; fails_when=a jammer or an unknown station gets a broadcaster's icon, or an unlisted name outside the bands is guessed from its frequency; why_new=same request, "don't claim it" half; seam=the bundled snapshot; no_claim=none beyond protects
  it("says nothing where the schedule doesn't", () => {
    for (const name of ["CNR1 Jammer/Firedrake", "Noise Jammer", "Unknown Station", "RFID devices"])
      expect(kindOf(name, "M"), name).toBeUndefined();
    const schedule = [row("Newcomer Radio", 8_900), row("Silent Radio", 9_500, "")];
    expect(kindOf("Newcomer Radio", "E", schedule)).toBeUndefined();
    expect(kindOf("Silent Radio", "", schedule)).toBeUndefined();
  });

  // Value: protects=a station new to the schedule is a broadcaster everywhere once it has a programme in a broadcast band, so a new season needs no edit for most of them; fails_when=only the in-band row counts, or a name list is needed; why_new=same request; seam=none; no_claim=a utility station EiBi lists with a language inside a broadcast band under a name nothing here knows
  it("knows a broadcaster by its rows in the broadcast bands", () => {
    const schedule = [row("Newcomer Radio", 9_500), row("Newcomer Radio", 8_900)];
    expect(schedule.map((r) => signalKind(r, schedule))).toEqual(["broadcast", "broadcast"]);
  });

  // Value: protects=nearly every row of the bundled season has a kind, jammers aside, so a new season's unknown names show up here rather than as missing icons; fails_when=a snapshot brings many names nothing here knows (the failure lists them), or a rule stops matching wholesale; why_new=same request; seam=the bundled snapshot; no_claim=that each kind is right
  it("sorts nearly all of the bundled season", () => {
    const untold = ROWS.filter((r) => signalKind(r, ROWS) === undefined && !/jammer/i.test(r.station));
    expect(untold.length / ROWS.length, [...new Set(untold.map((r) => r.station))].join(", ")).toBeLessThan(0.02);
  });
});
