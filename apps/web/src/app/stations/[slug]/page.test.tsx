// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Broadcast } from "@/lib/eibi";
import type { PlanEntry } from "@/lib/hfcc";
import type { NextSeasonPlans } from "@/server/next-season-match";

// The live table needs the server clock; its own test covers it.
vi.mock("@/components/StationSchedule", () => ({
  StationSchedule: ({ name, slug, rows }: { name: string; slug: string; rows: unknown[] }) => (
    <p data-schedule={name} data-slug={slug} data-rows={rows.length} />
  ),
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
// A test can hold the schedule back to see what the page asks for meanwhile.
const scheduleGate: { wait: Promise<void> | null } = { wait: null };
vi.mock("@/server/routers/stations", () => ({
  getSchedule: async () => {
    await scheduleGate.wait;
    return schedule;
  },
  countryNameOf: (code: string) => ({ G: "United Kingdom", USA: "United States" })[code],
}));
// The most listened list (#262): none unless a test sets some.
const popular: { stations: { txKind: "eibi" | "signal"; txName: string; country: string; n: number }[]; countries: { country: string; n: number }[] } = {
  stations: [],
  countries: [],
};
vi.mock("@/server/routers/listens", () => ({ getPopular: async () => ({ ...popular, at: 0 }) }));
// Next season's filed plans (#130): none unless a test sets them.
const nextSeason: { current: NextSeasonPlans | null } = { current: null };
const nextSeasonCalls = { count: 0 };
vi.mock("@/server/next-season", () => ({
  getNextSeason: async () => {
    nextSeasonCalls.count++;
    return nextSeason.current;
  },
}));
const A27 = Date.parse("2027-03-28T00:00:00Z");
const filed = (khz: number, change: PlanEntry["change"], over: Partial<PlanEntry> = {}): PlanEntry => ({
  khz,
  start: 360,
  end: 420,
  days: "",
  lang: "English",
  sites: ["Woofferton"],
  drm: false,
  broadcaster: "BBC Worldservice",
  brc: "BBC",
  change,
  ...over,
});
const plans = (): NextSeasonPlans => ({
  planSeason: "a27",
  switchMs: A27,
  byStation: new Map([
    [
      "bbc",
      {
        planSeason: "a27",
        switchMs: A27,
        entries: [filed(9410, "retimed", { start: 300, was: [{ start: 360, end: 420 }] }), filed(12095, "new-frequency")],
        notFiled: [{ khz: 5875, start: 360, end: 420, days: "", lang: "F", targets: ["Eu"], drm: false, mode: "am" }],
        changes: 3,
      },
    ],
  ]),
  unmatched: [{ ...filed(7325, "same"), broadcaster: "New Voice Radio", brc: "NEW", sites: ["Nauen"] }],
});
const seen = { fail: false };
const changes = { fail: false, hang: false };
const DAY = 24 * 60 * 60_000;
/** Rows a test adds ahead of the shared ones (newest first, as the read returns them). */
const extraRows: object[] = [];
// One clock reading per read: rows of one refresh share their `at`, as the real
// write gives them, so a millisecond tick between rows can't split a refresh.
const changeRows = (now = Date.now()) => [
  ...extraRows,
  {
    id: 2,
    at: new Date(now - DAY),
    season: "b26",
    refreshHash: "h2",
    kind: "changed",
    slug: "bbc",
    name: "BBC",
    detail: { kind: "changed", changes: [{ kind: "moved", fromKhz: 9400, toKhz: 9410, start: 360, end: "420" }] },
  },
  {
    id: 3,
    at: new Date(now - DAY),
    season: "b26",
    refreshHash: "h2",
    kind: "dropped",
    slug: "radio-gone",
    name: "Radio Gone",
    detail: { kind: "dropped", slots: 2, freqs: [6000, 7000] },
  },
  {
    id: 1,
    at: new Date(now - 2 * DAY),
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
const { default: NextSeasonIndex } = await import("../next-season/page");

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
afterEach(() => {
  cleanup();
  seen.fail = false;
  nextSeason.current = null;
  nextSeasonCalls.count = 0;
  scheduleGate.wait = null;
  changes.fail = false;
  changes.hang = false;
  extraRows.length = 0;
});

describe("/stations/[slug] (#129)", () => {
  // Value: protects=#129 a broadcaster's page names it, lists its EiBi spellings, says how many frequencies and which languages this season, mounts its schedule with every row (DRM folded in) and its own slug (#61 v18: Listen's st), and links back to the index and EiBi; fails_when=the page loses its schedule, a DRM listing is dropped, the lede miscounts, or the schedule gets the name or no slug for st; why_new=#129 page; seam=StationSchedule mocked, getSchedule mocked; no_claim=layout
  it("shows a broadcaster this season lists", async () => {
    render(await StationPage(params("bbc")));
    expect(screen.getByRole("heading", { level: 1, name: "BBC" })).toBeTruthy();
    expect(screen.getByText("Listed as BBC, BBC DIGITAL")).toBeTruthy();
    expect(screen.getByText("3 frequencies in EiBi's winter 2026–27 schedule, in English, French.")).toBeTruthy();
    const table = document.querySelector("[data-schedule]")!;
    expect(table.getAttribute("data-schedule")).toBe("BBC");
    expect(table.getAttribute("data-rows")).toBe("3");
    expect(table.getAttribute("data-slug")).toBe("bbc");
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

  // Value: protects=#262 the index shows what Skywave's listeners tuned to most, "Station (Country) · N listens" linked to its page, with the schedule-hint note, and an empty state when there's nothing to show; fails_when=the list is missing, says heard, or names a receiver; why_new=#262 placement on /stations (owner decision, recommended); seam=getPopular mocked; no_claim=the counts themselves
  it("lists the most listened stations and countries", async () => {
    render(await StationsIndex());
    expect(screen.getByText("Not enough listens yet to make a list. Check back in a few days.")).toBeTruthy();
    cleanup();
    popular.stations = [
      { txKind: "eibi", txName: "BBC", country: "G", n: 84 },
      { txKind: "signal", txName: "wwv", country: "USA", n: 12 },
    ];
    popular.countries = [{ country: "G", n: 84 }];
    try {
      render(await StationsIndex());
      const section = screen.getByRole("region", { name: "Most listened on Skywave, last 7 days" });
      const items = [...section.querySelectorAll("li")].map((li) => li.textContent);
      expect(items).toEqual(["BBC (United Kingdom) · 84 listens", "WWV (United States) · 12 listens", "United Kingdom · 84 listens"]);
      expect(screen.getByRole("link", { name: "BBC (United Kingdom)" }).getAttribute("href")).toBe("/stations/bbc");
      expect(section.textContent).toMatch(/Counted from the published schedule/);
      expect(section.textContent).not.toMatch(/heard|receiver /i);
    } finally {
      popular.stations = [];
      popular.countries = [];
    }
  });
});

describe("next season's filed plans (#130)", () => {
  // Value: protects=#130 final review (Codex): a station page asks for next season's plans while its schedule is still loading, so on a fresh server the EiBi and HFCC waits overlap instead of adding up; fails_when=the page reads the schedule first and only then the plans; why_new=the page awaited them one after the other; seam=getSchedule and getNextSeason mocked; no_claim=real latencies
  it("asks for the plans while the schedule loads", async () => {
    let release!: () => void;
    scheduleGate.wait = new Promise((resolve) => (release = resolve));
    const rendering = StationPage(params("bbc"));
    await Promise.resolve();
    await Promise.resolve();
    expect(nextSeasonCalls.count).toBe(1);
    release();
    render(await rendering);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("BBC");
  });

  // Value: protects=#130 acceptance: in the weeks before a change, a station page shows its filed plans in their own section after the live schedule, labelled as filed plans and not the live schedule, with what changes, slots with nothing filed worded as uncertain, no Listen, and HFCC credited; fails_when=plans read as the live schedule, offer Listen for a season not started, or go uncredited; why_new=#130; seam=getNextSeason mocked; no_claim=layout
  it("shows a station's plans apart from its live schedule", async () => {
    nextSeason.current = plans();
    render(await StationPage(params("bbc")));
    const section = document.getElementById("station-next-season")!;
    const order = [...document.querySelectorAll("h2")].map((h) => h.textContent);
    // BBC also has a recent schedule change (#127), listed after the plans.
    expect(order).toEqual([
      "When and where to tune",
      "Next season (filed plans)",
      "Recent changes",
      "Where this comes from",
    ]);
    expect(section.textContent).toMatch(/Filed plans, not the live schedule: .* summer 2027, which starts 28 March 2027\./);
    const rows = [...section.querySelectorAll("tbody tr")].map((tr) => tr.textContent);
    expect(rows[0]).toBe("9,410 kHz Filed times differ0500–0700 UTC (now 0600–0700 UTC)EnglishWoofferton");
    expect(rows[1]).toBe("12,095 kHz Filed on a new frequency0600–0700 UTCEnglishWoofferton");
    expect(screen.getByRole("heading", { name: "This season’s slots with nothing filed" })).toBeTruthy();
    expect(rows[2]).toBe("5,875 kHz0600–0700 UTCFrench");
    expect(section.textContent).toMatch(/may be dropping out, or be filed under a name skywave couldn’t tie/);
    expect(section.querySelectorAll("a")).toHaveLength(0);
    expect(screen.getByRole("link", { name: "hfcc.org" }).getAttribute("href")).toBe("https://new.hfcc.org/data/");
    expect(screen.getByRole("link", { name: "Filings not tied to a station" }).getAttribute("href")).toBe(
      "/stations/next-season",
    );
  });

  // Value: protects=#130 a station whose filed plans match this season says so, and only then; a slot filed on other days or for part of the season shows its tag, its days and its date window, and a DRM slot says DRM; fails_when=the page says the plans match while listing changes, or a days-or-dates change reads as unchanged; why_new=the test above has changes only and no days, dates or DRM; seam=getNextSeason mocked; no_claim=layout
  it("says when the plans match, and shows a change of days or dates", async () => {
    const one = (entries: PlanEntry[], changes: number): NextSeasonPlans => ({
      ...plans(),
      byStation: new Map([["bbc", { planSeason: "a27", switchMs: A27, entries, notFiled: [], changes }]]),
    });
    const match = "The filed plans match this season’s schedule.";
    nextSeason.current = one([filed(9410, "same", { start: 360 })], 0);
    render(await StationPage(params("bbc")));
    expect(screen.getByText(match)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "This season’s slots with nothing filed" })).toBeNull();
    cleanup();
    nextSeason.current = one([filed(9410, "days-dates", { days: "Mon–Fri", to: "0507", drm: true })], 1);
    render(await StationPage(params("bbc")));
    expect(screen.queryByText(match)).toBeNull();
    const row = document.querySelector("#station-next-season tbody tr")!;
    expect(row.textContent).toBe("9,410 kHz DRM Filed days or dates differ0600–0700 UTC Mon–Fri, until 5 JulEnglishWoofferton");
  });

  // Value: protects=#130 outside the window (or before HFCC's file is in) a station page has no plans section and no HFCC credit, and a station without a plan in the window has none either; fails_when=an empty or stale preview shows; why_new=#130; seam=getNextSeason mocked; no_claim=none
  it("shows no plans without them", async () => {
    render(await StationPage(params("bbc")));
    expect(document.getElementById("station-next-season")).toBeNull();
    expect(screen.queryByRole("link", { name: "hfcc.org" })).toBeNull();
    cleanup();
    nextSeason.current = plans();
    render(await StationPage(params("radio-nacional-amazonia")));
    expect(document.getElementById("station-next-season")).toBeNull();
  });

  // Value: protects=#130 issue: filings tied to no station are listed by frequency as HFCC gives them (broadcaster, site, times, language) on their own page, linked from the index while there are plans; outside the window that page says why it's empty; fails_when=unmatched filings vanish, or the page errors or shows stale plans out of season; why_new=#130 owner: index page of filings; seam=getNextSeason mocked; no_claim=layout
  it("lists filings tied to no station", async () => {
    render(await NextSeasonIndex());
    expect(
      screen.getByText(/Nothing to show now\. Skywave shows next season’s filed plans in the 4 weeks before each season change/),
    ).toBeTruthy();
    expect(document.querySelector("table")).toBeNull();
    cleanup();
    nextSeason.current = plans();
    render(await NextSeasonIndex());
    expect(screen.getByText(/^1 filed slot for summer 2027, which starts 28 March 2027/)).toBeTruthy();
    expect([...document.querySelectorAll("tbody tr")].map((tr) => tr.textContent)).toEqual([
      "7,325 kHz0600–0700 UTCNew Voice RadioEnglishNauen",
    ]);
    cleanup();
    render(await StationsIndex());
    expect(screen.getByRole("link", { name: "Filings not tied to a station" }).getAttribute("href")).toBe(
      "/stations/next-season",
    );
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
