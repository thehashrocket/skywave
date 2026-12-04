// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { loadFolded, saveFolded } from "./section-folds";

afterEach(() => localStorage.clear());

describe("section folds", () => {
  // Value: protects=folded sections survive a reload in this browser, and folding none removes the key so absent means everything open; fails_when=folds aren't saved, come back wrong, or an empty list lingers; why_new=collapsible sections (owner 2026-11-25: open by default, remember folds); seam=localStorage; no_claim=storage in private browsing
  it("saves and loads the folded sections, and clears the key when none are folded", () => {
    expect(loadFolded()).toEqual(new Set());
    saveFolded(new Set(["signal-stations", "presets"]));
    expect(loadFolded()).toEqual(new Set(["presets", "signal-stations"]));
    saveFolded(new Set());
    expect(localStorage.getItem("skywave.folded")).toBeNull();
  });

  // Value: protects=the World map's fold is remembered like the other sections; fails_when="map" is missing from SECTION_IDS, so loadFolded filters it out and the map reopens every visit; why_new=World map section (DD2, eng re-review E1); seam=localStorage; no_claim=none
  it("remembers the World map's fold", () => {
    saveFolded(new Set(["map"]));
    expect(loadFolded()).toEqual(new Set(["map"]));
  });

  // Value: protects=Strong signals now's fold is remembered, including a save written before #237 moved it first; fails_when="signals" drops out of SECTION_IDS when it is reordered, or loading starts to depend on the saved order; why_new=no test saved or loaded "signals"; seam=localStorage; no_claim=the order saveFolded writes in
  it("remembers Strong signals now's fold, from a save in the old order too", () => {
    saveFolded(new Set(["signals"]));
    expect(loadFolded()).toEqual(new Set(["signals"]));
    localStorage.setItem("skywave.folded", JSON.stringify(["presets", "map", "signals"]));
    expect(loadFolded()).toEqual(new Set(["signals", "presets", "map"]));
  });

  // Value: protects=the Beacons and nets fold is remembered, and a value saved before it existed loads with it open (#236); fails_when="beacons" is missing from SECTION_IDS, or an older list without it folds it or throws; why_new=#236 adds the section; seam=localStorage; no_claim=none
  it("remembers the Beacons and nets fold, and opens it for a value saved before it", () => {
    saveFolded(new Set(["beacons", "signals"]));
    expect(localStorage.getItem("skywave.folded")).toBe(JSON.stringify(["signals", "beacons"]));
    expect(loadFolded()).toEqual(new Set(["beacons", "signals"]));
    localStorage.setItem("skywave.folded", JSON.stringify(["presets", "map"]));
    expect(loadFolded()).toEqual(new Set(["presets", "map"]));
  });

  // Value: protects=a damaged or older saved value folds nothing it doesn't know, and never throws, so the page still loads fully open; fails_when=bad JSON or an unknown id crashes the mount effect or folds an arbitrary section; why_new=collapsible sections; seam=localStorage; no_claim=none
  it("ignores unreadable values and unknown ids", () => {
    localStorage.setItem("skywave.folded", "{not json");
    expect(loadFolded()).toEqual(new Set());
    localStorage.setItem("skywave.folded", JSON.stringify(["presets", "radio", 7]));
    expect(loadFolded()).toEqual(new Set(["presets"]));
    localStorage.setItem("skywave.folded", JSON.stringify({ presets: true }));
    expect(loadFolded()).toEqual(new Set());
  });
});
