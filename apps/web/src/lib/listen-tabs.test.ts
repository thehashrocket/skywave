// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_TAB, initialTab, loadTab, saveTab, shownTab, TAB_IDS } from "./listen-tabs";

afterEach(() => localStorage.clear());

describe("listen tabs", () => {
  // Value: protects=a first visit opens Find a station, a return visit the tab last chosen, and a link's tab only for that visit, a signal station's link winning over &tab=; fails_when=the order of precedence changes, or a junk saved value opens nothing; why_new=tabs replace folds (#242, owner: Find a station first, &sig= wins); seam=initialTab; no_claim=the page's wiring (page tests)
  it("opens a link's tab, else the saved tab, else Find a station", () => {
    expect(initialTab(null, null)).toBe("find");
    expect(DEFAULT_TAB).toBe("find");
    expect(initialTab(null, "saved")).toBe("saved");
    expect(initialTab({ tab: "beacons" }, "saved")).toBe("beacons");
    expect(initialTab({ signal: "uvb-76" }, "saved")).toBe("signal-stations");
    expect(initialTab({ signal: "uvb-76", tab: "beacons" }, null)).toBe("signal-stations");
  });

  // Value: protects=the chosen tab survives a reload, and an unknown or unreadable value falls back to the default rather than throwing; fails_when=saveTab writes nothing, or loadTab returns a value no tab has; why_new=skywave.tab is new (#242); seam=localStorage; no_claim=storage in private browsing
  it("remembers the chosen tab, and ignores what isn't a tab", () => {
    expect(loadTab()).toBeNull();
    saveTab("signal-stations");
    expect(localStorage.getItem("skywave.tab")).toBe("signal-stations");
    expect(loadTab()).toBe("signal-stations");
    localStorage.setItem("skywave.tab", "presets");
    expect(loadTab()).toBeNull();
  });

  // Value: protects=a chosen tab that isn't in the row (On this receiver on a radio service that can't scan) shows Find a station instead of an empty panel; fails_when=shownTab returns a tab missing from the row; why_new=scanOff drops a tab (#242); seam=shownTab; no_claim=the saved value, which stays
  it("shows Find a station when the chosen tab isn't in the row", () => {
    const noScan = TAB_IDS.filter((id) => id !== "signals");
    expect(shownTab("signals", noScan)).toBe("find");
    expect(shownTab("saved", noScan)).toBe("saved");
    expect(shownTab("signals", TAB_IDS)).toBe("signals");
  });
});
