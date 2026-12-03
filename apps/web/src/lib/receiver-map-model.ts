/**
 * The receiver map's logic, kept apart from MapLibre so it can be tested:
 * which receivers become dots, how each one is drawn, what a click hits, and
 * whether the camera follows the receiver playing.
 */

import { greatCirclePath, type LatLon } from "./great-circle";
import { BEACONS, beaconOnBand, findBeacon, IBP_BANDS_KHZ } from "./ibp";
import { covers, isFull, receiverKey, type Receiver } from "./kiwi-list";
import { lettersOn, NAVTEX_STATIONS, onAirAnywhere, stationsFor, type NavtexStation } from "./navtex-stations";
import { isNight, type SunPosition } from "./solar";

export type Place = { host: string; port: number };

/** A receiver being tuned or played, as the page knows it. */
export type MapPlaying = Place & { phase: "connecting" | "listening" };

/** GeoJSON for the receivers with a position. Each feature's `key` is its MapLibre id (promoteId). */
export function receiverFeatures(receivers: readonly Receiver[]) {
  return {
    type: "FeatureCollection" as const,
    features: receivers.flatMap((r) =>
      r.lat === undefined || r.lon === undefined
        ? []
        : [
            {
              type: "Feature" as const,
              geometry: { type: "Point" as const, coordinates: [r.lon, r.lat] },
              properties: { key: receiverKey(r), full: isFull(r) },
            },
          ],
    ),
  };
}

/** Labels beside the listening dot (its name) and the last one ("last"). Connecting dots get none. */
export function markFeatures(receivers: readonly Receiver[], playing: MapPlaying | null, last: Place | null) {
  const marks: { r: Receiver; label: string; last: boolean }[] = [];
  const find = (p: Place) => receivers.find((r) => r.host === p.host && r.port === p.port);
  const listening = playing?.phase === "listening" ? find(playing) : undefined;
  if (listening) marks.push({ r: listening, label: shortName(listening.name), last: false });
  const lastR = last && !(playing && receiverKey(playing) === receiverKey(last)) ? find(last) : undefined;
  if (lastR) marks.push({ r: lastR, label: "last", last: true });
  return {
    type: "FeatureCollection" as const,
    features: marks.flatMap(({ r, label, last }) =>
      r.lat === undefined || r.lon === undefined
        ? []
        : [
            {
              type: "Feature" as const,
              geometry: { type: "Point" as const, coordinates: [r.lon, r.lat] },
              properties: { label, last },
            },
          ],
    ),
  };
}

/** Names longer than this are cut, with an ellipsis (design: 28ch). */
export const NAME_LIMIT = 28;

export function shortName(name: string): string {
  // By user-visible character (a flag or an emoji with a skin tone is one), never part of one.
  const chars =
    typeof Intl.Segmenter === "function"
      ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name), (s) => s.segment)
      : Array.from(name);
  return chars.length > NAME_LIMIT
    ? `${chars
        .slice(0, NAME_LIMIT - 1)
        .join("")
        .trimEnd()}…`
    : name;
}

/** How one dot is drawn; MapLibre feature state, read by the style's paint expressions. */
export type DotState = {
  night: boolean;
  outOfRange: boolean;
  full: boolean;
  phase: "connecting" | "listening" | null;
  last: boolean;
};

type StateInput = {
  sun: SunPosition | null;
  freqKhz: number;
  playing: MapPlaying | null;
  last: Place | null;
};

/** Every drawn receiver's dot state, by key. */
export function dotStates(receivers: readonly Receiver[], { sun, freqKhz, playing, last }: StateInput) {
  const playingKey = playing && receiverKey(playing);
  const lastKey = last && receiverKey(last);
  const states = new Map<string, DotState>();
  for (const r of receivers) {
    if (r.lat === undefined || r.lon === undefined) continue;
    const key = receiverKey(r);
    states.set(key, {
      night: sun ? isNight(r.lat, r.lon, sun) : false,
      outOfRange: !covers(r, freqKhz),
      full: isFull(r),
      phase: key === playingKey ? playing!.phase : null,
      last: key === lastKey && key !== playingKey,
    });
  }
  return states;
}

/**
 * The states that differ from what was applied last, so a minute tick or a
 * dial move touches only the dots that change. With no previous states (a new
 * list, which drops all feature state), every state is returned.
 */
export function changedStates(prev: ReadonlyMap<string, DotState> | null, next: ReadonlyMap<string, DotState>) {
  const changed: [string, DotState][] = [];
  for (const [key, state] of next) {
    const old = prev?.get(key);
    if (
      !old ||
      old.night !== state.night ||
      old.outOfRange !== state.outOfRange ||
      old.full !== state.full ||
      old.phase !== state.phase ||
      old.last !== state.last
    ) {
      changed.push([key, state]);
    }
  }
  return changed;
}

/** Most receivers a card lists before it asks you to zoom in. */
export const CARD_LIMIT = 10;

/** Hit radius in CSS pixels: a finger is wider than a pointer. */
export const HIT_RADIUS = { mouse: 10, touch: 22 } as const;

/** What a point mark on the map is (D11): a receiver (Listen) or a station site (Tune). */
export type MarkKind = "receiver" | "station";

/** A point mark where it's drawn on screen, in CSS pixels. */
export type ScreenMark = { key: string; kind: MarkKind; x: number; y: number };

/** The marks under a click, by kind: each list nearest first, cut at the card's limit. */
export type MarkHits = Record<MarkKind, { keys: string[]; more: boolean }>;

/**
 * The marks under a click (D11): every mark within `radius` pixels, nearest
 * first, so a site with several ports (or marks too close to tell apart)
 * lists them all, split by kind for the card's two sections ("Receivers" and
 * "On the air from here"), each cut at `limit` with `more` saying some were
 * left out. `keep` drops marks before anything is grouped (X1, E5): points on
 * the far side of the globe, and stations the Stations toggle hides; see
 * markFilter.
 */
export function hitMarks(
  marks: readonly ScreenMark[],
  at: { x: number; y: number },
  radius: number,
  keep: (m: ScreenMark) => boolean = () => true,
  limit = CARD_LIMIT,
): MarkHits {
  const near = marks
    .filter(keep)
    .map((m) => ({ key: m.key, kind: m.kind, d: Math.hypot(m.x - at.x, m.y - at.y) }))
    .filter((m) => m.d <= radius)
    .sort((a, b) => a.d - b.d || a.key.localeCompare(b.key));
  const of = (kind: MarkKind) => {
    const hits = near.filter((m) => m.kind === kind);
    return { keys: hits.slice(0, limit).map((m) => m.key), more: hits.length > limit };
  };
  return { receiver: of("receiver"), station: of("station") };
}

/**
 * Which marks a click or hover may hit (X1, E5, DD26): none on the far side
 * of the globe (`farSide`, the adapter's occlusion test; always false on the
 * flat map), and with the Stations toggle off no ordinary station. A site
 * scheduled on the dial (`onDial`, station-map-model's dialSummary) stays
 * drawn with the toggle off, so it stays clickable.
 */
export function markFilter(o: {
  farSide: (m: ScreenMark) => boolean;
  stationsShown: boolean;
  onDial: ReadonlySet<string>;
}): (m: ScreenMark) => boolean {
  return (m) => !o.farSide(m) && (m.kind !== "station" || o.stationsShown || o.onDial.has(m.key));
}

/**
 * The receivers under a click: hitMarks for receivers alone, for a caller
 * with no station layer. `keep` as hitMarks'.
 */
export function hitGroup(
  dots: readonly { key: string; x: number; y: number }[],
  at: { x: number; y: number },
  radius: number,
  limit = CARD_LIMIT,
  keep?: (m: ScreenMark) => boolean,
): { keys: string[]; more: boolean } {
  const marks = dots.map((d) => ({ key: d.key, kind: "receiver" as const, x: d.x, y: d.y }));
  return hitMarks(marks, at, radius, keep, limit).receiver;
}

/**
 * The IBP beacon layer (issue #59), while beacon mode is on: `atMs` is any
 * time in the slot to show (server clock), `selected` the callsign picked with
 * Listen, if any.
 */
export type BeaconLayer = {
  atMs: number;
  selected: string | null;
  /** Callsigns NCDXF lists as off the air (issue #69): drawn dim. */
  off?: readonly string[];
};

/**
 * All 18 beacons as points. The five on the air in the slot carry their
 * frequency in MHz, which the map shows beside the callsign; the rest are
 * drawn faint. The selected one is labeled whether it's on the air or not.
 * One NCDXF lists as off the air is dimmed, and never filled as on the air.
 */
export function beaconFeatures(layer: BeaconLayer) {
  const onAir = new Map(IBP_BANDS_KHZ.map((khz, b) => [beaconOnBand(layer.atMs, b).call, khz]));
  const off = new Set(layer.off ?? []);
  return {
    type: "FeatureCollection" as const,
    features: BEACONS.map((b) => {
      const khz = onAir.get(b.call);
      const selected = b.call === layer.selected;
      return {
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [b.lon, b.lat] },
        properties: {
          call: b.call,
          onAir: khz !== undefined && !off.has(b.call),
          off: off.has(b.call),
          selected,
          label:
            khz !== undefined
              ? `${b.call} ${(khz / 1000).toFixed(3)}${off.has(b.call) ? " off" : ""}`
              : selected
                ? b.call
                : "",
        },
      };
    }),
  };
}

/**
 * The NAVTEX station layer (#217), while the NAVTEX decoder is on: `khz` the
 * NAVTEX frequency tuned (null off all three), `heard` the letter of the last
 * message decoded and `heardKhz` the frequency it came in on (null off all
 * three), and `place` the position of the receiver that heard it, to tell
 * which station of several with that letter it was.
 */
export type NavtexLayer = { khz: number | null; heard: string | null; heardKhz: number | null; place?: LatLon };

/**
 * The stations that may have sent the last message: the one nearest the
 * receiver with its letter on the frequency it came in on, or with the
 * receiver's place unknown all of them; none when nothing on the air matches.
 */
export function navtexSenders(layer: NavtexLayer, stations: readonly NavtexStation[] = NAVTEX_STATIONS) {
  const { heard, heardKhz, place } = layer;
  return heard !== null && heardKhz !== null ? stationsFor(heard, heardKhz, place, stations) : [];
}

/**
 * Every NAVTEX station on the air on some frequency, as points. Those on the
 * air on the frequency tuned are filled and labeled with their letters there
 * ("E K" for Niton on 518); the rest are faint. The last message's possible
 * senders (navtexSenders) are marked `heard`.
 */
export function navtexFeatures(layer: NavtexLayer, stations: readonly NavtexStation[] = NAVTEX_STATIONS) {
  const { khz } = layer;
  const sent = new Set(navtexSenders(layer, stations));
  return {
    type: "FeatureCollection" as const,
    features: stations.filter(onAirAnywhere).map((s) => {
      const letters = khz === null ? [] : lettersOn(s, khz);
      return {
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [s.lon, s.lat] },
        properties: { onTuned: letters.length > 0, heard: sent.has(s), label: letters.join(" ") },
      };
    }),
  };
}

/**
 * The great-circle path from the selected beacon to the receiver playing or
 * connecting (the one Pick best is trying), as GeoJSON; empty with no beacon
 * selected or no receiver at a known place.
 */
export function beaconPathFeatures(
  layer: BeaconLayer | null,
  playing: MapPlaying | null,
  receivers: readonly Receiver[],
) {
  const beacon = layer?.selected ? findBeacon(layer.selected) : undefined;
  const key = playing && receiverKey(playing);
  const r = key ? receivers.find((x) => receiverKey(x) === key) : undefined;
  if (!beacon || !r || r.lat === undefined || r.lon === undefined)
    return { type: "FeatureCollection" as const, features: [] };
  return {
    type: "FeatureCollection" as const,
    features: [
      {
        type: "Feature" as const,
        geometry: {
          type: "MultiLineString" as const,
          coordinates: greatCirclePath(beacon, { lat: r.lat, lon: r.lon }),
        },
        properties: {},
      },
    ],
  };
}

/**
 * The camera follows the receiver playing until you pan or zoom; then it
 * stays put until you press Center.
 */
export type Follow = "follow" | "stay";

/**
 * Where the camera should go now, if anywhere: the receiver playing, while
 * following. Not one still connecting: a switch that fails mustn't move the
 * view away from where you were looking.
 */
export function cameraTarget(
  follow: Follow,
  playing: MapPlaying | null,
  receivers: readonly Receiver[],
): [number, number] | null {
  if (follow !== "follow" || playing?.phase !== "listening") return null;
  const key = receiverKey(playing);
  const r = receivers.find((x) => receiverKey(x) === key);
  return r && r.lat !== undefined && r.lon !== undefined ? [r.lon, r.lat] : null;
}

/** The closest a location move brings the camera (D14, CX1): far enough out that the tiles it loads don't show a neighbourhood. */
export const LOCATION_MAX_ZOOM = 4;

/**
 * Where the camera goes when the listener's location arrives (D9, D14), if
 * anywhere. Only for the first fix after "Show my location" is pressed
 * (`armed`; the caller disarms after asking, move or not). With the point
 * already in view, nothing. Else centre on it, panning only: never zooming
 * in, and never closer than LOCATION_MAX_ZOOM (a view closer than that zooms
 * out to it). A move counts as the listener's own (`follow: "stay"`): the
 * camera stops following the receiver playing until Center, as after a pan.
 * `inView` is the adapter's test: the map's bounds, or the globe's near side.
 */
export function locationCamera(
  armed: boolean,
  fix: LatLon | null,
  view: { zoom: number; inView: (p: LatLon) => boolean },
): { center: [number, number]; zoom: number; follow: Follow } | null {
  if (!armed || !fix || view.inView(fix)) return null;
  return { center: [fix.lon, fix.lat], zoom: Math.min(view.zoom, LOCATION_MAX_ZOOM), follow: "stay" };
}
