// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { distanceKm } from "./great-circle";
import {
  accuracyRing,
  LOCATION_PREF_KEY,
  LOCATION_TIMEOUT_MS,
  loadLocationPref,
  metersPerPixelAt,
  RING_MIN_PX,
  RING_POINTS,
  ringShown,
  useListenerLocation,
} from "./use-listener-location";

// Distinctive digits, so a leak anywhere is easy to find.
const LAT = 12.345678;
const LON = -98.765432;

type Success = (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void;
type Failure = (e: { code: number }) => void;

/** A fake navigator.geolocation whose answers the test gives by hand. */
function fakeGeolocation() {
  const calls: { ok: Success; fail: Failure; options: PositionOptions | undefined }[] = [];
  const getCurrentPosition = vi.fn((ok: Success, fail: Failure, options?: PositionOptions) => {
    calls.push({ ok, fail, options });
  });
  Object.defineProperty(navigator, "geolocation", { value: { getCurrentPosition }, configurable: true });
  return {
    getCurrentPosition,
    calls,
    answer: (i = calls.length - 1) => calls[i]!.ok({ coords: { latitude: LAT, longitude: LON, accuracy: 3000 } }),
    fail: (code: number, i = calls.length - 1) => calls[i]!.fail({ code }),
  };
}

function fakePermissions(state: PermissionState | "none") {
  const query = vi.fn(async () => ({ state }) as PermissionStatus);
  Object.defineProperty(navigator, "permissions", { value: state === "none" ? undefined : { query }, configurable: true });
  return query;
}

/** Lets the permission query's promise settle. */
const settle = () => act(async () => {});

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "geolocation", { value: undefined, configurable: true });
  Object.defineProperty(navigator, "permissions", { value: undefined, configurable: true });
});

describe("useListenerLocation", () => {
  // Value: protects=D4/Q4 nothing is asked until the press; the press asks once, with a 15 s timeout and no high accuracy, and the fix shows; pressing again hides it and drops the position; fails_when=the browser is asked on load without a press, the request uses GPS or no timeout, or hiding keeps the position; why_new=D4, Q4; seam=fake navigator.geolocation; no_claim=the browser's own prompt
  it("asks only on the press, shows the fix, and hides on a second press", () => {
    const geo = fakeGeolocation();
    fakePermissions("prompt");
    const { result } = renderHook(() => useListenerLocation());
    expect(result.current.state).toEqual({ status: "idle" });
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();

    act(() => result.current.toggle());
    expect(result.current.state).toEqual({ status: "asking" });
    expect(result.current.on).toBe(true);
    expect(geo.calls[0]!.options).toEqual({ enableHighAccuracy: false, timeout: LOCATION_TIMEOUT_MS });
    expect(LOCATION_TIMEOUT_MS).toBe(15_000);

    act(() => geo.answer());
    expect(result.current.state).toEqual({ status: "shown", fix: { lat: LAT, lon: LON, accuracy: 3000 } });

    act(() => result.current.toggle());
    expect(result.current.state).toEqual({ status: "idle" });
    expect(result.current.on).toBe(false);
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  // Value: protects=Q4/DD9 every way the browser can say no lands in its own state: denied, unavailable, timeout, insecure page, no API; fails_when=a refusal reads as "couldn't find" (or the reverse), or a missing API throws; why_new=Q4; seam=fake geolocation and isSecureContext; no_claim=the note's wording (panel)
  it.each([
    ["denied", 1, { status: "denied" }],
    ["unavailable", 2, { status: "error", reason: "unavailable" }],
    ["timeout", 3, { status: "error", reason: "timeout" }],
  ] as const)("reports %s", (_case, code, state) => {
    const geo = fakeGeolocation();
    const { result } = renderHook(() => useListenerLocation());
    act(() => result.current.toggle());
    act(() => geo.fail(code));
    expect(result.current.state).toEqual(state);
    expect(result.current.on).toBe(false);
  });

  // Value: protects=Q4 an http page or a browser without geolocation gets an error state, and the browser is never called; fails_when=the hook throws on a missing API or calls it on an insecure page; why_new=Q4; seam=isSecureContext and navigator.geolocation stubs; no_claim=none beyond protects
  it("reports an insecure page and a browser with no geolocation", () => {
    const { result } = renderHook(() => useListenerLocation());
    act(() => result.current.toggle());
    expect(result.current.state).toEqual({ status: "error", reason: "unsupported" });
    const geo = fakeGeolocation();
    Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
    act(() => result.current.toggle());
    expect(result.current.state).toEqual({ status: "error", reason: "insecure" });
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  });

  // Value: protects=a hide while the browser is still looking wins: the late answer doesn't bring the dot back; fails_when=a fix arriving after Hide shows the location anyway; why_new=D4 (press again to hide); seam=fake geolocation; no_claim=none beyond protects
  it("ignores an answer that comes after a hide", () => {
    const geo = fakeGeolocation();
    const { result } = renderHook(() => useListenerLocation());
    act(() => result.current.toggle());
    act(() => result.current.toggle());
    act(() => geo.answer(0));
    expect(result.current.state).toEqual({ status: "idle" });
  });

  // Value: protects=D18 the on/off choice is remembered, and on a later visit the browser is asked again only when it already allows it: never a prompt without a press, no note otherwise; fails_when=a reload prompts, shows a note, or ignores a granted permission; why_new=D18 A; seam=fake permissions.query; no_claim=browsers that don't support the Permissions API beyond staying off
  it.each([
    ["granted", true],
    ["prompt", false],
    ["denied", false],
    ["none", false],
  ] as const)("on a later visit with the choice on, permission %s asks: %s", async (permission, asks) => {
    const geo = fakeGeolocation();
    fakePermissions(permission);
    localStorage.setItem(LOCATION_PREF_KEY, "on");
    const { result } = renderHook(() => useListenerLocation());
    await settle();
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(asks ? 1 : 0);
    expect(result.current.state).toEqual(asks ? { status: "asking" } : { status: "idle" });
  });

  // Value: protects=D18 with the choice off, a visit doesn't even query the permission, let alone ask; fails_when=the hook queries or asks on every load; why_new=D18; seam=fake permissions.query; no_claim=none beyond protects
  it("never asks on a visit with the choice off", async () => {
    const geo = fakeGeolocation();
    const query = fakePermissions("granted");
    renderHook(() => useListenerLocation());
    await settle();
    expect(query).not.toHaveBeenCalled();
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  });

  // Value: protects=A6 a storage that throws (Safari private mode) never breaks the button: the choice reads off and the press still works; fails_when=a localStorage exception escapes the hook; why_new=A6; seam=throwing Storage; no_claim=none beyond protects
  it("survives a storage that throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(loadLocationPref()).toBe(false);
    const geo = fakeGeolocation();
    const { result } = renderHook(() => useListenerLocation());
    act(() => result.current.toggle());
    act(() => geo.answer());
    expect(result.current.state.status).toBe("shown");
  });

  // Value: protects=A4 (required proof of D4) the position stays on the page: after a fix, no localStorage value, URL or fetch call's URL or body holds the coordinates; only the on/off choice is stored; fails_when=the hook (or anything it calls) saves, links or sends the position; why_new=A4 CRITICAL; seam=fetch spy and the jsdom page's storage and URL; no_claim=other modules' behaviour once the panel hands them the fix (their own tests)
  it("keeps the position out of storage, the URL and every fetch", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchSpy);
    const geo = fakeGeolocation();
    fakePermissions("granted");
    const { result } = renderHook(() => useListenerLocation());
    act(() => result.current.toggle());
    act(() => geo.answer());
    await settle();
    expect(result.current.state.status).toBe("shown");

    const digits = [String(LAT), String(LON), "12.34", "98.76"];
    const stored = Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k)}`);
    expect(stored).toEqual([`${LOCATION_PREF_KEY}=on`]);
    const seen = [...stored, window.location.href, ...fetchSpy.mock.calls.map((c: unknown[]) => JSON.stringify(c))];
    for (const text of seen) for (const d of digits) expect(text).not.toContain(d);
  });
});

describe("accuracyRing", () => {
  const ring = (lat: number, lon: number, m: number) => accuracyRing(lat, lon, m).geometry.coordinates[0]!;

  // Value: protects=D28 the ring is a closed 64-point polygon whose every point lies `meters` from the listener, at the equator, near a pole and across the antimeridian; fails_when=the radius is in degrees (squashed away from the equator), the ring isn't closed, or it has the wrong point count; why_new=D28 A, E4; seam=distanceKm (haversine) as the yardstick; no_claim=how MapLibre fills it
  it.each([
    ["the equator", 0, 20],
    ["near the north pole", 88.5, 40],
    ["across the antimeridian", -17.7, 179.98],
  ])("has the accuracy as its radius at %s", (_case, lat, lon) => {
    const points = ring(lat, lon, 5000);
    expect(points).toHaveLength(RING_POINTS + 1);
    expect(points[0]).toEqual(points.at(-1));
    for (const [plon, plat] of points) {
      expect(distanceKm({ lat, lon }, { lat: plat!, lon: plon! }) * 1000).toBeCloseTo(5000, -1);
    }
  });

  // Value: protects=E4 a ring crossing ±180° keeps continuous longitudes, so the flat map draws a small circle, not a band across the whole world; fails_when=points are wrapped into -180..180 and the ring jumps 360°; why_new=E4; seam=none; no_claim=MapLibre's world copies
  it("keeps longitudes continuous across ±180°", () => {
    const points = ring(-17.7, 179.98, 5000);
    expect(points.some(([lon]) => lon! > 180)).toBe(true);
    for (let i = 1; i < points.length; i++) expect(Math.abs(points[i]![0]! - points[i - 1]![0]!)).toBeLessThan(1);
  });
});

describe("ringShown", () => {
  // Value: protects=DD17 the accuracy ring is drawn only when at least 8 px across in radius, so a precise fix shows just the bullseye; fails_when=the check compares diameter, or a tiny ring is drawn under the dot; why_new=DD17, E4; seam=metersPerPixelAt (flat map); no_claim=the globe's own measure (adapter)
  it("draws the ring only from 8 px of radius", () => {
    expect(RING_MIN_PX).toBe(8);
    expect(ringShown(80, 10)).toBe(true);
    expect(ringShown(79, 10)).toBe(false);
    expect(ringShown(80, 0)).toBe(false);
    // 5 km at the equator: hidden at world zoom (about 20 km a pixel), shown at zoom 8 (about 300 m a pixel: 16 px).
    expect(ringShown(5000, metersPerPixelAt(0, 2))).toBe(false);
    expect(ringShown(5000, metersPerPixelAt(0, 8))).toBe(true);
    expect(metersPerPixelAt(60, 3)).toBeCloseTo(metersPerPixelAt(0, 3) / 2, 6);
  });
});
