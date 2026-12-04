// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Receiver } from "@/lib/kiwi-list";
import { keepsArrowKeys, keepsLetterKeys } from "@/lib/tuning-keys";
import type { OnAirRow } from "@/lib/on-air";
import { dialSummary, onAirSites, stationFeatures, type SiteTable } from "@/lib/station-map-model";
import { CODE_TIMEOUT_MS, MapPanel, withTimeout, type MapList, type MapTuneResult, type WorldMap } from "./MapPanel";
import type { ReceiverMapProps } from "./ReceiverMap";

// The adapter needs WebGL; stand in for it and keep what it was given.
const adapter = vi.hoisted(() => ({
  props: [] as ReceiverMapProps[],
  mounts: 0,
  throwing: false,
  message: "Loading chunk failed",
  name: undefined as string | undefined,
}));
const fakeModule = vi.hoisted(() => async () => {
  const { useEffect } = await import("react");
  return {
    default: function FakeReceiverMap(props: ReceiverMapProps) {
      if (adapter.throwing) throw Object.assign(new Error(adapter.message), adapter.name ? { name: adapter.name } : {});
      adapter.props.push(props);
      useEffect(() => {
        adapter.mounts++;
      }, []);
      return <div data-testid="adapter" />;
    },
  };
});
vi.mock("./ReceiverMap", fakeModule);

afterEach(() => {
  cleanup();
  adapter.props.length = 0;
  adapter.mounts = 0;
  // A failed test mustn't leave the fake throwing for the next one.
  adapter.throwing = false;
  adapter.name = undefined;
});

function rx(host: string, over: Partial<Receiver> = {}): Receiver {
  return {
    id: host,
    name: `${host} name`,
    location: "",
    antenna: "",
    host,
    port: 8073,
    users: 0,
    usersMax: 8,
    snr: 20,
    minKhz: 0,
    maxKhz: 30_000,
    lat: 1,
    lon: 2,
    ...over,
  };
}

const okList: MapList = { receivers: [rx("a.example")], ageMs: 4 * 60_000, failed: false, retry: vi.fn() };

function setup(over: Partial<Parameters<typeof MapPanel>[0]> = {}) {
  const props = {
    admitted: true,
    list: okList,
    freqKhz: 9_535,
    sun: { declination: 0, subsolarLon: 0, at: Date.parse("2026-10-21T03:12:30Z") },
    playing: null,
    last: null,
    onListen: vi.fn(),
    onBrowse: vi.fn(),
    world: world(),
    schedule: { failed: false, retrying: false, retry: vi.fn() },
    onTune: vi.fn(),
    ...over,
  };
  return { props, ...render(<MapPanel {...props} />) };
}

const lastProps = () => adapter.props.at(-1)!;

describe("MapPanel", () => {
  // Value: protects=before the radio starts, the panel holds its space and says truthfully when the map comes (D41: in a few seconds while idle, once the radio plays during a tune), without loading MapLibre; fails_when=the adapter mounts before admission, the shell is missing, or a tune in progress still promises "a few seconds"; why_new=O4, R7, D41; seam=adapter mocked; no_claim=network requests (the adapter's import is the request)
  it("shows a reserved shell until admitted, then loads the adapter", async () => {
    const { rerender, props } = setup({ admitted: false });
    expect(screen.getByText("The map opens in a few seconds.")).toBeTruthy();
    rerender(<MapPanel {...props} busy />);
    expect(screen.getByText("The map opens once the radio is playing.")).toBeTruthy();
    expect(screen.queryByTestId("adapter")).toBeNull();
    rerender(<MapPanel {...props} admitted />);
    expect(await screen.findByTestId("adapter")).toBeTruthy();
    expect(screen.queryByText(/The map opens/)).toBeNull();
  });

  // Value: protects=the legend says when the greyline and list are from, warning when the list is old; fails_when=times are local not UTC, or a 40-minute-old list reads like a fresh one; why_new=design decision 10, state table (list age); seam=none; no_claim=styling of the warning; the heading with the dial frequency is the page's World map section now (DD2, page test)
  it("labels the greyline time and list age", () => {
    const { rerender, props } = setup();
    expect(screen.getByText("Greyline 03:12 UTC", { exact: false })).toBeTruthy();
    expect(screen.getByText("List 4 min old").hasAttribute("data-old")).toBe(false);
    rerender(<MapPanel {...props} list={{ ...okList, ageMs: 40 * 60_000 }} />);
    expect(screen.getByText("List 40 min old").hasAttribute("data-old")).toBe(true);
  });

  // Value: protects=a failed list says so over the map with a retry, while the adapter stays mounted to draw the greyline; fails_when=a list failure leaves an empty map with no explanation; why_new=R10; seam=list prop; no_claim=the query itself (picker tests)
  it("explains a missing list and retries it", async () => {
    const retry = vi.fn();
    setup({ list: { receivers: undefined, ageMs: undefined, failed: true, retry } });
    expect(screen.getByText("Receiver list unavailable.")).toBeTruthy();
    expect(await screen.findByTestId("adapter")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry receiver list" }));
    expect(retry).toHaveBeenCalled();
  });

  it("says when there's nothing to draw", async () => {
    setup({ list: { ...okList, receivers: [rx("x.example", { lat: undefined, lon: undefined })] } });
    expect(screen.getByText("No receivers with a location to show.")).toBeTruthy();
  });

  // Value: protects=a map that can't draw says why, offers Retry (a fresh map) and a way to the table, and no reload (its code is there); fails_when=failure is silent, Retry reuses the broken adapter, Browse isn't offered, or the adapter's own failure offers Reload page; why_new=design state table, E4; Reload case by ship coverage audit (feat/web-follow-ups); seam=adapter mocked, onFail called by hand; no_claim=what makes MapLibre fail (adapter tests)
  it("offers Retry map and Browse receivers when the map fails", async () => {
    const { props } = setup();
    await screen.findByTestId("adapter");
    act(() => lastProps().onFail("map tiles aren't loading"));
    expect(screen.getByText("Map unavailable: map tiles aren't loading.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reload page (stops the radio)" })).toBeNull();
    expect(screen.queryByTestId("adapter")).toBeNull();
    // The failure's own Browse receivers, in the overlay (the on-air list has another).
    const overlay = document.querySelector<HTMLElement>(".map-overlay")!;
    fireEvent.click(within(overlay).getByRole("button", { name: "Browse receivers" }));
    expect(props.onBrowse).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Retry map" }));
    await screen.findByTestId("adapter");
    expect(adapter.mounts).toBe(2);
  });

  // Value: protects=Center appears only with something playing, is disabled for a receiver with no position (with a chip saying so), and puts the camera back in follow mode; fails_when=Center shows with nothing playing, chases an unlocated receiver, or doesn't re-center after a pan; why_new=design D8 and the "no location" state; seam=adapter props; no_claim=the camera itself (adapter tests)
  it("centers on the receiver playing, or says it has no location", async () => {
    const { rerender, props } = setup();
    await screen.findByTestId("adapter");
    expect(screen.queryByRole("button", { name: "Center on receiver" })).toBeNull();

    rerender(<MapPanel {...props} playing={{ host: "a.example", port: 8073, phase: "listening" }} />);
    act(() => lastProps().onUserMove());
    expect(lastProps().follow).toBe("stay");
    fireEvent.click(screen.getByRole("button", { name: "Center on receiver" }));
    expect(lastProps()).toMatchObject({ follow: "follow", centerRequest: 1 });

    rerender(<MapPanel {...props} playing={{ host: "typed.example", port: 8073, phase: "listening" }} />);
    expect((screen.getByRole("button", { name: "Center on receiver" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Playing typed.example:8073 · no location")).toBeTruthy();
  });

  // Value: protects=the map's code failing to load (a redeploy, a dropped connection) shows "Map unavailable" with Retry instead of crashing the page and the radio with it; fails_when=there's no error boundary around the lazy adapter; why_new=red team CRITICAL (PR 2b ship); seam=the mocked adapter throws on render; no_claim=Next's chunk loading
  it("turns a map that fails to load into Map unavailable, and retries", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    adapter.throwing = true;
    adapter.message = "Loading chunk failed";
    setup();
    expect(await screen.findByText("Map unavailable: its code didn't load.")).toBeTruthy();
    adapter.throwing = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry map" }));
    expect(await screen.findByTestId("adapter")).toBeTruthy();
    vi.mocked(console.error).mockRestore();
  });

  // Value: protects=code that may be gone after a deploy offers a reload beside Retry, while a stalled download keeps Retry alone (a reload stops the radio); fails_when=the two failure kinds are merged either way, or the error name or the native import message stops counting as missing code; why_new=eng review D5 (2026-10-21); name and import-message rows from ship review (testing); seam=the mocked adapter throws on render; no_claim=the reload itself (jsdom can't navigate)
  it.each<[string, string, boolean, string?]>([
    ["missing code", "Loading chunk failed", true],
    ["a missing ES module", "Failed to fetch dynamically imported module: /_next/static/chunks/map.js", true],
    ["a ChunkLoadError, whatever its message", "map.js could not be fetched", true, "ChunkLoadError"],
    ["a stalled download", "Loading the map timed out", false],
  ])("offers Reload page only for %s", async (_case, message, reload, name) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    adapter.throwing = true;
    adapter.message = message;
    adapter.name = name;
    setup();
    expect(await screen.findByText("Map unavailable: its code didn't load.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry map" })).toBeTruthy();
    expect(!!screen.queryByRole("button", { name: "Reload page (stops the radio)" })).toBe(reload);
    expect(!!screen.queryByText(/The map may have changed since this page loaded/)).toBe(reload);
    adapter.throwing = false;
    // Retry clears it: the next failure decides again.
    fireEvent.click(screen.getByRole("button", { name: "Retry map" }));
    await screen.findByTestId("adapter");
    expect(screen.queryByRole("button", { name: "Reload page (stops the radio)" })).toBeNull();
    vi.mocked(console.error).mockRestore();
  });

  // Value: protects=a missing-code error while the browser knows it's offline offers Retry only, never a reload into the browser's offline page; fails_when=codeGone ignores navigator.onLine; why_new=ship review (red team), D3; seam=navigator.onLine getter spied; no_claim=captive or flaky networks that report online
  it("doesn't offer Reload page while the browser is offline", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    adapter.throwing = true;
    adapter.message = "Loading chunk failed";
    try {
      setup();
      expect(await screen.findByText("Map unavailable: its code didn't load.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Retry map" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Reload page (stops the radio)" })).toBeNull();
    } finally {
      online.mockRestore();
      vi.mocked(console.error).mockRestore();
    }
  });

  // Value: protects=Retry imports the map's code afresh after a failed download, so code that arrived late (or a fixed connection) shows; fails_when=one lazy component is reused across attempts (React.lazy keeps the failed import's error, so Retry fails at once); why_new=PR 2b review: the other retry test throws on render, which a reused lazy also passes; seam=the mocked module stalls, then arrives; no_claim=the bundler's own chunk retries
  it("imports the code afresh on Retry after the download failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers();
    // The map's code takes longer than the time limit to arrive.
    let arrive!: () => void;
    const download = new Promise<void>((resolve) => (arrive = resolve)).then(fakeModule);
    vi.doMock("./ReceiverMap", () => download);
    try {
      setup();
      await act(() => vi.advanceTimersByTimeAsync(CODE_TIMEOUT_MS));
      vi.useRealTimers();
      expect(await screen.findByText("Map unavailable: its code didn't load.")).toBeTruthy();
      arrive();
      await import("./ReceiverMap"); // it's here now
      fireEvent.click(screen.getByRole("button", { name: "Retry map" }));
      expect(await screen.findByTestId("adapter")).toBeTruthy();
    } finally {
      vi.useRealTimers();
      vi.doMock("./ReceiverMap", fakeModule);
      vi.mocked(console.error).mockRestore();
    }
  });

  // Value: protects=a map whose worker the server says is gone (an upgrade deploy) adds Reload page beside Retry, even though the failure has already removed the map; Retry always stays (the browser may still hold the old worker, which the server can't see, and keeping Retry never costs audio: owner, Step 11); a late answer after Retry, or a "not gone" answer, changes nothing; fails_when=the answer is tied to the removed map's lifetime (review round 1: Reload never showed), a 410 hides Retry, or a late answer touches the new attempt; why_new=TODOS "offer Reload when the map's worker is gone after an upgrade"; seam=adapter mocked (unmounted by the failure, as the real one is), the check is a promise settled by hand; no_claim=the check itself (ReceiverMap tests)
  it("adds Reload page beside Retry when the map's worker is gone", async () => {
    const pending = () => {
      let settle!: (gone: boolean) => void;
      return { check: new Promise<boolean>((resolve) => (settle = resolve)), settle: (g: boolean) => settle(g) };
    };
    setup();
    await screen.findByTestId("adapter");
    const first = pending();
    act(() => lastProps().onFail("the map style didn't load", first.check));
    expect(screen.queryByTestId("adapter")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry map" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reload page (stops the radio)" })).toBeNull();
    await act(async () => first.settle(true));
    expect(screen.getByText("Map unavailable: the map style didn't load.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload page (stops the radio)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry map" })).toBeTruthy();
    const overlay = document.querySelector<HTMLElement>(".map-overlay")!;
    expect(within(overlay).getByRole("button", { name: "Browse receivers" })).toBeTruthy();
    cleanup();

    // Not gone: Retry stays and no reload is offered.
    setup();
    await screen.findByTestId("adapter");
    const notGone = pending();
    act(() => lastProps().onFail("the map style didn't load", notGone.check));
    await act(async () => notGone.settle(false));
    expect(screen.getByRole("button", { name: "Retry map" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reload page (stops the radio)" })).toBeNull();
    cleanup();

    // Retry before the answer: the old map's "gone" doesn't speak for the new attempt.
    setup();
    await screen.findByTestId("adapter");
    const late = pending();
    act(() => lastProps().onFail("the map style didn't load", late.check));
    fireEvent.click(screen.getByRole("button", { name: "Retry map" }));
    await screen.findByTestId("adapter");
    await act(async () => late.settle(true));
    expect(screen.getByTestId("adapter")).toBeTruthy();
    expect(screen.queryByText(/Map unavailable/)).toBeNull();
  });

  // Value: protects=a map that breaks after loading is reported as such, not as a failed download, and doesn't offer a reload that stops the radio for nothing; fails_when=every caught error says "its code didn't load", or Reload page shows for any failure that isn't a stalled download; why_new=Claude adversarial (PR 2b ship); Reload case by ship coverage audit (feat/web-follow-ups); seam=the mocked adapter throws a plain error; no_claim=which errors React surfaces
  it("tells a broken map from code that didn't load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    adapter.throwing = true;
    adapter.message = "boom";
    setup();
    expect(await screen.findByText("Map unavailable: it stopped working.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reload page (stops the radio)" })).toBeNull();
    adapter.throwing = false;
    vi.mocked(console.error).mockRestore();
  });

  // Value: protects=a download of the map's code that stalls ends in Map unavailable with Retry, not a blank panel; fails_when=the lazy import has no time limit; why_new=Codex adversarial P1 (PR 2b ship); seam=fake timers on withTimeout; no_claim=the bundler's own chunk retries
  it("gives up on a stalled download after the time limit", async () => {
    vi.useFakeTimers();
    try {
      const stalled = withTimeout(new Promise(() => {}), 30_000);
      const settled = vi.fn();
      stalled.catch(settled);
      await vi.advanceTimersByTimeAsync(29_999);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ message: "Loading the map timed out" }));
      await expect(withTimeout(Promise.resolve(7), 30_000)).resolves.toBe(7);
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=Center is offered only when pressing it can move the map (listening, located, map up); fails_when=Center is enabled while connecting or before the map loads and looks like it does nothing; why_new=red team (PR 2b ship); seam=none; no_claim=the camera (adapter tests)
  it("enables Center only while listening with the map up", async () => {
    const connecting = { host: "a.example", port: 8073, phase: "connecting" as const };
    const { rerender, props } = setup({ admitted: false, playing: connecting });
    const center = () => screen.getByRole("button", { name: "Center on receiver" }) as HTMLButtonElement;
    expect(center().disabled).toBe(true);
    rerender(<MapPanel {...props} admitted playing={connecting} />);
    await screen.findByTestId("adapter");
    expect(center().disabled).toBe(true);
    rerender(<MapPanel {...props} admitted playing={{ ...connecting, phase: "listening" }} />);
    expect(center().disabled).toBe(false);
  });

  // Value: protects=the card's Listen reaches the page's switch path untouched; fails_when=MapPanel swallows or rewraps onListen; why_new=R1; seam=adapter props; no_claim=chooseReceiver (page tests)
  it("passes Listen straight through", async () => {
    const { props } = setup();
    await screen.findByTestId("adapter");
    lastProps().onListen(okList.receivers![0]!);
    expect(props.onListen).toHaveBeenCalledWith(okList.receivers![0]);
  });

  // Value: protects=← → pressed while the real map (or its frame) has focus pan the map and don't also retune, while A/U/L/C still change mode there (#89 review item 4); fails_when=MapPanel drops or renames data-map-region, which tuning-keys keys on and the unit test only checks on hand-built markup; why_new=wiring between MapPanel's frame and the page-wide key guard had no test; seam=adapter mocked; no_claim=MapLibre's own keyboard panning
  it("keeps the arrow keys inside the map for panning, not the letters", async () => {
    setup();
    const inMap = await screen.findByTestId("adapter");
    expect(keepsArrowKeys(inMap)).toBe(true);
    expect(keepsLetterKeys(inMap)).toBe(false);
    // Outside the frame (the legend), the page keeps its arrows.
    expect(keepsArrowKeys(document.querySelector(".map-legend")!)).toBe(false);
  });

  // Value: protects=#217 the legend explains the NAVTEX stations only while they're drawn: filled by letter on the tuned NAVTEX frequency, a ring for the last message's sender only when one is drawn (rings, plural, when several could be), and plain rings off the three frequencies, and the layer reaches the adapter; fails_when=the legend is missing, names a frequency that isn't tuned, promises a ring the map doesn't draw, says one sender while several are ringed, or MapPanel drops the prop; why_new=NAVTEX map layer (#217, review D1/D3); seam=adapter mocked, real station table; no_claim=the map's drawing (style and model tests)
  it("keys the NAVTEX stations while they're drawn", async () => {
    const legend = () => document.querySelector(".map-legend")!.textContent ?? "";
    const { rerender, props } = setup();
    expect(legend()).not.toContain("NAVTEX");
    // S on 4209.5 is Irakleio or Tianjin: near Crete, one.
    const layer = { khz: 4209.5, heard: "S", heardKhz: 4209.5, place: { lat: 35, lon: 25 } };
    rerender(<MapPanel {...props} navtex={layer} />);
    expect(legend()).toContain("NAVTEX on 4,209.5 kHz, by letter");
    expect(legend()).toContain("red ring: likely sender of the last message");
    await screen.findByTestId("adapter");
    expect(lastProps().navtex).toBe(layer);
    // No position: both are ringed.
    rerender(<MapPanel {...props} navtex={{ ...layer, place: undefined }} />);
    expect(legend()).toContain("red rings: possible senders of the last message");
    // No station sends A on 4209.5: nothing ringed, no ring in the legend.
    rerender(<MapPanel {...props} navtex={{ ...layer, heard: "A" }} />);
    expect(legend()).not.toContain("red ring");
    // Off the three frequencies, a message that came in on 4209.5 keeps its ring.
    rerender(<MapPanel {...props} navtex={{ ...layer, khz: null }} />);
    expect(legend()).toContain("NAVTEX station");
    expect(legend()).not.toContain("kHz, by letter");
    expect(legend()).toContain("red ring: likely sender");
    rerender(<MapPanel {...props} navtex={{ khz: null, heard: "S", heardKhz: null }} />);
    expect(legend()).not.toContain("red ring");
  });
});

const NOON = Date.parse("2026-12-03T12:30:00Z");
const air = (khz: number, station: string, site: string): OnAirRow => ({
  khz,
  start: 0,
  end: 1440,
  days: "",
  station,
  lang: "E",
  target: "",
  source: "eibi",
  site,
});
const TABLE: SiteTable = {
  "D-n": { lat: 52.65, lon: 12.9, name: "Nauen", country: "Germany" },
  "F-i": { lat: 45.5, lon: 3.3, name: "Issoudun", country: "France" },
  "SNG-k": { lat: 1.4, lon: 103.7, name: "Kranji", country: "Singapore" },
};
const SCHED = [air(6_075, "Kranji Radio", "SNG-k"), air(9_535, "Deutsche Welle", "D-n")];

function world(over: Partial<WorldMap> = {}, loaded: OnAirRow[] | null = SCHED, khz = 9_535): WorldMap {
  const schedule = loaded ?? undefined;
  const stationSites = onAirSites(schedule, TABLE, NOON);
  return {
    stationSites,
    stationLayer: stationFeatures(stationSites),
    dial: dialSummary(schedule, TABLE, khz, NOON),
    location: { state: { status: "idle" }, on: false, toggle: vi.fn() },
    you: null,
    projection: "flat",
    setProjection: vi.fn(),
    stationsShown: true,
    setStationsShown: vi.fn(),
    inView: true,
    ...over,
  };
}

describe("MapPanel world map", () => {
  // Value: protects=DD3/DD20/DD25 the toolbar's Flat/Globe group (named "Map view") and the legend's Stations box drive the remembered choices; fails_when=the group has no accessible name, a choice isn't passed on, or the box is missing; why_new=DD3, DD20, DD25; seam=world prop; no_claim=storage (layers hook tests)
  it("switches Flat/Globe and Stations", () => {
    const w = world();
    setup({ world: w });
    expect(screen.getByRole("group", { name: "Map view" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Globe" }));
    expect(w.setProjection).toHaveBeenCalledWith("globe");
    fireEvent.click(screen.getByRole("checkbox", { name: "Stations" }));
    expect(w.setStationsShown).toHaveBeenCalledWith(false);
  });

  // Value: protects=DD22 with the location choice remembered from an earlier visit, the note's line is there from the start, so a restored location fills it instead of pushing the map down; and a press the map handled is passed back to it, so a Retry's map doesn't move for it again; fails_when=the line appears only once the restored fix arrives, or MapPanel drops the handled press; why_new=/review cycle 3 (design: layout shift; adversarial: Retry re-pans); seam=world prop, adapter mocked; no_claim=the camera move (adapter tests)
  it("keeps the note's line for a remembered location and remembers a handled press", async () => {
    localStorage.setItem("skywave.showLocation", "on");
    try {
      setup();
      await screen.findByTestId("adapter");
      expect(document.querySelector(".map-location-note")).not.toBeNull();
      act(() => adapter.props.at(-1)!.onLocateHandled!(3));
      expect(adapter.props.at(-1)!.locateHandled).toBe(3);
    } finally {
      localStorage.removeItem("skywave.showLocation");
    }
  });

  // Value: protects=DD22 the server's render and a returning listener's first client render agree (no hydration mismatch) when the location choice is remembered, and the note's line is still there before the map loads; fails_when=the remembered choice is read during render, so the client's first render differs from the server's; why_new=/gstack-ship pass 1 (testing specialist: hydration mismatch); seam=none; no_claim=the page's own hydration (one component here)
  it("hydrates a remembered location's note line without a mismatch", async () => {
    const props = {
      admitted: false,
      list: okList,
      freqKhz: 9_535,
      sun: { declination: 0, subsolarLon: 0, at: Date.parse("2026-10-21T03:12:30Z") },
      playing: null,
      last: null,
      onListen: vi.fn(),
      onBrowse: vi.fn(),
      world: world(),
      schedule: { failed: false, retrying: false, retry: vi.fn() },
      onTune: vi.fn(),
    };
    // The server has no storage: its render never holds the line.
    const html = renderToString(<MapPanel {...props} />);
    localStorage.setItem("skywave.showLocation", "on");
    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.append(host);
    const onRecoverableError = vi.fn();
    try {
      let root!: ReturnType<typeof hydrateRoot>;
      await act(async () => {
        root = hydrateRoot(host, <MapPanel {...props} />, { onRecoverableError });
      });
      expect(onRecoverableError).not.toHaveBeenCalled();
      expect(host.querySelector(".map-location-note")).not.toBeNull();
      act(() => root.unmount());
    } finally {
      localStorage.removeItem("skywave.showLocation");
      host.remove();
    }
  });

  // Value: protects=A4/D14 a location restored on a later visit (D18, no press) shows the same privacy note as a pressed one, naming OpenFreeMap; fails_when=the note is tied to a press and a restored location shows with no disclosure; why_new=/review cycle 2 (Codex + adversarial: restore without the note); seam=world prop, adapter mocked; no_claim=the restore itself (hook tests)
  it("shows the privacy note for a restored location too", async () => {
    const fix = { lat: 40, lon: -75, accuracy: 3000 };
    setup({ world: world({ location: { state: { status: "shown", fix }, on: true, toggle: vi.fn() } }) });
    await screen.findByTestId("adapter");
    expect(document.querySelector(".map-location-note")!.textContent).toContain("Map tiles come from OpenFreeMap");
  });

  // Value: protects=DD9/DD22 Show my location asks, its note line appears on the first press with the state's words and the privacy line once shown, and the press arms the adapter's one camera move (D9); fails_when=the note shows before any press, a state's words are wrong, or the camera isn't armed; why_new=DD9, DD22, D9; seam=world prop, adapter mocked; no_claim=geolocation
  it("asks for the location and says what happened", async () => {
    const w = world();
    const { rerender, props } = setup({ world: w });
    await screen.findByTestId("adapter");
    expect(document.querySelector(".map-location-note")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show my location" }));
    expect(w.location.toggle).toHaveBeenCalled();
    expect(lastProps().locateRequest).toBe(1);
    const asking = world({ location: { state: { status: "asking" }, on: true, toggle: vi.fn() } });
    rerender(<MapPanel {...props} world={asking} />);
    expect(document.querySelector(".map-location-note")!.textContent).toBe("Waiting for your browser…");
    expect(screen.getByRole("button", { name: "Hide my location" }).getAttribute("aria-pressed")).toBe("true");
    const denied = world({ location: { state: { status: "denied" }, on: false, toggle: vi.fn() } });
    rerender(<MapPanel {...props} world={denied} />);
    expect(document.querySelector(".map-location-note")!.textContent).toBe(
      "Your browser blocked location. The map works without it.",
    );
    const fix = { lat: 1, lon: 2, accuracy: 50 };
    const shown = world({ location: { state: { status: "shown", fix }, on: true, toggle: vi.fn() } });
    rerender(<MapPanel {...props} world={shown} />);
    expect(document.querySelector(".map-location-note")!.textContent).toContain("skywave doesn't send or save it");
  });

  // Value: protects=DD4/D14 the caption names the dial's site as a button that pans the map (never zooms), and D40 holds it while one of its buttons has focus, updating once focus leaves; fails_when=the caption is plain text, the pan isn't passed to the map, or a minute tick rewrites the button under keyboard focus; why_new=DD4, D14, D40; seam=world prop, adapter mocked; no_claim=the caption's wording (captionParts tests)
  it("pans from the caption, and holds it while focused", async () => {
    const { rerender, props } = setup({ world: world() });
    await screen.findByTestId("adapter");
    const caption = () => document.querySelector(".map-caption")!.textContent;
    expect(caption()).toBe("9,535 kHz: scheduled from Nauen, Germany");
    const nauen = screen.getByRole("button", { name: "Nauen, Germany" });
    fireEvent.click(nauen);
    expect(lastProps().panRequest).toMatchObject({ lon: 12.9, lat: 52.65 });
    fireEvent.focus(nauen);
    rerender(<MapPanel {...props} freqKhz={6_075} world={world({}, SCHED, 6_075)} />);
    expect(caption()).toBe("9,535 kHz: scheduled from Nauen, Germany");
    fireEvent.blur(screen.getByRole("button", { name: "Nauen, Germany" }), { relatedTarget: document.body });
    expect(caption()).toBe("6,075 kHz: scheduled from Kranji, Singapore");
  });

  // Value: protects=DD7/D34 a failed schedule shows a notice with Retry over a live map, and Retry can't be pressed again while one is in flight; fails_when=the failure is silent, covers the map, or repeated presses each re-run the query; why_new=DD7, D34; seam=schedule prop; no_claim=the query (page test)
  it("offers Retry for the schedule, once at a time", async () => {
    const retry = vi.fn();
    const { rerender, props } = setup({ world: world(), schedule: { failed: true, retrying: false, retry } });
    await screen.findByTestId("adapter");
    expect(screen.getByText(/Station schedule unavailable\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
    rerender(<MapPanel {...props} schedule={{ failed: true, retrying: true, retry }} />);
    expect((screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement).disabled).toBe(true);
  });

  // Value: protects=DD5/D30/D37/DD11/DD19 the on-air list is folded with a count ("loading" before the schedule), builds rows only while open, puts the dial's sites first, Tune hands the row on and announces it politely, and Browse receivers sits beside it; fails_when=the folded list renders hundreds of rows, the dial's site isn't first, Tune is silent for screen readers, or the keyboard route to receivers is missing; why_new=DD5, D30, D37, DD11, DD19; seam=world prop; no_claim=focus hold (mergeEndedRows tests)
  it("lists what's on the air by site, dial first, and tunes from it", () => {
    const onTune = vi.fn((): MapTuneResult => "tuned");
    const { rerender, props } = setup({ world: world({}, null), onTune });
    expect(screen.getByText("Scheduled now, by transmitter site (loading)")).toBeTruthy();
    rerender(<MapPanel {...props} world={world()} />);
    const summary = screen.getByText("Scheduled now, by transmitter site (2 sites)");
    expect(document.querySelectorAll(".map-onair .map-row")).toHaveLength(0);
    const details = summary.closest("details")!;
    details.open = true;
    act(() => fireEvent(details, new Event("toggle")));
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["Nauen, Germany", "Kranji, Singapore"]);
    fireEvent.click(screen.getByRole("button", { name: "Tune to Deutsche Welle, 9,535 kHz" }));
    expect(onTune).toHaveBeenCalledWith(
      expect.objectContaining({ station: "Deutsche Welle" }),
      expect.objectContaining({ key: "eibi:D-n" }),
    );
    expect(screen.getByText("Tuned to 9,535 kHz, Deutsche Welle")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Browse receivers" }));
    expect(props.onBrowse).toHaveBeenCalled();
  });

  // Value: protects=DD11 the polite status line says what a map Tune started: a receiver search when nothing plays, "Tuning to" until the receiver says it plays that frequency, then "Tuned to" (owner, Step 16 review: a playing receiver may refuse the retune), cleared ("Tuning to" or a finished "Tuned to") when it stops or the dial leaves the frequency (a refused retune puts it back; Codex, Step 16 fix check), and nothing when nothing started (no receiver list), so a screen reader never hears "Tuned to" for a tune that didn't happen; fails_when=the line says "Tuned to" before the receiver answers, takes an older tune's answer for this one, waits on after a stop or a refusal, or keeps an earlier announcement after a Tune that started nothing; why_new=TODOS "say Tuned to only once something is tuned"; seam=onTune's result; no_claim=which result the page returns (page test)
  it("announces what a Tune started, and nothing when it started nothing", () => {
    let result: MapTuneResult = "finding";
    const onTune = vi.fn(() => result);
    const { rerender, props } = setup({ world: world(), onTune });
    const details = screen.getByText("Scheduled now, by transmitter site (2 sites)").closest("details")!;
    details.open = true;
    act(() => fireEvent(details, new Event("toggle")));
    const tuneDw = () => fireEvent.click(screen.getByRole("button", { name: "Tune to Deutsche Welle, 9,535 kHz" }));
    tuneDw();
    expect(screen.getByText("Finding a receiver for 9,535 kHz, Deutsche Welle")).toBeTruthy();
    expect(screen.queryByText(/Tuned to/)).toBeNull();
    result = "tuning";
    tuneDw();
    expect(screen.getByText("Tuning to 9,535 kHz, Deutsche Welle")).toBeTruthy();
    // An older tune's answer: still waiting. This one's: tuned.
    rerender(<MapPanel {...props} heardAt={{ khz: 7_000 }} />);
    expect(screen.getByText("Tuning to 9,535 kHz, Deutsche Welle")).toBeTruthy();
    rerender(<MapPanel {...props} heardAt={{ khz: 9_535 }} />);
    expect(screen.getByText("Tuned to 9,535 kHz, Deutsche Welle")).toBeTruthy();
    // A finished line goes when the radio leaves it: the receiver stops, or the dial moves.
    rerender(<MapPanel {...props} heardAt={{ khz: null }} />);
    expect(screen.queryByText(/Tuned to|Tuning to/)).toBeNull();
    result = "tuned";
    tuneDw();
    expect(screen.getByText("Tuned to 9,535 kHz, Deutsche Welle")).toBeTruthy();
    rerender(<MapPanel {...props} freqKhz={9_540} />);
    expect(screen.queryByText(/Tuned to|Tuning to/)).toBeNull();
    rerender(<MapPanel {...props} />);
    result = "tuning";
    // A later answer doesn't bring back a line that's done.
    tuneDw();
    rerender(<MapPanel {...props} heardAt={{ khz: null }} />);
    expect(screen.queryByText(/Tuned to|Tuning to/)).toBeNull();
    rerender(<MapPanel {...props} heardAt={{ khz: 9_535 }} />);
    expect(screen.queryByText(/Tuned to|Tuning to/)).toBeNull();
    // Refused: the dial goes back, and the line stops saying it's coming.
    tuneDw();
    rerender(<MapPanel {...props} heardAt={{ khz: 7_000 }} freqKhz={7_000} />);
    expect(screen.queryByText(/Tuned to|Tuning to/)).toBeNull();
    rerender(<MapPanel {...props} heardAt={{ khz: 9_535 }} />);
    result = null;
    tuneDw();
    expect(screen.queryByText(/Finding a receiver for|Tuned to|Tuning to/)).toBeNull();
  });

  // Value: protects=DD16/D38/DD26 the legend keys stations, the dial's lit sites and the listener only while they're drawn, beside today's keys; fails_when=keys promise marks that aren't on the map, or Stations off still keys ordinary stations; why_new=DD16, D38, DD26; seam=world prop; no_claim=chip colours (globals tests)
  it("keys stations, lit sites and the listener only while drawn", () => {
    const legend = () => document.querySelector(".map-legend")!.textContent ?? "";
    const { rerender, props } = setup({ world: world() });
    expect(legend()).toContain("station on air");
    expect(legend()).toContain("scheduled on 9,535");
    expect(legend()).toContain("last");
    expect(legend()).not.toContain("you");
    rerender(<MapPanel {...props} world={world({ stationsShown: false })} />);
    expect(legend()).not.toContain("station on air");
    expect(legend()).toContain("scheduled on 9,535");
    rerender(<MapPanel {...props} freqKhz={7_000} world={world({}, SCHED, 7_000)} />);
    expect(legend()).not.toContain("scheduled on");
  });

  // Value: protects=X2 map code that arrives while a tune is starting waits until it settles before the map is created, so WebGL and tiles don't compete with the connection; fails_when=the adapter mounts mid-tune; why_new=X2 (D12); seam=adapter mocked; no_claim=network timing
  it("holds the map's code while a tune is starting", async () => {
    const { rerender, props } = setup({ busy: true });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByTestId("adapter")).toBeNull();
    // Parked by the tune, it says why (D41), not that it's loading.
    expect(screen.getByText("The map opens once the radio is playing.")).toBeTruthy();
    rerender(<MapPanel {...props} busy={false} />);
    expect(await screen.findByTestId("adapter")).toBeTruthy();
  });

  // Value: protects=X2 a tune that starts again as the gate opens (Pick best's next candidate, a Listen) holds the map's code again, so the map is never created mid-connect; fails_when=the gate is checked once and the code goes on after it opens whatever busy says by then; why_new=/review cycle 2 (red team: busy not re-checked); seam=adapter mocked; no_claim=network timing
  it("holds the map's code again if a tune starts as the gate opens", async () => {
    const { rerender, props } = setup({ busy: true });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    // Each rerender commits (the first opens the gate); the second lands before the opened gate's promise resumes.
    rerender(<MapPanel {...props} busy={false} />);
    rerender(<MapPanel {...props} busy />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByTestId("adapter")).toBeNull();
    rerender(<MapPanel {...props} busy={false} />);
    expect(await screen.findByTestId("adapter")).toBeTruthy();
  });
});
