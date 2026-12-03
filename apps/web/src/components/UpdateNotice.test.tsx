// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILD_HEADER,
  RELEASE_HEADER,
  dismissUpdate,
  noteServerRelease,
  resetReleaseWatch,
  setAudioHold,
} from "@/lib/release-watch";
import { LATEST_LISTENER_RELEASE } from "@/lib/whats-new";

const path = { current: "/owners" };
vi.mock("next/navigation", () => ({ usePathname: () => path.current }));
const clockedFetch = vi.fn(async () => new Response(null, { status: 204 }));
vi.mock("@/lib/server-clock", () => ({ REMEASURE_PATH: "/api/trpc/clock", clockedFetch }));

const { CHECK_EVERY_MS, FEATURES_TEXT, RELOAD_GIVE_BACK_MS, UPDATED_TEXT, UpdateNotice, page } = await import("./UpdateNotice");

/** A reply from another deployment, `features` when it brings a newer what's-new entry. */
function deploy(build: string, features = true) {
  act(() => {
    noteServerRelease(
      new Headers({ [BUILD_HEADER]: build, [RELEASE_HEADER]: features ? "999.0.0.0" : LATEST_LISTENER_RELEASE }),
      "own",
    );
  });
}
const bar = () => screen.queryByRole("region", { name: /skywave has/ });
const status = () => screen.getByRole("status");
/** Lets the status line take its message. */
const settle = () => act(() => vi.advanceTimersByTime(200));

let visibility: DocumentVisibilityState = "visible";
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });

beforeEach(() => {
  vi.useFakeTimers();
  resetReleaseWatch();
  path.current = "/owners";
  visibility = "visible";
  clockedFetch.mockClear();
});
afterEach(() => {
  cleanup();
  resetReleaseWatch();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("UpdateNotice", () => {
  // Value: protects=no bar before a new deploy is seen; then the bar names what changed: "new features" with a What's new link when a newer entry came, a plain update without one otherwise (D13, DR-D12); fails_when=the bar shows on load, the wordings swap, or the link shows for a plain update; why_new=#225; seam=release-watch fed by hand, server-clock mocked; no_claim=Vercel's headers (TODOS.md live check)
  it("shows nothing until a new build, then words it by what changed", () => {
    render(<UpdateNotice />);
    expect(bar()).toBeNull();
    deploy("b2", true);
    expect(bar()!.textContent).toContain(FEATURES_TEXT);
    expect(screen.getByRole("link", { name: "What’s new" }).getAttribute("href")).toBe("/whats-new");
    deploy("b3", false);
    expect(bar()!.textContent).toContain(UPDATED_TEXT);
    expect(screen.queryByRole("link", { name: "What’s new" })).toBeNull();
  });

  // Value: protects=the bar's What's new link opens a new tab on the player (leaving it would stop the audio), the same tab elsewhere, and is left out on /whats-new itself (DR-D7, DR-D18); fails_when=the player link replaces the page, or /whats-new links to itself; why_new=#225 design review; seam=usePathname mocked; no_claim=browser tab behaviour
  it("links What's new in a new tab on the player, nowhere on /whats-new", () => {
    path.current = "/";
    const { rerender } = render(<UpdateNotice />);
    deploy("b2");
    const onPlayer = screen.getByRole("link", { name: "What’s new" });
    expect(onPlayer.getAttribute("target")).toBe("_blank");
    expect(onPlayer.getAttribute("rel")).toBe("noopener noreferrer");
    path.current = "/stations";
    rerender(<UpdateNotice />);
    expect(screen.getByRole("link", { name: "What’s new" }).getAttribute("target")).toBeNull();
    path.current = "/whats-new";
    rerender(<UpdateNotice />);
    expect(screen.queryByRole("link", { name: "What’s new" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  // Value: protects=the bar hides while the player is busy and comes back after Stop until Later, and screen readers hear it once per build: a return after Stop is silent, a newer build speaks again (DR-D6, ER-D4); fails_when=busy dismisses the bar, it never returns, or the status line repeats on every return; why_new=#225 eng re-review ER-D4; seam=fake timers, release-watch fed by hand; no_claim=each screen reader's live-region timing
  it("waits while busy, returns after, and is announced once per build", () => {
    render(<UpdateNotice />);
    expect(status().textContent).toBe("");
    deploy("b2");
    settle();
    expect(status().textContent).toBe(FEATURES_TEXT);
    act(() => setAudioHold(true));
    expect(bar()).toBeNull();
    act(() => setAudioHold(false));
    expect(bar()).not.toBeNull();
    settle();
    expect(status().textContent).toBe(FEATURES_TEXT);
    deploy("b3");
    expect(status().textContent).toBe("");
    settle();
    expect(status().textContent).toBe(FEATURES_TEXT);
  });

  // Value: protects=a bar that first appears while the player is busy is announced when it can first be seen, not while hidden; fails_when=the status line speaks for a bar no one can see; why_new=#225 eng re-review ER-D4; seam=fake timers; no_claim=none beyond protects
  it("announces a bar first seen after a busy spell when it shows", () => {
    render(<UpdateNotice />);
    act(() => setAudioHold(true));
    deploy("b2");
    settle();
    expect(status().textContent).toBe("");
    act(() => setAudioHold(false));
    settle();
    expect(status().textContent).toBe(FEATURES_TEXT);
  });

  // Value: protects=Reload reloads once, only on the press: it reads "Reloading…", stays focusable with aria-disabled, ignores more presses, and gives the button back after 10 s if the page is still there (D4, DR-D8, ER-D8); fails_when=the page reloads by itself, a second press reloads again, or a stalled reload leaves the button stuck; why_new=#225; seam=page.reload spied (jsdom has no navigation), fake timers; no_claim=a real browser's reload
  it("reloads only on the press, once, and gives the button back after a stall", () => {
    const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
    render(<UpdateNotice />);
    deploy("b2");
    act(() => vi.advanceTimersByTime(CHECK_EVERY_MS * 2));
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    const pressed = screen.getByRole("button", { name: "Reloading…" });
    expect(pressed.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(pressed);
    expect(reload).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(RELOAD_GIVE_BACK_MS));
    const again = screen.getByRole("button", { name: "Reload" });
    expect(again.getAttribute("aria-disabled")).toBeNull();
  });

  // Value: protects=the bar never takes focus when it appears; Later (or Escape inside the bar) hides it for this build and puts focus back where it was before the bar, or on <main> (DR-D15); fails_when=the bar steals focus, Escape does nothing, focus is lost to <body>, or Later hides every future build; why_new=#225 design review; seam=jsdom focus; no_claim=screen reader focus announcements
  it("never takes focus, and Later or Escape hands it back", () => {
    render(
      <>
        <button type="button">before</button>
        <main>page</main>
        <UpdateNotice />
      </>,
    );
    const before = screen.getByRole("button", { name: "before" });
    before.focus();
    deploy("b2");
    expect(document.activeElement).toBe(before);
    const later = screen.getByRole("button", { name: "Later" });
    act(() => {
      fireEvent.focus(later, { relatedTarget: before });
      later.focus();
    });
    fireEvent.keyDown(later, { key: "Escape" });
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(before);
    deploy("b2");
    expect(bar()).toBeNull();
    deploy("b3");
    // Nothing focused before the bar (a click from the page body): focus lands on <main>.
    act(() => before.blur());
    const later3 = screen.getByRole("button", { name: "Later" });
    act(() => later3.focus());
    fireEvent.click(later3);
    expect(document.activeElement).toBe(document.querySelector("main"));
  });

  // Value: protects=the tabindex Later puts on <main> to land focus comes off once focus moves on, so later clicks on empty page space don't focus <main>; a tabindex the page set itself stays; fails_when=tabindex=-1 stays on <main> for the page's life, or an existing tabindex is removed; why_new=#225 /gstack-ship adversarial finding 4, owner chose fix now; seam=jsdom focus and blur; no_claim=how each browser draws focus on <main>
  it("takes off the tabindex it added to <main> when focus leaves", () => {
    render(
      <>
        <button type="button">elsewhere</button>
        <main>page</main>
        <UpdateNotice />
      </>,
    );
    deploy("b2");
    const later = screen.getByRole("button", { name: "Later" });
    act(() => later.focus());
    fireEvent.click(later);
    const main = document.querySelector("main")!;
    expect(document.activeElement).toBe(main);
    expect(main.getAttribute("tabindex")).toBe("-1");
    act(() => screen.getByRole("button", { name: "elsewhere" }).focus());
    expect(main.hasAttribute("tabindex")).toBe(false);

    main.setAttribute("tabindex", "0");
    deploy("b3");
    const later2 = screen.getByRole("button", { name: "Later" });
    act(() => screen.getByRole("button", { name: "elsewhere" }).blur());
    act(() => later2.focus());
    fireEvent.click(later2);
    expect(document.activeElement).toBe(main);
    act(() => screen.getByRole("button", { name: "elsewhere" }).focus());
    expect(main.getAttribute("tabindex")).toBe("0");
  });

  // Value: protects=pages with no tRPC calls still learn of a deploy: the bar asks on load, when the tab comes back into view, and every 10 minutes only while visible (D14); fails_when=the ask is one-shot, runs in a hidden tab, or stops after the first interval; why_new=#225 (D14); seam=fake timers, server-clock mocked; no_claim=the deployed route
  it("asks for the server's build on load, on return to view and every 10 min while visible", () => {
    render(<UpdateNotice />);
    expect(clockedFetch).toHaveBeenCalledTimes(1);
    expect(clockedFetch).toHaveBeenCalledWith("/api/trpc/clock", expect.objectContaining({ method: "HEAD" }));
    act(() => vi.advanceTimersByTime(CHECK_EVERY_MS));
    expect(clockedFetch).toHaveBeenCalledTimes(2);
    visibility = "hidden";
    act(() => vi.advanceTimersByTime(CHECK_EVERY_MS));
    expect(clockedFetch).toHaveBeenCalledTimes(2);
    visibility = "visible";
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(clockedFetch).toHaveBeenCalledTimes(3);
  });

  // Value: protects=in dev, ?update-bar=features shows the bar without a second deploy, for the both-bars layout check (ER-D6); fails_when=the switch does nothing in dev; why_new=#225 eng re-review ER-D6; seam=history.replaceState sets the query, NODE_ENV is "test"; no_claim=production builds ignore it (release-watch.test.ts)
  it("shows the bar from ?update-bar= in dev", () => {
    window.history.replaceState(null, "", "/owners?update-bar=features");
    render(<UpdateNotice />);
    expect(bar()!.textContent).toContain(FEATURES_TEXT);
    act(() => dismissUpdate());
    expect(bar()).toBeNull();
  });
});
