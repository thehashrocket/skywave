import { describe, expect, it } from "vitest";
import { buildStyle, DOT_LAYER, FALLBACK_TOKENS, LAYERS, resolveTokens, STATION_OPACITY, TILES_URL, TOKEN_VARS } from "./receiver-map-style";

describe("resolveTokens", () => {
  // Value: protects=the map takes the page's palette, and still draws when a token is missing; fails_when=blank getComputedStyle values (jsdom, a stylesheet that failed) reach MapLibre as "" colors; why_new=E2 (pure buildStyle with fallbacks); seam=the read function; no_claim=the browser's CSS cascade
  it("uses the page's values and falls back for blank ones", () => {
    const tokens = resolveTokens((name) => (name === TOKEN_VARS.sea ? " #000011 " : ""));
    expect(tokens).toEqual({ ...FALLBACK_TOKENS, sea: "#000011" });
  });
});

describe("buildStyle", () => {
  const style = buildStyle({ ...FALLBACK_TOKENS, land: "#123456", dot: "#abcdef" });
  const layer = (id: string) => style.layers.find((l) => l.id === id)!;

  // Value: protects=the base map is the minimal one (sea, land, coastline, borders) from OpenFreeMap, with no key; fails_when=roads/places/POIs creep in, or the tile source changes host; why_new=design decision 8; seam=none; no_claim=what the tiles contain
  it("draws only sea, land, coastlines and borders from OpenFreeMap", () => {
    expect(style.sources.openmaptiles).toEqual({ type: "vector", url: TILES_URL });
    const tileLayers = style.layers.filter((l) => "source" in l && l.source === "openmaptiles");
    expect(tileLayers.map((l) => ("source-layer" in l ? l["source-layer"] : null))).toEqual([
      "water",
      "water",
      "boundary",
    ]);
    expect(layer("land")).toMatchObject({ paint: { "background-color": "#123456" } });
  });

  // Value: protects=dot styling can be keyed by receiver (feature state needs stable ids); fails_when=promoteId is dropped and setFeatureState silently does nothing; why_new=R3; seam=none; no_claim=MapLibre's behaviour
  it("keys the receivers source by host:port and draws night under the dots", () => {
    expect(style.sources.receivers).toMatchObject({ type: "geojson", promoteId: "key" });
    const order = style.layers.map((l) => l.id);
    expect(order.indexOf("twilight")).toBeLessThan(order.indexOf("night"));
    expect(order.indexOf("night")).toBeLessThan(order.indexOf("receiver-dots"));
    expect(JSON.stringify(layer("receiver-dots"))).toContain("#abcdef");
  });

  // Value: protects=#217 NAVTEX stations draw over the receivers and under the beacons, in their own color, lettered only where a label is set; fails_when=the NAVTEX layers hide the beacons or sit under the receiver dots, take another layer's color, or label every station with an empty string; why_new=NAVTEX map layer (#217); seam=none; no_claim=MapLibre's behaviour
  it("draws NAVTEX stations between the receivers and the beacons", () => {
    expect(style.sources.navtex).toMatchObject({ type: "geojson" });
    const order = style.layers.map((l) => l.id);
    expect(order.indexOf("receiver-dots")).toBeLessThan(order.indexOf("navtex-dots"));
    expect(order.indexOf("navtex-dots")).toBeLessThan(order.indexOf("navtex-labels"));
    expect(order.indexOf("navtex-labels")).toBeLessThan(order.indexOf("beacon-dots"));
    expect(JSON.stringify(layer("navtex-dots"))).toContain(FALLBACK_TOKENS.navtex);
    expect(layer("navtex-labels")).toMatchObject({ filter: ["!=", ["get", "label"], ""] });
  });

  // Value: protects=DD24's stacking, bottom to top: accuracy ring, beacon path, ordinary stations, receivers, NAVTEX, beacons, scheduled-on-dial stations, the current receiver, labels, the listener's bullseye; fails_when=a reorder hides the playing receiver under a station, puts the dial's sites under the beacons, or buries the listener; why_new=DD24 (world map); seam=none; no_claim=MapLibre's collision placement
  it("stacks the world map's layers as DD24 orders them", () => {
    const order = style.layers.map((l) => l.id);
    const want = [
      "night",
      LAYERS.youRing,
      "beacon-path",
      LAYERS.stations,
      `${DOT_LAYER}-icons`,
      DOT_LAYER,
      "navtex-dots",
      "beacon-dots",
      "station-dial-ring",
      "station-dial",
      LAYERS.dialLabel,
      "receiver-current-icons",
      "receiver-current",
      "receiver-labels",
      "you-dot",
      "you-bullseye",
    ];
    const at = want.map((id) => order.indexOf(id));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(order.at(-1)).toBe("you-bullseye");
    expect(style.sources.stations).toMatchObject({ type: "geojson", promoteId: "key" });
  });

  // Value: protects=D39: every station mark has one opacity, never multiplied, and still reads at >= 3:1 against land, including the faintest (country-only, 60%) and world-zoom ordinary (70%) marks; fails_when=an opacity drops, or the station or land token changes, so a mark falls under 3:1; why_new=D39; seam=the dark palette's fallback tokens (kept equal to globals.css by globals.test.ts); no_claim=contrast over night shading or sea
  it("keeps every station mark at 3:1 or more on land", () => {
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const lum = (c: number[]) =>
      c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0);
    const over = (fg: number[], bg: number[], a: number) => fg.map((v, i) => v * a + bg[i]! * (1 - a));
    const land = rgb(FALLBACK_TOKENS.land);
    for (const a of [STATION_OPACITY.countryOnly, STATION_OPACITY.worldZoom, 1]) {
      const [hi, lo] = [lum(over(rgb(FALLBACK_TOKENS.station), land, a)), lum(land)].sort((x, y) => y - x);
      expect((hi! + 0.05) / (lo! + 0.05), `opacity ${a}`).toBeGreaterThanOrEqual(3);
    }
    // The ordinary layer's opacities are exactly these (no product of two).
    const text = JSON.stringify(layer(LAYERS.stations).paint);
    expect(text).toContain(String(STATION_OPACITY.countryOnly));
    expect(text).toContain(String(STATION_OPACITY.worldZoom));
  });
});
