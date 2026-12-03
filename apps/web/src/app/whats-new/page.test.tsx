// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SEEN_KEY } from "@/lib/release-watch";

// Three entries, the oldest without an issue (DR-D9).
vi.mock("@/lib/whats-new", async (real) => {
  const actual = await real<typeof import("@/lib/whats-new")>();
  const WHATS_NEW = [
    { version: "0.3.0.0", date: "2026-12-02", issue: 30, title: "Third thing", body: "Third body." },
    { version: "0.2.0.0", date: "2026-11-28", issue: 20, title: "Second thing", body: "Second body." },
    { version: "0.1.0.0", date: "2026-11-01", title: "First thing", body: "First body." },
  ];
  return { ...actual, WHATS_NEW, LATEST_LISTENER_RELEASE: "0.3.0.0" };
});

const { default: WhatsNewPage } = await import("./page");

const entries = () => screen.getAllByRole("listitem").filter((li) => li.classList.contains("whats-new-entry"));
const labels = () => entries().map((li) => (li.querySelector(".whats-new-label") ? "New" : "-"));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("/whats-new", () => {
  // Value: protects=each entry reads as a heading, a date ("2 Dec 2026", no version) and its body, newest first, with a Details link only when it has an issue, named for the entry and its new tab (DR-D5, DR-D9, DR-D17); fails_when=the version shows, an entry without an issue links to /issues/undefined, or Details links are all named "Details"; why_new=#225 design review; seam=the list mocked to three entries; no_claim=layout and fonts
  it("lists each entry with its heading, date, body and an issue link only when it has one", () => {
    render(<WhatsNewPage />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("What’s new");
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Third thing", "Second thing", "First thing"]);
    const [third, , first] = entries();
    expect(within(third!).getByText("2 Dec 2026").getAttribute("dateTime")).toBe("2026-12-02");
    expect(third!.textContent).not.toContain("0.3.0.0");
    const details = within(third!).getByRole("link", { name: "Details: Third thing (GitHub issue, opens in a new tab)" });
    expect(details.getAttribute("href")).toBe("https://github.com/thehashrocket/skywave/issues/30");
    expect(details.getAttribute("target")).toBe("_blank");
    expect(details.getAttribute("rel")).toBe("noopener noreferrer");
    expect(details.textContent).toBe("Details");
    expect(within(first!).queryByRole("link")).toBeNull();
  });

  // Value: protects="New" marks only the entries newer than what this browser had seen, and opening the page records the newest as seen (DR-D10, D7); fails_when=labels go by the value just written (none ever show), every entry is labelled, or the page never records the visit; why_new=#225 design review; seam=localStorage; no_claim=none beyond protects
  it("labels entries newer than the last one seen, then records the newest", () => {
    localStorage.setItem(SEEN_KEY, "0.1.0.0");
    render(<WhatsNewPage />);
    expect(labels()).toEqual(["New", "New", "-"]);
    expect(localStorage.getItem(SEEN_KEY)).toBe("0.3.0.0");
  });

  // Value: protects=React's dev double effect (reactStrictMode) keeps the first read, so the labels survive the page's own write (eng re-review, DR-D10); fails_when=the second effect run reads the value the first just wrote and the labels vanish in dev; why_new=#225 eng re-review Section 1 #3; seam=StrictMode wrapper; no_claim=production builds, which don't double-run effects
  it("keeps the labels under React's dev double effect", () => {
    localStorage.setItem(SEEN_KEY, "0.2.0.0");
    render(
      <StrictMode>
        <WhatsNewPage />
      </StrictMode>,
    );
    expect(labels()).toEqual(["New", "-", "-"]);
  });

  // Value: protects=no labels on a first visit (everything would be "New"), when storage fails, or in the server render (no hydration mismatch) (DR-D10); fails_when=a first visit labels every entry, a storage failure throws or labels, or the server render reads storage; why_new=#225 design review; seam=localStorage, a throwing getItem, a static render; no_claim=each browser's private-mode policy
  it("shows no labels on a first visit, when storage fails, or on the server", () => {
    render(<WhatsNewPage />);
    expect(labels()).toEqual(["-", "-", "-"]);
    cleanup();
    localStorage.setItem(SEEN_KEY, "0.1.0.0");
    expect(renderToStaticMarkup(<WhatsNewPage />)).not.toContain("whats-new-label");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    render(<WhatsNewPage />);
    expect(labels()).toEqual(["-", "-", "-"]);
  });

  // Value: protects=the footer's "New" on /whats-new clears as soon as the page records the newest entry, in this same tab (ER-D3), while the entry labels stay; fails_when=the marker waits for the next page view, or clearing it takes the labels with it; why_new=#225 eng re-review ER-D3; seam=localStorage; no_claim=other tabs (SiteFooter.test.tsx)
  it("clears the footer's marker on this page at once, keeping the labels", () => {
    localStorage.setItem(SEEN_KEY, "0.2.0.0");
    render(<WhatsNewPage />);
    expect(screen.getByRole("link", { name: "What’s new" }).querySelector(".whats-new-mark")).toBeNull();
    expect(labels()).toEqual(["New", "-", "-"]);
  });
});
