import { describe, expect, it } from "vitest";
import snapshot from "../server/eibi-snapshot.json";
import { type Broadcast, forPage, parseEibi } from "./eibi";
import { parseShareLink } from "./share-link";
import {
  couldBeStationSlug,
  groupName,
  groupStations,
  indexLetter,
  localWindow,
  offAirText,
  seasonName,
  stationDescription,
  stationListenHref,
  stationPageHref,
  stationSlug,
  utcWindow,
} from "./station-pages";

const b = (over: Partial<Broadcast>): Broadcast => ({
  khz: 9410,
  start: 360,
  end: 420,
  days: "",
  station: "Radio X",
  lang: "E",
  target: "Eu",
  ...over,
});

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

describe("stationSlug", () => {
  // Value: protects=#129 slug rules: accents and EiBi's punctuation fold to plain hyphenated ASCII, apostrophes vanish, & reads "and", a leading "#" and a DIGITAL mark drop, so a station's URL is readable and the same for its spellings; fails_when=an accent, punctuation run or mark leaks into the URL or changes it; why_new=#129 acceptance (punctuation); seam=none; no_claim=EiBi's future spellings
  it("folds accents and punctuation into readable slugs", () => {
    expect(stationSlug("BBC")).toBe("bbc");
    expect(stationSlug("Radio Exterior España")).toBe("radio-exterior-espana");
    expect(stationSlug("R.Triunfal Evangélica")).toBe("r-triunfal-evangelica");
    expect(stationSlug("Bjørnøya Radio")).toBe("bjornoya-radio");
    expect(stationSlug("Córdoba Volmet x25, x45")).toBe("cordoba-volmet-x25-x45");
    expect(stationSlug("Radio O'Higgins")).toBe("radio-ohiggins");
    expect(stationSlug("Radio O’Higgins")).toBe("radio-ohiggins");
    expect(stationSlug("AM&FM")).toBe("am-and-fm");
    expect(stationSlug("#KBS World Radio")).toBe("kbs-world-radio");
    expect(stationSlug("China Radio Int.DIGITAL")).toBe("china-radio-int");
    expect(stationSlug("x".repeat(200) + " y")).toHaveLength(80);
  });

  // Value: protects=#129 duplicates: spellings EiBi uses for one station share a slug (and so a page), while numbered channels stay apart; fails_when="Radio Nova Int." and "Radio Nova Int," get two pages, or CNR 1 and CNR 6 merge; why_new=#129 acceptance (duplicates); seam=none; no_claim=stations EiBi lists under unrelated names
  it("merges spellings of one station and keeps numbered channels apart", () => {
    expect(stationSlug("Radio Nova Int.")).toBe(stationSlug("Radio Nova Int,"));
    expect(stationSlug("Rádio Saturno")).toBe(stationSlug("Radio Saturno"));
    expect(stationSlug("KBS World Radio")).toBe(stationSlug("#KBS World Radio"));
    expect(stationSlug("China National Radio 1")).not.toBe(stationSlug("China National Radio 6"));
    // "Digital" in a name isn't EiBi's DRM mark; "DIGITAL" alone stays a name.
    expect(stationSlug("Radio Digital")).toBe("radio-digital");
    expect(stationSlug("DIGITAL")).toBe("digital");
  });

  // Value: protects=#129 non-Latin names get a non-empty, stable, URL-safe slug that differs between names, and a mixed name doesn't collapse onto its Latin part; fails_when=a Cyrillic or CJK name slugs to "" (a broken URL) or two such names share a page; why_new=#129 acceptance (non-Latin names); seam=none; no_claim=a readable transliteration
  it("gives non-Latin names a stable hashed slug", () => {
    const ru = stationSlug("Радио России");
    expect(ru).toMatch(/^s-[0-9a-z]{7}$/);
    expect(stationSlug("Радио России")).toBe(ru);
    expect(stationSlug("Радио России".normalize("NFD"))).toBe(ru);
    expect(stationSlug("Голос России")).not.toBe(ru);
    expect(stationSlug("中国国际广播电台")).toMatch(/^s-[0-9a-z]{7}$/);
    expect(stationSlug("Radio Тест")).toMatch(/^radio-[0-9a-z]{7}$/);
    expect(stationSlug("---")).toMatch(/^s-[0-9a-z]{7}$/);
  });

  // Value: protects=every station in the bundled season schedule gets a valid slug and lands in exactly one group, and any two names sharing a group differ only in "#", DIGITAL, case, accents or punctuation; fails_when=a real EiBi name yields an invalid slug or two different stations merge; why_new=#129 slug rules against real data; seam=bundled snapshot; no_claim=later seasons
  it("handles the whole bundled schedule", () => {
    const broadcasts = parseEibi(snapshot.csv, snapshot.season).map(forPage);
    const groups = groupStations(broadcasts);
    const rows = [...groups.values()].reduce((n, g) => n + g.names.length, 0);
    expect(rows).toBe(new Set(broadcasts.map((x) => x.station)).size);
    const plain = (n: string) => groupName(n).name.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
    for (const g of groups.values()) {
      expect(g.slug).toMatch(SLUG);
      expect(new Set(g.names.map(plain)).size).toBe(1);
    }
  });
});

describe("groupStations", () => {
  // Value: protects=#129 a station's DIGITAL listings become its DRM rows, its name drops "#" and DIGITAL, a slot listed per transmitter is one row with its targets merged, and rows run by frequency then time; fails_when=DIGITAL gets its own page, a slot repeats per transmitter, or targets are lost; why_new=#129 grouping (owner: fold DIGITAL variants); seam=none; no_claim=EiBi's own row order
  it("folds DRM listings and merges a slot's transmitters", () => {
    const groups = groupStations([
      b({ station: "#BBC", khz: 9410, target: "Eu" }),
      b({ station: "BBC", khz: 9410, target: "ME" }),
      b({ station: "BBC", khz: 9410, target: "Eu" }),
      b({ station: "BBC", khz: 5875, start: 1200, end: 1300 }),
      b({ station: "BBC DIGITAL", khz: 3955, lang: "E" }),
    ]);
    expect([...groups.keys()]).toEqual(["bbc"]);
    const bbc = groups.get("bbc")!;
    expect(bbc.name).toBe("BBC");
    expect(bbc.names).toEqual(["#BBC", "BBC", "BBC DIGITAL"]);
    expect(bbc.rows.map((r) => [r.khz, r.targets, r.drm])).toEqual([
      [3955, ["Eu"], true],
      [5875, ["Eu"], false],
      [9410, ["Eu", "ME"], false],
    ]);
    expect(bbc.catalog).toBeUndefined();
  });

  // Value: protects=a station EiBi lists only in DRM still gets a page, named without the mark; fails_when=its name reads "funklust DIGITAL" or it vanishes; why_new=#129 grouping edge; seam=none; no_claim=none
  it("names a DRM-only station without the mark", () => {
    expect(groupStations([b({ station: "funklust DIGITAL" })]).get("funklust")?.name).toBe("funklust");
  });

  // Value: protects=a catalog station's EiBi rows (by an EiBi name it has, or by its own name as merged-schedule rows carry it) are marked with it, so its links and redirect go to /signals; fails_when=WWV gets a /stations page of its own; why_new=#129 owner: catalog stations go to /signals; seam=the real catalog; no_claim=catalog contents
  it("marks catalog stations", () => {
    const groups = groupStations([b({ station: "WWV Colorado (m.ann.)" }), b({ station: "WWVH" })]);
    expect(groups.get("wwv-colorado-m-ann")?.catalog?.slug).toBe("wwv");
    expect(groups.get("wwvh")?.catalog?.slug).toBe("wwvh");
  });
});

describe("links", () => {
  // Value: protects=#129 a Find a station row or the readout links a broadcaster to /stations/<slug> and a catalog station straight to /signals/<slug> (no redirect hop), and a page's Listen opens skywave tuned with pick=1 and its mode; fails_when=a link points at a page that doesn't exist or Listen drops pick=1; why_new=#129 links; seam=none; no_claim=none
  it("points broadcasters and catalog stations at their pages", () => {
    expect(stationPageHref("Rádio Nacional Amazônia")).toBe("/stations/radio-nacional-amazonia");
    expect(stationPageHref("BBC DIGITAL")).toBe("/stations/bbc");
    expect(stationPageHref("WWV Colorado (m.ann.)")).toBe("/signals/wwv");
    expect(stationPageHref("UVB-76")).toBe("/signals/uvb-76");
    expect(stationListenHref({ khz: 9410, mode: "am" }, "bbc")).toBe("/?f=9410&m=am&pick=1&st=bbc");
  });

  // Value: protects=#61 v18 every slug stationSlug makes survives its own Listen link, the longest included (80 ASCII characters plus the hash tag a name with Cyrillic or CJK letters gets); fails_when=parseShareLink caps st below what stationSlug makes, so a long non-ASCII station's Pick best silently ranks by frequency alone; why_new=/gstack-ship review (Codex, specialist, adversarial) found an 80 cap against 88-character slugs; seam=none; no_claim=which on-air row the slug resolves to (page.test.tsx)
  it("round-trips a long slug with a hash tag through its Listen link", () => {
    const slug = stationSlug(`${"Radio ".repeat(20)}Голос России`);
    expect(slug.length).toBeGreaterThan(80);
    expect(couldBeStationSlug(slug)).toBe(true);
    expect(parseShareLink(stationListenHref({ khz: 9410, mode: "am" }, slug).slice(2))?.station).toBe(slug);
  });
});

describe("page text", () => {
  // Value: protects=#129 seasons read as words, and the off-air line only says "this season" when the live schedule is a later season than the one it was last listed in (not mid-season, not on the bundled copy); fails_when=a station dropped mid-season or a server on its fallback copy claims "not on the air this season"; why_new=#129 off-air page (eng review: honest wording); seam=none; no_claim=none
  it("words seasons and the off-air line honestly", () => {
    expect(seasonName("a26")).toBe("summer 2026");
    expect(seasonName("b26")).toBe("winter 2026–27");
    expect(seasonName("b99")).toBe("winter 2099–00");
    expect(offAirText("a26", { season: "b26", bundled: false })).toBe(
      "Not on the air this season. EiBi last listed it in its summer 2026 schedule.",
    );
    expect(offAirText("b26", { season: "b26", bundled: false })).toMatch(/^Not in the schedule skywave has now\./);
    expect(offAirText("a26", { season: "b26", bundled: true })).toMatch(/^Not in the schedule skywave has now\./);
  });

  // Value: protects=#129 a row's window in UTC, and in the visitor's zone with a note when that's another date than UTC's (EiBi's days are UTC days), and a window past midnight ends the next day; fails_when=the local time is wrong, the day shift is hidden, or a wrapping window ends before it starts; why_new=#129 local times; seam=timeZone passed; no_claim=DST edges
  it("gives windows in UTC and local time", () => {
    const now = Date.UTC(2026, 10, 28, 12);
    expect(utcWindow({ start: 360, end: 1440 })).toBe("0600–2400 UTC");
    expect(localWindow({ start: 360, end: 420 }, now, "UTC")).toBe("6:00 am–7:00 am UTC");
    expect(localWindow({ start: 60, end: 120 }, now, "America/New_York")).toBe("8:00 pm–9:00 pm EST (day before)");
    expect(localWindow({ start: 1380, end: 60 }, now, "Asia/Tokyo")).toBe("8:00 am–10:00 am GMT+9 (day after)");
  });

  // Value: protects=#129 a page's description (search, link previews) names the station, counts its frequencies, and lists up to three languages, counting the rest; fails_when=the description is empty or runs on with every language; why_new=#129 metadata; seam=none; no_claim=wording
  it("describes a station for search and previews", () => {
    const g = groupStations([
      b({ station: "Radio Y", lang: "E" }),
      b({ station: "Radio Y", khz: 7200, lang: "F" }),
      b({ station: "Radio Y", khz: 7300, lang: "S" }),
      b({ station: "Radio Y", khz: 7400, lang: "A" }),
    ]).get("radio-y")!;
    expect(stationDescription(g, "b26")).toMatch(
      /^Radio Y on shortwave: 4 frequencies in EiBi's winter 2026–27 schedule, in Arabic, English and 2 more\./,
    );
  });

  // Value: protects=the index files names under A to Z by their first folded letter, anything else under "#"; fails_when=Ö lands outside O or a digit gets a letter; why_new=#129 index; seam=none; no_claim=none
  it("files index names by letter", () => {
    expect(indexLetter("Österreich")).toBe("O");
    expect(indexLetter("9 de Julho")).toBe("#");
    expect(indexLetter("Радио")).toBe("#");
  });
});
