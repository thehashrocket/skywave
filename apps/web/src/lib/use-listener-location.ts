/**
 * "Show my location" on the world map (eng review D4, D18, A4, Q4; T4): the
 * listener's own position, asked of the browser only when they press the
 * button, and held only in this hook's state.
 *
 * Privacy contract (A4, required proof of D4): the position never leaves the
 * page. It's never written to the URL or its fragment, to localStorage, to a
 * fetch or tRPC body, or to analytics. The map tiles around it do come from
 * OpenFreeMap (D14: the camera only pans there, never past zoom 4, and the
 * shown note names OpenFreeMap). Only the on/off preference is stored
 * (A6-style guarded storage, like section-folds.ts). On a later visit with the
 * preference on, the browser is asked again only when its permission is already
 * "granted" (D18): no prompt without a press, and no note when it isn't.
 *
 * One fix per press (getCurrentPosition, not a watch): 15 s timeout, no high
 * accuracy (Q4). A listener's location for a world map needs no GPS.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { EARTH_RADIUS_KM } from "./great-circle";

/** The listener's position and the browser's accuracy radius, in metres. */
export type ListenerFix = { lat: number; lon: number; accuracy: number };

/** Why no position came (DD9's notes). Every reason reads "Couldn't find your location." for now. */
export type LocationError = "unavailable" | "timeout" | "insecure" | "unsupported";

/**
 * Where "Show my location" stands. `idle`: off. `asking`: waiting for the
 * browser (its prompt, or the fix). `shown`: the dot is on the map. `denied`:
 * the browser blocked it. `error`: no position (see LocationError).
 */
export type LocationState =
  | { status: "idle" }
  | { status: "asking" }
  | { status: "shown"; fix: ListenerFix }
  | { status: "denied" }
  | { status: "error"; reason: LocationError };

/** How long the browser gets to find the position (Q4). */
export const LOCATION_TIMEOUT_MS = 15_000;

/** The one thing stored: that the listener last chose to show their location. Never the position. */
export const LOCATION_PREF_KEY = "skywave.showLocation";

/** Whether the listener last chose to show their location; false when storage is missing or throws (Safari private mode). */
export function loadLocationPref(): boolean {
  try {
    return localStorage.getItem(LOCATION_PREF_KEY) === "on";
  } catch {
    return false;
  }
}

/** Saves the on/off choice; off removes the key. A blocked storage keeps it for this visit only. */
export function saveLocationPref(on: boolean): void {
  try {
    if (on) localStorage.setItem(LOCATION_PREF_KEY, "on");
    else localStorage.removeItem(LOCATION_PREF_KEY);
  } catch {
    /* storage full or blocked: the choice lasts this visit only */
  }
}

const OFF: LocationState = { status: "idle" };

/**
 * The listener's location for the map. `toggle` is the button: off (or after
 * a refusal or error) it asks the browser; while asking or shown it hides the
 * dot and drops the position. `on` is the button's pressed state.
 *
 * `ready`: the map section is unfolded and in view. D18's re-ask on a later
 * visit waits for it, so a folded or unseen map never lights the browser's
 * location indicator, and then happens once.
 */
export function useListenerLocation(ready = true): { state: LocationState; on: boolean; toggle: () => void } {
  const [state, setState] = useState<LocationState>(OFF);
  // Each request's number: a hide, a new press or unmounting makes an answer still on its way stale.
  const request = useRef(0);

  const ask = useCallback(() => {
    const id = ++request.current;
    if (typeof window !== "undefined" && window.isSecureContext === false) {
      setState({ status: "error", reason: "insecure" });
      return;
    }
    const geo = typeof navigator !== "undefined" ? navigator.geolocation : undefined;
    if (!geo) {
      setState({ status: "error", reason: "unsupported" });
      return;
    }
    setState({ status: "asking" });
    geo.getCurrentPosition(
      (p) => {
        if (id !== request.current) return;
        setState({
          status: "shown",
          fix: { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy },
        });
      },
      (e) => {
        if (id !== request.current) return;
        // GeolocationPositionError: 1 permission denied, 2 position unavailable, 3 timeout.
        if (e.code === 1) setState({ status: "denied" });
        else setState({ status: "error", reason: e.code === 3 ? "timeout" : "unavailable" });
      },
      { enableHighAccuracy: false, timeout: LOCATION_TIMEOUT_MS },
    );
  }, []);

  const current = useRef(state);
  current.current = state;
  const toggle = useCallback(() => {
    const { status } = current.current;
    if (status === "asking" || status === "shown") {
      request.current++;
      saveLocationPref(false);
      setState(OFF);
      return;
    }
    saveLocationPref(true);
    // Straight from the press, so the browser sees a user gesture.
    ask();
  }, [ask]);

  // A later visit with the preference on: ask only if the browser already allows it (D18),
  // once the map can show the point, and once.
  const restored = useRef(false);
  useEffect(() => {
    if (!ready || restored.current || !loadLocationPref()) return;
    let live = true;
    const permissions = typeof navigator !== "undefined" ? navigator.permissions : undefined;
    if (!permissions?.query) return;
    permissions
      .query({ name: "geolocation" })
      .then((p) => {
        if (!live || restored.current || p.state !== "granted") return;
        restored.current = true;
        // Not over the listener's own press made while the answer was on its way,
        // nor after a Hide that turned the preference off.
        if (current.current.status === "idle" && loadLocationPref()) ask();
      })
      .catch(() => {
        /* the browser won't say: stay off, no prompt */
      });
    return () => {
      live = false;
    };
  }, [ask, ready]);

  // Unmounting drops any answer still on its way.
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );

  return { state, on: state.status === "asking" || state.status === "shown", toggle };
}

/** Points in the accuracy ring (D28). */
export const RING_POINTS = 64;

const RAD = Math.PI / 180;
const EARTH_RADIUS_M = EARTH_RADIUS_KM * 1000;

/**
 * The accuracy ring (D28): every point `meters` from the listener along the
 * sphere, as a closed GeoJSON polygon of RING_POINTS points (the first
 * repeated at the end). Correct on the flat map and the globe at any zoom.
 * Longitudes are continuous with the centre's (E4): a ring around 179.9°E
 * runs past 180° rather than jumping to -180°, so the flat map never draws it
 * across the whole world. A ring that would hold a pole (a coarse, IP-based
 * fix can be thousands of km) is null: no ring, as the flat map can't draw it.
 */
export function accuracyRing(lat: number, lon: number, meters: number) {
  const phi1 = lat * RAD;
  const delta = meters / EARTH_RADIUS_M;
  if (delta >= (90 - Math.abs(lat)) * RAD) return null;
  const ring: [number, number][] = [];
  for (let i = 0; i < RING_POINTS; i++) {
    const theta = (i / RING_POINTS) * 2 * Math.PI;
    const sinLat = Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta);
    const phi2 = Math.asin(Math.max(-1, Math.min(1, sinLat)));
    const dLon = Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(phi1),
      Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2),
    );
    ring.push([lon + dLon / RAD, phi2 / RAD]);
  }
  ring.push(ring[0]!);
  return {
    type: "Feature" as const,
    geometry: { type: "Polygon" as const, coordinates: [ring] },
    properties: {},
  };
}

/** The smallest accuracy ring drawn, in CSS pixels of radius (DD17): smaller, the bullseye says it all. */
export const RING_MIN_PX = 8;

/**
 * Whether the accuracy ring is big enough on screen to draw (DD17, D28, E4).
 * The adapter asks when the location arrives, on a projection switch and
 * after each camera move (moveend), with the metres one CSS pixel spans at the
 * listener (metersPerPixelAt, in either projection).
 */
export function ringShown(meters: number, metersPerPixel: number): boolean {
  return metersPerPixel > 0 && meters / metersPerPixel >= RING_MIN_PX;
}

/** Web Mercator's equator length in metres, for metersPerPixelAt. */
const EQUATOR_M = 2 * Math.PI * 6_378_137;

/** Metres per CSS pixel on MapLibre's flat map at a latitude and zoom (512 px tiles). */
export function metersPerPixelAt(lat: number, zoom: number): number {
  return (EQUATOR_M * Math.cos(lat * RAD)) / (512 * 2 ** zoom);
}
