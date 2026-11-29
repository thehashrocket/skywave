import { describe, expect, it, vi } from "vitest";
import type { Broadcast } from "@/lib/eibi";

// The real modules open a Prisma client at import and fetch EiBi; these tests pass their own.
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("@/server/routers/stations", () => ({ getSchedule: vi.fn() }));

const { loadSeenStations, recordSeenStations, resolveStationPage, seenSource } = await import("./station-pages");

const b = (station: string, over: Partial<Broadcast> = {}): Broadcast => ({
  khz: 9410,
  start: 0,
  end: 60,
  days: "",
  station,
  lang: "E",
  target: "Eu",
  ...over,
});

type Row = { slug: string; name: string; firstSeason: string; firstSeenAt: Date; lastSeason: string; lastSeasonAt: Date };

/** An in-memory seenStation table with the calls recordSeenStations makes. */
function fakeDb(rows: Row[] = []) {
  const table = new Map(rows.map((r) => [r.slug, { ...r }]));
  const seenStation = {
    createMany: vi.fn(async ({ data }: { data: Row[]; skipDuplicates: boolean }) => {
      let count = 0;
      for (const r of data) if (!table.has(r.slug) && ++count) table.set(r.slug, { ...r });
      return { count };
    }),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { slug: { in: string[] }; lastSeason: { not: string }; lastSeasonAt: { lt: Date } };
        data: Partial<Row>;
      }) => {
        let count = 0;
        for (const slug of where.slug.in) {
          const r = table.get(slug);
          if (r && r.lastSeason !== where.lastSeason.not && r.lastSeasonAt < where.lastSeasonAt.lt && ++count)
            Object.assign(r, data);
        }
        return { count };
      },
    ),
  };
  return { db: { seenStation } as never, table };
}

describe("recordSeenStations", () => {
  // Value: protects=#129 a refresh adds new stations with the season first seen and moves every listed one's last-seen season on, leaving first-seen and name alone, and skips catalog stations (their pages are at /signals); fails_when=a later refresh rewrites when a station was first seen, or WWV gets an off-air /stations page; why_new=#129 seen-stations table; seam=in-memory db; no_claim=Postgres's createMany/updateMany
  it("adds new stations and moves known ones on", async () => {
    const old = new Date("2026-04-01T00:00:00Z");
    const { db, table } = fakeDb([
      { slug: "bbc", name: "BBC", firstSeason: "a26", firstSeenAt: old, lastSeason: "a26", lastSeasonAt: old },
    ]);
    const now = Date.parse("2026-11-10T12:00:00Z");
    await recordSeenStations(db, { season: "b26", broadcasts: [b("BBC"), b("Radio Y"), b("WWV")] }, now);
    expect([...table.keys()].sort()).toEqual(["bbc", "radio-y"]);
    expect(table.get("bbc")).toMatchObject({ firstSeason: "a26", lastSeason: "b26", lastSeasonAt: new Date(now) });
    expect(table.get("radio-y")).toMatchObject({ name: "Radio Y", firstSeason: "b26", lastSeason: "b26" });
  });

  // Value: protects=#129 owner (ship review D5): a server recording the season the table already has updates no row, so cold starts don't rewrite ~3,000 rows each, and a late write of an older season never moves a station's season back; fails_when=the update matches rows whose season is unchanged, or the lastSeasonAt guard is dropped; why_new=adversarial review (writes scale with cold starts) and coverage gap G1; seam=in-memory db; no_claim=Postgres write volume
  it("writes nothing for a season already recorded, and never moves a season back", async () => {
    const seen = new Date("2026-11-01T00:00:00Z");
    const { db, table } = fakeDb([
      { slug: "bbc", name: "BBC", firstSeason: "a26", firstSeenAt: seen, lastSeason: "b26", lastSeasonAt: seen },
    ]);
    const updateMany = (db as unknown as { seenStation: { updateMany: ReturnType<typeof vi.fn> } }).seenStation
      .updateMany;
    await recordSeenStations(db, { season: "b26", broadcasts: [b("BBC")] }, Date.parse("2026-11-20T00:00:00Z"));
    expect(await updateMany.mock.results[0]!.value).toEqual({ count: 0 });
    expect(table.get("bbc")).toMatchObject({ lastSeason: "b26", lastSeasonAt: seen });
    await recordSeenStations(db, { season: "a26", broadcasts: [b("BBC")] }, Date.parse("2026-10-20T00:00:00Z"));
    expect(table.get("bbc")).toMatchObject({ lastSeason: "b26", lastSeasonAt: seen });
  });
});

describe("resolveStationPage", () => {
  const schedule = { season: "b26", bundled: false, targetNames: { Eu: "Europe" }, broadcasts: [b("BBC"), b("WWV")] };

  // Value: protects=#129 a slug this season lists is a live page and reads no database; a catalog station's slug redirects to /signals; fails_when=every page view queries the database, or WWV gets a duplicate /stations page; why_new=#129 resolution; seam=readSeen injected; no_claim=none
  it("serves this season's stations without the database", async () => {
    const readSeen = vi.fn(async () => null);
    expect(await resolveStationPage("bbc", schedule, readSeen)).toMatchObject({ kind: "live", group: { name: "BBC" } });
    expect(await resolveStationPage("wwv", schedule, readSeen)).toEqual({ kind: "catalog", slug: "wwv" });
    expect(readSeen).not.toHaveBeenCalled();
  });

  // Value: protects=#129 a slug stationSlug could never make (capitals, a stray hyphen, dots, too long) is a 404 without a database read, while a hashed non-Latin slug still reaches the seen list; fails_when=scanners' junk URLs each cost a read, or the shape check turns away a real hashed slug; why_new=ship red team (reads per junk URL); seam=readSeen injected; no_claim=crawler volume
  it("404s a slug no station could have without the database", async () => {
    const { stationSlug } = await import("@/lib/station-pages");
    const readSeen = vi.fn(async () => null);
    for (const junk of ["BBC", "radio--x", "-x", "x-", "wp-login.php", "a".repeat(89)])
      expect(await resolveStationPage(junk, schedule, readSeen)).toEqual({ kind: "missing" });
    expect(readSeen).not.toHaveBeenCalled();
    const hashed = stationSlug("Радио России");
    await resolveStationPage(hashed, schedule, readSeen);
    await resolveStationPage(stationSlug("x".repeat(120) + " Тест"), schedule, readSeen);
    expect(readSeen).toHaveBeenCalledTimes(2);
  });

  // Value: protects=#129 acceptance: a station off the air this season, once seen, gets a page saying so rather than a 404; a slug never seen is missing (a 404); a database failure is logged and answers missing too (owner: 404, pages render on request so it lasts only while the database is down); fails_when=a seen station 404s, an unknown slug renders a page, or an outage throws a 500 or goes unlogged; why_new=#129 off-air pages; seam=readSeen injected; no_claim=none
  it("reads the seen list for slugs this season doesn't list", async () => {
    const seen = async (slug: string) => (slug === "radio-gone" ? { name: "Radio Gone", lastSeason: "a26" } : null);
    expect(await resolveStationPage("radio-gone", schedule, seen)).toEqual({
      kind: "offAir",
      name: "Radio Gone",
      lastSeason: "a26",
      season: "b26",
      bundled: false,
    });
    expect(await resolveStationPage("never-seen", schedule, seen)).toEqual({ kind: "missing" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const down = async () => {
        throw new Error("db down");
      };
      expect(await resolveStationPage("radio-gone", schedule, down)).toEqual({ kind: "missing" });
      expect(warn).toHaveBeenCalledWith("stations.seen: read failed, answering 404:", expect.any(Error));
    } finally {
      warn.mockRestore();
    }
  });

  // Value: protects=loadSeenStations gives up after its timeout rather than holding a page open on a stuck database; fails_when=a hung connection hangs the page; why_new=#129 off-air read; seam=fake timers; no_claim=Neon's own timeouts
  it("gives up on a stuck read", async () => {
    vi.useFakeTimers();
    try {
      const stuck = { seenStation: { findMany: () => new Promise(() => {}) } } as never;
      const read = loadSeenStations(stuck);
      const caught = read.catch((e: Error) => e.message);
      await vi.advanceTimersByTimeAsync(8_000);
      expect(await caught).toBe("stations.seen: read took over 8000 ms");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("seenSource", () => {
  const list = () => new Map([["radio-gone", { name: "Radio Gone", lastSeason: "a26" }]]);

  // Value: protects=#129 owner (ship review D2): unknown slugs are answered from one copy of the seen list loaded at most once an hour, so a bot requesting made-up slugs never reaches the database; the list is reloaded after the hour so newly recorded stations appear; fails_when=each lookup queries the database again, or the copy is never refreshed; why_new=Codex outside voice (DB read per made-up slug); seam=load and clock injected; no_claim=Postgres load
  it("answers from one load an hour", async () => {
    let clock = 0;
    const load = vi.fn(async () => list());
    const read = seenSource({ load, now: () => clock });
    expect(await read("radio-gone")).toEqual({ name: "Radio Gone", lastSeason: "a26" });
    for (let i = 0; i < 50; i++) expect(await read(`made-up-${i}`)).toBeNull();
    clock += 59 * 60_000;
    await read("radio-gone");
    expect(load).toHaveBeenCalledTimes(1);
    clock += 60_000;
    await read("radio-gone");
    expect(load).toHaveBeenCalledTimes(2);
  });

  // Value: protects=#129 a failed load fails the requests waiting on it (they 404) and is retried after a minute, not on every request, so an outage isn't hammered; then lookups recover; fails_when=a failure is cached for the full hour (off-air pages vanish for an hour), or every request during an outage queries the database; why_new=#129 ship review D2; seam=load and clock injected; no_claim=Postgres load
  it("retries a failed load after a minute", async () => {
    let clock = 0;
    let fail = true;
    const load = vi.fn(async () => {
      if (fail) throw new Error("db down");
      return list();
    });
    const read = seenSource({ load, now: () => clock });
    await expect(read("radio-gone")).rejects.toThrow("db down");
    await expect(read("radio-gone")).rejects.toThrow("db down");
    expect(load).toHaveBeenCalledTimes(1);
    fail = false;
    clock += 60_000;
    expect(await read("radio-gone")).toMatchObject({ name: "Radio Gone" });
    expect(load).toHaveBeenCalledTimes(2);
  });
});
