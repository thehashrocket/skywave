// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { keepsArrowKeys } from "@/lib/tuning-keys";
import { SiteFooter } from "./SiteFooter";
import { ThemeControl } from "./ThemeControl";
import { fakeDevice } from "@/test/fake-device";

const root = () => document.documentElement;
const group = () => screen.getByRole("group", { name: "Theme" });
const checked = () => within(group()).getAllByRole("radio").find((r) => (r as HTMLInputElement).checked);


afterEach(() => {
  cleanup();
  localStorage.clear();
  root().removeAttribute("data-theme");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ThemeControl", () => {
  // Value: protects=every page's footer offers the Auto / Light / Dark switch (eng D3); fails_when=SiteFooter drops it; why_new=#227; seam=none; no_claim=its place in the layout
  it("sits in the site footer", () => {
    render(<SiteFooter />);
    expect(within(screen.getByRole("contentinfo")).getByRole("group", { name: "Theme" })).toBeTruthy();
  });

  // Value: protects=a first visit is Auto and says which mode the device picked (design D8), and the label follows the OS flipping live; fails_when=Auto isn't the default, the label drops the scheme, or it stops listening to the device; why_new=#227; seam=a fake matchMedia; no_claim=real OS events
  it("defaults to Auto and names the device's mode, live", () => {
    const flip = fakeDevice(true);
    render(<ThemeControl />);
    expect(checked()?.getAttribute("value")).toBe("auto");
    expect(screen.getByText("Auto (light)")).toBeTruthy();
    flip(false);
    expect(screen.getByText("Auto (dark)")).toBeTruthy();
  });

  // Value: protects=picking a mode applies and saves it, and the Auto label goes back to plain "Auto" when it isn't the choice; fails_when=onChange doesn't call chooseTheme or the label keeps the scheme; why_new=#227; seam=localStorage and <html data-theme>; no_claim=the stylesheet's response
  it("applies and saves a picked mode", () => {
    fakeDevice(false);
    render(<ThemeControl />);
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(root().getAttribute("data-theme")).toBe("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(checked()?.getAttribute("value")).toBe("light");
    fireEvent.click(screen.getByRole("radio", { name: "Auto" }));
    expect(root().hasAttribute("data-theme")).toBe(false);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(screen.getByRole("radio", { name: "Auto (dark)" })).toBeTruthy();
  });

  // Value: protects=after a mouse pick of a mode, ← → go back to page tuning instead of flipping the theme, and focus sits on the anchor right after the switch (so Tab goes on from there, not the page top), while a keyboard pick keeps focus on the switch; fails_when=the click handoff is dropped, becomes a bare blur, or moves keyboard picks too; why_new=ship red team and adversarial: a focused radio owns the arrows (tuning-keys); seam=none; no_claim=real browser focus-on-click rules (jsdom click with detail)
  it("hands the arrow keys back to tuning after a mouse pick", () => {
    const { container } = render(<ThemeControl />);
    const dark = within(group()).getByRole("radio", { name: "Dark" });
    dark.focus();
    fireEvent.click(dark, { detail: 1 });
    expect(checked()?.getAttribute("value")).toBe("dark");
    expect(keepsArrowKeys(document.activeElement)).toBe(false);
    expect(document.activeElement).toBe(container.querySelector(".theme-control + .mode-anchor"));

    const light = within(group()).getByRole("radio", { name: "Light" });
    light.focus();
    fireEvent.click(light, { detail: 0 });
    expect(document.activeElement).toBe(light);
  });

  // Value: protects=a choice made in another tab moves this tab's switch and page too (eng D6); fails_when=the control doesn't subscribe to storage events; why_new=#227; seam=StorageEvent; no_claim=real cross-tab delivery
  it("follows a choice made in another tab", () => {
    fakeDevice(false);
    render(<ThemeControl />);
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: THEME_STORAGE_KEY, newValue: "dark" }));
    });
    expect(root().getAttribute("data-theme")).toBe("dark");
    expect(checked()?.getAttribute("value")).toBe("dark");
  });

  // Value: protects=the server's Auto markup hydrates without a mismatch error when the head script already applied a saved Dark, and the switch then shows Dark; fails_when=the server snapshot reads the browser or the label differs between server and first client render; why_new=#227 useSyncExternalStore server snapshot; seam=renderToString then hydrate in jsdom; no_claim=Next's streaming render
  it("hydrates the server's Auto, then shows the saved choice", () => {
    fakeDevice(false);
    const container = document.createElement("div");
    container.innerHTML = renderToString(<ThemeControl />);
    expect(container.textContent).toContain("Auto");
    expect(container.textContent).not.toContain("(dark)");
    document.body.append(container);
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    root().setAttribute("data-theme", "dark"); // what the head script did with it
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<ThemeControl />, { container, hydrate: true });
    expect(errors).not.toHaveBeenCalled();
    expect(checked()?.getAttribute("value")).toBe("dark");
  });
});
