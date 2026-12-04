// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Receiver } from "@/lib/kiwi-list";
import { stationFeatures, type StationRow, type StationSite } from "@/lib/station-map-model";
import ReceiverMap, { globeFillZoom, type ReceiverMapProps } from "./ReceiverMap";

const fake = vi.hoisted(() => {
  type Handler = (e: Record<string, unknown>) => void;
  class FakeMap {
    static instances: FakeMap[] = [];
    static failNext = false;
    handlers = new Map<string, Handler[]>();
    sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
    removed = false;
    // Like MapLibre: once removed, the map has no style and touching it throws.
    setFeatureState = vi.fn(() => {
      if (this.removed) throw new TypeError("Cannot read properties of undefined (reading 'setFeatureState')");
    });
    easeTo = vi.fn();
    jumpTo = vi.fn();
    remove = vi.fn(() => {
      this.removed = true;
    });
    addControl = vi.fn();
    touchZoomRotate = { disableRotation: vi.fn() };
    images = new Set<string>();
    hasImage = (id: string) => this.images.has(id);
    addImage = vi.fn((id: string) => {
      this.images.add(id);
    });
    setProjection = vi.fn();
    layout = new Map<string, unknown>();
    setLayoutProperty = vi.fn((layer: string, name: string, value: unknown) => {
      this.layout.set(`${layer}.${name}`, value);
    });
    center = { lng: 0, lat: 0 };
    getCenter() {
      return this.center;
    }
    // A view of x/y (lon/lat) 0..200, matching project() below.
    getBounds() {
      return { contains: ([lon, lat]: [number, number]) => lon >= 0 && lon <= 200 && lat >= 0 && lat <= 200 };
    }
    constructor(readonly options: Record<string, unknown>) {
      if (FakeMap.failNext) {
        FakeMap.failNext = false;
        throw new Error("Failed to initialize WebGL");
      }
      FakeMap.instances.push(this);
    }
    on(type: string, fn: Handler) {
      this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
      return this;
    }
    emit(type: string, e: Record<string, unknown> = {}) {
      for (const fn of this.handlers.get(type) ?? []) fn(e);
    }
    getSource(id: string) {
      if (!this.sources.has(id)) this.sources.set(id, { setData: vi.fn() });
      return this.sources.get(id);
    }
    // Screen pixels are just [lon, lat], so tests can aim clicks.
    project([lon, lat]: [number, number]) {
      return { x: lon, y: lat };
    }
    canvas = {
      // The same 200 × 200 view as getBounds.
      clientWidth: 200,
      clientHeight: 200,
      style: {} as Record<string, string>,
      tabIndex: 0,
      attrs: {} as Record<string, string>,
      setAttribute(k: string, v: string) {
        this.attrs[k] = v;
      },
    };
    getCanvas() {
      return this.canvas;
    }
    getZoom() {
      return 2;
    }
  }
  return { FakeMap };
});

vi.mock("maplibre-gl", () => ({
  Map: fake.FakeMap,
  NavigationControl: class {},
  setWorkerUrl: vi.fn(),
  getVersion: () => "6.12.0",
}));

const map = () => fake.FakeMap.instances.at(-1)!;

function rx(host: string, over: Partial<Receiver> = {}): Receiver {
  return {
    id: host,
    name: `${host} name`,
    location: "Somewhere",
    antenna: "dipole",
    host,
    port: 8073,
    users: 1,
    usersMax: 8,
    snr: 20,
    minKhz: 0,
    maxKhz: 30_000,
    lat: 10,
    lon: 20,
    ...over,
  };
}

const list = [
  rx("a.example", { lon: 100, lat: 100 }),
  rx("b.example", { lon: 104, lat: 100 }),
  rx("far.example", { lon: 300, lat: 300 }),
  rx("nogps.example", { lat: undefined, lon: undefined }),
];

function setup(over: Partial<ReceiverMapProps> = {}) {
  const props: ReceiverMapProps = {
    receivers: list,
    freqKhz: 9_535,
    sun: { declination: 0, subsolarLon: 0 },
    playing: null,
    last: null,
    follow: "follow",
    centerRequest: 0,
    onUserMove: vi.fn(),
    onListen: vi.fn(),
    onFail: vi.fn(),
    ...over,
  };
  const view = render(<ReceiverMap {...props} />);
  const rerender = (next: Partial<ReceiverMapProps>) => {
    Object.assign(props, next);
    view.rerender(<ReceiverMap {...props} />);
  };
  return { props, view, rerender };
}

function load() {
  act(() => {
    map().emit("style.load");
    map().emit("sourcedata", { sourceId: "receivers", isSourceLoaded: true });
    map().emit("load");
  });
}

beforeEach(() => {
  fake.FakeMap.instances.length = 0;
  // Dot states wait for a frame; run it at once.
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ReceiverMap", () => {
  // Value: protects=after load the map shows every located receiver, styles each one, and draws the night; fails_when=data is pushed before load, receivers without GPS are drawn, or the greyline/feature state is never set; why_new=T5; seam=maplibre-gl mocked (no WebGL in jsdom); no_claim=what MapLibre renders
  it("draws located receivers, their states and the night once loaded", () => {
    setup();
    expect(map().options).toMatchObject({
      cooperativeGestures: true,
      bounds: [
        [-180, -58],
        [180, 75],
      ],
    });
    expect(map().sources.size).toBe(0);
    load();
    const features = map().getSource("receivers")!.setData.mock.calls.at(-1)![0].features;
    expect(features.map((f: { properties: { key: string } }) => f.properties.key)).toEqual([
      "a.example:8073",
      "b.example:8073",
      "far.example:8073",
    ]);
    expect(map().setFeatureState).toHaveBeenCalledTimes(3);
    expect(map().getSource("night")!.setData).toHaveBeenCalledWith(
      expect.objectContaining({ geometry: expect.objectContaining({ type: "MultiPolygon" }) }),
    );
  });

  // Value: protects=a list refresh doesn't strip the dots' night/out-of-range look; fails_when=states are diffed against the old list after setData drops them; why_new=R3; seam=mocked map; no_claim=MapLibre dropping state (assumed from its docs)
  it("re-applies every state after a list refresh, and only changes after a dial move", () => {
    const { rerender } = setup();
    load();
    map().setFeatureState.mockClear();
    rerender({ receivers: [...list] });
    expect(map().setFeatureState).toHaveBeenCalledTimes(3);

    map().setFeatureState.mockClear();
    rerender({ freqKhz: 9_600 });
    expect(map().setFeatureState).not.toHaveBeenCalled();
    rerender({ receivers: list.map((r) => (r.host === "b.example" ? { ...r, minKhz: 9_550 } : r)) });
    map().setFeatureState.mockClear();
    rerender({ freqKhz: 9_500 });
    expect(map().setFeatureState).toHaveBeenCalledTimes(1);
    expect(map().setFeatureState).toHaveBeenCalledWith(
      { source: "receivers", id: "b.example:8073" },
      expect.objectContaining({ outOfRange: true, phase: "none" }),
    );
  });

  // Value: protects=a click only selects (lists everything under it) and only Listen switches receivers; fails_when=a dot click tunes, nearby dots are dropped, or Listen bypasses onListen (the page's chooseReceiver, which cancels Pick best); why_new=design D6, R1, R5; seam=mocked map events; no_claim=real pointer hit areas
  it("opens a card on click and switches only on Listen", () => {
    const { props } = setup();
    load();
    act(() => map().emit("click", { point: { x: 101, y: 100 }, lngLat: { lng: 1, lat: 2 }, originalEvent: {} }));
    expect(props.onListen).not.toHaveBeenCalled();
    const card = screen.getByRole("dialog", { name: "Receivers here" });
    expect(card.textContent).toContain("a.example name");
    expect(card.textContent).toContain("b.example name");
    expect(card.textContent).not.toContain("far.example");

    fireEvent.click(screen.getAllByRole("button", { name: "Listen" })[1]!);
    expect(props.onListen).toHaveBeenCalledWith(list[1]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // Value: protects=a finger gets a bigger target than a mouse, and an empty spot closes the card; fails_when=touch uses the 10px mouse radius or a miss leaves a stale card; why_new=design D14; seam=pointerType on the mocked event; no_claim=real touch geometry
  it("uses a wider hit radius for touch and closes on an empty spot", () => {
    setup();
    load();
    act(() => map().emit("click", { point: { x: 115, y: 100 }, lngLat: { lng: 0, lat: 0 }, originalEvent: {} }));
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() =>
      map().emit("click", {
        point: { x: 115, y: 100 },
        lngLat: { lng: 0, lat: 0 },
        originalEvent: { pointerType: "touch" },
      }),
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
    act(() => map().emit("click", { point: { x: 0, y: 0 }, lngLat: { lng: 0, lat: 0 }, originalEvent: {} }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // Value: protects=Esc dismisses the card and keyboard focus lands on the map, not the page; fails_when=Esc does nothing or focus is lost; why_new=design D15; seam=a region wrapper like MapPanel's; no_claim=screen reader output
  it("closes the card on Esc and returns focus to the map", () => {
    render(
      <div data-map-region tabIndex={-1} aria-label="Receiver map">
        <ReceiverMap
          receivers={list}
          freqKhz={9_535}
          sun={null}
          playing={null}
          last={null}
          follow="follow"
          centerRequest={0}
          onUserMove={() => {}}
          onListen={() => {}}
          onFail={() => {}}
        />
      </div>,
    );
    load();
    act(() => map().emit("click", { point: { x: 300, y: 300 }, lngLat: { lng: 0, lat: 0 }, originalEvent: {} }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Receiver map");
  });

  // Value: protects=Esc while typing elsewhere on the page doesn't close the card or steal focus, but a click outside the map does close it; fails_when=the Esc handler acts on any key anywhere, or outside clicks leave a stale card; why_new=design review (PR 2b ship); seam=DOM events; no_claim=screen reader behaviour
  it("keeps Esc to the map and closes the card on an outside click", () => {
    render(
      <>
        <input aria-label="elsewhere" />
        <div data-map-region tabIndex={-1}>
          <ReceiverMap
            receivers={list}
            freqKhz={9_535}
            sun={null}
            playing={null}
            last={null}
            follow="follow"
            centerRequest={0}
            onUserMove={() => {}}
            onListen={() => {}}
            onFail={() => {}}
          />
        </div>
      </>,
    );
    load();
    const open = () =>
      act(() => map().emit("click", { point: { x: 300, y: 300 }, lngLat: { lng: 0, lat: 0 }, originalEvent: {} }));
    open();
    const elsewhere = screen.getByLabelText("elsewhere");
    elsewhere.focus();
    fireEvent.keyDown(elsewhere, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.activeElement).toBe(elsewhere);
    fireEvent.pointerDown(elsewhere);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // Value: protects=closing the card with its own buttons leaves keyboard focus on the map, not the page; fails_when=✕ or Listen unmounts the focused button and focus drops to <body>; why_new=design review (PR 2b ship); seam=DOM focus; no_claim=screen reader behaviour
  it("returns focus to the map when the card's own button closes it", () => {
    render(
      <div data-map-region tabIndex={-1} aria-label="frame">
        <ReceiverMap
          receivers={list}
          freqKhz={9_535}
          sun={null}
          playing={null}
          last={null}
          follow="follow"
          centerRequest={0}
          onUserMove={() => {}}
          onListen={() => {}}
          onFail={() => {}}
        />
      </div>,
    );
    load();
    act(() => map().emit("click", { point: { x: 300, y: 300 }, lngLat: { lng: 0, lat: 0 }, originalEvent: {} }));
    const close = screen.getByRole("button", { name: "Close" });
    close.focus();
    fireEvent.click(close);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("frame");
  });

  // Value: protects=the canvas is hidden from screen readers but the zoom and attribution controls are not; fails_when=aria-hidden goes back on the container that holds the controls, hiding focusable buttons; why_new=design review CRITICAL (PR 2b ship); seam=mocked canvas; no_claim=MapLibre's control markup
  it("hides only the canvas from assistive tech", () => {
    const { view } = setup();
    expect(map().canvas.attrs["aria-hidden"]).toBe("true");
    expect(map().canvas.tabIndex).toBe(-1);
    expect(view.container.querySelector(".map-canvas")!.hasAttribute("aria-hidden")).toBe(false);
  });

  // Value: protects=a receiver list that arrives after playback started still brings the camera to the receiver; fails_when=the camera effect ignores the target appearing (list loaded late or retried); why_new=testing + red team (PR 2b ship); seam=mocked easeTo; no_claim=animation
  it("follows once the playing receiver's position arrives", () => {
    const { rerender } = setup({ receivers: [], playing: { host: "a.example", port: 8073, phase: "listening" } });
    load();
    expect(map().easeTo).not.toHaveBeenCalled();
    rerender({ receivers: list });
    expect(map().easeTo).toHaveBeenCalledWith({ center: [100, 100], duration: 600 });
    map().easeTo.mockClear();
    rerender({ receivers: [...list] });
    expect(map().easeTo).not.toHaveBeenCalled();
  });

  // Value: protects=playback starting is marked once, briefly, and never under reduced motion; fails_when=the emphasis never clears, repeats on refreshes, or ignores the preference; why_new=design decision 11 (plan PARTIAL closed in PR 2b ship); seam=fake timers, mocked matchMedia; no_claim=how it looks
  it("emphasises the dot once when playback starts", () => {
    vi.useFakeTimers();
    try {
      const { rerender } = setup();
      load();
      rerender({ playing: { host: "a.example", port: 8073, phase: "listening" } });
      const id = { source: "receivers", id: "a.example:8073" };
      expect(map().setFeatureState).toHaveBeenCalledWith(id, { emphasis: true });
      map().setFeatureState.mockClear();
      act(() => vi.advanceTimersByTime(600));
      expect(map().setFeatureState).toHaveBeenCalledWith(id, { emphasis: false });
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=a map whose style never arrives, or whose graphics context the browser drops, says so instead of sitting blank; fails_when=there's no load watchdog or no webglcontextlost handler; why_new=red team (PR 2b ship); seam=fake timers, mocked events; no_claim=MapLibre's own retry behaviour
  it("gives up on a style that never loads, and on a lost graphics context", () => {
    vi.useFakeTimers();
    try {
      const hung = setup();
      act(() => vi.advanceTimersByTime(30_000));
      expect(hung.props.onFail).toHaveBeenCalledWith("the map style didn't load", expect.any(Promise));
      cleanup();

      const lost = setup();
      load();
      act(() => vi.advanceTimersByTime(30_000));
      expect(lost.props.onFail).not.toHaveBeenCalled();
      act(() => map().emit("webglcontextlost"));
      expect(lost.props.onFail).toHaveBeenCalledWith("the browser dropped its graphics context", undefined);
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=a failed start reports at once and hands up one HEAD check of its worker that settles true only for 410 (an upgrade replaced maplibre-gl), false for any other answer or none; fails_when=the check is skipped, repeated, sent as GET, calls a 404 or an offline fetch "gone", or runs for a map that already drew (its worker ran, so a reload offer would stop the radio for nothing; owner, Step 16 review) or is latched off for later maps; why_new=TODOS "offer Reload when the map's worker is gone"; review round 1 (the check was dropped when the failed map unmounted); seam=fetch stubbed, fake timers fire the style watchdog; no_claim=what MapPanel does with the answer (MapPanel tests)
  it("checks once whether its worker is gone after a failed start", async () => {
    vi.useFakeTimers();
    try {
      const check = (props: { onFail: unknown }) => {
        const calls = vi.mocked(props.onFail as (r: string, c?: Promise<boolean>) => void).mock.calls;
        expect(calls).toHaveLength(1);
        const [reason, workerCheck] = calls[0]!;
        expect(reason).toBe("the map style didn't load");
        return workerCheck!;
      };
      const fetchMock = vi.fn(async () => new Response(null, { status: 410 }));
      vi.stubGlobal("fetch", fetchMock);
      const gone = setup();
      act(() => vi.advanceTimersByTime(30_000));
      await expect(check(gone.props)).resolves.toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(/\/vendor\/maplibre\/.+\/maplibre-gl-worker\.mjs$/),
        {
          method: "HEAD",
          cache: "no-store",
        },
      );
      cleanup();

      fetchMock.mockImplementation(async () => new Response(null, { status: 404 }));
      const current = setup();
      act(() => vi.advanceTimersByTime(30_000));
      await expect(check(current.props)).resolves.toBe(false);
      cleanup();

      // No answer at all (offline): not "gone", and the rejection is caught.
      fetchMock.mockImplementation(async () => {
        throw new TypeError("Failed to fetch");
      });
      const offline = setup();
      act(() => vi.advanceTimersByTime(30_000));
      await expect(check(offline.props)).resolves.toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      cleanup();

      // This map drew, then failed (a lost context): its worker ran, so no check and no
      // reload is offered. A new map that fails before drawing is checked again.
      fetchMock.mockImplementation(async () => new Response(null, { status: 410 }));
      const drawn = setup();
      load();
      act(() => map().emit("webglcontextlost"));
      expect(vi.mocked(drawn.props.onFail).mock.calls).toEqual([
        ["the browser dropped its graphics context", undefined],
      ]);
      cleanup();
      const next = setup();
      act(() => vi.advanceTimersByTime(30_000));
      await expect(check(next.props)).resolves.toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=a map that fails or unmounts while a receiver is listening tears down cleanly instead of throwing (which would crash the whole page past the map's error boundary); fails_when=an effect cleanup touches the map after remove(); why_new=cycle-2 review CRITICAL (PR 2b ship); seam=a fake whose setFeatureState throws after remove, like MapLibre; no_claim=MapLibre internals beyond that
  it("unmounts cleanly while a receiver is listening", () => {
    const { view, rerender } = setup();
    load();
    rerender({ playing: { host: "a.example", port: 8073, phase: "listening" } });
    expect(() => view.unmount()).not.toThrow();
  });

  // Value: protects=a map that's only slow (big first tiles, a background tab) isn't torn down; only a style that never arrives is; fails_when=the watchdog waits for the full "load" (tiles + animation frames); why_new=cycle-2 red team (PR 2b ship); seam=fake timers, mocked events; no_claim=real network timing
  it("times the receivers' first draw, not the base tiles", () => {
    vi.useFakeTimers();
    try {
      const { props } = setup();
      act(() => {
        map().emit("style.load");
        map().emit("sourcedata", { sourceId: "receivers", isSourceLoaded: true });
      });
      act(() => vi.advanceTimersByTime(60_000));
      expect(props.onFail).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=a map loading while the tab is in the background (Listen, then switch tabs) isn't failed for the time it was hidden; fails_when=the watchdog counts hidden time (no frames, so nothing loads there); why_new=cycle-3 red team CRITICAL (PR 2b ship); seam=a queued requestAnimationFrame, fake timers; no_claim=browser throttling details
  it("counts only the time the tab is visible", () => {
    vi.useFakeTimers();
    let hidden = true;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    try {
      const { props } = setup();
      act(() => vi.advanceTimersByTime(120_000));
      expect(props.onFail).not.toHaveBeenCalled();
      hidden = false;
      act(() => document.dispatchEvent(new Event("visibilitychange")));
      act(() => vi.advanceTimersByTime(20_000));
      hidden = true;
      act(() => document.dispatchEvent(new Event("visibilitychange")));
      act(() => vi.advanceTimersByTime(120_000));
      expect(props.onFail).not.toHaveBeenCalled();
      hidden = false;
      act(() => document.dispatchEvent(new Event("visibilitychange")));
      act(() => vi.advanceTimersByTime(10_000));
      expect(props.onFail).toHaveBeenCalledWith("the map style didn't load", expect.any(Promise));
    } finally {
      delete (document as unknown as { hidden?: boolean }).hidden;
      vi.useRealTimers();
    }
  });

  // Value: protects=dots and the greyline draw once the style is in, even while a base tile hangs; fails_when=data waits for MapLibre's full "load" (every first tile), so one stalled tile leaves an empty map with no error; why_new=Claude + Codex adversarial (PR 2b ship); seam=mocked events; no_claim=tile networking
  it("draws dots as soon as the style is in, before the tiles", () => {
    setup();
    act(() => map().emit("style.load"));
    expect(map().getSource("receivers")!.setData).toHaveBeenCalled();
    expect(map().getSource("night")!.setData).toHaveBeenCalled();
  });

  // Value: protects=only failing tiles can make the map give up; a missing label glyph can't; fails_when=every post-load error counts toward the tile budget; why_new=Claude + Codex adversarial (PR 2b ship); seam=mocked error events; no_claim=which errors MapLibre emits
  it("counts only tile errors toward giving up", () => {
    const { props } = setup();
    load();
    for (let i = 0; i < 6; i++) act(() => map().emit("error", { error: { message: "glyphs" } }));
    expect(props.onFail).not.toHaveBeenCalled();
  });

  // Value: protects=a tap gets the finger-sized hit radius even where the click carries no pointerType (Safari); fails_when=only pointerType decides, so phones get the 10px mouse radius; why_new=Claude + Codex adversarial (PR 2b ship); seam=a stubbed matchMedia; no_claim=real devices
  it("treats a tap without a pointerType as touch on a coarse-pointer device", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(pointer: coarse)" }));
    setup();
    load();
    act(() => map().emit("click", { point: { x: 115, y: 100 }, lngLat: { lng: 0, lat: 0 }, originalEvent: {} }));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  // Value: protects=the hover tooltip never floats over the wrong place after the camera moves; fails_when=the tooltip keeps its old pixel position through a follow ease or zoom; why_new=Codex structured P3 (PR 2b ship); seam=mocked events; no_claim=hover timing
  it("drops the tooltip when the camera starts moving", () => {
    const { view } = setup();
    load();
    act(() => map().emit("mousemove", { point: { x: 100, y: 100 } }));
    expect(view.container.querySelector(".map-tooltip")).toBeTruthy();
    act(() => map().emit("movestart", {}));
    expect(view.container.querySelector(".map-tooltip")).toBeNull();
  });

  // Value: protects=a worker that fails to load (a 404 on the deploy host) ends in Map unavailable, even after the style is in; fails_when=non-tile errors after style.load are ignored or the clock stops at style.load, leaving a silently blank map; why_new=final adversarial pass (PR 2b ship): a regression from the previous fix; seam=fake timers, mocked events; no_claim=MapLibre's worker error text
  it("fails a map whose receivers never draw, whatever the reason", () => {
    vi.useFakeTimers();
    try {
      const silent = setup();
      act(() => map().emit("style.load"));
      act(() => vi.advanceTimersByTime(30_000));
      expect(silent.props.onFail).toHaveBeenCalledWith("it couldn't start drawing", expect.any(Promise));
      cleanup();

      const worker = setup();
      act(() => map().emit("style.load"));
      act(() => map().emit("error", { error: { message: "Worker failed to load." } }));
      expect(worker.props.onFail).toHaveBeenCalledWith("it couldn't start drawing", expect.any(Promise));
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=beacon mode draws the beacons and the path to the receiver being played, and leaving it clears both; fails_when=the adapter never pushes beacon data, or leaves beacons up after mode ends; why_new=beacon layer (#59); seam=mocked map; no_claim=what MapLibre renders (model tests cover the data)
  it("draws the beacons and the selected one's path while beacon mode is on", () => {
    const { rerender } = setup({ playing: { host: "a.example", port: 8073, phase: "listening" } });
    load();
    const beacons = () => map().getSource("beacons")!.setData.mock.calls.at(-1)![0];
    const path = () => map().getSource("beacon-path")!.setData.mock.calls.at(-1)![0];
    expect(beacons().features).toEqual([]);
    rerender({ beacons: { atMs: Date.UTC(2026, 10, 18, 12), selected: "4U1UN" } });
    expect(beacons().features).toHaveLength(18);
    expect(path().features[0].geometry.type).toBe("MultiLineString");
    rerender({ beacons: null });
    expect(beacons().features).toEqual([]);
    expect(path().features).toEqual([]);
  });

  // Value: protects=#217 the NAVTEX decoder on draws the NAVTEX stations, those on the tuned frequency lettered and the last message's sender ringed, and turning it off clears them; fails_when=the adapter never pushes NAVTEX data, or leaves the stations up after the decoder goes off; why_new=NAVTEX map layer (#217); seam=mocked map, real station table; no_claim=what MapLibre renders (model tests cover the data)
  it("draws the NAVTEX stations while the NAVTEX decoder is on", () => {
    const { rerender } = setup();
    load();
    const navtex = () => map().getSource("navtex")!.setData.mock.calls.at(-1)![0];
    expect(navtex().features).toEqual([]);
    rerender({ navtex: { khz: 518, heard: "K", heardKhz: 518, place: { lat: 51.5, lon: -0.1 } } });
    const props = navtex().features.map((f: { properties: { label: string; heard: boolean } }) => f.properties);
    expect(props.length).toBeGreaterThan(100);
    expect(props.filter((p: { heard: boolean }) => p.heard)).toEqual([{ onTuned: true, heard: true, label: "E K" }]);
    rerender({ navtex: null });
    expect(navtex().features).toEqual([]);
  });

  // Value: protects=a lost graphics context, a base map whose description won't load (blocked host), or receivers that can't draw each end in Map unavailable with a reason, never a stale or silent map; fails_when=any of those errors is ignored or waits for a budget it can't reach; why_new=final adversarial pass (PR 2b ship); seam=fake timers, mocked events; no_claim=MapLibre's restore internals
  it("fails at once on a lost context, a base map that won't load, or a receivers error", () => {
    const lost = setup();
    load();
    act(() => map().emit("webglcontextlost"));
    expect(lost.props.onFail).toHaveBeenCalledWith("the browser dropped its graphics context", undefined);
    cleanup();

    const base = setup();
    load();
    act(() => map().emit("error", { sourceId: "openmaptiles", error: { message: "TileJSON" } }));
    expect(base.props.onFail).toHaveBeenCalledWith("map tiles aren't loading", undefined);
    cleanup();

    const dots = setup();
    load();
    act(() => map().emit("error", { sourceId: "receivers", error: { message: "worker" } }));
    expect(dots.props.onFail).toHaveBeenCalledWith("it couldn't start drawing", undefined);
  });

  // Value: protects=only the user's own pan or zoom stops the camera following; fails_when=our own easeTo (no originalEvent) counts as a user move and follow switches itself off; why_new=design D8; seam=mocked events; no_claim=MapLibre's event payloads beyond originalEvent
  it("reports only user pans and zooms", () => {
    const { props } = setup();
    load();
    act(() => map().emit("zoomstart", {}));
    expect(props.onUserMove).not.toHaveBeenCalled();
    act(() => map().emit("dragstart", { originalEvent: {} }));
    expect(props.onUserMove).toHaveBeenCalledTimes(1);
  });

  // Value: protects=the camera goes to a receiver once it's listening, not while connecting, not after the user moved it, and again on Center; fails_when=follow ignores the phase, the stay state or the Center request; why_new=design D8, browser QA (PR 2b); seam=mocked easeTo; no_claim=animation
  it("follows the listening receiver and comes back on Center", () => {
    const { rerender } = setup();
    load();
    rerender({ playing: { host: "a.example", port: 8073, phase: "connecting" } });
    expect(map().easeTo).not.toHaveBeenCalled();
    rerender({ playing: { host: "a.example", port: 8073, phase: "listening" } });
    expect(map().easeTo).toHaveBeenCalledWith({ center: [100, 100], duration: 600 });
    // Value: protects=the listening dot gets its name label once it plays; fails_when=the marks source isn't updated when playing changes; why_new=markFeatures is unit-tested but its wiring to the map wasn't; seam=mocked map source; no_claim=label placement
    const labels = map().getSource("marks")!.setData.mock.calls.at(-1)![0].features;
    expect(labels.map((f: { properties: { label: string } }) => f.properties.label)).toEqual(["a.example name"]);

    map().easeTo.mockClear();
    rerender({ follow: "stay", playing: { host: "b.example", port: 8073, phase: "listening" } });
    expect(map().easeTo).not.toHaveBeenCalled();
    rerender({ follow: "follow", centerRequest: 1 });
    expect(map().easeTo).toHaveBeenCalledWith({ center: [104, 100], duration: 600 });
  });

  // Value: protects=someone who asked for reduced motion gets an instant camera move, not a 600 ms glide; fails_when=the prefers-reduced-motion check is dropped and follow always eases; why_new=only the animated path was tested; seam=a stubbed matchMedia; no_claim=MapLibre's own animation settings
  it("jumps instead of easing when reduced motion is preferred", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
    const { rerender } = setup();
    load();
    rerender({ playing: { host: "a.example", port: 8073, phase: "listening" } });
    expect(map().jumpTo).toHaveBeenCalledWith({ center: [100, 100] });
    expect(map().easeTo).not.toHaveBeenCalled();
  });

  // Value: protects=a crowded spot's card says there are more and Zoom into this area zooms there and closes the card; fails_when=the more flag isn't shown or the button doesn't move the camera; why_new=hitGroup's limit is unit-tested, the card's action wasn't; seam=mocked map; no_claim=real zoom levels or tile loading
  it("offers to zoom into a spot with more receivers than the card lists", () => {
    const crowd = Array.from({ length: 12 }, (_, i) => rx(`r${i}.example`, { lon: 100 + i / 2, lat: 100 }));
    setup({ receivers: crowd });
    load();
    act(() => map().emit("click", { point: { x: 100, y: 100 }, lngLat: { lng: 5, lat: 6 }, originalEvent: {} }));
    expect(screen.getAllByRole("button", { name: "Listen" })).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Zoom into this area" }));
    // Centered on the nearest receiver (r0, at 100,100), not the tap point.
    expect(map().easeTo).toHaveBeenCalledWith({ center: [100, 100], zoom: 5, duration: 600 });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // Value: protects=a browser without WebGL, a style that won't load, or a tile host that's down ends in a stated reason instead of a blank panel; fails_when=a failure path is silent or tile errors outside the 30 s window still count; why_new=failure modes table, design state table; seam=mocked constructor and error events; no_claim=MapLibre's own error wording
  it("reports why the map can't be drawn", () => {
    fake.FakeMap.failNext = true;
    const noGl = setup();
    expect(noGl.props.onFail).toHaveBeenCalledWith(expect.stringContaining("WebGL"));
    cleanup();

    const style = setup();
    act(() => map().emit("error", { error: { message: "404" } }));
    expect(style.props.onFail).toHaveBeenCalledWith("the map style didn't load", expect.any(Promise));
    cleanup();

    vi.useFakeTimers();
    try {
      const tiles = setup();
      load();
      for (let i = 0; i < 4; i++) act(() => map().emit("error", { tile: {}, error: { message: "x" } }));
      vi.advanceTimersByTime(31_000);
      act(() => map().emit("error", { tile: {}, error: { message: "x" } }));
      expect(tiles.props.onFail).not.toHaveBeenCalled();
      for (let i = 0; i < 4; i++) act(() => map().emit("error", { tile: {}, error: { message: "x" } }));
      expect(tiles.props.onFail).toHaveBeenCalledWith("map tiles aren't loading", undefined);
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=unmounting (and Retry, which remounts) frees the map's WebGL context; fails_when=remove() is never called and retries leak contexts until the browser refuses; why_new=E4; seam=mocked remove; no_claim=browser context limits
  it("removes the map when unmounted", () => {
    const { view } = setup();
    view.unmount();
    expect(map().remove).toHaveBeenCalledTimes(1);
  });

  describe("attribution on a narrow map", () => {
    /** What MapLibre's compact attribution looks like once its text arrives: expanded. */
    function addAttribution(width: number) {
      const container = map().options.container as HTMLElement;
      Object.defineProperty(container, "offsetWidth", { configurable: true, value: width });
      const attrib = document.createElement("details");
      attrib.className = "maplibregl-ctrl maplibregl-ctrl-attrib maplibregl-compact maplibregl-compact-show";
      container.appendChild(attrib);
      return attrib;
    }

    // Value: protects=on a phone-sized map the attribution starts folded instead of covering the map's lower half until the first drag; fails_when=nothing folds it, or it folds before MapLibre has expanded it (so it stays open); why_new=phone-width check after PR 14 (320 px); seam=a stand-in for MapLibre's attribution element; no_claim=MapLibre's own markup beyond these classes
    it("folds the attribution once it first opens on a narrow map", () => {
      setup();
      act(() => map().emit("styledata"));
      const attrib = addAttribution(320);
      act(() => map().emit("sourcedata", { sourceId: "openmaptiles" }));
      expect(attrib.classList.contains("maplibregl-compact-show")).toBe(false);
      expect(attrib.classList.contains("maplibregl-compact")).toBe(true);
    });

    // Value: protects=the "i" button still opens the attribution after the fold, and wide maps keep it open; fails_when=the fold runs on every data event (re-closing what the listener opened) or ignores the width; why_new=phone-width check after PR 14; seam=a stand-in for MapLibre's attribution element; no_claim=MapLibre's toggle itself
    it("leaves an attribution the listener opened, and a wide map's, alone", () => {
      setup();
      const attrib = addAttribution(320);
      act(() => map().emit("sourcedata", { sourceId: "openmaptiles" }));
      attrib.classList.add("maplibregl-compact-show"); // the listener pressed "i"
      act(() => map().emit("sourcedata", { sourceId: "openmaptiles" }));
      expect(attrib.classList.contains("maplibregl-compact-show")).toBe(true);
      cleanup();

      setup();
      const wide = addAttribution(900);
      act(() => map().emit("sourcedata", { sourceId: "openmaptiles" }));
      expect(wide.classList.contains("maplibregl-compact-show")).toBe(true);
    });
  });
});

function stationRow(key: string, over: Partial<StationRow> = {}): StationRow {
  return {
    key,
    khz: 9_535,
    station: `${key} station`,
    listed: `${key} station`,
    lang: "D",
    language: "German",
    minutesLeft: 14,
    drm: false,
    href: `/stations/${key}`,
    ...over,
  };
}
function site(key: string, lon: number, lat: number, rows: StationRow[], over: Partial<StationSite> = {}): StationSite {
  return { key, source: "eibi", lat, lon, confidence: "known", name: key, label: `${key}, Somewhere`, rows, ...over };
}
// "eibi:near" sits beside receiver a.example (100, 100); "eibi:away" on its own.
const NEAR = site("eibi:near", 102, 100, [stationRow("dw"), stationRow("drm", { drm: true, station: "DRM one" })]);
const AWAY = site("eibi:away", 50, 50, [stationRow("rf", { khz: 6_000 })]);
const SITES_NOW = [AWAY, NEAR];
const LAYER = stationFeatures(SITES_NOW);
const click = (x: number, y: number) =>
  act(() => map().emit("click", { point: { x, y }, lngLat: { lng: 0, lat: 0 }, originalEvent: {} }));

describe("ReceiverMap world map layers", () => {
  // Value: protects=D10 the radio, mast and diamond icons are added as SDF images at the 2x pixel ratio once the style is in, before anything is drawn with them; fails_when=icons are added before style.load (MapLibre drops them), without sdf (icon-color can't tint), or twice; why_new=D10, DD12; seam=mocked map; no_claim=how they look
  it("adds the SDF icons once the style is in", () => {
    setup();
    expect(map().addImage).not.toHaveBeenCalled();
    load();
    expect(map().addImage).toHaveBeenCalledWith("icon-radio", expect.anything(), { sdf: true, pixelRatio: 2 });
    expect(map().addImage).toHaveBeenCalledTimes(6);
  });

  // Value: protects=P1/X6 the station layer is pushed once per new layer, while dial moves only flip the onDial feature-state of the sites that changed and update the lit sites' frequency label; fails_when=a dial drag or S-meter re-render re-runs setData, or stale lit sites stay lit; why_new=P1, X6, DD14; seam=mocked map; no_claim=MapLibre keeping state across setData
  it("draws stations once and lights only the sites that change on a dial move", () => {
    const { rerender } = setup({ stationLayer: LAYER, stationSites: SITES_NOW, dialKeys: new Set(["eibi:near"]) });
    load();
    const stations = map().getSource("stations")!;
    expect(stations.setData).toHaveBeenCalledTimes(1);
    expect(stations.setData).toHaveBeenCalledWith(LAYER);
    expect(map().setFeatureState).toHaveBeenCalledWith({ source: "stations", id: "eibi:near" }, { onDial: true });
    expect(map().layout.get("station-dial-label.text-field")).toBe("9,535");

    map().setFeatureState.mockClear();
    rerender({ freqKhz: 6_000, dialKeys: new Set(["eibi:away"]) });
    expect(stations.setData).toHaveBeenCalledTimes(1);
    const calls = map().setFeatureState.mock.calls as unknown as [{ source: string }, unknown][];
    const station = calls.filter(([id]) => id.source === "stations");
    expect(station).toEqual([
      [{ source: "stations", id: "eibi:near" }, { onDial: false }],
      [{ source: "stations", id: "eibi:away" }, { onDial: true }],
    ]);
    expect(map().layout.get("station-dial-label.text-field")).toBe("6,000");
  });

  // Value: protects=DD14 a new minute's layer unlights a site that left the dial while staying on the air (MapLibre keeps feature-state across setData); fails_when=the layer refresh forgets which sites were lit, so the old ring, size and label stay; why_new=feature-dev review (minute rollover left stale rings); seam=mocked map; no_claim=MapLibre's own feature-state retention
  it("unlights a site that leaves the dial when a new minute's layer arrives", () => {
    const { rerender } = setup({ stationLayer: LAYER, stationSites: SITES_NOW, dialKeys: new Set(["eibi:near"]) });
    load();
    map().setFeatureState.mockClear();
    // Next minute: Nauen's slot on the dial ended, but it's still on the air elsewhere; the dial now lights Away.
    const nextMinute = stationFeatures([AWAY, NEAR]);
    expect(nextMinute).not.toBe(LAYER);
    rerender({ stationLayer: nextMinute, dialKeys: new Set(["eibi:away"]) });
    const calls = map().setFeatureState.mock.calls as unknown as [{ source: string }, unknown][];
    expect(calls.filter(([id]) => id.source === "stations")).toEqual([
      [{ source: "stations", id: "eibi:near" }, { onDial: false }],
      [{ source: "stations", id: "eibi:away" }, { onDial: true }],
    ]);
  });

  // Value: protects=D8/D11/X5/D22 a click on a spot with a receiver and a station opens one card with both: Listen for the receiver, and the site's rows with a new-tab page link and Tune, DRM rows without Tune; Tune hands the row and site to the page and closes the card; fails_when=stations can't be clicked, the card shows only one kind, a DRM row can be tuned, or the link leaves the player; why_new=D8, D11, X5, D22; seam=mocked map; no_claim=the page's tune path (page test)
  it("lists receivers and stations together, and Tune hands the row to the page", () => {
    const onTune = vi.fn();
    setup({ stationLayer: LAYER, stationSites: SITES_NOW, onTune });
    load();
    click(101, 100);
    const card = screen.getByRole("dialog", { name: "Receivers and stations here" });
    expect(card.textContent).toContain("Receivers");
    expect(card.textContent).toContain("On the air from here");
    expect(card.textContent).toContain("eibi:near, Somewhere");
    expect(card.textContent).toContain("9,535 kHz · German · 14 min left");
    expect(card.textContent).toContain("Digital (DRM): can't be heard here");
    const link = screen.getByRole("link", { name: /dw station/ });
    expect(link).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
    expect(screen.getAllByRole("button", { name: /^Tune to/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Tune to dw station, 9,535 kHz" }));
    expect(onTune).toHaveBeenCalledWith(NEAR.rows[0], NEAR);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // Value: protects=DD10 an open card keeps a row whose slot has ended, marked "Ended" with Tune disabled, instead of the row vanishing under the listener; fails_when=a minute refresh rebuilds the card from the new sites; why_new=DD10; seam=mocked map; no_claim=the list's focus hold (mergeEndedRows tests)
  it("marks a row Ended when its slot ends while the card is open", () => {
    const { rerender } = setup({ stationLayer: LAYER, stationSites: SITES_NOW });
    load();
    click(50, 50);
    expect((screen.getByRole("button", { name: "Tune to rf station, 6,000 kHz" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    rerender({ stationSites: [NEAR], stationLayer: stationFeatures([NEAR]) });
    const tune = screen.getByRole("button", { name: "Tune to rf station, 6,000 kHz" });
    expect((tune as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("dialog").textContent).toContain("6,000 kHz · German · Ended");
  });

  // Value: protects=DD23 the first globe view turns to the receiver playing at a zoom where the sphere fills the frame, a later switch keeps the centre; D5 the night shading reaches the poles on the globe and stops at Web Mercator's edge on the flat map; fails_when=the globe opens on the wrong place or as a speck, every switch recentres, or the polar night stops at ±85° on the sphere; why_new=/review (globe switch untested); seam=mocked map (jsdom height 0, so the 300 px fallback); no_claim=how MapLibre renders the globe
  it("turns the first globe view to the receiver playing, and shades to the poles there", () => {
    // June solstice: the south pole is in night all day.
    const { rerender } = setup({
      playing: { host: "a.example", port: 8073, phase: "listening" },
      sun: { declination: 23.44, subsolarLon: 0 },
    });
    load();
    map().getZoom = () => 0;
    const night = () => map().sources.get("night")!.setData.mock.lastCall![0].geometry.coordinates as number[][][][];
    const maxLat = () =>
      Math.max(
        ...night()
          .flat(2)
          .map(([, lat]) => Math.abs(lat!)),
      );
    expect(maxLat()).toBeLessThan(85.06);

    rerender({ projection: "globe" });
    expect(map().jumpTo).toHaveBeenLastCalledWith({ center: [100, 100], zoom: globeFillZoom(300) });
    expect(maxLat()).toBe(90);

    rerender({ projection: "flat" });
    rerender({ projection: "globe" });
    expect(map().jumpTo).toHaveBeenLastCalledWith({ zoom: globeFillZoom(300) });
  });

  // Value: protects=DD26/E5/X1 the Stations box hides ordinary stations (layout visibility) and they can't be clicked, while a site on the dial stays clickable; on the globe, marks behind the horizon can't be hit; fails_when=hidden stations still open cards, a lit site becomes unreachable, or a click hits the far side of the globe; why_new=DD25, DD26, E5, X1; seam=mocked map; no_claim=MapLibre's own occlusion
  it("keeps hidden stations and far-side marks out of clicks", () => {
    const { rerender } = setup({ stationLayer: LAYER, stationSites: SITES_NOW, stationsShown: false });
    load();
    expect(map().layout.get("stations.visibility")).toBe("none");
    click(50, 50);
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender({ dialKeys: new Set(["eibi:away"]) });
    click(50, 50);
    expect(screen.getByRole("dialog", { name: "eibi:away, Somewhere" })).toBeTruthy();

    rerender({ stationsShown: true, projection: "globe" });
    expect(map().setProjection).toHaveBeenLastCalledWith({ type: "globe" });
    // The globe faces 0°, -170°: (50°E, 50°N) is past the horizon.
    map().center = { lng: -170, lat: 0 };
    click(50, 50);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // Value: protects=D9/D14 the first fix after Show my location brings an out-of-view point into view by panning, never zooming in past 4, and counts as the listener's move; a later fix or an in-view one doesn't move the camera; DD17/D28 the point and ring are drawn, the ring only at 8px or more, and none at all for a fix with no ring (one that would hold a pole); fails_when=every fix recentres the map, the move zooms in to street level, a tiny ring is drawn, or a null ring reaches setData or shows the layer; why_new=D9, D14, D28, E4; seam=mocked map; no_claim=geolocation (use-listener-location tests)
  it("draws the listener and brings the first fix into view without zooming in", () => {
    const fix = { lat: 300, lon: 300, accuracy: 20 };
    const you = (f: typeof fix) => ({
      point: { type: "FeatureCollection" as const, features: [] },
      ring: { type: "Feature" as const, geometry: { type: "Polygon" as const, coordinates: [] }, properties: {} },
      fix: f,
    });
    const { props, rerender } = setup();
    load();
    rerender({ locateRequest: 1 });
    rerender({ you: you(fix) });
    expect(map().getSource("you")!.setData).toHaveBeenCalled();
    expect(map().layout.get("you-ring.visibility")).toBe("none");
    expect(props.onUserMove).toHaveBeenCalledTimes(1);
    expect(map().easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ center: [300, 300], zoom: 2 }));

    map().easeTo.mockClear();
    rerender({ you: you({ ...fix, lat: 310 }) });
    expect(map().easeTo).not.toHaveBeenCalled();
    rerender({ you: you({ lat: 300, lon: 300, accuracy: 2_000_000 }) });
    expect(map().layout.get("you-ring.visibility")).toBe("visible");

    // A coarse fix whose ring would hold a pole has none: nothing drawn, the layer hidden.
    rerender({ you: { ...you({ lat: 75, lon: 0, accuracy: 3_000_000 }), ring: null } });
    expect(map().getSource("you-ring")!.setData).toHaveBeenLastCalledWith({
      type: "FeatureCollection",
      features: [],
    });
    expect(map().layout.get("you-ring.visibility")).toBe("none");
  });

  // Value: protects=D9 on the globe, Show my location brings a fix on the far side into view (the globe's horizon, since its bounds span every longitude once a pole shows); and a press made before the map loaded still arms the first fix's move; fails_when=the globe uses getBounds and a far-side fix counts as in view, or a press before mount is treated as already handled; why_new=/review cycle 2 (red team: globe far side; adversarial: press before load); seam=mocked map; no_claim=MapLibre's real globe bounds
  it("brings a far-side fix into view on the globe, after a press made before the map loaded", () => {
    const you = (lat: number, lon: number) => ({
      point: { type: "FeatureCollection" as const, features: [] },
      ring: null,
      fix: { lat, lon, accuracy: 20 },
    });
    const { rerender } = setup({ projection: "globe", locateRequest: 1 });
    load();
    map().easeTo.mockClear();
    map().jumpTo.mockClear();
    // Inside the fake map's bounds, but more than 90° of arc from the globe's centre.
    map().center = { lng: 0, lat: 0 };
    rerender({ you: you(10, 150) });
    const moved = [...map().easeTo.mock.calls, ...map().jumpTo.mock.calls];
    expect(moved).toContainEqual([expect.objectContaining({ center: [150, 10] })]);
  });

  // Value: protects=D9 on a zoomed globe, a fix on the near side but off the canvas still counts as out of view, so Show my location brings it in; fails_when=the globe's in-view test is the horizon alone and the camera never moves; why_new=/review cycle 3 (red team, adversarial, Codex: zoomed globe); seam=mocked map (screen pixels are lon/lat); no_claim=MapLibre's real projection
  it("brings a near-side fix that's off the canvas into view on the globe", () => {
    const { rerender } = setup({ projection: "globe", locateRequest: 1 });
    load();
    map().easeTo.mockClear();
    map().jumpTo.mockClear();
    map().center = { lng: 0, lat: 0 };
    rerender({
      you: { point: { type: "FeatureCollection", features: [] }, ring: null, fix: { lat: 10, lon: -30, accuracy: 20 } },
    });
    const moved = [...map().easeTo.mock.calls, ...map().jumpTo.mock.calls];
    expect(moved).toContainEqual([expect.objectContaining({ center: [-30, 10] })]);
  });

  // Value: protects=D9 a Retry's new map doesn't move the camera again for a press an earlier map already handled, while that earlier handling is reported up; fails_when=every mount re-arms from 0 and a Retry pans to the listener unasked; why_new=/review cycle 3 (adversarial: Retry re-pans); seam=mocked map; no_claim=MapPanel's own state (MapPanel tests)
  it("moves only once per press, across a Retry", () => {
    const onLocateHandled = vi.fn();
    const fix = {
      point: { type: "FeatureCollection" as const, features: [] },
      ring: null,
      fix: { lat: 300, lon: 300, accuracy: 20 },
    };
    const first = setup({ locateRequest: 1, onLocateHandled });
    load();
    first.rerender({ you: fix });
    expect(onLocateHandled).toHaveBeenLastCalledWith(1);
    first.view.unmount();

    const again = setup({ locateRequest: 1, locateHandled: 1, you: fix });
    load();
    again.rerender({ you: { ...fix, fix: { ...fix.fix, lat: 301 } } });
    // No camera call ever heads for the listener (the initial view may move the camera elsewhere).
    const moves = [...map().easeTo.mock.calls, ...map().jumpTo.mock.calls].map(
      ([o]) => (o as { center?: unknown }).center,
    );
    expect(moves).not.toContainEqual([300, 300]);
    expect(moves).not.toContainEqual([300, 301]);
  });

  // Value: protects=DD4/D14 a caption name pans to its mark without zooming and stops following; fails_when=the pan zooms in or the camera snaps back to the playing receiver; why_new=DD4, D14; seam=mocked map; no_claim=none
  it("pans to a caption name without zooming", () => {
    const { props, rerender } = setup();
    load();
    map().easeTo.mockClear();
    rerender({ panRequest: { lon: 12.9, lat: 52.65, n: 1 } });
    expect(map().easeTo).toHaveBeenCalledWith({ center: [12.9, 52.65], duration: 600 });
    expect(props.onUserMove).toHaveBeenCalled();
  });
});
