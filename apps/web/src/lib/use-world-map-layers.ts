"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { OnAirRow } from "./on-air";
import { dialSummary, onAirSites, type SiteTable, stationFeatures } from "./station-map-model";
import { accuracyRing, useListenerLocation } from "./use-listener-location";

/**
 * What the World map draws besides the receivers, kept out of page.tsx (D23):
 * the station layer, which sites are scheduled on the dial, the listener's
 * location, the Flat/Globe and Stations preferences, and the in-view latch.
 *
 * The station layer's data changes only when the schedule, the site table or
 * the UTC minute does (P1): the page re-renders on every S-meter update, and a
 * dial drag must change only which sites are lit (feature-state, X6), never
 * the data.
 */

export type Projection = "flat" | "globe";

export const PROJECTION_KEY = "skywave.mapProjection";
export const STATIONS_KEY = "skywave.mapStations";
/** How far below the fold the map starts loading, so it's ready when scrolled to (D13). */
export const IN_VIEW_MARGIN = "200px";

const MINUTE = 60_000;

/** Flat unless this browser chose the globe (D5); unreadable storage means flat. */
export function loadProjection(): Projection {
  try {
    return localStorage.getItem(PROJECTION_KEY) === "globe" ? "globe" : "flat";
  } catch {
    return "flat";
  }
}

export function saveProjection(p: Projection): void {
  try {
    if (p === "flat") localStorage.removeItem(PROJECTION_KEY);
    else localStorage.setItem(PROJECTION_KEY, p);
  } catch {
    /* storage blocked: the choice lasts this visit only */
  }
}

/** Stations shown unless this browser turned them off (DD25); unreadable storage (Safari private mode) means shown (A6). */
export function loadStationsShown(): boolean {
  try {
    return localStorage.getItem(STATIONS_KEY) !== "off";
  } catch {
    return true;
  }
}

export function saveStationsShown(on: boolean): void {
  try {
    if (on) localStorage.removeItem(STATIONS_KEY);
    else localStorage.setItem(STATIONS_KEY, "off");
  } catch {
    /* storage blocked: the choice lasts this visit only */
  }
}

/**
 * Whether the map's section has come within IN_VIEW_MARGIN of the screen.
 * Latches: once true it stays true, so scrolling away never unloads the map.
 * A folded section isn't watched (D32): its map waits until it's unfolded and
 * scrolled to. Without IntersectionObserver the map counts as in view.
 */
export function useInViewLatch(el: Element | null, folded: boolean): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || folded || !el) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setSeen(true);
      },
      { rootMargin: IN_VIEW_MARGIN },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [el, folded, seen]);
  return seen;
}

type Input = {
  /** The on-air schedule (undefined until loaded). */
  schedule: readonly OnAirRow[] | undefined;
  /** Placed transmitter sites from the page's schedule. */
  sites: SiteTable | undefined;
  /** The dial's frequency. */
  khz: number;
  /** The clock; only its minute matters. */
  now: number;
  /** The map section's element, for the in-view latch. */
  section: Element | null;
  /** Whether the map's section is folded (D32). */
  folded: boolean;
};

export function useWorldMapLayers({ schedule, sites, khz, now, section, folded }: Input) {
  const minute = Math.floor(now / MINUTE) * MINUTE;
  // onAirSites holds its own result per minute; the memo spares the lookup on every render.
  const stationSites = useMemo(() => onAirSites(schedule, sites, minute), [schedule, sites, minute]);
  const stationLayer = useMemo(() => stationFeatures(stationSites), [stationSites]);
  const dial = useMemo(() => dialSummary(schedule, sites, khz, minute), [schedule, sites, khz, minute]);

  // The section is watched first: a remembered "Show my location" asks again only
  // once the map is unfolded and has come into view (D18, D32).
  const inView = useInViewLatch(section, folded);
  const location = useListenerLocation(inView && !folded);
  const fix = location.state.status === "shown" ? location.state.fix : null;
  const you = useMemo(
    () =>
      fix && {
        point: {
          type: "FeatureCollection" as const,
          features: [
            {
              type: "Feature" as const,
              geometry: { type: "Point" as const, coordinates: [fix.lon, fix.lat] },
              properties: {},
            },
          ],
        },
        ring: accuracyRing(fix.lat, fix.lon, fix.accuracy),
        fix,
      },
    [fix],
  );

  // Read after mount: the server render can't see this browser's storage.
  const [projection, setProjectionState] = useState<Projection>("flat");
  const [stationsShown, setStationsShownState] = useState(true);
  useEffect(() => {
    setProjectionState(loadProjection());
    setStationsShownState(loadStationsShown());
  }, []);
  const setProjection = useCallback((p: Projection) => {
    setProjectionState(p);
    saveProjection(p);
  }, []);
  const setStationsShown = useCallback((on: boolean) => {
    setStationsShownState(on);
    saveStationsShown(on);
  }, []);

  return {
    stationSites,
    stationLayer,
    dial,
    location,
    you,
    projection,
    setProjection,
    stationsShown,
    setStationsShown,
    inView,
  };
}
