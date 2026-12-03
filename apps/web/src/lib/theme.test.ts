// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeDevice } from "@/test/fake-device";
import {
  THEME_CHANGE_EVENT,
  THEME_SCRIPT,
  THEME_STORAGE_KEY,
  chooseTheme,
  currentTheme,
  deviceScheme,
  parseTheme,
  subscribeTheme,
} from "./theme";

const root = () => document.documentElement;


/** Another tab writing the key, as the browser reports it here. */
function otherTab(newValue: string | null, key: string | null = THEME_STORAGE_KEY) {
  window.dispatchEvent(new StorageEvent("storage", { key, newValue }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  chooseTheme("auto"); // a saved Auto also clears a refused save's flag
  localStorage.clear();
  root().removeAttribute("data-theme");
});

describe("theme", () => {
  // Value: protects=only "light" and "dark" count as a choice, anything else is Auto; fails_when=garbage or an old value in storage forces a mode; why_new=#227; seam=none; no_claim=none
  it("reads Light and Dark as choices and anything else as Auto", () => {
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("dark")).toBe("dark");
    for (const v of [null, "", "auto", "LIGHT", "sepia"]) expect(parseTheme(v)).toBe("auto");
  });

  // Value: protects=the head script applies a saved Light or Dark before first paint, leaves Auto to the stylesheet, and never throws where storage is blocked (a throw would stop nothing but would log on every page); fails_when=the script reads another key, writes data-theme for Auto or garbage, or loses its try/catch; why_new=#227 no-flash script; seam=the script text runs as-is via Function, as the browser runs the inline tag; no_claim=timing against first paint in a real browser
  it("applies a saved choice from the head script, and nothing else", () => {
    const run = () => new Function(THEME_SCRIPT)();
    localStorage.setItem(THEME_STORAGE_KEY, "light");
    run();
    expect(root().getAttribute("data-theme")).toBe("light");

    root().removeAttribute("data-theme");
    localStorage.setItem(THEME_STORAGE_KEY, "sepia");
    run();
    expect(root().hasAttribute("data-theme")).toBe(false);

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(run).not.toThrow();
    expect(root().hasAttribute("data-theme")).toBe(false);
  });

  // Value: protects=a choice is saved and applied at once, Auto clears both the key and the attribute, and a choice still applies for the page where storage throws; fails_when=Auto stores "auto" (the head script would ignore it, but a stale "dark" would stay) or a storage error stops the switch; why_new=#227; seam=localStorage; no_claim=persistence across a real reload
  it("saves and applies a choice, and Auto clears it", () => {
    const heard = vi.fn();
    window.addEventListener(THEME_CHANGE_EVENT, heard);
    chooseTheme("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(currentTheme()).toBe("dark");
    chooseTheme("auto");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(root().hasAttribute("data-theme")).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
    window.removeEventListener(THEME_CHANGE_EVENT, heard);

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    chooseTheme("light");
    expect(currentTheme()).toBe("light");
  });

  // Value: protects=a choice made in another tab applies here at once (eng D6), a cleared storage returns to Auto, other keys are ignored, and the OS flipping light/dark is heard; and unsubscribing stops all three; fails_when=the storage listener only notifies without applying, filters out the clear (key null), reacts to another key, or the media listener leaks; why_new=#227; seam=StorageEvent and a fake matchMedia; no_claim=real cross-tab delivery
  it("follows other tabs and the device until unsubscribed", () => {
    const flip = fakeDevice(false);
    const onChange = vi.fn();
    const stop = subscribeTheme(onChange);

    otherTab("light");
    expect(currentTheme()).toBe("light");
    otherTab(null, null);
    expect(currentTheme()).toBe("auto");
    otherTab("dark", "skywave.analyticsConsent");
    expect(currentTheme()).toBe("auto");
    expect(onChange).toHaveBeenCalledTimes(2);

    flip(true);
    expect(deviceScheme()).toBe("light");
    expect(onChange).toHaveBeenCalledTimes(3);

    stop();
    otherTab("dark");
    flip(false);
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(currentTheme()).toBe("auto");
  });

  // Value: protects=a choice this page never heard about (another tab chose while it sat in the back/forward cache or before it subscribed, or the head script was blocked) is picked up from storage on subscribe and on a bfcache restore, and blocked storage leaves the page's choice alone; fails_when=the subscribe or pageshow resync is dropped, fires on an ordinary load, or throws where storage throws; why_new=ship adversarial (Claude + Codex): missed storage events left a stale theme; seam=PageTransitionEvent; no_claim=a real bfcache restore
  it("re-reads storage on subscribe and after a back/forward restore", () => {
    fakeDevice(false);
    localStorage.setItem(THEME_STORAGE_KEY, "light");
    const onChange = vi.fn();
    const stop = subscribeTheme(onChange);
    expect(currentTheme()).toBe("light");
    expect(onChange).toHaveBeenCalledTimes(1);

    localStorage.setItem(THEME_STORAGE_KEY, "dark"); // another tab, event missed
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    expect(currentTheme()).toBe("light");
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(currentTheme()).toBe("dark");
    expect(onChange).toHaveBeenCalledTimes(2);

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))).not.toThrow();
    expect(currentTheme()).toBe("dark");
    stop();
  });

  // Value: protects=a choice storage refused to save still stands when the switch remounts (a client-side page change) or the page comes back from the bfcache, instead of the stale stored choice being read back over it; fails_when=the resync ignores the refused save; why_new=ship round 2: the resync regressed currentTheme's refused-save promise; seam=a throwing setItem; no_claim=real quota or private-mode storage
  it("keeps a choice storage refused through a remount and a restore", () => {
    fakeDevice(false);
    localStorage.setItem(THEME_STORAGE_KEY, "light");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    chooseTheme("dark");
    const stop = subscribeTheme(() => {});
    expect(currentTheme()).toBe("dark");
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(currentTheme()).toBe("dark");
    stop();
  });

  // Value: protects=a browser whose media query list has only addListener/removeListener (Safari before 14) still hears the OS flip and is let go on unsubscribe, without throwing; fails_when=the fallback branch is removed or addEventListener is called unguarded (a TypeError on every page's footer); why_new=fakeDevice stubs only addEventListener, so the fallback never ran; seam=a stub matchMedia; no_claim=a real Safari 13 (stub media list)
  it("falls back to addListener on an older media query list", () => {
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", (media: string) => ({
      media,
      matches: false,
      addListener: (f: () => void) => listeners.add(f),
      removeListener: (f: () => void) => listeners.delete(f),
    }));
    const onChange = vi.fn();
    let stop = () => {};
    expect(() => (stop = subscribeTheme(onChange))).not.toThrow();
    expect(listeners.size).toBe(1);
    for (const f of listeners) f();
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
    expect(listeners.size).toBe(0);
  });

  // Value: protects=without matchMedia (old or embedded browsers, jsdom) Auto reads as dark, as the stylesheet's default, and subscribing doesn't throw; fails_when=deviceScheme or subscribeTheme calls matchMedia unguarded; why_new=#227; seam=none; no_claim=none
  it("treats a browser without matchMedia as dark", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(deviceScheme()).toBe("dark");
    expect(() => subscribeTheme(() => {})()).not.toThrow();
  });
});
