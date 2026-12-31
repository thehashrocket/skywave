import { describe, expect, it } from "vitest";
import { seasonFor } from "./eibi";
import { eibiLanguageFor, firstPicks, firstVisitFilters, regionForTimeZone } from "./first-picks";
import type { SearchRow } from "./station-search";

// 12:00 UTC on a Wednesday in the winter season.
const NOW = Date.UTC(2026, 11, 16, 12, 0);
const SEASON = seasonFor(NOW);

const row = (khz: number, station: string, lang: string, target: string, extra: Partial<SearchRow> = {}): SearchRow =>
  ({ khz, start: 600, end: 840, days: "", station, lang, target, ...extra }) as SearchRow;

describe("regionForTimeZone", () => {
  // Value: protects=a browser's time zone maps to the broad region the picks aim at, US and Canada apart from Latin America and the Middle East apart from Asia; fails_when=New York reads as Latin America, Dubai as Asia, or UTC as a region; why_new=new guess for first-visit picks; seam=pure function; no_claim=that the listener is where their clock says
  it("guesses the region from the zone name", () => {
    expect(regionForTimeZone("America/New_York")).toBe("na");
    expect(regionForTimeZone("America/Indiana/Indianapolis")).toBe("na");
    expect(regionForTimeZone("America/Sao_Paulo")).toBe("la");
    expect(regionForTimeZone("Europe/Berlin")).toBe("eu");
    expect(regionForTimeZone("Asia/Dubai")).toBe("me");
    expect(regionForTimeZone("Asia/Tokyo")).toBe("as");
    expect(regionForTimeZone("Australia/Sydney")).toBe("oc");
    expect(regionForTimeZone("Africa/Lagos")).toBe("af");
    expect(regionForTimeZone("UTC")).toBeUndefined();
    expect(regionForTimeZone(undefined)).toBeUndefined();
  });
});

describe("firstVisitFilters", () => {
  // Value: protects=a first visit's list hides non-voice, is aimed at the time zone's region or at any area when the zone has none, and never guesses a language; fails_when=an unknown zone picks a region, non-voice shows, or a language is set; why_new=#293; seam=none; no_claim=that the guess is where the listener is
  it("guesses the area only", () => {
    const anyLanguage = { codes: [], nonVoice: false };
    expect(firstVisitFilters("America/Chicago")).toEqual({ area: { region: "na" }, language: anyLanguage });
    expect(firstVisitFilters("Etc/UTC")).toEqual({ area: null, language: anyLanguage });
    expect(firstVisitFilters(undefined)).toEqual({ area: null, language: anyLanguage });
  });
});

describe("eibiLanguageFor", () => {
  // Value: protects=a browser language maps to EiBi's code (German is D, not G); fails_when=a common language maps to the wrong code; why_new=new; seam=pure; no_claim=every EiBi language
  it("maps browser languages to EiBi codes", () => {
    expect(eibiLanguageFor("en-US")).toBe("E");
    expect(eibiLanguageFor("de")).toBe("D");
    expect(eibiLanguageFor("zh-CN")).toBe("M");
    expect(eibiLanguageFor("xx")).toBeUndefined();
  });
});

describe("firstPicks", () => {
  // Value: protects=picks are voice AM broadcasts on now in the broadcast bands, one per station, aimed at the listener's region, their language first and 49-19 m before other bands; fails_when=a time signal, DRM, an unconfirmed row, an off-air row, a duplicate station, or one aimed elsewhere is offered, or the order ignores language or band; why_new=new first-visit picks (analytics review 2026-12-18); seam=firstPicks over findBroadcasts with a hand-built schedule; no_claim=that the station is audible on any receiver
  it("picks voice broadcasts on now, aimed at the region, language and main bands first", () => {
    const schedule = [
      row(2_310, "Tropical Radio", "E", "NAm"),
      row(9_610, "R Romania Int", "E", "NAm"),
      row(9_620, "R Romania Int", "E", "NAm"),
      row(11_800, "R Exterior", "S", "NAm"),
      row(7_000 + 205, "Aimed Elsewhere", "E", "Eu"),
      row(5_000, "WWV", "-TS", "NAm"),
      row(9_700, "Some BC DIGITAL", "E", "NAm"),
      row(6_100, "Maybe Station", "E", "NAm", { unconfirmed: true }),
      row(9_800, "Off Now", "E", "NAm", { start: 0, end: 60 }),
      row(15_500, "Voice One", "E", "NAm"),
    ];
    const picks = firstPicks(schedule, NOW, SEASON, { region: "na", lang: "E" });
    expect(picks.map((p) => p.station)).toEqual(["R Romania Int", "Voice One", "Tropical Radio"]);
    expect(picks[0]).toEqual({ khz: 9_610, mode: "am", station: "R Romania Int", lang: "E" });
  });

  // Value: protects=with nothing aimed at the region, picks fall back to anywhere rather than vanish; fails_when=the row under Listen disappears for a region the schedule doesn't serve right now; why_new=new; seam=firstPicks; no_claim=how many picks show
  it("falls back to any area when nothing is aimed at the region", () => {
    const picks = firstPicks([row(9_610, "R Romania Int", "E", "Eu")], NOW, SEASON, { region: "oc" });
    expect(picks.map((p) => p.station)).toEqual(["R Romania Int"]);
    expect(firstPicks([], NOW, SEASON, {})).toEqual([]);
  });
});
