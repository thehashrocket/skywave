import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  hfccDaysText,
  hfccLanguageNames,
  hfccZipUrl,
  parseHfcc,
  parseHfccSchedule,
  parseHfccSites,
  parseHfccTable,
} from "./hfcc";

// HFCC's real B26 files, as published on 2026-11-28 (a slice: see lib/hfcc.ts).
const fixture = (name: string, encoding: BufferEncoding) =>
  readFileSync(new URL(`./fixtures/hfcc/${name}`, import.meta.url)).toString(encoding);
const schedule = fixture("B26all00.TXT", "latin1");
const files = {
  schedule,
  sites: fixture("site.txt", "latin1"),
  broadcasters: fixture("broadcas.txt", "latin1"),
  languages: fixture("language.txt", "utf8"),
};
const at = (iso: string) => Date.parse(iso);

describe("HFCC schedule (#130)", () => {
  // Value: protects=#130 acceptance: the parser reads HFCC's real fixed-width file, every row, by the header's column positions (frequency, UTC times with 2400 as 1440, days, dates, site, language, broadcaster, DRM); fails_when=a column is cut in the wrong place (blank zones or language shift the broadcaster), a row is dropped, or a DRM row reads as AM; why_new=#130 parser on a real file; seam=fixture slice of B26; no_claim=HFCC's own accuracy
  it("reads every row of HFCC's real file", () => {
    const rows = parseHfccSchedule(schedule, "b26");
    expect(rows).toHaveLength(699);
    expect(rows).toContainEqual({
      khz: 9750,
      start: 600,
      end: 830,
      days: "1234567",
      fromMs: at("2026-10-25T00:00:00Z"),
      toMs: at("2027-03-27T00:00:00Z"),
      loc: "YAM",
      lang: "Jpn",
      brc: "NHK",
      drm: false,
    });
    expect(rows.find((r) => r.khz === 5870 && r.brc === "AGM")).toMatchObject({ start: 1260, end: 1440, loc: "DB" });
    expect(rows.find((r) => r.khz === 5950 && r.brc === "RNZ")).toMatchObject({
      days: "123457",
      drm: true,
      loc: "RAN",
    });
    expect(new Set(rows.map((r) => r.brc))).toEqual(new Set(["AGM", "BBC", "MBR", "NEW", "NHK", "RFI", "RNZ"]));
  });

  // Value: protects=#130 a moved or broken file never stands in for the plans: another season's file, an HTML error page, a header without a column, or a file cut short is refused with an error; fails_when=the server shows plans from the wrong season or a partial file; why_new=#130; seam=none; no_claim=a file that is whole but wrong in content
  it("refuses what isn't the season's whole file", () => {
    expect(() => parseHfccSchedule(schedule, "a27")).toThrow(/names B26/);
    expect(() => parseHfccSchedule("<html>Not Found</html>", "a27")).toThrow(/names no season/);
    expect(() => parseHfccSchedule(schedule.replace(" BRC ", " XYZ "), "b26")).toThrow(/no BRC column/);
    expect(() => parseHfccSchedule(schedule.split("\r\n").slice(0, 100).join("\r\n"), "b26")).toThrow(/under 500/);
    expect(() => parseHfccSchedule(schedule.replace(/ 9750 1000 1350/g, " 9750 1000 1399"), "b26", 1)).not.toThrow();
    const garbled = schedule.replace(/1234567 251026/g, "1234567 251X26");
    expect(() => parseHfccSchedule(garbled, "b26")).toThrow(/could be read/);
  });

  // Value: protects=#130 the reference tables: site coordinates in degrees and minutes (including the lines with two-digit longitude), Latin-1 broadcaster names intact, and UTF-8 language names with HFCC's byte-order mark dropped; fails_when=a site lands in the wrong place (so matching ties the wrong station) or names show mojibake; why_new=#130; seam=fixture tables; no_claim=none
  it("reads the site, broadcaster and language tables", () => {
    const data = parseHfcc(files, "b26");
    expect(data.sites.get("NAU")).toEqual({ name: "Nauen", lat: 52 + 38 / 60, lon: 12 + 54 / 60 });
    expect(data.sites.get("ANK")).toEqual({ name: "Ankum", lat: 52 + 32 / 60, lon: 6 + 15 / 60 });
    expect(data.sites.get("ABJ")?.lon).toBeCloseTo(-(3 + 57 / 60));
    expect(data.broadcasters.get("AGC")).toBe("Agência Goaiana de Comunicação (Brazil)");
    expect(data.languages.get("Eng")).toBe("English");
    // HFCC's language table starts with a byte-order mark; were its first line an entry, the mark mustn't stick to the code.
    expect(parseHfccTable("﻿Aaa Ghotuo\r\nEng English\r\n", "language").get("Aaa")).toBe("Ghotuo");
    expect(() => parseHfccTable(";only comments\r\n", "broadcaster")).toThrow(/no entries/);
    expect(() => parseHfccSites("nothing here")).toThrow(/no sites/);
  });

  // Value: protects=#130 plans name languages and days in words: a mixed slot's run-together codes are split, an unknown code is shown as given; days count from Sunday as HFCC does (checked against EiBi on B26), daily is blank, a run is a range, else a list; fails_when=a slot shows "EngSpa" or "1234567", or every weekly slot is a day off; why_new=#130 (HFCC's codes aren't EiBi's); seam=fixture language table; no_claim=every code HFCC uses
  it("names languages and days", () => {
    const { languages } = parseHfcc(files, "b26");
    expect(hfccLanguageNames("Eng", languages)).toBe("English");
    expect(hfccLanguageNames("EngSpa", languages)).toBe("English, Spanish");
    expect(hfccLanguageNames("EngXyz", languages)).toBe("EngXyz");
    // HFCC counts days from Sunday (1) to Saturday (7).
    expect(hfccDaysText("1234567")).toBe("");
    expect(hfccDaysText("23456")).toBe("Mon–Fri");
    expect(hfccDaysText("17")).toBe("Sat, Sun");
    expect(hfccDaysText("246")).toBe("Mon, Wed, Fri");
    expect(hfccDaysText("35")).toBe("Tue, Thu");
    expect(hfccZipUrl("a27")).toBe("https://new.hfcc.org/data/a27/a27allx2.zip");
  });
});
