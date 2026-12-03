import { describe, expect, it } from "vitest";
import snapshot from "@/server/eibi-snapshot.json";
import {
  candidateFor,
  MAX_SITE_COORDS,
  MIN_SHARE,
  MIN_SITES,
  parseSites,
  placeName,
  siteKey,
  siteName,
  sitesFromJson,
  sitesToJson,
} from "./eibi-sites";

/** EiBi's README around the given site lines, padded past MIN_SITES with made-up sites in country "ZZZ". */
function readme(lines: string[], filler = MIN_SITES) {
  const pad = Array.from(
    { length: filler },
    (_, i) => `        ${i.toString(36).padStart(3, "0")}-Filler ${i} 10N00-010E00`,
  );
  return [
    "   IV)  Transmitter-site codes.", // the contents line: not the section
    "",
    "   IV) Transmitter site codes.",
    "   One-letter or two-letter codes for different transmitter sites within one country.",
    "    For Brazil: http://sistemas.anatel.gov.br/",
    "",
    ...lines,
    "   ZZZ: Default 01N00-001E00 except:",
    ...pad,
    "",
  ].join("\r\n");
}

describe("EiBi transmitter sites", () => {
  // Value: protects=README site lines become the right keys and degrees, including seconds, southern/western signs, the file's slips (missing dash, stray space), default sites on the country line, wrapped lines, codes without coordinates, groups, case (CHN b vs B), and impossible numbers (latitude past 90, minutes past 59) placing nothing; fails_when=a quirk line is skipped or mis-signed, two sites merge, or a misprint puts a site at a bogus point; why_new=#72 site parser; seam=none; no_claim=future README layouts (lines copied from the 2026-11-19 README)
  it("reads the site lines as EiBi writes them", () => {
    const sites = parseSites(
      readme([
        "   AFS: Meyerton 26S35-28E08 except:",
        `        j-Johannesburg 26S07'40"-28E12'20"`,
        `   AUS: ct-VKS737 Charter Towers QLD 20S05'06"146E15'34"`,
        `        mi-RFDS Mount Isa QLD 20S 43'31"-139E29'14"`,
        "        xx-Unknown Location",
        "        zz-Misprinted 95N00-010E00 and 10N75-010E00",
        `   CHN: b-Beijing-Matoucun "572" (100 kW CNR1) 39N45-116E49`,
        `        B-Beijing-Chaoyang/Gaobeidian/Shuangqiao "491" (CNR2-8) 39N53-116E34`,
        "   E:   to-Torrejón de Ardoz (Pegaso, Pavon, Brujo) 40N30-03W27",
        "           Jota,Polar-Zaragoza; Perseo-Alcala de los Gazules",
        "   USA: ob-San Luis Obispo, CA, 3 tx sites: San Luis Obispo 35N13-120W52, Ragged Point 35N47-121W20, Vandenberg 34N35-120W39",
      ]),
    );
    expect(sites.get("AFS")).toEqual({ country: "AFS", coords: [[-26.5833, 28.1333]], name: "Meyerton" });
    expect(sites.get("AFS-j")!.coords).toEqual([[-26.1278, 28.2056]]);
    expect(sites.get("AUS-ct")!.coords).toEqual([[-20.085, 146.2594]]);
    expect(sites.get("AUS-mi")!.coords).toEqual([[-20.7253, 139.4872]]);
    expect(sites.get("AUS-xx")).toEqual({ country: "AUS", coords: [], name: "Unknown Location" });
    // Impossible numbers (latitude past 90, minutes past 59) place nothing rather than a bogus point.
    expect(sites.get("AUS-zz")).toEqual({ country: "AUS", coords: [], name: "Misprinted" });
    expect(sites.get("CHN-b")!.coords).toEqual([[39.75, 116.8167]]);
    expect(sites.get("CHN-B")!.coords).toEqual([[39.8833, 116.5667]]);
    expect(sites.get("E-to")!.coords).toEqual([[40.5, -3.45]]);
    expect(sites.get("USA-ob")!.coords).toEqual([
      [35.2167, -120.8667],
      [35.7833, -121.3333],
      [34.5833, -120.65],
    ]);
  });

  // Value: protects=D31 each site keeps a readable place name from the text before its first coordinate: code and trailing "except:" gone, technical brackets (power, bare numbers) and quoted station numbers dropped while place and operator brackets stay, a wrapped line never renames the entry above, and a line with no name leaves `name` out (and out of the JSON round trip); fails_when=the map caption shows "500kW", "except:", a code prefix, a continuation line's text, or an empty name; why_new=D31 world map caption and list headings; seam=none; no_claim=every one of EiBi's free-text notes reads well (lines copied from the 2026-12-03 README)
  it("keeps each site's place name", () => {
    const sites = parseSites(
      readme([
        "   AFG: k-Kabul / Pol-e-Charkhi 34N32-69E20",
        "   AFS: Meyerton 26S35-28E08 except:",
        `   AGL: L-Luena (Moxico) 11S47'00"-19E55'19"`,
        "   ALB: f-Fllake (Durres, 500kW) 41N22-19E30",
        "        s-Shijiak (Radio Tirana) (1x100kW = 2x50kW) 41N20-19E33",
        `   CHN: b-Beijing-Matoucun "572" (100 kW CNR1) 39N45-116E49`,
        `        s-Shijiazhuang "723" (Hebei; Nanpozhuang CRI 500 kW; Huikou CNR 100 kW) 38N13-114E06`,
        "   ROU: s-Saftica 100kW 44N38-27E05",
        "   E:   to-Torrejón de Ardoz (Pegaso, Pavon, Brujo) 40N30-03W27",
        "           Jota,Polar-Zaragoza; Perseo-Alcala de los Gazules 36N20-05W50",
        "   XYZ: n-   34N00-010E00",
        "        w-(500kW) 35N00-010E00",
      ]),
    );
    const name = (key: string) => sites.get(key)?.name;
    expect(name("AFG-k")).toBe("Kabul / Pol-e-Charkhi");
    expect(name("AFS")).toBe("Meyerton");
    expect(name("AGL-L")).toBe("Luena (Moxico)");
    expect(name("ALB-f")).toBe("Fllake (Durres)");
    expect(name("ALB-s")).toBe("Shijiak (Radio Tirana)");
    expect(name("CHN-b")).toBe("Beijing-Matoucun");
    expect(name("CHN-s")).toBe("Shijiazhuang (Hebei)");
    expect(name("ROU-s")).toBe("Saftica");
    // The wrapped line adds its coordinate and leaves the name alone.
    expect(sites.get("E-to")).toEqual({ country: "E", coords: [[40.5, -3.45], [36.3333, -5.8333]], name: "Torrejón de Ardoz (Pegaso, Pavon, Brujo)" });
    // No name, or only a technical note: no name key at all, before and after JSON.
    expect(sites.get("XYZ-n")).toEqual({ country: "XYZ", coords: [[34, 10]] });
    expect(sites.get("XYZ-w")).not.toHaveProperty("name");
    const back = sitesFromJson(JSON.parse(JSON.stringify(sitesToJson(sites))));
    expect(back.get("AFG-k")).toEqual(sites.get("AFG-k"));
    expect(back.get("XYZ-n")).not.toHaveProperty("name");
    expect(siteName("")).toBeUndefined();
    expect(siteName("Dural/Sydney NSW -33S41'55\"-151E03'20\"")).toBe("Dural/Sydney NSW");
  });

  // Value: protects=with no earlier table, a file without the site section or under the MIN_SITES floor throws (giving its count and the floor), so an error page never becomes the first table; fails_when=an error page or truncated first download is taken as the table; why_new=#72 D11; seam=none; no_claim=a broken file that still lists 1,000+ sites
  it("holds a first table to the floor", () => {
    expect(() => parseSites("<html>moved</html>")).toThrow(/no transmitter site section/);
    expect(() => parseSites(readme([], 300))).toThrow(/301 transmitter sites, under the first-parse floor of 1000/);
    expect(parseSites(readme([])).size).toBe(MIN_SITES + 1);
  });

  // Value: protects=against the last good table, a README cut off mid-table (under MIN_SHARE of its sites) is refused with both counts, while one with a few sites added or removed is taken; fails_when=a truncated download replaces the table, or EiBi's ordinary edits are refused; why_new=owner rule before /ship (#72); seam=none; no_claim=a cut that keeps 80%+ of the sites
  it("refuses a table cut short against the last good one", () => {
    const last = parseSites(readme([], 1_500));
    const lines = readme([], 1_500).split("\r\n");
    const cut = lines.slice(0, Math.floor(lines.length * 0.6)).join("\r\n");
    expect(() => parseSites(cut, last)).toThrow(
      new RegExp(`\\d+ transmitter sites, under ${MIN_SHARE * 100}% of the largest good table's ${last.size}`),
    );
    expect(parseSites(readme([], 1_480), last).size).toBe(1_481);
    expect(parseSites(readme([], 1_520), last).size).toBe(1_521);
    // A smaller table than the floor is fine once there's a last good one to compare with.
    const small = new Map(Array.from({ length: 450 }, (_, i) => [`ZZZ-${i}`, { country: "ZZZ", coords: [] }]));
    expect(parseSites(readme([], 400), small).size).toBe(401);
  });

  // Value: protects=a site keeps at most MAX_SITE_COORDS coordinates, counted across its own line and its wrapped lines, so a broken README can't make each answer's txSites row grow without bound, and the real table sits well under the cap; fails_when=the cap is missing, or applied per line so a long wrapped group gets past it; why_new=#72 follow-up TODO (owner D5); seam=reads eibi-snapshot.json; no_claim=which 20 of a longer group EiBi would want kept (the first 20 in the file)
  it("caps the coordinates one site keeps", () => {
    const at = (i: number) => `${i}N00-010E00`;
    const coords = Array.from({ length: 25 }, (_, i) => at(i + 1));
    const sites = parseSites(
      readme([`   USA: gr-Group ${coords.slice(0, 15).join(", ")}`, `        ${coords.slice(15).join(", ")}`]),
    );
    expect(sites.get("USA-gr")!.coords).toHaveLength(MAX_SITE_COORDS);
    expect(sites.get("USA-gr")!.coords.at(-1)).toEqual([MAX_SITE_COORDS, 10]);
    const largest = Math.max(...[...sitesFromJson(snapshot.sites).values()].map((s) => s.coords.length));
    expect(largest).toBeLessThan(MAX_SITE_COORDS);
  });

  // Value: protects=the bundled table is a parsed README: past MIN_SITES, case kept (CHN b and B differ), place names kept (D31), and stored in the exact form sitesToJson writes; fails_when=the snapshot is written by a broken parser, merges case, loses its sites, or was regenerated without names; why_new=#72 D2 (bundled fallback); seam=reads eibi-snapshot.json; no_claim=that the bundled table is current, or any one site's coordinates (they change with EiBi)
  it("bundles a real site table", () => {
    const sites = sitesFromJson(snapshot.sites);
    expect(sites.size).toBeGreaterThanOrEqual(MIN_SITES);
    expect(sites.get("CHN-b")).not.toEqual(sites.get("CHN-B"));
    expect(sitesToJson(sites)).toEqual(snapshot.sites);
    // D31: the bundled table carries place names, for the map's caption.
    expect(sites.get("D-n")?.name).toBe("Nauen");
    expect([...sites.values()].filter((s) => s.name).length).toBeGreaterThanOrEqual(MIN_SITES);
  });

  // Value: protects=a schedule row's Remarks become the README's keys: a plain code in the station's country (also written "-x", as on 4346 kHz NMC Fax "-pr" in b26), "/ABC" and "/ABC-x" in the host country, blank as the country itself, and anything else as no key; fails_when=a relay site is looked up in the station's country or a remark is misread as a code; why_new=#72 site keys; seam=none; no_claim=none beyond protects
  it("keys a schedule row's site", () => {
    expect(siteKey("RUS", "s")).toBe("RUS-s");
    expect(siteKey("G", "/RUS-s")).toBe("RUS-s");
    expect(siteKey("TWN", "/UZB")).toBe("UZB");
    expect(siteKey("TWN", " ")).toBe("TWN");
    expect(siteKey("CHN", "B")).toBe("CHN-B");
    expect(siteKey("USA", "-pr")).toBe("USA-pr");
    expect(siteKey("USA", "[0923]")).toBeUndefined();
  });

  // Value: protects=a lookup separates a placed site, a code the table lacks (key, no coordinates) and EiBi not saying which site (key null with the country: the relay host's for "/ABC", not the station's); fails_when=unknown sites look like lookup failures, a missing code is dropped, or a relay is filed under the station's country; why_new=#72 D12; seam=none; no_claim=none beyond protects
  it("looks up a key", () => {
    const sites = sitesFromJson({
      AFS: { country: "AFS", coords: [[-26.6, 28.1]] },
      "RUS-s": { country: "RUS", coords: [[53.3, 50.3]] },
    });
    expect(candidateFor(sites, "RUS-s", "G")).toEqual({ key: "RUS-s", coords: [[53.3, 50.3]] });
    expect(candidateFor(sites, "AFS", "AFS")).toEqual({ key: "AFS", coords: [[-26.6, 28.1]] });
    expect(candidateFor(sites, "RUS-q", "RUS")).toEqual({ key: "RUS-q", coords: [] });
    expect(candidateFor(sites, "TWN", "TWN")).toEqual({ key: null, country: "TWN", coords: [] });
    // A relay ("/UZB" on a Taiwanese station) with no default site names the host country, not the station's.
    expect(candidateFor(sites, "UZB", "TWN")).toEqual({ key: null, country: "UZB", coords: [] });
    expect(candidateFor(sites, undefined, "USA")).toEqual({ key: null, country: "USA", coords: [] });
  });
});

describe("placeName", () => {
  // Value: protects=the map's caption and headings show a place, never one of EiBi's notes (owner, 2026-12-03): links, "see …", "one of:", "N tx sites:", callsigns, coordinates written into the text, tails after a comma, and placeholders ("Unknown site", "Secret pirate site") all go, while a bracketed place or operator stays; fails_when=a rule is lost and "Nei Menggu network, see http://…" or "VKS737 Alice Springs NT" reaches a listener, or a comma inside brackets cuts the name mid-bracket; why_new=owner's site-name cleanup after T10 (D31); seam=none; no_claim=EiBi's future wording (the sweep below checks the bundled table only)
  it("keeps only the place from EiBi's text", () => {
    const cases: [string | undefined, string | undefined][] = [
      ["Nauen", "Nauen"],
      ["Nei Menggu network, see http://www.asiawaves.net/ for details", "Nei Menggu"],
      ["one of: Inskip (Lancashire)", "Inskip (Lancashire)"],
      ["Aero sites: Cape Pallarenda", "Cape Pallarenda"],
      ["University of California Davis, 6 tx sites: Bodega Bay", "Bodega Bay"],
      ["San Francisco Radio; one of: dx; HWA-m; ALS-ba; THA-hy", "San Francisco Radio"],
      ["La Habana sites Quivicán/Bejucal/Bauta", "La Habana"],
      ["VKS737 Alice Springs NT", "Alice Springs NT"],
      ["Joliet, IL (WO2XPY)", "Joliet"],
      ["Beijing-Chaoyang/Gaobeidian/Shuangqiao (CNR2-8)", "Beijing-Chaoyang/Gaobeidian/Shuangqiao"],
      ["Baoji-Xinjie (Shaanxi, CNR2 9820)", "Baoji-Xinjie (Shaanxi)"],
      ["Makurazaki (Kagoshima, Kyushu)", "Makurazaki (Kagoshima, Kyushu)"],
      ["Brasilia, Parque do Rodeador, DF", "Brasilia"],
      ["Trading sites, licensed until 2027: Kubota 35N26'47\"N-140E01'11\"/Minami-Boso", "Kubota"],
      ["Muan HFDL 35N1'56\"-126E14'19\"", "Muan HFDL"],
      ['"Huelva"', "Huelva"],
      ["valle de Urubamba, Cusco", "Valle de Urubamba"],
      ["Unknown site(s)", undefined],
      ["Secret pirate site", undefined],
      ["Varying site, see irts.ie", undefined],
      ['Ship position given as "99123 10456" meaning 12.3N-45.6E', undefined],
      ["VKS737 at sites va/ee/st/nc/ch/ct/pw/il/al/sb", undefined],
      ["CFG8525 ON", undefined],
      [undefined, undefined],
    ];
    for (const [raw, want] of cases) expect(placeName(raw), String(raw)).toBe(want);
  });

  // Value: protects=no bundled site name the page could show carries a link, a note's colon or semicolon, a power, a quote or a placeholder, and almost every site keeps a name; fails_when=a snapshot regenerated from a newer README brings a note shape the rules miss, or a rule starts dropping real names wholesale; why_new=owner's site-name cleanup after T10 (D31); seam=the bundled snapshot; no_claim=names in a fetched site table that differs from the bundle
  it("leaves no note in any bundled site's name", () => {
    const sites = sitesFromJson(snapshot.sites);
    const shown = [...sites.values()].map((s) => placeName(s.name)).filter((n) => n !== undefined);
    for (const n of shown) {
      expect(n, n).not.toMatch(/https?:|www\.|\bsee\b|[:;"]|\d\s*kW|^unknown|^secret|^varying/i);
      expect(n, n).toMatch(/^\p{Lu}/u);
    }
    expect(shown.length).toBeGreaterThan(sites.size * 0.95);
  });
});
