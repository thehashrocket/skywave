import { describe, expect, it } from "vitest";
import type { OnAirRow } from "./on-air";
import { SIGNAL_STATIONS, type SignalStation } from "./signal-stations";
import {
  captionParts,
  captionText,
  dialSummary,
  listOrder,
  mergeEndedRows,
  minutesLeft,
  onAirSites,
  siteRows,
  stationFeatures,
  type ListSite,
  type SiteTable,
  type StationRow,
} from "./station-map-model";

/** 12:30 UTC on Thursday 3 December 2026. */
const NOON = Date.parse("2026-12-03T12:30:00Z");
const at = (hhmm: string) => Date.parse(`2026-12-03T${hhmm}:00Z`);

function row(khz: number, station: string, over: Partial<OnAirRow> = {}): OnAirRow {
  return { khz, start: 0, end: 1440, days: "", station, lang: "E", target: "", source: "eibi", ...over };
}

const sort = (rows: OnAirRow[]) => [...rows].sort((a, b) => a.khz - b.khz);

const SITES: SiteTable = {
  "CAN-ap": { lat: 54.3, lon: -130.4, name: "Prince Rupert", country: "Canada" },
  "CAN-di": { lat: 54.2, lon: -133.0, name: "Digby Island", country: "Canada" },
  "D-n": { lat: 52.65, lon: 12.9, name: "Nauen", country: "Germany" },
  "F-i": { lat: 45.5, lon: 3.3, name: "Issoudun", country: "France" },
  "SNG-k": { lat: 1.4, lon: 103.7, name: "Kranji", country: "Singapore" },
  "ASC-a": { lat: -7.9, lon: -14.4, name: "Ascension" },
  "CHN-g": { lat: 35, lon: 105, group: true, country: "China" },
  "BUL-x": { lat: 42.4, lon: 25.6 },
  "USA-ft": { lat: 40.68, lon: -105.04, name: "Fort Collins", country: "United States" },
};

describe("onAirSites", () => {
  // Value: protects=D35 two transmitter sites airing the same programme on one frequency are two lit sites, not one; fails_when=the map groups through eibi.ts's station+language merge and VAJ's second site goes unlit; why_new=D35 (outside voice, codex) with the real VAJ 4,125 kHz case; seam=none; no_claim=that both sites are heard
  it("groups by transmitter site first: VAJ on 4,125 kHz from two sites", () => {
    const schedule = sort([
      row(4125, "VAJ Prince Rupert Radio", { site: "CAN-ap" }),
      row(4125, "VAJ Prince Rupert Radio", { site: "CAN-di" }),
    ]);
    const sites = onAirSites(schedule, SITES, NOON);
    expect(sites.map((s) => s.key)).toEqual(["eibi:CAN-ap", "eibi:CAN-di"]);
    expect(sites.map((s) => s.rows.map((r) => r.station))).toEqual([
      ["VAJ Prince Rupert Radio"],
      ["VAJ Prince Rupert Radio"],
    ]);
    const dial = dialSummary(schedule, SITES, 4125, NOON);
    expect([...dial.siteKeys]).toEqual(["eibi:CAN-ap", "eibi:CAN-di"]);
    expect(dial.listed).toBe(2);
  });

  // Value: protects=only what's on the air now is drawn, a broadcast with no placed site isn't drawn at (0,0), and the layer follows the clock across the top of the hour; fails_when=off-air rows light a site, unplaced rows get a bogus point, or a slot ending at 13:00 still shows at 13:00; why_new=D2/X3 station layer; seam=now passed in; no_claim=EiBi's own day-code parsing (eibi tests)
  it("keeps on-air placed rows, leaves unplaced ones out, and changes at the top of the hour", () => {
    const schedule = sort([
      row(9535, "Deutsche Welle", { start: 720, end: 780, site: "D-n", lang: "D" }),
      row(9540, "Radio Next Hour", { start: 780, end: 840, site: "F-i" }),
      row(9545, "Radio Nowhere", { start: 720, end: 780 }),
      row(9550, "Radio Unknown Code", { start: 720, end: 780, site: "ZZZ" }),
    ]);
    expect(onAirSites(schedule, SITES, at("12:59")).map((s) => s.key)).toEqual(["eibi:D-n"]);
    expect(onAirSites(schedule, SITES, at("13:00")).map((s) => s.key)).toEqual(["eibi:F-i"]);
    expect(onAirSites(undefined, SITES, NOON)).toEqual([]);
    // Without a site table (an old server), nothing EiBi lists is placed.
    expect(onAirSites(schedule, undefined, at("12:59"))).toEqual([]);
  });

  // Value: protects=X3 a catalog station's own transmitter wins over an EiBi site for the same station, so WWV is one mark at Fort Collins; fails_when=WWV shows twice (catalog and EiBi), or at the EiBi point; why_new=X3 dedup by catalog slug; seam=the real catalog's WWV entry; no_claim=the catalog's coordinates
  it("puts a catalog station at its own transmitter, once", () => {
    const schedule = sort([
      row(10000, "WWV", { source: "catalog", slug: "wwv", mode: "am" }),
      // EiBi's own WWV row off the catalog's channels (25 MHz), with an EiBi site.
      row(25000, "WWV Colorado (m.ann.)", { site: "USA-ft" }),
    ]);
    const sites = onAirSites(schedule, SITES, NOON);
    expect(sites).toHaveLength(1);
    const wwv = SIGNAL_STATIONS.find((s) => s.slug === "wwv")!.tx!;
    expect(sites[0]).toMatchObject({
      key: "catalog:wwv",
      source: "catalog",
      lat: wwv.lat,
      lon: wwv.lon,
      confidence: "known",
      label: wwv.label,
    });
    expect(sites[0]!.rows.map((r) => [r.khz, r.href])).toEqual([
      [10000, "/signals/wwv"],
      [25000, "/signals/wwv"],
    ]);
    expect(sites[0]!.rows[0]).toMatchObject({ slug: "wwv", mode: "am" });
  });

  // Value: protects=an EiBi row drawn at a catalog station's site carries that station's slug, so its Tune ranks by the station's path and keeps the pick like the catalog's own rows; fails_when=only rows with their own slug get one, and Tune on EiBi's WWV 25 MHz row ends the pick; why_new=/review (catalog slug on EiBi rows); seam=the real catalog's WWV entry; no_claim=the page's Tune (page tests)
  it("gives an EiBi row at a catalog site that station's slug", () => {
    const schedule = sort([row(25000, "WWV Colorado (m.ann.)", { site: "USA-ft" })]);
    const [site] = onAirSites(schedule, SITES, NOON);
    expect(site!.key).toBe("catalog:wwv");
    expect(site!.rows[0]).toMatchObject({ khz: 25000, slug: "wwv" });
  });

  // Value: protects=D16/D25 each site carries how sure its position is: an EiBi group is approximate, a catalog area approximate, a catalog country country-only; fails_when=a group's centre or a country centroid is drawn as an exact site; why_new=D16 B + D25 A; seam=a test catalog; no_claim=how the style draws each
  it("marks each site's confidence", () => {
    const catalog: SignalStation[] = [
      ...SIGNAL_STATIONS,
      {
        slug: "test-country",
        name: "Test Country Station",
        aka: [],
        category: "other",
        channels: [{ khz: 5000, mode: "usb" }],
        schedule: { kind: "always" },
        tx: { lat: 60, lon: 90, label: "Russia", confidence: "country" },
        blurb: "",
        sources: [],
        checked: "2026-12-01",
      },
    ];
    const schedule = sort([
      row(5000, "Test Country Station", { source: "catalog", slug: "test-country" }),
      row(6000, "CNR 1", { site: "CHN-g", lang: "M" }),
      row(7000, "Radio Bulgaria", { site: "BUL-x" }),
      row(8000, "The Pip", { source: "catalog", slug: "the-pip" }),
    ]);
    const byKey = Object.fromEntries(onAirSites(schedule, SITES, NOON, catalog).map((s) => [s.key, s]));
    expect(byKey["catalog:test-country"]?.confidence).toBe("country");
    expect(byKey["eibi:CHN-g"]?.confidence).toBe("approx");
    expect(byKey["eibi:BUL-x"]?.confidence).toBe("known");
    expect(byKey["catalog:the-pip"]?.confidence).toBe("approx");
    // Names fall back: country alone, then the site's code (before site names arrive, T10).
    expect([byKey["eibi:CHN-g"]?.name, byKey["eibi:CHN-g"]?.label]).toEqual(["China", "China"]);
    expect([byKey["eibi:BUL-x"]?.name, byKey["eibi:BUL-x"]?.label]).toEqual(["BUL-x", "BUL-x"]);
  });

  // Value: protects=card and list rows say what a listener needs: frequency, station, language, minutes left, DRM (no Tune, X5), the station page (D22); fails_when=a DRM row offers Tune, the "DIGITAL" mark leaks into the name, the language is a code, or an EiBi row links to /stations while it has a /signals page; why_new=D8/X5/D22 rows; seam=languageNames and stationPageHref; no_claim=the row's look
  it("builds rows with language, minutes left, DRM and the page link", () => {
    const schedule = sort([
      row(9535, "Deutsche Welle", { start: 720, end: 765, site: "D-n", lang: "D" }),
      row(9545, "#BBC DIGITAL", { start: 720, end: 780, site: "D-n" }),
      // The same programme listed twice from one site (two target areas): one row.
      row(9535, "Deutsche Welle", { start: 720, end: 765, site: "D-n", lang: "D", target: "Af" }),
    ]);
    const [nauen] = onAirSites(schedule, SITES, NOON);
    expect(nauen!.rows).toEqual([
      {
        key: "eibi:D-n|9535|Deutsche Welle|D",
        khz: 9535,
        station: "Deutsche Welle",
        listed: "Deutsche Welle",
        lang: "D",
        language: "German",
        minutesLeft: 15,
        drm: false,
        href: "/stations/deutsche-welle",
      },
      {
        key: "eibi:D-n|9545|#BBC DIGITAL|E",
        khz: 9545,
        station: "BBC",
        listed: "#BBC DIGITAL",
        lang: "E",
        language: "English",
        minutesLeft: 30,
        drm: true,
        href: "/stations/bbc",
      },
    ]);
  });

  // Value: protects=P1 the layer is the same object within a minute, so ReceiverMap's memo holds and setData runs once a minute, not on every S-meter update; fails_when=a re-render builds a new array (or features object) from the same inputs; why_new=P1/X6; seam=WeakMap cache on the schedule array; no_claim=the hook's own memo (T5)
  it("returns the same sites and features within a minute", () => {
    const schedule = sort([row(9535, "Deutsche Welle", { site: "D-n" })]);
    const a = onAirSites(schedule, SITES, at("12:30"));
    expect(onAirSites(schedule, SITES, at("12:30") + 59_000)).toBe(a);
    expect(stationFeatures(a)).toBe(stationFeatures(a));
    expect(onAirSites(schedule, SITES, at("12:31"))).not.toBe(a);
    expect(onAirSites(schedule, { ...SITES }, at("12:30"))).not.toBe(a);
  });
});

describe("stationFeatures", () => {
  // Value: protects=X6 the station layer is GeoJSON points keyed for promoteId with kind and confidence only; whether a site is on the dial is feature state, so a dial move never rebuilds it; fails_when=an onDial/tuned flag is baked into the properties or the id is missing; why_new=X6; seam=none; no_claim=MapLibre's feature-state handling
  it("draws one point per site, with no tuned flag", () => {
    const schedule = sort([row(9535, "Deutsche Welle", { site: "D-n" }), row(6000, "CNR 1", { site: "CHN-g" })]);
    expect(stationFeatures(onAirSites(schedule, SITES, NOON)).features).toEqual([
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [105, 35] },
        properties: { key: "eibi:CHN-g", kind: "station", confidence: "approx" },
      },
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [12.9, 52.65] },
        properties: { key: "eibi:D-n", kind: "station", confidence: "known" },
      },
    ]);
  });
});

describe("dialSummary", () => {
  const schedule = sort([
    row(9535, "Deutsche Welle", { site: "D-n", lang: "D" }),
    row(9535, "Radio France Int.", { site: "F-i", lang: "F" }),
    row(9535.4, "Radio Singapore", { site: "SNG-k" }),
    row(9536, "Too Far", { site: "ASC-a" }),
    row(11000, "Elsewhere", { site: "CHN-g" }),
  ]);

  // Value: protects=D7/X4/A5 every site with a broadcast on the dial's frequency lights, by the readout's rule (within 0.5 kHz), for none, one and three; fails_when=only one of several is lit, a neighbour 1 kHz off is lit, or the set disagrees with the layer's keys; why_new=D7 A; seam=none; no_claim=which station is heard
  it("lights none, one or every site on the dial's frequency", () => {
    expect([...dialSummary(schedule, SITES, 12000, NOON).siteKeys]).toEqual([]);
    expect([...dialSummary(schedule, SITES, 11000, NOON).siteKeys]).toEqual(["eibi:CHN-g"]);
    const three = dialSummary(schedule, SITES, 9535, NOON);
    expect([...three.siteKeys]).toEqual(["eibi:D-n", "eibi:F-i", "eibi:SNG-k"]);
    expect(three.stations).toEqual(["Deutsche Welle", "Radio France Int.", "Radio Singapore"]);
    const keys = new Set(onAirSites(schedule, SITES, NOON).map((s) => s.key));
    for (const k of three.siteKeys) expect(keys.has(k)).toBe(true);
    expect(dialSummary(undefined, SITES, 9535, NOON)).toMatchObject({ loaded: false, listed: 0 });
  });

  // Value: protects=D7 the lit sites change with the clock: at the top of the hour the next slot's site lights and the last one's goes out; fails_when=the dial set is cached across minutes or ignores slot ends; why_new=D7 accepted scope (top-of-hour test); seam=now passed in; no_claim=none beyond protects
  it("follows the top of the hour", () => {
    const hourly = sort([
      row(6070, "Early", { start: 720, end: 780, site: "D-n" }),
      row(6070, "Late", { start: 780, end: 840, site: "F-i" }),
    ]);
    expect([...dialSummary(hourly, SITES, 6070, at("12:59")).siteKeys]).toEqual(["eibi:D-n"]);
    expect([...dialSummary(hourly, SITES, 6070, at("13:00")).siteKeys]).toEqual(["eibi:F-i"]);
  });
});

describe("row and list order", () => {
  const schedule = sort([
    row(6000, "Nauen Low", { site: "D-n" }),
    row(9535, "Nauen Dial", { site: "D-n" }),
    row(7000, "Nauen Mid", { site: "D-n" }),
    row(5000, "Kranji", { site: "SNG-k" }),
    row(9535, "Issoudun Dial", { site: "F-i" }),
    row(4000, "Ascension", { site: "ASC-a" }),
    row(3000, "China", { site: "CHN-g" }),
  ]);

  // Value: protects=D21 a site's rows put the dial's frequency first, then by frequency; fails_when=the dial's row is buried under the 8-row cap; why_new=D21; seam=none; no_claim=the cap itself (UI)
  it("puts the dial's rows first in a site", () => {
    const nauen = onAirSites(schedule, SITES, NOON).find((s) => s.key === "eibi:D-n")!;
    expect(siteRows(nauen, 9535).map((r) => r.khz)).toEqual([9535, 6000, 7000]);
    expect(siteRows(nauen, 1000).map((r) => r.khz)).toEqual([6000, 7000, 9535]);
  });

  // Value: protects=DD5 the list leads with the sites on the dial, then sorts by country and site name; fails_when=lit sites are mixed in alphabetically or sites without a country crash the sort; why_new=DD5/D37; seam=none; no_claim=when the UI calls it (D37)
  it("orders sites: on the dial first, then country and name", () => {
    const sites = onAirSites(schedule, SITES, NOON);
    const order = listOrder(sites, dialSummary(schedule, SITES, 9535, NOON));
    expect(order.map((s) => [s.label, s.onDial])).toEqual([
      ["Issoudun, France", true],
      ["Nauen, Germany", true],
      // No country: sorted by its label.
      ["Ascension", false],
      ["China", false],
      ["Kranji, Singapore", false],
    ]);
    expect(order[1]!.rows[0]!.khz).toBe(9535);
  });
});

describe("mergeEndedRows", () => {
  const r = (site: string, khz: number): StationRow => ({
    key: `${site}|${khz}`,
    khz,
    station: `S${khz}`,
    listed: `S${khz}`,
    lang: "E",
    language: "English",
    minutesLeft: 10,
    drm: false,
    href: "/",
  });
  const s = (key: string, rows: StationRow[]): ListSite => ({
    key,
    source: "eibi",
    lat: 0,
    lon: 0,
    confidence: "known",
    name: key,
    label: key,
    rows,
    onDial: false,
  });
  const keys = (list: ListSite[]) =>
    list.map((g) => `${g.key}:${g.rows.map((x) => `${x.khz}${x.ended ? "*" : ""}`).join(",")}`);

  const prev = [s("a", [r("a", 1), r("a", 2)]), s("b", [r("b", 3), r("b", 4)]), s("c", [r("c", 5)])];

  // Value: protects=DD10/D37/Q5 a minute refresh never pulls the row a keyboard user is on out from under them: it stays (marked Ended if over), its group keeps its place; every other ended row drops; fails_when=focus is lost when a slot ends, the focused group jumps to a new place, or unfocused ended rows linger; why_new=Q5 (DD10 as one pure function); seam=none; no_claim=how the UI tracks focus
  it.each([
    ["no focus: next as is", ["b:3", "c:5"], null, ["b:3", "c:5"]],
    [
      "focus on a row still on: next, focused group held in place",
      ["c:5", "a:1", "b:3,4"],
      "b|3",
      ["c:5", "b:3,4", "a:1"],
    ],
    // Group a left: b keeps its index (1), so c moves above it.
    ["focused row ended, group still on: kept, marked", ["b:4", "c:5"], "b|3", ["c:5", "b:3*,4"]],
    [
      "focused row ended with its group: group comes back with it alone",
      ["a:1,2", "c:5"],
      "b|4",
      ["a:1,2", "b:4*", "c:5"],
    ],
    ["an unfocused ended row drops", ["a:1", "b:3,4", "c:5"], "c|5", ["a:1", "b:3,4", "c:5"]],
    ["focus on a heading: its group held in place", ["c:5", "a:1,2", "b:3,4"], "b", ["c:5", "b:3,4", "a:1,2"]],
    ["focus on something not in the list: next as is", ["c:5"], "zz", ["c:5"]],
  ] as const)("%s", (_case, nextSpec, focused, expected) => {
    const byKey = new Map(prev.map((g) => [g.key, g]));
    const next = nextSpec.map((spec) => {
      const [key, list] = spec.split(":");
      const khzs = list!.split(",").map(Number);
      return s(
        key!,
        byKey.get(key!)!.rows.filter((x) => khzs.includes(x.khz)),
      );
    });
    expect(keys(mergeEndedRows(prev, next, focused))).toEqual(expected);
  });
});

describe("captionParts", () => {
  const schedule = sort([
    row(9535, "Deutsche Welle", { site: "D-n", lang: "D" }),
    row(6000, "A", { site: "D-n" }),
    row(6000, "B", { site: "F-i" }),
    row(6000, "C", { site: "SNG-k" }),
    row(7000, "A", { site: "D-n" }),
    row(7000, "B", { site: "F-i" }),
    row(7000, "C", { site: "SNG-k" }),
    row(7000, "D", { site: "ASC-a" }),
    row(7000, "E", { site: "CHN-g" }),
    row(8000, "Deutsche Welle", { lang: "D" }),
    row(8000, "Radio Unplaced"),
  ]);
  const caption = (khz: number, via: Parameters<typeof captionParts>[1]) =>
    captionParts(dialSummary(schedule, SITES, khz, NOON), via);
  const twente = { name: "Twente, Netherlands", lat: 52.24, lon: 6.85 };

  // Value: protects=DD4/DD8/D27/D36 the caption's every form: idle has no "heard via"; a typed receiver is named plainly with no pan; one site full name; two or three by name with "or"; four or more cut at three with "+N more"; listed but unplaced says location unknown; nothing listed says so; "scheduled", never "identified"; fails_when=a form is missing, a pan target is attached to a receiver with no place, or the copy claims identification; why_new=DD4, DD8, D27, D36; seam=none; no_claim=how the panel renders or holds it under focus (D40)
  it.each([
    ["idle, one site", 9535, null, "9,535 kHz: scheduled from Nauen, Germany"],
    ["playing, one site", 9535, twente, "9,535 kHz: scheduled from Nauen, Germany · heard via Twente, Netherlands"],
    [
      "receiver with no location",
      9535,
      { name: "kiwi.example.org" },
      "9,535 kHz: scheduled from Nauen, Germany · heard via kiwi.example.org",
    ],
    ["three sites", 6000, null, "6,000 kHz: scheduled from Nauen, Issoudun or Kranji"],
    ["five sites", 7000, null, "7,000 kHz: scheduled from Nauen, Issoudun, Kranji +2 more"],
    [
      "listed, unplaced",
      8000,
      twente,
      "8,000 kHz: Deutsche Welle or Radio Unplaced scheduled · transmitter location unknown · heard via Twente, Netherlands",
    ],
    ["nothing listed", 12345, null, "12,345 kHz: no station listed on the air now"],
  ] as const)("%s", (_case, khz, via, text) => {
    const parts = caption(khz, via);
    expect(captionText(parts)).toBe(text);
    expect(captionText(parts)).not.toMatch(/identif/i);
  });

  // Value: protects=DD4/DD8/D27 the caption's names are pan targets with the right place, "+N more" opens the list, and a receiver with no location gets no pan; fails_when=a pan button points at the wrong site, the receiver's host becomes a button, or "+N more" is plain text; why_new=DD4/DD8/D27; seam=none; no_claim=the pan itself (never zooms, D14, adapter)
  it("gives pan targets to sites and a placed receiver only", () => {
    const one = caption(9535, twente);
    expect(one.filter((p) => p.kind !== "text")).toEqual([
      { kind: "site", text: "Nauen, Germany", siteKey: "eibi:D-n", lat: 52.65, lon: 12.9 },
      { kind: "receiver", text: "Twente, Netherlands", lat: 52.24, lon: 6.85 },
    ]);
    expect(caption(9535, { name: "kiwi.example.org" }).filter((p) => p.kind !== "text")).toHaveLength(1);
    const many = caption(7000, null);
    expect(many.filter((p) => p.kind === "site").map((p) => p.text)).toEqual(["Nauen", "Issoudun", "Kranji"]);
    expect(many.at(-1)).toEqual({ kind: "more", text: "+2 more", count: 2 });
  });

  // Value: protects=before the schedule arrives the caption names only the frequency (and the receiver), claiming nothing about stations; fails_when=it says "no station listed" while the schedule is still loading; why_new=DD7 loading state; seam=none; no_claim=the list's "(loading)" summary
  it("says nothing about stations before the schedule arrives", () => {
    expect(captionText(captionParts(dialSummary(undefined, SITES, 9535, NOON), twente))).toBe(
      "9,535 kHz · heard via Twente, Netherlands",
    );
  });
});

describe("minutesLeft", () => {
  // Value: protects=the "N min left" a row shows is right across midnight, for a Priyom ten-minute slot, and absent for a station on all day; fails_when=an over-midnight slot shows a negative or day-long count, a Priyom slot counts to its EiBi end, or WWV shows minutes to midnight; why_new=DD5 rows; seam=now passed in; no_claim=day codes (eibi tests)
  it("counts to the slot's end", () => {
    expect(minutesLeft(row(1, "x", { start: 1410, end: 290 }), at("23:50"))).toBe(300);
    expect(minutesLeft(row(1, "x", { start: 1410, end: 290 }), Date.parse("2026-12-04T04:00:30Z"))).toBe(50);
    expect(minutesLeft(row(1, "x", { start: 0, end: 1440, validToMs: at("12:40") }), NOON)).toBe(10);
    expect(minutesLeft(row(1, "x"), NOON)).toBeNull();
    expect(minutesLeft(row(1, "x", { days: "Mo-Fr" }), NOON)).toBe(690);
  });
});
