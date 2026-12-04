"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import {
  getVersion,
  Map as MapLibreMap,
  NavigationControl,
  setWorkerUrl,
  type ErrorEvent,
  type GeoJSONSource,
  type MapMouseEvent,
} from "maplibre-gl";
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { receiverKey, type Receiver } from "@/lib/kiwi-list";
import {
  beaconFeatures,
  beaconPathFeatures,
  cameraTarget,
  changedStates,
  dotStates,
  HIT_RADIUS,
  hitMarks,
  locationCamera,
  markFeatures,
  markFilter,
  navtexFeatures,
  receiverFeatures,
  shortName,
  type BeaconLayer,
  type NavtexLayer,
  type DotState,
  type Follow,
  type MapPlaying,
  type Place,
  type ScreenMark,
} from "@/lib/receiver-map-model";
import { allIcons, ICON_PIXEL_RATIO } from "@/lib/map-icons";
import { buildStyle, LAYERS, resolveTokens, SOURCES } from "@/lib/receiver-map-style";
import { formatHostPort } from "@/lib/receiver";
import { darkRegion, darkRegionGlobe, NIGHT_ELEVATION, TWILIGHT_ELEVATION, type SunPosition } from "@/lib/solar";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { distanceKm, EARTH_RADIUS_KM } from "@/lib/great-circle";
import { siteRows, type StationRow, type StationSite, type stationFeatures } from "@/lib/station-map-model";
import { metersPerPixelAt, ringShown } from "@/lib/use-listener-location";
import type { Projection, useWorldMapLayers } from "@/lib/use-world-map-layers";
import { MapStationRows } from "./MapStationRows";

// maplibre-gl 6 expects its worker beside its own module, which the bundler
// doesn't copy; the app serves it (app/vendor/maplibre). The version in the
// path keeps a cached worker from pairing with a newer page after an upgrade.
const WORKER_URL = `/vendor/maplibre/${getVersion()}/maplibre-gl-worker.mjs`;
setWorkerUrl(WORKER_URL);

/**
 * After a failed start: whether the server says this page's worker is gone (410: an
 * upgrade deploy replaced maplibre-gl), which a reload fixes and Retry may not. Any
 * other answer, or none (offline), is not "gone".
 */
export async function workerGone(): Promise<boolean> {
  try {
    const res = await fetch(WORKER_URL, { method: "HEAD", cache: "no-store" });
    return res.status === 410;
  } catch {
    return false;
  }
}

/** The first view: the whole inhabited world. */
const WORLD: [[number, number], [number, number]] = [
  [-180, -58],
  [180, 75],
];
/** This many tile errors within the window and the map gives up. */
const TILE_ERROR_LIMIT = 5;
const TILE_ERROR_WINDOW_MS = 30_000;
/** Visible time for a map to draw its receivers; past it, it isn't going to (a hung request has no timeout of its own). */
export const LOAD_TIMEOUT_MS = 30_000;
/** At or below this width the attribution starts folded (MapLibre's own compact threshold). */
const NARROW_MAP_PX = 640;
/** How long the listening dot is emphasised when playback starts. */
export const EMPHASIS_MS = 600;

export type ReceiverMapProps = {
  receivers: readonly Receiver[];
  freqKhz: number;
  sun: SunPosition | null;
  playing: MapPlaying | null;
  last: Place | null;
  follow: Follow;
  /** Changes each time Center is pressed, so the camera goes back even if it's already following. */
  centerRequest: number;
  onUserMove: () => void;
  onListen: (r: Receiver) => void;
  /**
   * The map can't be drawn; the reason is shown to the user. `workerCheck`: settles true if
   * the server says its worker is from before a deploy, so only a reload helps. It is handed
   * up rather than awaited here because the caller removes this map as soon as it fails.
   */
  onFail: (reason: string, workerCheck?: Promise<boolean>) => void;
  /** The IBP beacons to draw, while beacon mode is on; a new object each slot. */
  beacons?: BeaconLayer | null;
  /** The NAVTEX stations to draw, while the NAVTEX decoder is on (#217). */
  navtex?: NavtexLayer | null;
  /** Transmitter sites on the air (station-map-model), stable within a minute (P1). */
  stationLayer?: ReturnType<typeof stationFeatures> | null;
  stationSites?: readonly StationSite[];
  /** Sites scheduled on the dial's frequency: lit by feature-state (DD14, X6). */
  dialKeys?: ReadonlySet<string>;
  /** The legend's Stations box (DD25): off hides ordinary stations, never the lit ones (DD26). */
  stationsShown?: boolean;
  /** The listener's point and accuracy ring, while shown (D4, DD17). */
  you?: WorldYou | null;
  projection?: Projection;
  /** Changes each time Show my location is pressed: the first fix after it may move the camera (D9, D14). */
  locateRequest?: number;
  /** The last press a map already moved for, so a Retry's new map doesn't move again for it. */
  locateHandled?: number;
  /** The first fix after a press was handled (moved for, or already in view). */
  onLocateHandled?: (request: number) => void;
  /** A caption name pressed: pan there, never zoom (DD4, D14). */
  panRequest?: { lon: number; lat: number; n: number } | null;
  /** Tune on a station row (D8). */
  onTune?: (row: StationRow, site: StationSite) => void;
};

/** The listener's layer data, as useWorldMapLayers builds it. */
export type WorldYou = NonNullable<ReturnType<typeof useWorldMapLayers>["you"]>;

const NO_FEATURES = { type: "FeatureCollection" as const, features: [] };
const NO_SITES: readonly StationSite[] = [];
const NO_KEYS: ReadonlySet<string> = new Set();
/** Points further than this from the globe's centre are on its far side (X1). */
const HORIZON_KM = (Math.PI / 2) * EARTH_RADIUS_KM;
/** The first globe view, with nothing playing (DD23). */
const GLOBE_HOME: [number, number] = [0, 20];

/**
 * An open card: the receivers and station sites it lists, nearest first (D11).
 * It keeps the sites as they were when opened, so a slot ending marks its row
 * "Ended" instead of pulling it from under the listener (DD10).
 */
type Card = {
  receiver: { keys: string[]; more: boolean };
  station: { keys: string[]; more: boolean };
  sites: readonly StationSite[];
};

/** The zoom at which the globe fills about 90% of a frame this tall (DD23). */
export function globeFillZoom(heightPx: number): number {
  // A globe at zoom z is 512·2^z/π pixels across.
  return Math.log2((0.9 * heightPx * Math.PI) / 512);
}

/**
 * The MapLibre adapter. Loaded only once the page admits the map, and kept
 * mounted from then on; everything it decides comes from receiver-map-model.
 * Memoized: the page re-renders on every S-meter update, and all its props are stable.
 */
export default memo(function ReceiverMap({
  receivers,
  freqKhz,
  sun,
  playing,
  last,
  follow,
  centerRequest,
  onUserMove,
  onListen,
  onFail,
  beacons = null,
  navtex = null,
  stationLayer = null,
  stationSites = NO_SITES,
  dialKeys = NO_KEYS,
  stationsShown = true,
  you = null,
  projection = "flat",
  locateRequest = 0,
  locateHandled = 0,
  onLocateHandled,
  panRequest = null,
  onTune,
}: ReceiverMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [tooltip, setTooltip] = useState<{ key: string; text: string; x: number; y: number } | null>(null);
  // Bumped on camera moves while a card is open, so the card follows its dot.
  const [, setMoved] = useState(0);
  const applied = useRef<Map<string, DotState> | null>(null);
  const callbacks = useRef({ onUserMove, onFail, onLocateHandled });
  callbacks.current = { onUserMove, onFail, onLocateHandled };
  const siteByKey = useMemo(() => new Map(stationSites.map((s) => [s.key, s])), [stationSites]);
  // What the click and hover handlers (set up once) read.
  const marksRef = useRef({ sites: stationSites, siteByKey, dialKeys, stationsShown, projection });
  marksRef.current = { sites: stationSites, siteByKey, dialKeys, stationsShown, projection };
  // Re-checks whether the accuracy ring is big enough to draw (E4).
  const ringCheck = useRef(() => {});
  // Set just before the map is removed: cleanups that run after must leave it alone.
  const removed = useRef(false);
  const openCard = useRef(false);
  openCard.current = card !== null;

  const byKey = useMemo(() => new Map(receivers.map((r) => [receiverKey(r), r])), [receivers]);
  const drawn = useMemo(() => receivers.filter((r) => r.lat !== undefined && r.lon !== undefined), [receivers]);
  const drawnRef = useRef(drawn);
  drawnRef.current = drawn;

  const region = () => containerRef.current?.closest<HTMLElement>("[data-map-region]") ?? null;
  /** Closes the card; if focus was in it, it goes to the map rather than the page. */
  const closeCard = () => {
    const hadFocus = cardRef.current?.contains(document.activeElement) ?? false;
    setCard(null);
    if (hadFocus) region()?.focus();
  };

  // Create the map once; remove it (and its WebGL context) on unmount, which
  // is also how Retry starts over.
  useEffect(() => {
    const container = containerRef.current!;
    removed.current = false;
    let created: MapLibreMap;
    try {
      created = new MapLibreMap({
        container,
        style: buildStyle(resolveTokens((name) => getComputedStyle(container).getPropertyValue(name))),
        bounds: WORLD,
        cooperativeGestures: true,
        attributionControl: { compact: true },
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        renderWorldCopies: false,
      });
    } catch {
      callbacks.current.onFail("this browser can't draw it (WebGL is off or unsupported)");
      return;
    }
    created.addControl(new NavigationControl({ showCompass: false }), "bottom-right");
    created.touchZoomRotate.disableRotation();
    // The picture says nothing to a screen reader (the table is the accessible
    // list); the zoom and attribution controls beside it stay reachable.
    const canvas = created.getCanvas();
    canvas.setAttribute("aria-hidden", "true");
    canvas.tabIndex = -1;

    let failed = false;
    const fail = (reason: string, beforeDrawn: boolean) => {
      if (failed) return;
      failed = true;
      // Said at once. Before this map has drawn, with the check of whether its worker is
      // from before a deploy (one HEAD); once it has drawn, the worker ran, so a later
      // failure (tiles, a lost context) isn't the worker's and offers no reload.
      callbacks.current.onFail(reason, beforeDrawn ? workerGone() : undefined);
    };
    const stopWatching = watchLoad(created, fail);
    // Dots and the greyline go up as soon as the style (and with it their
    // sources) is in; base tiles fill in behind them, however slowly.
    created.on("style.load", () => {
      // The radio, mast and diamond icons (D10): single-colour SDF images, tinted by the style.
      for (const [id, image] of allIcons()) {
        if (!created.hasImage(id)) created.addImage(id, image, { sdf: true, pixelRatio: ICON_PIXEL_RATIO });
      }
      setMap(created);
    });
    foldAttributionOnce(created, container);
    // Only the user's own pans and zooms stop the camera following; ours carry no originalEvent.
    for (const type of ["dragstart", "zoomstart"] as const) {
      created.on(type, (e: { originalEvent?: unknown }) => {
        if (e.originalEvent) callbacks.current.onUserMove();
      });
    }
    created.on("move", () => {
      if (openCard.current) setMoved((n) => n + 1);
    });
    // The tooltip is placed for the camera it was drawn under.
    created.on("movestart", () => setTooltip(null));
    created.on("moveend", () => ringCheck.current());

    // Every receiver and station where it's drawn now, with where it is on Earth for the far-side test.
    const project = () => {
      const marks: ScreenMark[] = [];
      const places = new Map<string, { lat: number; lon: number }>();
      for (const r of drawnRef.current) {
        const p = created.project([r.lon!, r.lat!]);
        const key = receiverKey(r);
        marks.push({ key, kind: "receiver", x: p.x, y: p.y });
        places.set(key, { lat: r.lat!, lon: r.lon! });
      }
      for (const s of marksRef.current.sites) {
        const p = created.project([s.lon, s.lat]);
        marks.push({ key: s.key, kind: "station", x: p.x, y: p.y });
        places.set(s.key, s);
      }
      return { marks, places };
    };
    // Hidden stations (DD26) and anything behind the globe (X1) can't be hit (E5).
    const keep = (places: Map<string, { lat: number; lon: number }>) => {
      const { projection: proj, stationsShown: shown, dialKeys: onDial } = marksRef.current;
      const centre = proj === "globe" ? created.getCenter() : null;
      return markFilter({
        farSide: (m) => !!centre && distanceKm({ lat: centre.lat, lon: centre.lng }, places.get(m.key)!) > HORIZON_KM,
        stationsShown: shown,
        onDial,
      });
    };
    created.on("click", (e) => {
      // Some browsers deliver a tap's click without a pointerType; then go by the device.
      const pointerType = (e.originalEvent as PointerEvent).pointerType;
      const touch = pointerType
        ? pointerType === "touch"
        : typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
      const { marks, places } = project();
      const hits = hitMarks(marks, e.point, touch ? HIT_RADIUS.touch : HIT_RADIUS.mouse, keep(places));
      const sites = hits.station.keys.map((k) => marksRef.current.siteByKey.get(k)!).filter(Boolean);
      setTooltip(null);
      setCard(hits.receiver.keys.length || sites.length ? { ...hits, sites } : null);
    });
    // Hover: one hit test per frame, at the pointer's latest position; the
    // tooltip sits on the mark, so it only changes between marks.
    let hoverFrame = 0;
    let hoverPoint = { x: 0, y: 0 };
    created.on("mousemove", (e: MapMouseEvent) => {
      hoverPoint = e.point;
      if (hoverFrame) return;
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0;
        const { marks, places } = project();
        const hits = hitMarks(marks, hoverPoint, HIT_RADIUS.mouse, keep(places), 1);
        const key = hits.receiver.keys[0] ?? hits.station.keys[0];
        canvas.style.cursor = key ? "pointer" : "";
        const mark = key ? marks.find((m) => m.key === key) : undefined;
        const text = !mark
          ? ""
          : mark.kind === "station"
            ? (marksRef.current.siteByKey.get(mark.key)?.label ?? "")
            : (drawnRef.current.find((r) => receiverKey(r) === mark.key)?.name ?? mark.key);
        setTooltip((t) => (mark ? (t?.key === mark.key ? t : { key: mark.key, text, x: mark.x, y: mark.y }) : null));
      });
    });
    created.on("mouseout", () => {
      cancelAnimationFrame(hoverFrame);
      hoverFrame = 0;
      setTooltip(null);
    });

    return () => {
      stopWatching();
      cancelAnimationFrame(hoverFrame);
      setMap(null);
      applied.current = null;
      removed.current = true;
      created.remove();
    };
  }, []);

  // A new list: set its dots and re-apply every state (R3; cheap, and safe whether or not MapLibre kept them).
  useEffect(() => {
    if (!map) return;
    (map.getSource(SOURCES.receivers) as GeoJSONSource).setData(receiverFeatures(drawn));
    applied.current = null;
  }, [map, drawn]);

  // Dot states: only the ones that changed, at most once per frame (dial drags).
  useEffect(() => {
    if (!map) return;
    const frame = requestAnimationFrame(() => {
      const next = dotStates(drawn, { sun, freqKhz, playing, last });
      for (const [key, s] of changedStates(applied.current, next)) {
        map.setFeatureState({ source: SOURCES.receivers, id: key }, { ...s, phase: s.phase ?? "none" });
      }
      applied.current = next;
    });
    return () => cancelAnimationFrame(frame);
  }, [map, drawn, sun, freqKhz, playing, last]);

  // The greyline, each minute; on the globe its shading reaches the poles (D5).
  useEffect(() => {
    if (!map || !sun) return;
    const region = projection === "globe" ? darkRegionGlobe : darkRegion;
    for (const [source, elevation] of [
      [SOURCES.twilight, NIGHT_ELEVATION],
      [SOURCES.night, TWILIGHT_ELEVATION],
    ] as const) {
      (map.getSource(source) as GeoJSONSource).setData({
        type: "Feature",
        properties: {},
        geometry: { type: "MultiPolygon", coordinates: region(sun, elevation) },
      });
    }
  }, [map, sun, projection]);

  // Flat or Globe (D5). Switching to the globe keeps the centre, at a zoom where
  // the sphere about fills the frame; the first globe view turns to the receiver
  // playing, else 20°N 0° (DD23). No animation: the switch is instant.
  const globeSeen = useRef(false);
  useEffect(() => {
    if (!map) return;
    map.setProjection({ type: projection === "globe" ? "globe" : "mercator" });
    if (projection === "globe") {
      const height = containerRef.current?.clientHeight || 300;
      const zoom = Math.max(map.getZoom(), globeFillZoom(height));
      const first = !globeSeen.current;
      globeSeen.current = true;
      const home = first ? (cameraTarget("follow", playing, drawnRef.current) ?? GLOBE_HOME) : undefined;
      map.jumpTo(home ? { center: home, zoom } : { zoom });
    }
    ringCheck.current();
    // playing is read only for the first globe view.
  }, [map, projection]);

  // The station layer: rebuilt only when its sites change (once a minute at most, P1).
  useEffect(() => {
    if (!map) return;
    (map.getSource(SOURCES.stations) as GeoJSONSource).setData(stationLayer ?? NO_FEATURES);
  }, [map, stationLayer]);
  // Sites scheduled on the dial: only the states that changed (X6), so a dial drag never
  // rebuilds the layer. MapLibre keeps feature-state across setData, so the keys lit last
  // time are cleared even after a new minute's layer, or a site still on the air on other
  // frequencies would keep its ring.
  const litDial = useRef<{ keys: ReadonlySet<string>; layer: unknown }>({ keys: new Set(), layer: undefined });
  useEffect(() => {
    if (!map) return;
    const { keys: prev, layer } = litDial.current;
    // A new layer may bring a lit site's feature for the first time: set them all again.
    const all = layer !== stationLayer;
    for (const key of prev)
      if (!dialKeys.has(key)) map.setFeatureState({ source: SOURCES.stations, id: key }, { onDial: false });
    for (const key of dialKeys) {
      if (all || !prev.has(key)) map.setFeatureState({ source: SOURCES.stations, id: key }, { onDial: true });
    }
    litDial.current = { keys: dialKeys, layer: stationLayer };
  }, [map, stationLayer, dialKeys]);
  // The lit sites' label: the dial's frequency (DD14).
  useEffect(() => {
    if (!map) return;
    map.setLayoutProperty(
      LAYERS.dialLabel,
      "text-field",
      freqKhz.toLocaleString("en-US", { maximumFractionDigits: 2 }),
    );
  }, [map, freqKhz]);
  // The legend's Stations box (DD25, DD26): the lit sites draw in their own layers and stay.
  useEffect(() => {
    if (!map) return;
    map.setLayoutProperty(LAYERS.stations, "visibility", stationsShown ? "visible" : "none");
  }, [map, stationsShown]);

  // The listener (DD17): the point, and the accuracy ring only while it's 8px or more across (D28, E4).
  const youRef = useRef(you);
  youRef.current = you;
  useEffect(() => {
    if (!map) return;
    ringCheck.current = () => {
      const fix = youRef.current?.ring && youRef.current.fix;
      const shown = !!fix && ringShown(fix.accuracy, metersPerPixelAt(fix.lat, map.getZoom()));
      map.setLayoutProperty(LAYERS.youRing, "visibility", shown ? "visible" : "none");
    };
    (map.getSource(SOURCES.you) as GeoJSONSource).setData(you?.point ?? NO_FEATURES);
    (map.getSource(SOURCES.youRing) as GeoJSONSource).setData(
      you?.ring ? { type: "FeatureCollection", features: [you.ring] } : NO_FEATURES,
    );
    ringCheck.current();
  }, [map, you]);

  // The first fix after Show my location: if the point is out of view, bring it in,
  // panning without zooming in (D9, D14); that's the listener's move, so following stops.
  const locateArmed = useRef(false);
  // From the last press handled, so a press made before the map loaded still arms the first fix
  // but a Retry's new map doesn't move again for one already handled.
  const lastLocate = useRef(locateHandled);
  if (locateRequest !== lastLocate.current) {
    lastLocate.current = locateRequest;
    locateArmed.current = true;
  }
  const fix = you?.fix ?? null;
  useEffect(() => {
    if (!map || !fix || !locateArmed.current) return;
    locateArmed.current = false;
    callbacks.current.onLocateHandled?.(lastLocate.current);
    const move = locationCamera(fix, {
      zoom: map.getZoom(),
      // The globe's bounds span every longitude once a pole shows, so there a point is in view
      // when it's on the near side (X1) and lands on the canvas.
      inView: (p) => {
        if (marksRef.current.projection !== "globe") return map.getBounds().contains([p.lon, p.lat]);
        const c = map.getCenter();
        if (distanceKm({ lat: c.lat, lon: c.lng }, p) > HORIZON_KM) return false;
        const { x, y } = map.project([p.lon, p.lat]);
        const canvas = map.getCanvas();
        return x >= 0 && y >= 0 && x <= canvas.clientWidth && y <= canvas.clientHeight;
      },
    });
    if (!move) return;
    callbacks.current.onUserMove();
    if (prefersReducedMotion()) map.jumpTo({ center: move.center, zoom: move.zoom });
    else map.easeTo({ center: move.center, zoom: move.zoom, duration: 600 });
  }, [map, fix]);

  // A caption name pressed: pan to it, never zoom (DD4, D14); following stops.
  const panN = panRequest?.n;
  useEffect(() => {
    if (!map || !panRequest) return;
    callbacks.current.onUserMove();
    const center: [number, number] = [panRequest.lon, panRequest.lat];
    if (prefersReducedMotion()) map.jumpTo({ center });
    else map.easeTo({ center, duration: 600 });
    // panRequest is read through panN.
  }, [map, panN]);

  // Labels on the listening and last receivers.
  useEffect(() => {
    if (!map) return;
    (map.getSource(SOURCES.marks) as GeoJSONSource).setData(markFeatures(drawn, playing, last));
  }, [map, drawn, playing, last]);

  // The beacons, each slot (18 points: redrawn whole), and the path from the
  // selected one to the receiver playing or being tried.
  useEffect(() => {
    if (!map) return;
    (map.getSource(SOURCES.beacons) as GeoJSONSource).setData(beacons ? beaconFeatures(beacons) : NO_FEATURES);
  }, [map, beacons]);
  useEffect(() => {
    if (!map) return;
    (map.getSource(SOURCES.beaconPath) as GeoJSONSource).setData(beaconPathFeatures(beacons, playing, drawn));
  }, [map, beacons, playing, drawn]);

  // The NAVTEX stations (#217), redrawn whole when the frequency, the last
  // message's letter or the receiver's place changes.
  useEffect(() => {
    if (!map) return;
    (map.getSource(SOURCES.navtex) as GeoJSONSource).setData(navtex ? navtexFeatures(navtex) : NO_FEATURES);
  }, [map, navtex]);

  // Follow the receiver playing until the user moves the map; Center brings it
  // back. Its position counts too, so a list that arrives late still moves the
  // camera, but a refresh that leaves it where it was doesn't.
  const playingKey = playing && `${receiverKey(playing)}/${playing.phase}`;
  const target = map ? cameraTarget(follow, playing, drawn) : null;
  const targetKey = target?.join(",");
  useEffect(() => {
    if (!map || !target) return;
    if (prefersReducedMotion()) map.jumpTo({ center: target });
    else map.easeTo({ center: target, duration: 600 });
    // target is read through targetKey.
  }, [map, follow, playingKey, targetKey, centerRequest]);

  // One brief emphasis on the dot when playback starts; none under reduced motion.
  const listeningKey = playing?.phase === "listening" ? receiverKey(playing) : null;
  useEffect(() => {
    if (!map || !listeningKey || prefersReducedMotion()) return;
    const id = { source: SOURCES.receivers, id: listeningKey };
    map.setFeatureState(id, { emphasis: true });
    const timer = setTimeout(() => map.setFeatureState(id, { emphasis: false }), EMPHASIS_MS);
    return () => {
      clearTimeout(timer);
      // On unmount the map is already gone (its cleanup runs first); touching it would throw.
      if (!removed.current) map.setFeatureState(id, { emphasis: false });
    };
  }, [map, listeningKey]);

  // While a card is open: Esc in the map closes it, and so does a click anywhere outside the map.
  useEffect(() => {
    if (!card) return;
    const inMap = (target: EventTarget | null) => target instanceof Node && !!region()?.contains(target);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !(inMap(e.target) || e.target === document.body)) return;
      setCard(null);
      region()?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!inMap(e.target)) setCard(null);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [card]);

  const cardReceivers = card ? card.receiver.keys.map((k) => byKey.get(k)).filter((r): r is Receiver => !!r) : [];
  const cardSites = card?.sites ?? NO_SITES;
  // A list refresh can take away every receiver an open card shows; with no sites either, it closes.
  const emptyCard = card !== null && cardReceivers.length === 0 && cardSites.length === 0;
  useEffect(() => {
    if (emptyCard) closeCard();
    // closeCard only reads refs and sets state.
  }, [emptyCard]);
  // Anchored on a receiver still listed (else the first site), not the tap point, so it stays with its mark.
  const anchor = cardReceivers[0];
  const anchorLngLat: [number, number] | null = anchor
    ? [anchor.lon!, anchor.lat!]
    : cardSites[0]
      ? [cardSites[0].lon, cardSites[0].lat]
      : null;
  const at = anchorLngLat && map ? map.project(anchorLngLat) : null;
  const more = !!card && (card.receiver.more || card.station.more);
  const cardLabel =
    cardReceivers.length && cardSites.length
      ? "Receivers and stations here"
      : cardReceivers.length > 1
        ? "Receivers here"
        : cardReceivers.length === 1
          ? cardReceivers[0]!.name
          : cardSites.length > 1
            ? "Stations here"
            : (cardSites[0]?.label ?? "");
  /** A card site's rows as opened, with any whose slot has since ended marked so (DD10). */
  const rowsNow = (site: StationSite): StationRow[] => {
    const live = new Set(siteByKey.get(site.key)?.rows.map((r) => r.key));
    return siteRows(site, freqKhz).map((r) => (live.has(r.key) ? r : { ...r, ended: true as const }));
  };

  return (
    <>
      <div ref={containerRef} className="map-canvas" />
      {tooltip && (
        <div className="map-tooltip" style={{ left: tooltip.x, top: tooltip.y }} aria-hidden="true">
          {tooltip.text}
        </div>
      )}
      {card && (cardReceivers.length > 0 || cardSites.length > 0) && (
        <div
          ref={cardRef}
          className="map-card"
          role="dialog"
          aria-label={cardLabel}
          style={at ? ({ "--card-x": `${at.x}px` } as CSSProperties) : undefined}
        >
          <button type="button" className="map-card-close" aria-label="Close" onClick={closeCard}>
            ✕
          </button>
          {cardReceivers.length > 0 && cardSites.length > 0 && <h3 className="map-card-section">Receivers</h3>}
          {cardReceivers.length > 0 && (
            <ul className="map-card-list">
              {cardReceivers.map((r) => (
                <li key={receiverKey(r)} className="map-card-item">
                  <span className="receiver-name" title={r.name}>
                    {shortName(r.name)}
                  </span>
                  <span className="receiver-host">
                    {formatHostPort(r.host, r.port)}
                    {r.antenna && ` · ${r.antenna}`}
                  </span>
                  <span className="map-card-fields">
                    {r.location && <span>{r.location}</span>}
                    <span>SNR {r.snr ?? "–"}</span>
                    <span>
                      Listeners {r.users}/{r.usersMax}
                    </span>
                    <span>
                      {roundedKhz(r.minKhz)}–{roundedKhz(r.maxKhz)} kHz
                    </span>
                  </span>
                  <button
                    type="button"
                    className="map-listen"
                    onClick={() => {
                      closeCard();
                      onListen(r);
                    }}
                  >
                    Listen
                  </button>
                </li>
              ))}
            </ul>
          )}
          {cardSites.length > 0 && (
            <>
              <h3 className="map-card-section">On the air from here</h3>
              {cardSites.map((s) => (
                <MapStationRows
                  key={s.key}
                  site={s}
                  rows={rowsNow(s)}
                  khz={freqKhz}
                  heading="h4"
                  onTune={(row) => {
                    closeCard();
                    onTune?.(row, s);
                  }}
                />
              ))}
            </>
          )}
          {more && (
            <button
              type="button"
              className="link-button"
              onClick={() => {
                if (anchorLngLat)
                  map?.easeTo({
                    center: anchorLngLat,
                    zoom: map.getZoom() + 3,
                    duration: prefersReducedMotion() ? 0 : 600,
                  });
                closeCard();
              }}
            >
              Zoom into this area
            </button>
          )}
        </div>
      )}
    </>
  );
});

/**
 * Gives up on a map that doesn't load, through `fail`. The clock runs until the
 * receivers source has loaded: that needs the style and MapLibre's worker, but
 * not the base tiles. Only visible time counts (a background tab doesn't draw,
 * so nothing loads there), and a slow link gets 30 s of it. After that, a lost
 * graphics context or a run of base-tile errors still gives up. Returns the cleanup.
 */
function watchLoad(created: MapLibreMap, report: (reason: string, beforeDrawn: boolean) => void): () => void {
  const tileErrors: number[] = [];
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let remaining = LOAD_TIMEOUT_MS;
  let armedAt = 0;
  let styled = false;
  let ready = false;
  const fail = (reason: string) => report(reason, !ready);
  const notReady = () => (styled ? "it couldn't start drawing" : "the map style didn't load");
  const arm = () => {
    if (ready || watchdog || document.hidden) return;
    armedAt = Date.now();
    watchdog = setTimeout(() => fail(notReady()), remaining);
  };
  const pause = () => {
    if (!watchdog) return;
    clearTimeout(watchdog);
    watchdog = undefined;
    remaining -= Date.now() - armedAt;
  };
  const onVisibility = () => (document.hidden ? pause() : arm());
  document.addEventListener("visibilitychange", onVisibility);
  arm();
  created.on("style.load", () => {
    styled = true;
  });
  created.on("sourcedata", (e: { sourceId?: string; isSourceLoaded?: boolean }) => {
    if (e.sourceId !== SOURCES.receivers || !e.isSourceLoaded) return;
    ready = true;
    pause();
  });
  created.on("error", (e: ErrorEvent & { tile?: unknown; sourceId?: string }) => {
    // The base map's description (TileJSON) didn't load: no tiles will follow.
    if (e.sourceId === "openmaptiles" && !e.tile) return fail("map tiles aren't loading");
    // The receivers can't be drawn, or (before they first are) the style or worker failed.
    if (e.sourceId === SOURCES.receivers || (!ready && !e.tile)) return fail(notReady());
    // After that, only base tiles count toward giving up (a missing label glyph doesn't).
    if (!e.tile) return;
    const now = Date.now();
    tileErrors.push(now);
    while (tileErrors[0]! < now - TILE_ERROR_WINDOW_MS) tileErrors.shift();
    if (tileErrors.length >= TILE_ERROR_LIMIT) fail("map tiles aren't loading");
  });
  // MapLibre can rebuild after a lost context, but its dot states don't
  // survive that; Retry starts clean instead.
  created.on("webglcontextlost", () => fail("the browser dropped its graphics context"));
  return () => {
    clearTimeout(watchdog);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

/**
 * On a phone-sized map the compact attribution opens over the map's lower half
 * and stays until the first drag. Fold it the first time it opens, as that drag
 * would; the "i" button still opens it. MapLibre's own handler for these events
 * runs first (its control was added earlier). Decided once, when it first
 * opens, so wide maps don't measure on every event.
 */
function foldAttributionOnce(created: MapLibreMap, container: HTMLElement): void {
  let decided = false;
  const fold = () => {
    if (decided) return;
    const open = container.querySelector(".maplibregl-ctrl-attrib.maplibregl-compact-show");
    if (!open) return;
    decided = true;
    if (container.offsetWidth <= NARROW_MAP_PX) open.classList.remove("maplibregl-compact-show");
  };
  created.on("styledata", fold);
  created.on("sourcedata", fold);
}

function roundedKhz(khz: number): string {
  return Math.round(khz).toLocaleString("en-US");
}
