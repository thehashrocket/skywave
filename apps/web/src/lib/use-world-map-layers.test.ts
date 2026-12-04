// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OnAirRow } from "./on-air";
import type { SiteTable } from "./station-map-model";
import {
  IN_VIEW_MARGIN,
  loadProjection,
  loadStationsShown,
  PROJECTION_KEY,
  STATIONS_KEY,
  useInViewLatch,
  useWorldMapLayers,
} from "./use-world-map-layers";

const NOON = Date.parse("2026-12-03T12:30:00Z");
const row = (khz: number, station: string, over: Partial<OnAirRow> = {}): OnAirRow => ({
  khz,
  start: 0,
  end: 1440,
  days: "",
  station,
  lang: "E",
  target: "",
  source: "eibi",
  ...over,
});
const SITES: SiteTable = {
  "D-n": { lat: 52.65, lon: 12.9, name: "Nauen", country: "Germany" },
  "F-i": { lat: 45.5, lon: 3.3, name: "Issoudun", country: "France" },
};
const SCHEDULE = [row(6075, "Deutsche Welle", { site: "D-n" }), row(9535, "Radio France", { site: "F-i" })];

/** A fake IntersectionObserver the test triggers by hand. */
class FakeObserver {
  static last: FakeObserver | undefined;
  observed: Element[] = [];
  disconnected = false;
  constructor(
    public cb: IntersectionObserverCallback,
    public options?: IntersectionObserverInit,
  ) {
    FakeObserver.last = this;
  }
  observe(el: Element) {
    this.observed.push(el);
  }
  disconnect() {
    this.disconnected = true;
  }
  fire(isIntersecting: boolean) {
    this.cb([{ isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
}

beforeEach(() => {
  FakeObserver.last = undefined;
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

const base = { schedule: SCHEDULE, sites: SITES, khz: 6075, now: NOON, section: null, folded: false };

describe("useWorldMapLayers", () => {
  // Value: protects=P1: the station layer keeps its identity across re-renders in the same minute and across dial moves, so MapLibre's setData isn't re-run on every S-meter update or dial drag; a dial move changes only which sites are lit; fails_when=the memo keys on khz or the raw clock and the layer is rebuilt at drag or meter rate; why_new=P1, X6, D23 (R17); seam=renderHook; no_claim=MapLibre's own diffing
  it("keeps the station layer within a minute and changes only the lit sites on a dial move", () => {
    const { result, rerender } = renderHook((p) => useWorldMapLayers(p), { initialProps: base });
    const layer = result.current.stationLayer;
    expect(layer.features.map((f) => f.properties.key)).toEqual(["eibi:D-n", "eibi:F-i"]);
    expect([...result.current.dial.siteKeys]).toEqual(["eibi:D-n"]);

    rerender({ ...base, now: NOON + 20_000 });
    expect(result.current.stationLayer).toBe(layer);
    const dial = result.current.dial;
    rerender({ ...base, now: NOON + 25_000 });
    expect(result.current.dial).toBe(dial);

    rerender({ ...base, khz: 9535, now: NOON + 25_000 });
    expect(result.current.stationLayer).toBe(layer);
    expect([...result.current.dial.siteKeys]).toEqual(["eibi:F-i"]);

    // A new minute may rebuild (a slot can end); the result is equal when nothing changed.
    rerender({ ...base, khz: 9535, now: NOON + 60_000 });
    expect(result.current.stationLayer).toEqual(layer);
  });

  // Value: protects=D5/DD25 the Flat/Globe and Stations choices are remembered in this browser, flat and shown by default, and blocked storage (Safari private mode, A6) neither throws nor hides the stations; fails_when=a throwing localStorage crashes the page, the default flips, or a choice isn't saved; why_new=D5, DD25, A6; seam=localStorage; no_claim=MapLibre's projection switch
  it("remembers Flat/Globe and Stations, and survives blocked storage", () => {
    const { result } = renderHook(() => useWorldMapLayers(base));
    expect(result.current.projection).toBe("flat");
    expect(result.current.stationsShown).toBe(true);
    act(() => result.current.setProjection("globe"));
    act(() => result.current.setStationsShown(false));
    expect(result.current.projection).toBe("globe");
    expect(localStorage.getItem(PROJECTION_KEY)).toBe("globe");
    expect(localStorage.getItem(STATIONS_KEY)).toBe("off");
    expect(renderHook(() => useWorldMapLayers(base)).result.current).toMatchObject({
      projection: "globe",
      stationsShown: false,
    });

    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(loadProjection()).toBe("flat");
    expect(loadStationsShown()).toBe(true);
    const blocked = renderHook(() => useWorldMapLayers(base)).result;
    expect(blocked.current.stationsShown).toBe(true);
    act(() => blocked.current.setStationsShown(false));
    expect(blocked.current.stationsShown).toBe(false);
    get.mockRestore();
    set.mockRestore();
  });

  // Value: protects=before the schedule loads nothing is drawn and the dial claims nothing (D41), and no location is shown until asked (D4); fails_when=an unloaded schedule draws stale sites or the caption reads "no station listed"; why_new=D41, D4; seam=none; no_claim=the caption's wording (T7)
  it("draws nothing and claims nothing before the schedule loads", () => {
    const { result } = renderHook(() => useWorldMapLayers({ ...base, schedule: undefined }));
    expect(result.current.stationLayer.features).toEqual([]);
    expect(result.current.dial.loaded).toBe(false);
    expect(result.current.you).toBeNull();
  });
});

describe("useInViewLatch", () => {
  // Value: protects=D13/D32: the map loads only once its section nears the screen (200px early), stays loaded after scrolling away, and a folded section isn't watched at all; fails_when=every session loads MapLibre and tiles (N1), scrolling away unloads the map, or a folded map loads anyway; why_new=D13, D32; seam=IntersectionObserver (faked); no_claim=browser scrolling
  it("latches when the section nears the screen, and waits while folded", () => {
    const el = document.createElement("section");
    const { result, rerender } = renderHook((p: { folded: boolean }) => useInViewLatch(el, p.folded), {
      initialProps: { folded: true },
    });
    expect(FakeObserver.last).toBeUndefined();
    rerender({ folded: false });
    const io = FakeObserver.last!;
    expect(io.observed).toEqual([el]);
    expect(io.options?.rootMargin).toBe(IN_VIEW_MARGIN);
    act(() => io.fire(false));
    expect(result.current).toBe(false);
    act(() => io.fire(true));
    expect(result.current).toBe(true);
    expect(io.disconnected).toBe(true);
    rerender({ folded: true });
    expect(result.current).toBe(true);
  });

  // Value: protects=a browser without IntersectionObserver still gets the map; fails_when=the latch never opens there; why_new=D13; seam=global IntersectionObserver; no_claim=none
  it("counts as in view without IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const { result } = renderHook(() => useInViewLatch(document.createElement("div"), false));
    expect(result.current).toBe(true);
  });
});

describe("the location re-ask in the map layers", () => {
  // Value: protects=D18's re-ask on a later visit waits for the map section to be unfolded and in view: a folded or unseen map never asks the browser for the location; fails_when=useListenerLocation is called without the map's readiness (it defaults to ready) and asks on page load; why_new=/review pass 2 (the inView && !folded wiring was untested); seam=fake IntersectionObserver, permissions and geolocation; no_claim=a map folded after it was seen (the hook asks once per page, so nothing is left to hold)
  it("asks for a remembered location only once the map is unfolded and in view", async () => {
    const getCurrentPosition = vi.fn();
    Object.defineProperty(navigator, "geolocation", { value: { getCurrentPosition }, configurable: true });
    Object.defineProperty(navigator, "permissions", {
      value: { query: vi.fn(async () => ({ state: "granted" }) as PermissionStatus) },
      configurable: true,
    });
    localStorage.setItem("skywave.showLocation", "on");
    const section = document.createElement("section");
    const { rerender } = renderHook((p) => useWorldMapLayers(p), {
      initialProps: { ...base, section, folded: true },
    });
    await act(async () => {});
    expect(getCurrentPosition).not.toHaveBeenCalled();
    rerender({ ...base, section, folded: false });
    await act(async () => {});
    expect(getCurrentPosition).not.toHaveBeenCalled();
    act(() => FakeObserver.last!.fire(true));
    await act(async () => {});
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  });
});
