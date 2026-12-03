import { describe, expect, it } from "vitest";
import { SLOT_MS } from "./ibp";
import type { Receiver } from "./kiwi-list";
import {
  beaconFeatures,
  beaconPathFeatures,
  cameraTarget,
  changedStates,
  dotStates,
  hitGroup,
  hitMarks,
  LOCATION_MAX_ZOOM,
  locationCamera,
  markFeatures,
  markFilter,
  navtexFeatures,
  navtexSenders,
  receiverFeatures,
  shortName,
  type NavtexLayer,
  type ScreenMark,
} from "./receiver-map-model";
import type { NavtexStation } from "./navtex-stations";

function rx(host: string, over: Partial<Receiver> = {}): Receiver {
  return {
    id: host,
    name: host,
    location: "",
    antenna: "",
    host,
    port: 8073,
    users: 0,
    usersMax: 8,
    snr: 20,
    minKhz: 0,
    maxKhz: 30_000,
    lat: 10,
    lon: 20,
    ...over,
  };
}

// Noon UTC at the March equinox: the sun is over (0°, 0°), so 180° is midnight.
const sun = { declination: 0, subsolarLon: 0 };

describe("receiverFeatures", () => {
  // Value: protects=every receiver with a position gets a dot keyed by host:port, and the rest stay table-only; fails_when=receivers without GPS are drawn at (0,0) or the id isn't receiverKey; why_new=receiver map (T3); seam=none; no_claim=MapLibre's handling of promoteId
  it("draws receivers with a position, keyed by host:port", () => {
    const { features } = receiverFeatures([
      rx("a.example", { lat: 51.5, lon: -0.1, users: 8 }),
      rx("b.example", { lat: undefined, lon: undefined }),
    ]);
    expect(features).toEqual([
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [-0.1, 51.5] },
        properties: { key: "a.example:8073", full: true },
      },
    ]);
  });
});

describe("dotStates", () => {
  // Value: protects=night, out-of-range, full, playing and last marks come from the right inputs; fails_when=a flag reads the wrong field, the playing receiver is also marked last, or no clock means everything is night; why_new=receiver map encoding (DT3/DT4); seam=none; no_claim=how the style draws them
  it("marks each dot from the sun, the dial, the load and what's playing", () => {
    const list = [
      rx("night.example", { lat: 0, lon: 180 }),
      rx("day.example", { lat: 0, lon: 0, users: 8 }),
      rx("mw.example", { lat: 0, lon: 0, minKhz: 10_500 }),
      rx("back.example", { lat: 0, lon: 0 }),
    ];
    const states = dotStates(list, {
      sun,
      freqKhz: 9_535,
      playing: { host: "night.example", port: 8073, phase: "connecting" },
      last: { host: "back.example", port: 8073 },
    });
    expect(Object.fromEntries(states)).toEqual({
      "night.example:8073": { night: true, outOfRange: false, full: false, phase: "connecting", last: false },
      "day.example:8073": { night: false, outOfRange: false, full: true, phase: null, last: false },
      "mw.example:8073": { night: false, outOfRange: true, full: false, phase: null, last: false },
      "back.example:8073": { night: false, outOfRange: false, full: false, phase: null, last: true },
    });
    // Before the page's clock starts, nothing is marked night.
    expect(
      dotStates(list, { sun: null, freqKhz: 9_535, playing: null, last: null }).get("night.example:8073")!.night,
    ).toBe(false);
  });

  it("never marks the receiver playing as the last one", () => {
    const states = dotStates([rx("a.example")], {
      sun,
      freqKhz: 9_535,
      playing: { host: "a.example", port: 8073, phase: "listening" },
      last: { host: "a.example", port: 8073 },
    });
    expect(states.get("a.example:8073")).toMatchObject({ phase: "listening", last: false });
  });
});

describe("changedStates", () => {
  const input = { sun, freqKhz: 9_535, playing: null, last: null };
  const list = [rx("a.example", { lat: 0, lon: 0 }), rx("b.example", { lat: 0, lon: 0, minKhz: 7_000 })];

  // Value: protects=after a list refresh (which drops MapLibre's feature state) every dot is re-styled; fails_when=a new list is diffed against the old states and unchanged dots lose their night/out-of-range look; why_new=R3; seam=none; no_claim=MapLibre's setData behaviour itself
  it("returns every state when nothing was applied yet", () => {
    expect(changedStates(null, dotStates(list, input)).map(([k]) => k)).toEqual(["a.example:8073", "b.example:8073"]);
  });

  // Value: protects=a dial move or minute tick touches only the dots that change; fails_when=the diff returns all dots or misses a changed field; why_new=receiver map performance (one update per frame on dial drags); seam=none; no_claim=frame timing
  it("returns only the dots whose look changes", () => {
    const before = dotStates(list, input);
    const after = dotStates(list, { ...input, freqKhz: 6_000 });
    expect(changedStates(before, after)).toEqual([
      ["b.example:8073", { night: false, outOfRange: true, full: false, phase: null, last: false }],
    ]);
    expect(changedStates(after, dotStates(list, { ...input, freqKhz: 6_000 }))).toEqual([]);
  });
});

describe("hitGroup", () => {
  const dots = [
    { key: "far:8073", x: 30, y: 0 },
    { key: "b:8074", x: 2, y: 0 },
    { key: "a:8073", x: 0, y: 0 },
  ];

  // Value: protects=a click on a multi-port site lists every receiver there, nearest first; fails_when=only the top feature is returned or the radius is ignored; why_new=no clustering, overlapping dots (design D4/T3); seam=none; no_claim=how MapLibre projects points
  it("lists every dot within the radius, nearest first", () => {
    expect(hitGroup(dots, { x: 0, y: 0 }, 10)).toEqual({ keys: ["a:8073", "b:8074"], more: false });
    expect(hitGroup(dots, { x: 0, y: 0 }, 22).keys).toEqual(["a:8073", "b:8074"]);
    expect(hitGroup(dots, { x: 100, y: 100 }, 22)).toEqual({ keys: [], more: false });
  });

  // Value: protects=a crowded spot shows at most 10 and says there are more; fails_when=the card lists hundreds of rows in central Europe at world zoom; why_new=design decision 13; seam=none; no_claim=the zoom-in action
  it("stops at the limit and says there are more", () => {
    const crowd = Array.from({ length: 12 }, (_, i) => ({ key: `r${i}:8073`, x: i, y: 0 }));
    const { keys, more } = hitGroup(crowd, { x: 0, y: 0 }, 22);
    expect(keys).toHaveLength(10);
    expect(keys[0]).toBe("r0:8073");
    expect(more).toBe(true);
  });

  // Value: protects=X1 a receiver-only caller can still drop far-side points before grouping; fails_when=hitGroup ignores `keep`; why_new=X1 (globe); seam=occlusion predicate; no_claim=the adapter's occlusion test
  it("drops what `keep` rejects before grouping", () => {
    expect(hitGroup(dots, { x: 0, y: 0 }, 10, 10, (m) => m.key !== "a:8073").keys).toEqual(["b:8074"]);
  });
});

describe("hitMarks", () => {
  const marks: ScreenMark[] = [
    { key: "a:8073", kind: "receiver", x: 0, y: 0 },
    { key: "b:8073", kind: "receiver", x: 3, y: 0 },
    { key: "eibi:D-n", kind: "station", x: 1, y: 0 },
    { key: "eibi:F-i", kind: "station", x: 5, y: 0 },
    { key: "far:8073", kind: "receiver", x: 40, y: 0 },
  ];
  const none = { receiver: { keys: [], more: false }, station: { keys: [], more: false } };

  // Value: protects=D11 one click lists receivers and stations in their own sections, each nearest first: Kiwi only, station only, both; fails_when=a station key lands in the receivers' list (Listen on a station), or the nearer kind hides the other; why_new=D11 A (one card, two sections); seam=none; no_claim=the card's look
  it("splits the marks under a click by kind", () => {
    expect(hitMarks(marks, { x: 0, y: 0 }, 10)).toEqual({
      receiver: { keys: ["a:8073", "b:8073"], more: false },
      station: { keys: ["eibi:D-n", "eibi:F-i"], more: false },
    });
    expect(hitMarks(marks.filter((m) => m.kind === "receiver"), { x: 0, y: 0 }, 2)).toEqual({
      ...none,
      receiver: { keys: ["a:8073"], more: false },
    });
    expect(hitMarks(marks, { x: 6, y: 0 }, 1)).toEqual({ ...none, station: { keys: ["eibi:F-i"], more: false } });
    expect(hitMarks(marks, { x: 100, y: 100 }, 22)).toEqual(none);
  });

  // Value: protects=D11 each section stops at 10 on its own and says there are more; fails_when=one kind's crowd uses up the other's places; why_new=D11 (up to 10 each); seam=none; no_claim=the zoom-in action
  it("cuts each kind at the limit", () => {
    const crowd: ScreenMark[] = [
      ...Array.from({ length: 12 }, (_, i) => ({ key: `r${i}:8073`, kind: "receiver" as const, x: i, y: 0 })),
      { key: "eibi:X", kind: "station", x: 15, y: 0 },
    ];
    const hits = hitMarks(crowd, { x: 0, y: 0 }, 22);
    expect(hits.receiver.keys).toHaveLength(10);
    expect(hits.receiver.more).toBe(true);
    expect(hits.station).toEqual({ keys: ["eibi:X"], more: false });
  });

  // Value: protects=X1/E5/DD26 points behind the globe and stations hidden by the Stations toggle are never hit, while a site scheduled on the dial stays clickable with the toggle off; fails_when=a click on the globe's face opens a card for a receiver on the far side, a hidden station still opens, or the lit site can't be clicked; why_new=X1, E5, DD26; seam=occlusion predicate stands in for the adapter's; no_claim=the adapter's occlusion maths
  it("drops far-side points and hidden stations before grouping", () => {
    const farSide = (m: ScreenMark) => m.key === "a:8073";
    const hidden = markFilter({ farSide, stationsShown: false, onDial: new Set(["eibi:F-i"]) });
    expect(hitMarks(marks, { x: 0, y: 0 }, 10, hidden)).toEqual({
      receiver: { keys: ["b:8073"], more: false },
      station: { keys: ["eibi:F-i"], more: false },
    });
    const shown = markFilter({ farSide: () => false, stationsShown: true, onDial: new Set() });
    expect(hitMarks(marks, { x: 0, y: 0 }, 10, shown).station.keys).toEqual(["eibi:D-n", "eibi:F-i"]);
  });
});

describe("cameraTarget", () => {
  const list = [rx("a.example", { lat: 51.5, lon: -0.1 }), rx("typed.example", { lat: undefined, lon: undefined })];

  // Value: protects=the map follows the receiver playing, stays put once you move it, and never chases one without a position; fails_when=follow ignores the user's pan, or a typed host with no GPS sends the camera to (0,0); why_new=design D8 (stay put until Center) and the "no location" state; seam=none; no_claim=easing
  const on = (host: string, phase: "connecting" | "listening" = "listening") => ({ host, port: 8073, phase });

  it("goes to the playing receiver only while following", () => {
    expect(cameraTarget("follow", on("a.example"), list)).toEqual([-0.1, 51.5]);
    expect(cameraTarget("stay", on("a.example"), list)).toBeNull();
    expect(cameraTarget("follow", null, list)).toBeNull();
    expect(cameraTarget("follow", on("typed.example"), list)).toBeNull();
    expect(cameraTarget("follow", on("unlisted.example"), list)).toBeNull();
  });

  // Value: protects=a switch that's still connecting (and may fail) doesn't drag the view away; fails_when=the camera follows a connecting receiver; why_new=browser QA (PR 2b): the map panned to a receiver that then refused; seam=none; no_claim=easing
  it("waits until the receiver is listening", () => {
    expect(cameraTarget("follow", on("a.example", "connecting"), list)).toBeNull();
  });
});

describe("locationCamera", () => {
  const london = { lat: 51.5, lon: -0.1 };
  const view = (zoom: number, visible: boolean) => ({ zoom, inView: () => visible });

  // Value: protects=D9 the first fix after Show my location moves the map only when the dot is off-screen, and a move stops follow until Center; fails_when=the camera jumps when the dot is already visible, moves on a later fix (or a reload's granted fix), or keeps following the receiver after; why_new=D9 A; seam=inView stands in for the adapter's bounds test; no_claim=easing or reduced motion
  it("moves once, only to bring an off-screen dot into view", () => {
    expect(locationCamera(true, london, view(2, true))).toBeNull();
    expect(locationCamera(false, london, view(2, false))).toBeNull();
    expect(locationCamera(true, null, view(2, false))).toBeNull();
    const move = locationCamera(true, london, view(2, false));
    expect(move).toEqual({ center: [-0.1, 51.5], zoom: 2, follow: "stay" });
    // After the move, following is off: the receiver playing no longer pulls the camera.
    expect(cameraTarget(move!.follow, { host: "a.example", port: 8073, phase: "listening" }, [rx("a.example")])).toBeNull();
  });

  // Value: protects=D14/CX1 a location move pans only: never zooms in, and never leaves the camera closer than zoom 4, so the tiles it fetches never show the listener's neighbourhood; fails_when=the move zooms in to the dot, or a close view stays close around it; why_new=D14 A (OpenFreeMap tiles); seam=none; no_claim=what the tile server logs
  it("never zooms in, and never closer than zoom 4", () => {
    expect(locationCamera(true, london, view(1.5, false))!.zoom).toBe(1.5);
    expect(locationCamera(true, london, view(4, false))!.zoom).toBe(4);
    expect(locationCamera(true, london, view(7, false))!.zoom).toBe(LOCATION_MAX_ZOOM);
  });
});

describe("markFeatures", () => {
  const list = [
    rx("a.example", { name: "A very long receiver name that goes on and on", lat: 1, lon: 2 }),
    rx("b.example", { lat: 3, lon: 4 }),
  ];

  // Value: protects=the listening dot is named and the previous one says "last", connecting ones aren't labeled, and a receiver isn't both; fails_when=a connecting receiver gets a label, or the last label sits on the receiver playing; why_new=design decisions 5 and 9; seam=none; no_claim=label placement on screen
  it("labels the listening receiver and the last one", () => {
    const listening = markFeatures(
      list,
      { host: "a.example", port: 8073, phase: "listening" },
      { host: "b.example", port: 8073 },
    );
    expect(listening.features.map((f) => f.properties)).toEqual([
      { label: shortName("A very long receiver name that goes on and on"), last: false },
      { label: "last", last: true },
    ]);
    const connecting = markFeatures(list, { host: "a.example", port: 8073, phase: "connecting" }, null);
    expect(connecting.features).toEqual([]);
    const same = markFeatures(
      list,
      { host: "b.example", port: 8073, phase: "listening" },
      { host: "b.example", port: 8073 },
    );
    expect(same.features.map((f) => f.properties.label)).toEqual(["b.example"]);
  });

  it("cuts long names at 28 characters", () => {
    expect(shortName("A very long receiver name that goes on and on")).toBe("A very long receiver name t…");
    expect(shortName("Short")).toBe("Short");
    // An emoji at the cut is kept whole, never half a surrogate pair.
    expect(shortName(`${"x".repeat(26)}📻📻📻`)).toBe(`${"x".repeat(26)}📻…`);
    // A flag is two code points but one character.
    expect(shortName(`${"x".repeat(26)}🇩🇪🇩🇪🇩🇪`)).toBe(`${"x".repeat(26)}🇩🇪…`);
  });
});

describe("beacon layer", () => {
  // 12:00:00 UTC: 4U1UN, YV5B, OA4B, LU4AA and CS3B on the air, lowest band first.
  const NOON = Date.UTC(2026, 10, 18, 12);
  const props = (call: string, layer = { atMs: NOON, selected: null as string | null }) =>
    beaconFeatures(layer).features.find((f) => f.properties.call === call)!.properties;

  // Value: protects=all 18 beacons are drawn, the five on the air marked and labeled with their frequency, the rest unlabeled unless selected; fails_when=the layer drops beacons, marks the wrong five, or labels every one; why_new=beacon layer (#59); seam=none; no_claim=how MapLibre places labels
  it("draws all 18 beacons, labeling the five on the air", () => {
    const features = beaconFeatures({ atMs: NOON, selected: null }).features;
    expect(features).toHaveLength(18);
    expect(features.filter((f) => f.properties.onAir).map((f) => f.properties.call)).toEqual(
      expect.arrayContaining(["4U1UN", "YV5B", "OA4B", "LU4AA", "CS3B"]),
    );
    expect(features.filter((f) => f.properties.onAir)).toHaveLength(5);
    expect(props("4U1UN").label).toBe("4U1UN 14.100");
    expect(props("CS3B").label).toBe("CS3B 28.200");
    expect(props("OH2B")).toMatchObject({ onAir: false, label: "" });
    expect(props("OH2B", { atMs: NOON, selected: "OH2B" })).toMatchObject({ selected: true, label: "OH2B" });
    // Ten seconds on, LU4AA has moved up to 28.200 and CS3B has gone quiet.
    expect(props("LU4AA", { atMs: NOON + SLOT_MS, selected: null }).label).toBe("LU4AA 28.200");
    expect(props("CS3B", { atMs: NOON + SLOT_MS, selected: null }).onAir).toBe(false);
  });

  // Value: protects=a beacon NCDXF lists as off the air is marked dim on the map, never filled as on the air even in its own turn, and its turn's label says "off"; others are untouched; fails_when=an OFF beacon is drawn as transmitting, or the dim mark spills onto beacons that are on; why_new=issue #69 v1 (dim OFF beacons on the map); seam=none; no_claim=how MapLibre renders opacity
  it("dims beacons off the air", () => {
    const layer = { atMs: NOON, selected: null, off: ["YV5B", "VR2B"] };
    expect(props("YV5B", layer)).toMatchObject({ off: true, onAir: false, label: "YV5B 18.110 off" });
    expect(props("VR2B", layer)).toMatchObject({ off: true, onAir: false, label: "" });
    expect(props("4U1UN", layer)).toMatchObject({ off: false, onAir: true, label: "4U1UN 14.100" });
    expect(props("YV5B")).toMatchObject({ off: false, onAir: true });
  });

  // Value: protects=the path runs from the selected beacon to the receiver playing or being tried, and only when both are known and placed; fails_when=a path is drawn with no pick, to an unplaced or unlisted receiver, or to the wrong end; why_new=beacon path (#59); seam=none; no_claim=the path's geometry (great-circle tests)
  it("draws the path from the selected beacon to the receiver playing", () => {
    const here = rx("here", { lat: 51.5, lon: -0.1 });
    const layer = { atMs: NOON, selected: "4U1UN" };
    const playing = { host: "here", port: 8073, phase: "connecting" as const };
    const path = beaconPathFeatures(layer, playing, [here]).features;
    expect(path).toHaveLength(1);
    const line = path[0]!.geometry.coordinates[0]!;
    expect(line[0]![0]).toBeCloseTo(-73.958, 3);
    expect(line.at(-1)![1]).toBeCloseTo(51.5, 3);
    expect(beaconPathFeatures({ ...layer, selected: null }, playing, [here]).features).toEqual([]);
    expect(beaconPathFeatures(null, playing, [here]).features).toEqual([]);
    expect(beaconPathFeatures(layer, null, [here]).features).toEqual([]);
    expect(beaconPathFeatures(layer, playing, [{ ...here, lat: undefined, lon: undefined }]).features).toEqual([]);
  });

  // Value: protects=#217 the NAVTEX layer fills and letters the stations on the frequency tuned, rings the one the last message's letter names on the frequency it came in on (nearest the receiver, or every candidate with no position), and never draws one off the air; fails_when=a station on another frequency is lettered, the far station of a repeated letter is ringed, the ring follows the dial rather than the message's frequency, or a quiet station is drawn; why_new=NAVTEX map layer (#217, review D4); seam=receiver position; no_claim=that the station is actually transmitting
  it("draws the NAVTEX stations", () => {
    const uk: NavtexStation = {
      name: "A",
      country: "UK",
      areas: [1],
      lat: 50.6,
      lon: -1.3,
      freqs: [
        { khz: 518, b1: "E" },
        { khz: 518, b1: "K" },
      ],
    };
    const ak: NavtexStation = { name: "B", country: "USA", areas: [12], lat: 57.8, lon: -152.5, freqs: [{ khz: 518, b1: "K" }] };
    const fr: NavtexStation = {
      name: "C",
      country: "France",
      areas: [2],
      lat: 48.4,
      lon: -4.6,
      freqs: [
        { khz: 490, b1: "E" },
        { khz: 518, b1: "A", quiet: "planned" },
      ],
    };
    const quiet: NavtexStation = { ...fr, name: "D", freqs: [{ khz: 490, b1: "E", quiet: "suspended" }] };
    const stations = [uk, ak, fr, quiet];
    const props = (layer: NavtexLayer) => navtexFeatures(layer, stations).features.map((f) => f.properties);
    const london = { lat: 51.5, lon: -0.1 };
    expect(props({ khz: 518, heard: "K", heardKhz: 518, place: london })).toEqual([
      { onTuned: true, heard: true, label: "E K" },
      { onTuned: true, heard: false, label: "K" },
      // On the air on 490 only: faint on 518, its planned A unlettered.
      { onTuned: false, heard: false, label: "" },
    ]);
    // No position: every station with that letter there is a possible sender.
    expect(props({ khz: 518, heard: "K", heardKhz: 518 }).map((p) => p.heard)).toEqual([true, true, false]);
    expect(navtexSenders({ khz: 518, heard: "K", heardKhz: 518 }, stations).map((s) => s.name)).toEqual(["A", "B"]);
    expect(props({ khz: 490, heard: null, heardKhz: null }).map((p) => p.label)).toEqual(["", "", "E"]);
    // The dial moved off after a 518 message: it stays ringed, nothing lettered.
    expect(props({ khz: null, heard: "K", heardKhz: 518, place: london })).toEqual([
      { onTuned: false, heard: true, label: "" },
      { onTuned: false, heard: false, label: "" },
      { onTuned: false, heard: false, label: "" },
    ]);
    // A 518 message after the dial moved to 490 rings the 518 sender, not a 490 station with that letter.
    expect(props({ khz: 490, heard: "E", heardKhz: 518, place: london }).map((p) => p.heard)).toEqual([true, false, false]);
    // A message that came in off the three frequencies, or a letter no station there uses, rings none.
    expect(props({ khz: 518, heard: "K", heardKhz: null }).map((p) => p.heard)).toEqual([false, false, false]);
    expect(navtexSenders({ khz: 518, heard: "Z", heardKhz: 518 }, stations)).toEqual([]);
    expect(navtexFeatures({ khz: null, heard: null, heardKhz: null }, stations).features[0]!.geometry.coordinates).toEqual([
      -1.3, 50.6,
    ]);
  });
});
