// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILD_HEADER,
  RELEASE_HEADER,
  compareVersions,
  dismissUpdate,
  forceUpdateBar,
  getReleaseState,
  hasNewSince,
  markSeen,
  noteServerRelease,
  readSeen,
  releaseHeaders,
  resetReleaseWatch,
  SEEN_KEY,
  setAudioHold,
  subscribeSeen,
} from "./release-watch";
import { LATEST_LISTENER_RELEASE } from "./whats-new";

const reply = (build: string | null, release: string | null = null) =>
  new Headers([...(build === null ? [] : [[BUILD_HEADER, build]]), ...(release === null ? [] : [[RELEASE_HEADER, release]])] as [string, string][]);
const NEWER = "999.0.0.0";

beforeEach(() => {
  resetReleaseWatch();
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("compareVersions", () => {
  // Value: protects=one compare for the update bar, whats-new and the release files (D9), each part a number so 0.64.10.0 is above 0.64.9.0; fails_when=parts compare as text, or junk compares as a version; why_new=#225 (D9) replaced release-files.test's own helper; seam=none; no_claim=versions other than four parts
  it.each([
    ["0.64.10.0", "0.64.9.0", 1],
    ["0.64.9.0", "0.64.10.0", -1],
    ["1.0.0.0", "0.99.99.99", 1],
    ["0.67.0.0", "0.67.0.0", 0],
    ["0.67.0", "0.67.0.0", null],
    ["v0.67.0.0", "0.67.0.0", null],
    ["", "0.67.0.0", null],
    [null, "0.67.0.0", null],
  ])("orders %s against %s as %s", (a, b, want) => {
    expect(compareVersions(a, b)).toBe(want);
  });
});

describe("the server's release", () => {
  // Value: protects=the server stamps its build and newest release only where it has a build id, so local dev never sends a header that could show the bar; fails_when=headers go out with an empty build, or the release isn't the newest entry; why_new=#225 (D13); seam=env stub; no_claim=how next.config.ts computes the id (next.config.test.ts)
  it("stamps headers only with a build id", () => {
    vi.stubEnv("NEXT_PUBLIC_SKYWAVE_BUILD", "");
    expect(releaseHeaders()).toEqual({});
    vi.stubEnv("NEXT_PUBLIC_SKYWAVE_BUILD", "abc123");
    expect(releaseHeaders()).toEqual({ [BUILD_HEADER]: "abc123", [RELEASE_HEADER]: LATEST_LISTENER_RELEASE });
  });

  // Value: protects=a reply from another build makes a notice, "new features" only when its newest entry is newer than this tab's, so a deploy without one (or a rollback) offers a plain update (D13, DR-D12); fails_when=the same build shows the bar, a missing or junk build counts, or the wording follows the wrong compare; why_new=#225; seam=headers built by hand; no_claim=what Vercel's edge does to headers
  it("makes a notice for another build, worded by its release", () => {
    noteServerRelease(reply("own"), "own");
    expect(getReleaseState().notice).toBeNull();
    noteServerRelease(reply(null), "own");
    noteServerRelease(reply("not a build!"), "own");
    expect(getReleaseState().notice).toBeNull();
    noteServerRelease(reply("b2", NEWER), "own");
    expect(getReleaseState().notice).toEqual({ build: "b2", features: true });
    noteServerRelease(reply("b3", LATEST_LISTENER_RELEASE), "own");
    expect(getReleaseState().notice).toEqual({ build: "b3", features: false });
    noteServerRelease(reply("b4", "0.1.0.0"), "own");
    expect(getReleaseState().notice).toEqual({ build: "b4", features: false });
    noteServerRelease(reply("b5", "garbage"), "own");
    expect(getReleaseState().notice).toEqual({ build: "b5", features: false });
    // Rolled back to this tab's own build: nothing to reload for.
    noteServerRelease(reply("own"), "own");
    expect(getReleaseState().notice).toBeNull();
  });

  // Value: protects=local dev, with no build id of its own, never shows the bar whatever a reply says; fails_when=a null own build compares unequal to every reply; why_new=#225 (D13); seam=none; no_claim=none beyond protects
  it("never makes a notice without this tab's own build", () => {
    noteServerRelease(reply("b2", NEWER), null);
    expect(getReleaseState().notice).toBeNull();
  });

  // Value: protects=Later hides the bar for that build only, and a newer build brings it back (D13); fails_when=Later hides every future build, or not even this one; why_new=#225; seam=none; no_claim=none beyond protects
  it("hides a dismissed build until a newer one", () => {
    noteServerRelease(reply("b2", NEWER), "own");
    dismissUpdate();
    expect(getReleaseState().notice).toBeNull();
    noteServerRelease(reply("b2", NEWER), "own");
    expect(getReleaseState().notice).toBeNull();
    noteServerRelease(reply("b3", NEWER), "own");
    expect(getReleaseState().notice?.build).toBe("b3");
  });

  // Value: protects=the audio hold is not a dismissal: the notice stays while the player is busy and the hold lifts with it (D16, DR-D6); fails_when=busy clears the notice, or the hold never lifts; why_new=#225; seam=none; no_claim=page.tsx's busy (UpdateNotice and page tests)
  it("holds the notice while busy without losing it", () => {
    noteServerRelease(reply("b2", NEWER), "own");
    setAudioHold(true);
    expect(getReleaseState()).toEqual({ notice: { build: "b2", features: true }, held: true });
    setAudioHold(false);
    expect(getReleaseState()).toEqual({ notice: { build: "b2", features: true }, held: false });
  });

  // Value: protects=?update-bar= shows the bar in dev to check its layout (ER-D6) and does nothing in a production build, so listeners can never force it; fails_when=the switch works with NODE_ENV production, or an unknown value forces a bar; why_new=#225 eng re-review ER-D6; seam=env passed in; no_claim=Next inlining NODE_ENV
  it("forces the bar from the query in dev only", () => {
    expect(forceUpdateBar("?update-bar=features", "production")).toBe(false);
    expect(getReleaseState().notice).toBeNull();
    expect(forceUpdateBar("?update-bar=bogus", "development")).toBe(false);
    expect(forceUpdateBar("?update-bar=updated", "development")).toBe(true);
    expect(getReleaseState().notice?.features).toBe(false);
    expect(forceUpdateBar("?update-bar=features", "development")).toBe(true);
    expect(getReleaseState().notice?.features).toBe(true);
  });
});

describe("what this browser has seen", () => {
  // Value: protects=the footer marker and labels follow the newest entry seen: shown on a first visit (D10), after a newer entry, never after the latest was seen, and never when storage fails (D11); fails_when=nothing stored hides the marker, a stored older version hides it, or a storage failure shows one that can't clear; why_new=#225; seam=localStorage; no_claim=each browser's private-mode policy
  it("says whether anything is newer than what was seen", () => {
    expect(readSeen()).toBe("");
    expect(hasNewSince(readSeen())).toBe(true);
    localStorage.setItem(SEEN_KEY, "0.1.0.0");
    expect(hasNewSince(readSeen())).toBe(true);
    markSeen();
    expect(readSeen()).toBe(LATEST_LISTENER_RELEASE);
    expect(hasNewSince(readSeen())).toBe(false);
    expect(hasNewSince(null)).toBe(false);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readSeen()).toBeNull();
    expect(() => markSeen()).not.toThrow();
  });

  // Value: protects=when storage reads but refuses the write (full), visiting /whats-new still clears the marker for this tab and tells subscribers once (D11, ship review G1); fails_when=markSeen gives up silently and the marker stays on for good, or repeats notify again; why_new=#225 /gstack-ship coverage gap G1, owner chose fix now; seam=Storage.prototype.setItem throws; no_claim=which browsers fill storage, or the marker after a reload (nothing was stored)
  it("counts a version as seen in this tab when storage won't take the write", () => {
    localStorage.setItem(SEEN_KEY, "0.1.0.0");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    const heard = vi.fn();
    const stop = subscribeSeen(heard);
    expect(hasNewSince(readSeen())).toBe(true);
    markSeen();
    expect(readSeen()).toBe(LATEST_LISTENER_RELEASE);
    expect(hasNewSince(readSeen())).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
    markSeen();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(SEEN_KEY)).toBe("0.1.0.0");
    stop();
  });

  // Value: protects=a write tells this tab's subscribers once (ER-D3, the marker on /whats-new clears straight away) and another tab's write arrives by the storage event (DR-D11); fails_when=same-tab writes notify nobody, notify twice, or a rewrite of the same value notifies; why_new=#225 eng re-review ER-D3; seam=a dispatched StorageEvent stands in for another tab; no_claim=real cross-tab delivery
  it("notifies this tab once per write and hears other tabs", () => {
    const heard = vi.fn();
    const stop = subscribeSeen(heard);
    markSeen("0.1.0.0");
    expect(heard).toHaveBeenCalledTimes(1);
    markSeen("0.1.0.0");
    expect(heard).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new StorageEvent("storage", { key: SEEN_KEY, newValue: LATEST_LISTENER_RELEASE }));
    window.dispatchEvent(new StorageEvent("storage", { key: "something-else" }));
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    markSeen();
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
