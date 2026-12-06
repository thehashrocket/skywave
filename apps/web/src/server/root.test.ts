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
  // Value: protects=the app's router serves the schedule, and with eibispace.de down on a fresh server it answers with the bundled copy rather than an error, without the server-only listing, with every EiBi row's broadcaster country and a name for each code it uses (#263), and with sites from the bundled table, each row's key one the payload places; fails_when=the router isn't registered, a down site breaks the query, the query returns getSchedule() unstripped, the country is dropped again, or the route stops passing the site table; why_new=owner decision: bundled fallback; placed sites for the better-receiver offer; #263 reversed #72's server-only country; seam=global fetch stubbed; no_claim=none
  it("is served by the app's router, bundled when the site is down", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { appRouter } = await import("./root");
    const result = await appRouter.createCaller({ db: {} } as never).stations.schedule();
    expect(result.bundled).toBe(true);
    expect(result.broadcasts.length).toBeGreaterThan(5_000);
    // #72 D7: the query itself strips the server-only listing.
    expect(result).not.toHaveProperty("listed");
    // #263: every row carries its broadcaster's country, and the BBC's is named.
    expect(result.broadcasts.every((b) => typeof b.country === "string" && b.country !== "")).toBe(true);
    expect(result.countryNames.G).toBe("United Kingdom");
    // The BBC relayed through Cyprus reads as the BBC's country, from the site's (#263 acceptance).
    const { describe: line } = await import("@/lib/eibi");
    const cyprus = result.broadcasts.find((b) => b.station === "BBC" && b.siteCountry === "CYP");
    expect(cyprus && line(cyprus, result)).toMatch(/^BBC \(United Kingdom\) · .* · from Cyprus$/);
    // Placed sites only: every key a row carries has its point in `sites`.
    const keyed = result.broadcasts.filter((b) => b.site !== undefined);
    expect(keyed.length).toBeGreaterThan(1_000);
    expect(keyed.every((b) => Object.hasOwn(result.sites, b.site!))).toBe(true);
  });

  // Value: protects=#263 the schedule payload grows by a bounded amount for the broadcaster country; fails_when=gzipped size against the bundled snapshot grows more than 10 KB over the same payload without country, siteCountry and countryNames; why_new=payload guard; seam=stations.schedule on the bundled snapshot; no_claim=network conditions
  it("adds at most 10 KB gzipped for the broadcaster and transmitter countries", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { gzipSync } = await import("node:zlib");
    const { appRouter } = await import("./root");
    const result = await appRouter.createCaller({ db: {} } as never).stations.schedule();
    const { countryNames: _names, ...rest } = result;
    const without = { ...rest, broadcasts: result.broadcasts.map(({ country: _c, siteCountry: _s, ...b }) => b) };
    const gz = (v: unknown) => gzipSync(JSON.stringify(v)).length;
    const added = gz(result) - gz(without);
    expect(added).toBeGreaterThan(0);
    expect(added).toBeLessThanOrEqual(10_000);
  });
});
