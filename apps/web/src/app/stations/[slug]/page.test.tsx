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
const changes = { fail: false, hang: false };
const DAY = 24 * 60 * 60_000;
/** Rows a test adds ahead of the shared ones (newest first, as the read returns them). */
const extraRows: object[] = [];
const changeRows = () => [
  ...extraRows,
  {
    id: 2,
    at: new Date(Date.now() - DAY),
    season: "b26",
    refreshHash: "h2",
    kind: "changed",
    slug: "bbc",
    name: "BBC",
    detail: { kind: "changed", changes: [{ kind: "moved", fromKhz: 9400, toKhz: 9410, start: 360, end: "420" }] },
  },
  {
    id: 3,
    at: new Date(Date.now() - DAY),
    season: "b26",
    refreshHash: "h2",
    kind: "dropped",
    slug: "radio-gone",
    name: "Radio Gone",
    detail: { kind: "dropped", slots: 2, freqs: [6000, 7000] },
  },
  {
    id: 1,
    at: new Date(Date.now() - 2 * DAY),
    season: "b26",
    refreshHash: "h1",
    kind: "new",
    slug: "radio-nacional-amazonia",
    name: "Rádio Nacional Amazônia",
    detail: { kind: "new", slots: 1, freqs: [11780] },
  },
];
vi.mock("@/server/db", () => ({
  db: {
    seenStation: {
      findMany: async () => {
        if (seen.fail) throw new Error("db down");
        return [{ slug: "radio-gone", name: "Radio Gone", lastSeason: "a26" }];
      },
    },
    eibiCopy: { findUnique: async () => ({ trackedSince: new Date(Date.now() - 10 * DAY) }) },
    eibiChange: {
      findMany: async () => {
        if (changes.fail) throw new Error("db down");
        if (changes.hang) return new Promise(() => {});
        return changeRows();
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
  changes.fail = false;
  changes.hang = false;
  extraRows.length = 0;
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

describe("schedule changes (#127)", () => {
  // Value: protects=#127 owner: a live station's page and an off-air one each list their own recent changes, dated, linking to the full list; fails_when=the section is missing or shows another station's change; why_new=#127 station page section (live and off-air); seam=db and getSchedule mocked; no_claim=layout
  it("shows a station's own recent changes on its page", async () => {
    render(await StationPage(params("bbc")));
    const section = screen.getByRole("region", { name: "Recent changes" });
    expect(section.textContent).toContain("Moved from 9400 to 9410 kHz, 0600–0700 UTC");
    expect(section.textContent).not.toContain("No longer in the schedule");
    expect(screen.getByRole("link", { name: "All schedule changes" }).getAttribute("href")).toBe("/stations/changes");
    cleanup();
    render(await StationPage(params("radio-gone")));
    expect(screen.getByRole("region", { name: "Recent changes" }).textContent).toContain(
      "No longer in the schedule (was on 2 frequencies)",
    );
  });

  // Value: protects=#127 owner (ship review): a station page never waits on a slow change-log read; past a short budget it renders the schedule without the section; fails_when=the page awaits the read directly and hangs up to the 8 s read timeout while the database is slow; why_new=#127 red-team finding (live pages now read the database); seam=db mocked with a read that never settles; no_claim=real database latency
  it("renders a station page without the section when the log is slow", async () => {
    changes.hang = true;
    // A fresh server: nothing cached from earlier renders.
    vi.resetModules();
    const { default: StationPage } = await import("./page");
    const started = Date.now();
    render(await StationPage(params("bbc")));
    expect(Date.now() - started).toBeLessThan(2_000); // gstack-timing-ok: the read never settles, so only the page's own budget can end the wait
    expect(screen.getByRole("heading", { level: 1, name: "BBC" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Recent changes" })).toBeNull();
  });

  // Value: protects=#127 the change list shows each refresh newest first, each station linked to its page; when the log can't be read the list says so and station pages render without the section; fails_when=refreshes are out of order, a link is wrong, or a database outage errors a page; why_new=#127 /stations/changes page; seam=db and getSchedule mocked; no_claim=layout
  it("lists the changes by refresh, and renders without them when the log can't be read", async () => {
    vi.resetModules();
    const { default: ScheduleChanges } = await import("../changes/page");
    render(await ScheduleChanges());
    const sections = screen.getAllByRole("region");
    expect(sections).toHaveLength(2);
    expect(sections[0]!.textContent).toContain("BBC");
    expect(sections[1]!.textContent).toContain("Rádio Nacional Amazônia");
    expect(screen.getByRole("link", { name: "BBC" }).getAttribute("href")).toBe("/stations/bbc");
    expect(screen.getByRole("link", { name: "Radio Gone" }).getAttribute("href")).toBe("/stations/radio-gone");
    expect(screen.getByText("New in the schedule, on 1 frequency")).toBeTruthy();
    cleanup();

    changes.fail = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // A fresh server: the log an earlier render loaded is held for an hour.
      vi.resetModules();
      const { default: ScheduleChanges } = await import("../changes/page");
      const { default: StationPage } = await import("./page");
      render(await ScheduleChanges());
      expect(screen.getByText(/can.t be loaded right now/)).toBeTruthy();
      cleanup();
      render(await StationPage(params("bbc")));
      expect(screen.getByRole("heading", { level: 1, name: "BBC" })).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Recent changes" })).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  // Value: protects=#127 a station's page lists at most 8 change lines, newest refresh first, and points to /stations/changes for the rest; fails_when=the MAX_LINES slice is dropped and a busy station's page floods with its changes, or older lines come first; why_new=the other page tests have one line per station; seam=db and getSchedule mocked; no_claim=layout
  it("caps a station page's change lines at eight, newest first", async () => {
    extraRows.push({
      id: 10,
      at: new Date(Date.now() - DAY / 2),
      season: "b26",
      refreshHash: "h3",
      kind: "changed",
      slug: "bbc",
      name: "BBC",
      detail: {
        kind: "changed",
        changes: Array.from({ length: 12 }, (_, i) => ({
          kind: "added",
          slot: { khz: 6000 + i * 100, start: 360, end: "420", days: "", lang: "E", target: "Eu", mode: "AM" },
        })),
      },
    });
    // A fresh server: the log an earlier render loaded is held for an hour.
    vi.resetModules();
    const { default: StationPage } = await import("./page");
    render(await StationPage(params("bbc")));
    const section = screen.getByRole("region", { name: "Recent changes" });
    const items = section.querySelectorAll("ul.schedule-changes > li");
    expect(items).toHaveLength(8);
    expect(items[0]!.textContent).toContain("Added 6000 kHz, 0600–0700 UTC");
    expect(items[7]!.textContent).toContain("Added 6700 kHz, 0600–0700 UTC");
    expect(section.textContent).not.toContain("Moved from 9400 to 9410 kHz");
    expect(screen.getByRole("link", { name: "All schedule changes" }).getAttribute("href")).toBe("/stations/changes");
  });
});
