// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { loadFolded, saveFolded } from "./section-folds";

afterEach(() => localStorage.clear());

describe("section folds", () => {
  // Value: protects=the World map's fold survives a reload in this browser, and unfolding it removes the key so absent means open; fails_when="map" is missing from SECTION_IDS, so the map reopens every visit, or an empty list lingers; why_new=World map section (DD2, eng re-review E1); seam=localStorage; no_claim=storage in private browsing
  it("remembers the World map's fold, and clears the key when it's open", () => {
    expect(loadFolded()).toEqual(new Set());
    saveFolded(new Set(["map"]));
    expect(loadFolded()).toEqual(new Set(["map"]));
    saveFolded(new Set());
    expect(localStorage.getItem("skywave.folded")).toBeNull();
  });

  // Value: protects=a save from before the tabs (#242) keeps only the map's fold, and the next save writes the key without the old sections; fails_when=a tab's old fold id still loads, or the map's fold is lost with them; why_new=tabs replace the folds for good (owner, #242); seam=localStorage; no_claim=which tab opens
  it("drops the folds of sections that became tabs", () => {
    localStorage.setItem("skywave.folded", JSON.stringify(["signals", "presets", "map", "beacons"]));
    expect(loadFolded()).toEqual(new Set(["map"]));
    saveFolded(loadFolded());
    expect(localStorage.getItem("skywave.folded")).toBe(JSON.stringify(["map"]));
    localStorage.setItem("skywave.folded", JSON.stringify(["presets", "signal-stations"]));
    expect(loadFolded()).toEqual(new Set());
  });

  // Value: protects=a damaged or older saved value folds nothing it doesn't know, and never throws, so the page still loads fully open; fails_when=bad JSON or an unknown id crashes the mount effect or folds an arbitrary section; why_new=collapsible sections; seam=localStorage; no_claim=none
  it("ignores unreadable values and unknown ids", () => {
    localStorage.setItem("skywave.folded", "{not json");
    expect(loadFolded()).toEqual(new Set());
    localStorage.setItem("skywave.folded", JSON.stringify(["map", "radio", 7]));
    expect(loadFolded()).toEqual(new Set(["map"]));
    localStorage.setItem("skywave.folded", JSON.stringify({ map: true }));
    expect(loadFolded()).toEqual(new Set());
  });
});
