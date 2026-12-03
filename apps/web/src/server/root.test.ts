import { afterEach, describe, expect, it, vi } from "vitest";

// The real module opens a Prisma client at import; these routers never use it.
vi.mock("@/server/db", () => ({ db: {} }));
// Outside a request `after` throws; the site table's background refresh runs through it.
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: Promise<unknown>) => void Promise.resolve(task).catch(() => {}),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("appRouter.nextSeason", () => {
  // Value: protects=#130 the listening page's next-season hints are served by the app's router, and outside the weeks before a change they're null with no request to HFCC; fails_when=the router isn't registered, or a page load mid-season fetches HFCC; why_new=#130; seam=global fetch stubbed, clock faked; no_claim=the in-window answer (next-season.test.ts)
  it("answers null mid-season without asking HFCC", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-28T12:00:00Z"));
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { appRouter } = await import("./root");
    expect(await appRouter.createCaller({ db: {} } as never).nextSeason.hints()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("appRouter", () => {
  // Value: protects=the app's router serves the schedule, and with eibispace.de down on a fresh server it answers with the bundled copy rather than an error, without the server-only listing or country (#72 D7), and with sites from the bundled table, each row's key one the payload places; fails_when=the router isn't registered, a down site breaks the query, the query returns getSchedule() unstripped, or the route stops passing the site table; why_new=owner decision: bundled fallback; placed sites for the better-receiver offer; seam=global fetch stubbed; no_claim=none
  it("is served by the app's router, bundled when the site is down", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { appRouter } = await import("./root");
    const result = await appRouter.createCaller({ db: {} } as never).stations.schedule();
    expect(result.bundled).toBe(true);
    expect(result.broadcasts.length).toBeGreaterThan(5_000);
    // #72 D7: the query itself strips the server-only listing, so no country reaches the page.
    expect(result).not.toHaveProperty("listed");
    expect(result.broadcasts.some((b) => "country" in b)).toBe(false);
    // Placed sites only: every key a row carries has its point in `sites`.
    const keyed = result.broadcasts.filter((b) => b.site !== undefined);
    expect(keyed.length).toBeGreaterThan(1_000);
    expect(keyed.every((b) => Object.hasOwn(result.sites, b.site!))).toBe(true);
  });
});
