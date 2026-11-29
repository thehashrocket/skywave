// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Broadcast } from "@/lib/eibi";

// The live table needs the server clock; its own test covers it.
vi.mock("@/components/StationSchedule", () => ({
  StationSchedule: ({ name, rows }: { name: string; rows: unknown[] }) => <p data-schedule={name} data-rows={rows.length} />,
}));
const row = (station: string, over: Partial<Broadcast> = {}): Broadcast => ({
  khz: 9410,
  start: 360,
  end: 420,
  days: "",
  station,
  lang: "E",
  target: "Eu",
  ...over,
});
const schedule = {
  season: "b26",
  bundled: false,
  targetNames: { Eu: "Europe" },
  broadcasts: [
    row("BBC"),
    row("BBC", { khz: 5875, lang: "F" }),
    row("BBC DIGITAL", { khz: 3955 }),
    row("WWV Colorado (m.ann.)", { khz: 10000 }),
    row("Rádio Nacional Amazônia", { khz: 11780, lang: "P" }),
  ],
};
vi.mock("@/server/routers/stations", () => ({ getSchedule: async () => schedule }));
const seen = { fail: false };
vi.mock("@/server/db", () => ({
  db: {
    seenStation: {
      findMany: async () => {
        if (seen.fail) throw new Error("db down");
        return [{ slug: "radio-gone", name: "Radio Gone", lastSeason: "a26" }];
      },
    },
  },
}));

const { default: StationPage, generateMetadata } = await import("./page");
const { default: StationsIndex } = await import("../page");

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
afterEach(() => {
  cleanup();
  seen.fail = false;
});

describe("/stations/[slug] (#129)", () => {
  // Value: protects=#129 a broadcaster's page names it, lists its EiBi spellings, says how many frequencies and which languages this season, mounts its schedule with every row (DRM folded in), and links back to the index and EiBi; fails_when=the page loses its schedule, a DRM listing is dropped, or the lede miscounts; why_new=#129 page; seam=StationSchedule mocked, getSchedule mocked; no_claim=layout
  it("shows a broadcaster this season lists", async () => {
    render(await StationPage(params("bbc")));
    expect(screen.getByRole("heading", { level: 1, name: "BBC" })).toBeTruthy();
    expect(screen.getByText("Listed as BBC, BBC DIGITAL")).toBeTruthy();
    expect(screen.getByText("3 frequencies in EiBi's winter 2026–27 schedule, in English, French.")).toBeTruthy();
    const table = document.querySelector("[data-schedule]")!;
    expect(table.getAttribute("data-schedule")).toBe("BBC");
    expect(table.getAttribute("data-rows")).toBe("3");
    expect(screen.getByRole("link", { name: "All broadcasters" }).getAttribute("href")).toBe("/stations");
  });

  // Value: protects=#129 metadata for search and link previews: a title naming the station, a description, a canonical URL on /stations; fails_when=a page has no description or the canonical points elsewhere; why_new=#129 metadata; seam=getSchedule mocked; no_claim=how search engines use it
  it("gives a broadcaster's page its metadata", async () => {
    const meta = await generateMetadata(params("radio-nacional-amazonia"));
    expect(meta.title).toBe("Rádio Nacional Amazônia: shortwave frequencies and schedule · skywave");
    expect(meta.description).toMatch(/^Rádio Nacional Amazônia on shortwave: 1 frequency in EiBi's winter 2026–27 schedule, in Portuguese\./);
    expect(meta.alternates?.canonical).toBe("/stations/radio-nacional-amazonia");
  });

  // Value: protects=#129 acceptance: a station off the air this season, once seen, shows that rather than a 404, and isn't offered to search engines; a slug never seen is a 404; a catalog station's slug redirects to its /signals page; fails_when=a seen station 404s, a made-up slug renders, or WWV gets a second page; why_new=#129 off-air and catalog pages; seam=db and getSchedule mocked; no_claim=Next's redirect status
  it("says a seen station is off the air, 404s the rest, and redirects catalog stations", async () => {
    render(await StationPage(params("radio-gone")));
    expect(screen.getByRole("heading", { level: 1, name: "Radio Gone" })).toBeTruthy();
    expect(screen.getByText("Not on the air this season. EiBi last listed it in its summer 2026 schedule.")).toBeTruthy();
    expect(document.querySelector("[data-schedule]")).toBeNull();
    expect((await generateMetadata(params("radio-gone"))).robots).toEqual({ index: false });
    await expect(StationPage(params("never-seen"))).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    await expect(StationPage(params("wwv-colorado-m-ann"))).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;replace;\/signals\/wwv;308;/),
    });
  });

  // Value: protects=#129 a database failure on a slug this season doesn't list answers 404 (logged), never a 500, while this season's pages still render; fails_when=an outage errors the page or breaks live station pages; why_new=#129 owner: 404 while the database is down (pages render on request, nothing cached); seam=db mocked; no_claim=Next's error pages
  it("answers 404 when the seen list can't be read", async () => {
    seen.fail = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // A fresh server: the seen list an earlier test loaded is held for an hour.
      vi.resetModules();
      const { default: StationPage } = await import("./page");
      await expect(StationPage(params("radio-gone"))).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
      render(await StationPage(params("bbc")));
      expect(screen.getByRole("heading", { level: 1, name: "BBC" })).toBeTruthy();
    } finally {
      warn.mockRestore();
    }
  });
});

describe("/stations (#129)", () => {
  // Value: protects=#129 the index lists every broadcaster this season A to Z, once each, a catalog station by its own name and straight to its /signals page; fails_when=a station is missing, DIGITAL listings show twice, or WWV links to a redirect; why_new=#129 owner: A–Z index; seam=getSchedule mocked; no_claim=layout
  it("lists every broadcaster by letter", async () => {
    render(await StationsIndex());
    const links = screen.getAllByRole("link").filter((a) => a.closest(".signal-index"));
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["BBC", "/stations/bbc"],
      ["Rádio Nacional Amazônia", "/stations/radio-nacional-amazonia"],
      ["WWV", "/signals/wwv"],
    ]);
    expect(screen.getByRole("navigation", { name: "Jump to letter" }).textContent).toBe("BRW");
  });
});
