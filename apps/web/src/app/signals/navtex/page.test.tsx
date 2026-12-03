// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The sitemap's broadcaster pages come from the server's schedule; none are needed here.
vi.mock("@/server/routers/stations", () => ({
  getSchedule: async () => ({ season: "b26", broadcasts: [], bundled: false, targetNames: {} }),
}));

const { default: NavtexStationsPage } = await import("./page");
const { default: SignalStationsIndex } = await import("../page");
const { default: sitemap } = await import("../../sitemap");
const { SIGNAL_STATIONS } = await import("@/lib/signal-stations");
const { NAVTEX_SOURCE, NAVTEX_STATIONS, navareaName, onAirAnywhere } = await import("@/lib/navtex-stations");

afterEach(cleanup);

describe("/signals/navtex", () => {
  // Value: protects=#217 the NAVTEX page lists every station under its NAVAREA with its letter and scheduled times, names its sources with the dates read, and never says a station is on the air now; fails_when=a NAVAREA is missing, a slot reads as "on air"/"now", or the source or its date drops off; why_new=NAVTEX stations page (#217); seam=real station table; no_claim=that the station is actually transmitting
  it("lists stations by NAVAREA with scheduled times and sources", () => {
    render(<NavtexStationsPage />);
    expect(screen.getByRole("heading", { level: 1, name: "NAVTEX stations" })).toBeTruthy();
    const areas = new Set(NAVTEX_STATIONS.filter(onAirAnywhere).flatMap((s) => s.areas));
    for (const a of areas) expect(screen.getByRole("heading", { level: 2, name: navareaName(a) })).toBeTruthy();
    const article = screen.getByRole("article");
    const hints = [...article.querySelectorAll(".signal-index-blurb")].map((e) => e.textContent ?? "");
    expect(hints.length).toBeGreaterThan(0);
    for (const h of hints) {
      expect(h).toMatch(/^scheduled (\d{4}, ){5}\d{4} UTC$/);
      expect(h).not.toMatch(/on air|now/i);
    }
    const source = screen.getByRole("heading", { name: "Source" }).parentElement!;
    expect(within(source).getByRole("link", { name: NAVTEX_SOURCE.name }).getAttribute("href")).toBe(NAVTEX_SOURCE.url);
    expect(source.textContent).toContain(`read ${NAVTEX_SOURCE.read}`);
    // What GISIS lists as suspended or planned is kept apart, with its status: Ferndale, Canada (518 H).
    const quiet = screen.getByRole("heading", { name: "Not on the air" }).parentElement!;
    expect(quiet.textContent).toContain("Ferndale, Canada · 518 kHz, temporarily suspended");
  });

  // Value: protects=#217 /signals links the NAVTEX page and the sitemap lists it, and no catalog station's slug takes its address; fails_when=the page is unreachable from the index or search engines, or a signal station named "navtex" collides with it; why_new=NAVTEX stations page (#217); seam=sitemap schedule mocked; no_claim=layout
  it("is linked from /signals and the sitemap", async () => {
    render(<SignalStationsIndex />);
    expect(screen.getByRole("link", { name: "NAVTEX stations" }).getAttribute("href")).toBe("/signals/navtex");
    const urls = (await sitemap()).map((e) => new URL(e.url).pathname);
    expect(urls).toContain("/signals/navtex");
    expect(SIGNAL_STATIONS.some((s) => s.slug === "navtex")).toBe(false);
  });
});
