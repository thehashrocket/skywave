/**
 * The receiver map's look: a minimal style on OpenFreeMap's vector tiles
 * (sea, land, coastlines and borders; no roads, places or POIs), the night
 * shading, and the dots. Pure, so it's tested without a browser; colors
 * come from the page's --map-* tokens.
 */

import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";
import { ICON_CSS_PX, ICONS } from "./map-icons";

export type MapTokens = {
  sea: string;
  land: string;
  rule: string;
  night: string;
  twilight: string;
  dot: string;
  playing: string;
  last: string;
  /** The ring round the listening dot. */
  needle: string;
  /** Labels on the listening and last dots. */
  label: string;
  /** IBP beacons and the path from the selected one. */
  beacon: string;
  /** NAVTEX stations (#217). */
  navtex: string;
  /** Transmitter sites on the air (DD13). */
  station: string;
  /** The listener's bullseye and accuracy ring (DD17). */
  you: string;
  /** The ring round a site scheduled on the dial's frequency (DD14). */
  strong: string;
};

/** The CSS custom property each token is read from. */
export const TOKEN_VARS: Record<keyof MapTokens, string> = {
  sea: "--map-sea",
  land: "--map-land",
  rule: "--map-rule",
  night: "--map-night",
  twilight: "--map-twilight",
  dot: "--map-dot",
  playing: "--map-playing",
  last: "--map-last",
  needle: "--needle",
  label: "--lamp",
  beacon: "--map-beacon",
  navtex: "--map-navtex",
  station: "--map-station",
  you: "--map-you",
  strong: "--text-strong",
};

/**
 * globals.css's dark-palette values, for when the stylesheet can't be read (tests,
 * a style that failed). globals.test.ts checks each against the stylesheet (D26).
 */
export const FALLBACK_TOKENS: MapTokens = {
  sea: "#0b1e24",
  land: "#1b3f4a",
  rule: "#2b5560",
  night: "rgba(0, 0, 0, 0.31)",
  twilight: "rgba(0, 0, 0, 0.2)",
  dot: "#d4e6d8",
  playing: "#f2c55c",
  last: "rgba(212, 230, 216, 0.45)",
  needle: "#c8322b",
  label: "#f2c55c",
  beacon: "#c19a4b",
  navtex: "#7fb8c9",
  station: "#c3b1e1",
  you: "#ffffff",
  strong: "#d4e6d8",
};

/** Reads the tokens through `read` (getComputedStyle in the browser); blank values fall back. */
export function resolveTokens(read: (name: string) => string): MapTokens {
  const tokens = { ...FALLBACK_TOKENS };
  for (const key of Object.keys(TOKEN_VARS) as (keyof MapTokens)[]) {
    const value = read(TOKEN_VARS[key]).trim();
    if (value) tokens[key] = value;
  }
  return tokens;
}

export const TILES_URL = "https://tiles.openfreemap.org/planet";
const GLYPHS_URL = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
/** OpenFreeMap serves Noto Sans; the page's Barlow isn't available as map glyphs. */
const LABEL_FONT = ["Noto Sans Bold"];

/** Source and layer ids the adapter updates. */
export const SOURCES = {
  twilight: "twilight",
  night: "night",
  receivers: "receivers",
  marks: "marks",
  beacons: "beacons",
  beaconPath: "beacon-path",
  navtex: "navtex",
  /** Transmitter sites on the air (station-map-model), keyed by site; `onDial` is feature-state. */
  stations: "stations",
  /** The listener's point (DD17), and the accuracy ring round it (D28). */
  you: "you",
  youRing: "you-ring",
} as const;
export const DOT_LAYER = "receiver-dots";

/** Layers the adapter changes at run time. */
export const LAYERS = {
  /** Ordinary station marks: hidden by the legend's Stations box (DD25, DD26). */
  stations: "stations",
  /** The dial-frequency label: its text is set to the dial's frequency (DD14). */
  dialLabel: "station-dial-label",
  /** The accuracy ring: hidden while under 8px on screen (D28). */
  youRing: "you-ring",
} as const;

/** From this zoom, icons replace dots and diamonds (D3, DD15); from BIG_ICON_ZOOM they're 18px, not 14 (DD12). */
export const ICON_ZOOM = 3;
export const BIG_ICON_ZOOM = 5;

/**
 * Station mark opacities (D39): each mark has one, never multiplied by another,
 * so every station stays >= 3:1 on land (receiver-map-style.test.ts). Ordinary
 * sites are 70% below ICON_ZOOM (DD25) and full above; country-only sites 60% at
 * every zoom (D25, D39); a site scheduled on the dial is always full.
 */
export const STATION_OPACITY = { worldZoom: 0.7, countryOnly: 0.6 } as const;
/** A scheduled-on-dial site is drawn this much larger (DD14). */
export const DIAL_SCALE = 1.4;

const state = (name: string): ExpressionSpecification => ["boolean", ["feature-state", name], false];
const phase: ExpressionSpecification = ["coalesce", ["feature-state", "phase"], "none"];
const tuned: ExpressionSpecification = ["!=", phase, "none"];
/** The receiver playing, being tried, or last played: drawn again on top (DD24). */
const current: ExpressionSpecification = ["any", tuned, state("last")];

/** Day dots are dimmer; night ones full strength; out of range overrides both. */
const markOpacity: ExpressionSpecification = ["case", tuned, 1, state("outOfRange"), 0.2, state("night"), 1, 0.55];

const emptyCollection = { type: "FeatureCollection" as const, features: [] };

const confidence: ExpressionSpecification = ["get", "confidence"];
const onDial = state("onDial");
/** A station's icon: a diamond at world zoom, a mast from ICON_ZOOM; solid, outlined or dashed by how well its place is known (DD15). */
const stationIcon: ExpressionSpecification = [
  "step",
  ["zoom"],
  ["match", confidence, "known", ICONS.diamondSolid, ICONS.diamondHollow],
  ICON_ZOOM,
  ["match", confidence, "known", ICONS.mastSolid, "approx", ICONS.mastOutline, ICONS.mastDashed],
];
/** The 18px images drawn at 14px between ICON_ZOOM and BIG_ICON_ZOOM (diamonds are their own 7px). */
const iconScale = (k: number): ExpressionSpecification => ["step", ["zoom"], k, ICON_ZOOM, (14 / ICON_CSS_PX) * k, BIG_ICON_ZOOM, k];

/** Receiver paint, shared by the ordinary layers and the copy drawn on top for the current receiver. */
function receiverLayers(t: MapTokens, id: string, only?: ExpressionSpecification): LayerSpecification[] {
  const gate = (paint: ExpressionSpecification): ExpressionSpecification => (only ? ["case", only, paint, 0] : paint);
  return [
    {
      id: `${id}-icons`,
      type: "symbol",
      source: SOURCES.receivers,
      minzoom: ICON_ZOOM,
      layout: {
        "icon-image": ICONS.radio,
        "icon-size": iconScale(1),
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
      paint: {
        "icon-color": ["case", ["==", phase, "listening"], t.playing, t.dot],
        // A full receiver's cabinet is faint inside its ring.
        "icon-opacity": gate(["case", ["==", phase, "listening"], 1, ["any", ["==", phase, "connecting"], state("full")], 0.35, markOpacity]),
        "icon-halo-color": t.sea,
        "icon-halo-width": 1,
      },
    },
    {
      id,
      type: "circle",
      source: SOURCES.receivers,
      paint: {
        // Playback starting gets one brief, larger dot (ReceiverMap clears it). From
        // ICON_ZOOM the circle is only the ring round the icon (X7).
        "circle-radius": ["step", ["zoom"], ["case", state("emphasis"), 9, tuned, 6, 4], ICON_ZOOM, ["case", state("emphasis"), 14, 11]],
        "circle-color": ["case", ["==", phase, "listening"], t.playing, t.dot],
        // Full and connecting dots are rings.
        "circle-opacity": [
          "step",
          ["zoom"],
          gate(["case", ["==", phase, "listening"], 1, ["any", ["==", phase, "connecting"], state("full")], 0, markOpacity]),
          ICON_ZOOM,
          0,
        ],
        "circle-stroke-color": [
          "case",
          ["==", phase, "listening"],
          t.needle,
          ["==", phase, "connecting"],
          t.playing,
          state("last"),
          t.last,
          state("full"),
          t.dot,
          t.sea,
        ],
        "circle-stroke-width": [
          "step",
          ["zoom"],
          ["case", tuned, 1.5, state("full"), 1.5, ["any", state("last"), state("night")], 1, 0],
          ICON_ZOOM,
          ["case", tuned, 1.5, state("full"), 1.5, state("last"), 1, 0],
        ],
        "circle-stroke-opacity": gate(markOpacity),
      },
    },
  ];
}

export function buildStyle(t: MapTokens): StyleSpecification {
  return {
    version: 8,
    glyphs: GLYPHS_URL,
    sources: {
      openmaptiles: { type: "vector", url: TILES_URL },
      [SOURCES.twilight]: { type: "geojson", data: emptyCollection },
      [SOURCES.night]: { type: "geojson", data: emptyCollection },
      [SOURCES.receivers]: { type: "geojson", data: emptyCollection, promoteId: "key" },
      [SOURCES.marks]: { type: "geojson", data: emptyCollection },
      [SOURCES.beacons]: { type: "geojson", data: emptyCollection },
      [SOURCES.beaconPath]: { type: "geojson", data: emptyCollection },
      [SOURCES.navtex]: { type: "geojson", data: emptyCollection },
      [SOURCES.stations]: { type: "geojson", data: emptyCollection, promoteId: "key" },
      [SOURCES.you]: { type: "geojson", data: emptyCollection },
      [SOURCES.youRing]: { type: "geojson", data: emptyCollection },
    },
    layers: [
      { id: "land", type: "background", paint: { "background-color": t.land } },
      {
        id: "water",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "water",
        filter: ["!=", ["get", "brunnel"], "tunnel"],
        paint: { "fill-color": t.sea },
      },
      {
        id: "coastline",
        type: "line",
        source: "openmaptiles",
        "source-layer": "water",
        filter: ["!=", ["get", "brunnel"], "tunnel"],
        paint: { "line-color": t.rule, "line-width": 0.5 },
      },
      {
        id: "borders",
        type: "line",
        source: "openmaptiles",
        "source-layer": "boundary",
        filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
        paint: { "line-color": t.rule, "line-width": 0.5 },
      },
      // After sunset (lighter), then after civil twilight on top: 0.45 together.
      { id: "twilight", type: "fill", source: SOURCES.twilight, paint: { "fill-color": t.twilight } },
      { id: "night", type: "fill", source: SOURCES.night, paint: { "fill-color": t.night } },
      // Bottom to top from here as DD24 orders them: accuracy ring, beacon path, ordinary
      // stations, ordinary receivers, NAVTEX, beacons, scheduled-on-dial stations, the
      // current receiver with its rings, the listener's bullseye.
      // DD17: 1px white at 40%, sized to the reported accuracy (D28; hidden under 8px by the adapter).
      {
        id: LAYERS.youRing,
        type: "line",
        source: SOURCES.youRing,
        paint: { "line-color": t.you, "line-width": 1, "line-opacity": 0.4 },
      },
      // The selected beacon's path, under the receiver dots so it ends beneath the receiver, not over it.
      {
        id: "beacon-path",
        type: "line",
        source: SOURCES.beaconPath,
        layout: { "line-cap": "round" },
        paint: { "line-color": t.beacon, "line-width": 1.5, "line-dasharray": [2, 2] },
      },
      // Ordinary stations (DD15, DD25, D39). A site on the dial is drawn by the layers further up instead.
      {
        id: LAYERS.stations,
        type: "symbol",
        source: SOURCES.stations,
        layout: {
          "icon-image": stationIcon,
          "icon-size": iconScale(1),
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
        paint: {
          "icon-color": t.station,
          "icon-opacity": [
            "step",
            ["zoom"],
            ["case", onDial, 0, ["==", confidence, "country"], STATION_OPACITY.countryOnly, STATION_OPACITY.worldZoom],
            ICON_ZOOM,
            ["case", onDial, 0, ["==", confidence, "country"], STATION_OPACITY.countryOnly, 1],
          ],
          "icon-halo-color": t.sea,
          "icon-halo-width": 1,
        },
      },
      ...receiverLayers(t, DOT_LAYER),
      // NAVTEX stations (#217), over the receivers and under the beacons: filled and lettered
      // on the frequency tuned, a faint ring otherwise; the one the last message names larger, ringed in red.
      {
        id: "navtex-dots",
        type: "circle",
        source: SOURCES.navtex,
        paint: {
          "circle-radius": ["case", ["get", "heard"], 7, ["get", "onTuned"], 4.5, 3],
          "circle-color": t.navtex,
          "circle-opacity": ["case", ["get", "onTuned"], 1, 0],
          "circle-stroke-color": ["case", ["get", "heard"], t.needle, t.navtex],
          "circle-stroke-width": ["case", ["get", "heard"], 2, 1.5],
          "circle-stroke-opacity": ["case", ["any", ["get", "onTuned"], ["get", "heard"]], 1, 0.45],
        },
      },
      {
        id: "navtex-labels",
        type: "symbol",
        source: SOURCES.navtex,
        filter: ["!=", ["get", "label"], ""],
        layout: {
          "text-field": ["get", "label"],
          "text-font": LABEL_FONT,
          "text-size": 11,
          "text-anchor": "left",
          "text-offset": [0.8, 0],
          "text-allow-overlap": false,
        },
        paint: { "text-color": t.navtex, "text-halo-color": t.sea, "text-halo-width": 1 },
      },
      // Beacons, over the receivers: filled while on the air, a faint ring otherwise; the selected one larger, ringed in red.
      // One NCDXF lists as off the air (#69) is dimmer still, and never filled.
      {
        id: "beacon-dots",
        type: "circle",
        source: SOURCES.beacons,
        paint: {
          "circle-radius": ["case", ["get", "selected"], 7, ["get", "onAir"], 5, 3.5],
          "circle-color": t.beacon,
          "circle-opacity": ["case", ["get", "onAir"], 1, 0],
          "circle-stroke-color": ["case", ["get", "selected"], t.needle, t.beacon],
          "circle-stroke-width": ["case", ["get", "selected"], 2, 1.5],
          "circle-stroke-opacity": [
            "case",
            ["get", "off"],
            0.25,
            ["any", ["get", "onAir"], ["get", "selected"]],
            1,
            0.6,
          ],
        },
      },
      {
        id: "beacon-labels",
        type: "symbol",
        source: SOURCES.beacons,
        filter: ["!=", ["get", "label"], ""],
        layout: {
          "text-field": ["get", "label"],
          "text-font": LABEL_FONT,
          "text-size": 11,
          "text-anchor": "right",
          "text-offset": [-0.8, 0],
          "text-allow-overlap": false,
        },
        paint: {
          "text-color": t.beacon,
          "text-opacity": ["case", ["get", "off"], 0.45, 1],
          "text-halo-color": t.sea,
          "text-halo-width": 1,
        },
      },
      // Sites scheduled on the dial's frequency (DD14): 1.4x, full strength, a 2px
      // --text-strong ring and the frequency. Every site is in these layers, shown only
      // while its onDial state is set (layout can't read feature-state, X6).
      {
        id: "station-dial-ring",
        type: "circle",
        source: SOURCES.stations,
        paint: {
          "circle-radius": ["step", ["zoom"], 7, ICON_ZOOM, 11, BIG_ICON_ZOOM, 14],
          "circle-opacity": 0,
          "circle-stroke-color": t.strong,
          "circle-stroke-width": 2,
          "circle-stroke-opacity": ["case", onDial, 1, 0],
        },
      },
      {
        id: "station-dial",
        type: "symbol",
        source: SOURCES.stations,
        layout: {
          "icon-image": stationIcon,
          "icon-size": iconScale(DIAL_SCALE),
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
        paint: {
          "icon-color": t.station,
          "icon-opacity": ["case", onDial, 1, 0],
          "icon-halo-color": t.sea,
          "icon-halo-width": 1,
        },
      },
      {
        id: LAYERS.dialLabel,
        type: "symbol",
        source: SOURCES.stations,
        layout: {
          // The adapter sets the dial's frequency here ("9,535").
          "text-field": "",
          "text-font": LABEL_FONT,
          "text-size": 11,
          "text-anchor": "left",
          "text-offset": [1.2, 0],
          "text-allow-overlap": true,
          "text-ignore-placement": true,
        },
        paint: { "text-color": t.station, "text-opacity": ["case", onDial, 1, 0], "text-halo-color": t.sea, "text-halo-width": 1 },
      },
      ...receiverLayers(t, "receiver-current", current),
      {
        id: "receiver-labels",
        type: "symbol",
        source: SOURCES.marks,
        layout: {
          "text-field": ["get", "label"],
          "text-font": LABEL_FONT,
          "text-size": 12,
          // One line: names are already cut to 28 characters.
          "text-max-width": 30,
          "text-transform": "uppercase",
          "text-anchor": "left",
          "text-offset": [0.8, 0],
          "text-allow-overlap": true,
        },
        paint: {
          "text-color": ["case", ["get", "last"], t.last, t.label],
          "text-halo-color": t.sea,
          "text-halo-width": 1,
        },
      },
      // The listener (DD17): a 5px white dot, a 2px sea gap, a 1.5px white ring; on top of everything.
      {
        id: "you-dot",
        type: "circle",
        source: SOURCES.you,
        paint: { "circle-radius": 5, "circle-color": t.you, "circle-stroke-color": t.sea, "circle-stroke-width": 2 },
      },
      {
        id: "you-bullseye",
        type: "circle",
        source: SOURCES.you,
        paint: { "circle-radius": 7.75, "circle-opacity": 0, "circle-stroke-color": t.you, "circle-stroke-width": 1.5 },
      },
    ],
  };
}
