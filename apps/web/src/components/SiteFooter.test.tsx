// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SEEN_KEY, markSeen } from "@/lib/release-watch";
import { LATEST_LISTENER_RELEASE } from "@/lib/whats-new";
import { SiteFooter } from "./SiteFooter";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const footerLinks = () => within(screen.getByRole("contentinfo")).getAllByRole("link");
const whatsNew = () => screen.getByRole("link", { name: /What’s new/ });
const marked = () => whatsNew().querySelector(".whats-new-mark") !== null;

describe("SiteFooter", () => {
  // Value: protects=on the listening page every footer link opens a new tab, What's new included, so following one never unmounts the player and cuts the audio; fails_when=a link loses target="_blank" or the owners link goes back to a same-tab next/link with onPlayer set; why_new=new footer on the listening page, What's new link (#225); seam=none; no_claim=browser tab behavior (jsdom doesn't navigate)
  it("opens every link in a new tab on the listening page", () => {
    markSeen();
    render(<SiteFooter onPlayer />);
    const links = footerLinks();
    expect(links.map((a) => a.textContent)).toEqual(["Jason Shultz", "Source on GitHub", "For Kiwi owners", "What’s new"]);
    for (const a of links) expect(a.getAttribute("target"), a.textContent!).toBe("_blank");
  });

  // Value: protects=the credit links to the author's site and the owners and What's new links stay in the same tab off the player; fails_when=the author URL changes or the links start opening tabs from other pages; why_new=new footer, What's new link (#225); seam=none; no_claim=client-side routing
  it("credits the author and keeps its own links in the same tab off the player", () => {
    render(<SiteFooter />);
    expect(screen.getByRole("link", { name: "Jason Shultz" }).getAttribute("href")).toBe("https://jasonshultz.com");
    for (const link of [screen.getByRole("link", { name: "For Kiwi owners" }), whatsNew()]) {
      expect(link.getAttribute("target")).toBeNull();
    }
    expect(whatsNew().getAttribute("href")).toBe("/whats-new");
  });

  // Value: protects="New" after What's new shows on a first visit and when a newer entry is out, is gone once the newest was seen, and names the link "What's new, new entries" while shown (D7, D10, DR-D13); fails_when=a first visit shows no marker, an older stored version hides it, the newest seen keeps it, or the marker isn't in the link's name; why_new=#225; seam=localStorage; no_claim=how it looks
  it("marks What's new until the newest entry has been seen", () => {
    render(<SiteFooter />);
    expect(marked()).toBe(true);
    expect(whatsNew().getAttribute("aria-label")).toBe("What’s new, new entries");
    cleanup();
    localStorage.setItem(SEEN_KEY, "0.1.0.0");
    render(<SiteFooter />);
    expect(marked()).toBe(true);
    cleanup();
    localStorage.setItem(SEEN_KEY, LATEST_LISTENER_RELEASE);
    render(<SiteFooter />);
    expect(marked()).toBe(false);
    expect(whatsNew().getAttribute("aria-label")).toBeNull();
  });

  // Value: protects=no marker when storage can't be read (it could never clear, D11) or in the server render (no hydration mismatch); fails_when=a storage failure throws or shows the marker, or the server render reads storage; why_new=#225; seam=a throwing getItem, a static render; no_claim=each browser's private-mode policy
  it("shows no marker when storage fails or on the server", () => {
    expect(renderToStaticMarkup(<SiteFooter />)).not.toContain("whats-new-mark");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    render(<SiteFooter />);
    expect(marked()).toBe(false);
  });

  // Value: protects=reading the list in another tab (the player opens it in a new one) clears the marker here at once (DR-D11); fails_when=the footer only reads storage on mount; why_new=#225 design review; seam=a dispatched StorageEvent stands in for the other tab; no_claim=real cross-tab delivery
  it("clears the marker when another tab reads the list", () => {
    render(<SiteFooter onPlayer />);
    expect(marked()).toBe(true);
    act(() => {
      localStorage.setItem(SEEN_KEY, LATEST_LISTENER_RELEASE);
      window.dispatchEvent(new StorageEvent("storage", { key: SEEN_KEY, newValue: LATEST_LISTENER_RELEASE }));
    });
    expect(marked()).toBe(false);
  });
});
