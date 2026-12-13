import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListedBroadcast } from "@/lib/eibi";
import type { createContext } from "@/server/trpc";

// The real module opens a Prisma client at import; every test injects its own db.
vi.mock("@/server/db", () => ({ db: {} }));

// The server's live schedule copy, as getSchedule.peek has it; null is "no live copy".
const cache = { listed: [] as ListedBroadcast[] | null };
vi.mock("./stations", async (actual) => ({
  ...(await actual<typeof import("./stations")>()),
  getSchedule: Object.assign(
    vi.fn(async () => {
      throw new Error("a count must never fetch the schedule");
    }),
    {
      peek: vi.fn(() => cache.listed && { season: "b26", bundled: false, broadcasts: cache.listed, listed: cache.listed }),
    },
  ),
}));
vi.mock("./signals", async (actual) => ({
  ...(await actual<typeof import("./signals")>()),
  getPriyomSchedule: Object.assign(
    vi.fn(async () => null),
    { peek: vi.fn(() => null) },
  ),
}));

const { appRouter } = await import("@/server/root");
const { getSchedule } = await import("./stations");
const { LISTEN_MAX_AGE_MS, LISTENS_PER_HOUR, resetListenLimitsForTests, popularSource, POPULAR_MIN_LISTENS, POPULAR_TOP, POPULAR_TTL_MS } =
  await import("./listens");

const NOW = Date.UTC(2026, 11, 6, 12, 0);

/** A daily broadcast all day. */
const on = (khz: number, station: string, country: string, site?: string): ListedBroadcast => ({
  khz,
  start: 0,
  end: 1440,
  days: "",
  station,
  lang: "E",
  target: "Eu",
  country,
  ...(site !== undefined && { site }),
});

type Context = Awaited<ReturnType<typeof createContext>>;
type Key = { day: string; txKind: string; txName: string; country: string; band: number };

/** An in-memory ListenTally that upserts the way Prisma would on the compound id. */
function setup(fail = false) {
  const rows = new Map<string, Key & { n: number }>();
  const listenTally = {
    upsert: vi.fn(
      async ({ where, create, update }: { where: { day_txKind_txName_country_band: Key }; create: Key & { n: number }; update: { n: { increment: number } } }) => {
        if (fail) throw new Error("database asleep and not waking");
        const id = JSON.stringify(where.day_txKind_txName_country_band);
        const row = rows.get(id);
        if (row) row.n += update.n.increment;
        else rows.set(id, { ...create });
        return rows.get(id);
      },
    ),
  };
  const caller = appRouter.createCaller({ db: { listenTally } } as unknown as Context);
  return { caller, listenTally, rows: () => [...rows.values()] };
}

const LISTENER = "0f8fad5b-d9cb-469f-a165-70867728950e";
const listen = (over: Record<string, unknown> = {}) => ({
  listenerId: LISTENER,
  freqKhz: 9_580,
  mode: "am" as const,
  slotMs: NOW - 30_000,
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  resetListenLimitsForTests();
  cache.listed = [on(9_580, "KBS World Radio", "KOR", "KOR-k"), on(9_996, "RWM Moscow", "RUS")];
});
afterEach(() => vi.useRealTimers());

describe("listens.count", () => {
  // Value: protects=a listen on a listed EiBi frequency adds 1 to that day's row for the station, and a second adds 1 more; fails_when=the row isn't created, isn't incremented, or lands on another day, band or country; why_new=new write path (#261); seam=listens.count with a fixture schedule and in-memory upsert; no_claim=that the station was on the air
  it("counts a listen under the listed station, its country, day and band", async () => {
    const { caller, rows } = setup();
    expect(await caller.listens.count(listen())).toEqual({ counted: true });
    await caller.listens.count(listen());
    expect(rows()).toEqual([{ day: "2026-12-06", txKind: "eibi", txName: "KBS World Radio", country: "KOR", band: 9, n: 2 }]);
  });

  // Value: protects=an unlisted frequency still counts toward its band, under "none"; fails_when=it's dropped or named; why_new=new write path; seam=listens.count; no_claim=what was really there
  it("counts an unlisted frequency under none and its band", async () => {
    const { caller, rows } = setup();
    await caller.listens.count(listen({ freqKhz: 15_400 }));
    expect(rows()).toEqual([{ day: "2026-12-06", txKind: "none", txName: "", country: "", band: 15, n: 1 }]);
  });

  // Value: protects=a catalog station counts under its slug, with the country its EiBi rows give; fails_when=the catalog row counts under EiBi's name or loses the country; why_new=new write path; seam=listens.count over the merged schedule (on-air.ts); no_claim=Priyom's numbers stations
  it("counts a catalog station under its slug", async () => {
    const { caller, rows } = setup();
    await caller.listens.count(listen({ freqKhz: 9_996, mode: "cw" }));
    expect(rows()).toEqual([{ day: "2026-12-06", txKind: "signal", txName: "rwm", country: "RUS", band: 9, n: 1 }]);
  });

  // Value: protects=the server, not the page, decides which station a count is for; fails_when=a page-supplied station name is stored; why_new=new write path; seam=listens.count with a fixture schedule; no_claim=that the station was on the air
  it("stores the schedule's station, never one the page made up", async () => {
    const { caller, rows } = setup();
    await caller.listens.count(listen({ station: "eibi:Radio Made Up@KOR-k" }));
    await caller.listens.count(listen({ freqKhz: 15_400, station: "eibi:KBS World Radio@KOR-k" }));
    await caller.listens.count(listen({ station: "not a key at all" }));
    expect(rows().map((r) => [r.txKind, r.txName, r.band, r.n])).toEqual([
      ["eibi", "KBS World Radio", 9, 2],
      ["none", "", 15, 1],
    ]);
  });

  // Value: protects=on a shared frequency the held station counts when the schedule lists it there, and an unchosen share counts under none; fails_when=a share is pinned on whichever row comes first, or a vouched hold is ignored; why_new=#264 held stations; seam=listens.count with stationVouched; no_claim=which one was heard
  it("counts the held station on a shared frequency, and none when nothing was chosen", async () => {
    cache.listed = [on(6_000, "BBC", "G", "CYP"), on(6_000, "Radio Romania Int.", "ROU", "ROU-t")];
    const { caller, rows } = setup();
    await caller.listens.count(listen({ freqKhz: 6_000 }));
    await caller.listens.count(listen({ freqKhz: 6_000, station: "eibi:BBC@CYP" }));
    expect(rows().map((r) => [r.txKind, r.txName, r.country])).toEqual([
      ["none", "", ""],
      ["eibi", "BBC", "G"],
    ]);
  });

  // Value: protects=a DRM listing, which no KiwiSDR decodes, is never what a listen counts for; fails_when="BBC DIGITAL" makes the frequency shared or gets counted; why_new=new write path; seam=listens.count; no_claim=none
  it("leaves DRM listings out", async () => {
    cache.listed = [on(6_000, "BBC", "G", "CYP"), on(6_000, "BBC DIGITAL", "G", "CYP")];
    const { caller, rows } = setup();
    await caller.listens.count(listen({ freqKhz: 6_000 }));
    expect(rows().map((r) => [r.txKind, r.txName])).toEqual([["eibi", "BBC"]]);
  });

  // Value: protects=with no live schedule copy the listen counts under none without waiting on a fetch; fails_when=count calls getSchedule() or names a station from nothing; why_new=Neon/EiBi outage path; seam=getSchedule.peek returning null; no_claim=the bundled copy
  it("counts under none, without fetching, when there's no live schedule", async () => {
    cache.listed = null;
    const { caller, rows } = setup();
    await caller.listens.count(listen());
    expect(getSchedule).not.toHaveBeenCalled();
    expect(rows().map((r) => [r.txKind, r.band])).toEqual([["none", 9]]);
  });

  // Value: protects=stale or future slotMs is refused; fails_when=a replayed request counts; why_new=new input; seam=listens.count with a fake clock; no_claim=cross-instance rate limits
  it("stores nothing for a listen start too old or in the future", async () => {
    const { caller, listenTally } = setup();
    expect(await caller.listens.count(listen({ slotMs: NOW - 20 * 60_000 }))).toEqual({ counted: false });
    expect(await caller.listens.count(listen({ slotMs: NOW - LISTEN_MAX_AGE_MS - 1 }))).toEqual({ counted: false });
    expect(await caller.listens.count(listen({ slotMs: NOW + 60_000 }))).toEqual({ counted: false });
    expect(listenTally.upsert).not.toHaveBeenCalled();
    expect(await caller.listens.count(listen({ slotMs: NOW - LISTEN_MAX_AGE_MS }))).toEqual({ counted: true });
  });

  // Value: protects=a frequency past the HF range is refused; fails_when=freqKhz 32,001 stores a row; why_new=new input; seam=listens.count input validation; no_claim=none
  it("refuses a frequency over 32,000 kHz", async () => {
    const { caller, listenTally } = setup();
    await expect(caller.listens.count(listen({ freqKhz: 32_001 }))).rejects.toThrow();
    expect(listenTally.upsert).not.toHaveBeenCalled();
  });

  // Value: protects=one listener id adds at most LISTENS_PER_HOUR counts per hour per instance; fails_when=a script stuffs the tally from one id, or the limit never frees; why_new=new abuse limit; seam=listens.count with a fake clock; no_claim=cross-instance limits or fresh ids per request
  it("limits each listener id to LISTENS_PER_HOUR an hour", async () => {
    const { caller, rows } = setup();
    for (let i = 0; i < LISTENS_PER_HOUR; i++) await caller.listens.count(listen());
    expect(await caller.listens.count(listen())).toEqual({ counted: false });
    expect(await caller.listens.count(listen({ listenerId: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" }))).toEqual({ counted: true });
    vi.setSystemTime(NOW + 60 * 60_000 + 1);
    expect(await caller.listens.count(listen({ slotMs: NOW + 60 * 60_000 - 30_000 }))).toEqual({ counted: true });
    expect(rows().reduce((n, r) => n + r.n, 0)).toBe(LISTENS_PER_HOUR + 2);
  });

  // Value: protects=a failing database never reaches the caller as an error; fails_when=count throws when the upsert does; why_new=new write path; seam=listens.count with a rejecting upsert; no_claim=the page's own handling (use-listen-count.test.ts)
  it("answers counted: false when the database fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { caller } = setup(true);
    expect(await caller.listens.count(listen())).toEqual({ counted: false });
  });
});

describe("ListenTally schema", () => {
  // Value: protects=tally rows hold nothing that identifies a listener; fails_when=ListenTally gains a listener, IP, receiver or timestamp column; why_new=privacy promise; seam=schema.prisma read in a test; no_claim=Vercel's own request logs
  it("has only day, station, country, band and count columns", () => {
    const schema = readFileSync(join(__dirname, "../../../prisma/schema.prisma"), "utf8");
    const model = /model ListenTally \{([\s\S]*?)\n\}/.exec(schema)?.[1];
    expect(model).toBeDefined();
    const fields = model!
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("//") && !l.startsWith("@@"))
      .map((l) => l.split(/\s+/)[0]);
    expect(fields).toEqual(["day", "txKind", "txName", "country", "band", "n"]);
    expect(model).not.toMatch(/DateTime|listener|host|port|ip\b|receiver/i);
  });
});

describe("popularSource", () => {
  type Row = { day: string; txKind: string; txName: string; country: string; band: number; n: number };
  type Where = { day: { gte: string }; txKind?: { in: string[] }; country?: { not: string } };
  type GroupBy = { by: ("txKind" | "txName" | "country")[]; where: Where; _sum: { n: true } };
  const TODAY = "2026-12-06";
  const tally = (txName: string, n: number, day = TODAY, country = "ROU", txKind = "eibi", band = 9): Row => ({
    day,
    txKind,
    txName,
    country,
    band,
    n,
  });

  /** A ListenTally answering groupBy the way Postgres would for the filters popular uses; `fail` rejects every read. */
  function fakeDb(rows: Row[], fail = false) {
    const groupBy = vi.fn(async ({ by, where }: GroupBy) => {
      if (fail) throw new Error("database asleep and not waking");
      const groups = new Map<string, { key: Partial<Row>; n: number }>();
      for (const r of rows) {
        if (r.day < where.day.gte) continue;
        if (where.txKind && !where.txKind.in.includes(r.txKind)) continue;
        if (where.country && r.country === where.country.not) continue;
        const id = by.map((k) => r[k]).join("\u0000");
        const g = groups.get(id) ?? { key: Object.fromEntries(by.map((k) => [k, r[k]])), n: 0 };
        g.n += r.n;
        groups.set(id, g);
      }
      return [...groups.values()].map((g) => ({ ...g.key, _sum: { n: g.n } }));
    });
    return { db: { listenTally: { groupBy } } as never, groupBy };
  }

  // Value: protects=popular rows are summed over the last 7 UTC days and ranked, a station's rows across bands and days added up; fails_when=an 8-day-old row counts or order is wrong; why_new=new query (#262); seam=popularSource with a faked groupBy; no_claim=that the counts reflect what was heard
  it("sums the last 7 UTC days and ranks by listens", async () => {
    const { db } = fakeDb([
      tally("Radio Romania Int", 30),
      tally("Radio Romania Int", 20, "2026-11-30", "ROU", "eibi", 7),
      tally("Radio Romania Int", 500, "2026-11-29"),
      tally("BBC", 40, TODAY, "G"),
      tally("wwv", 12, TODAY, "USA", "signal", 10),
      tally("", 900, TODAY, "", "none"),
    ]);
    const answer = await popularSource({ now: () => NOW })(db);
    expect(answer.stations).toEqual([
      { txKind: "eibi", txName: "Radio Romania Int", country: "ROU", n: 50 },
      { txKind: "eibi", txName: "BBC", country: "G", n: 40 },
      { txKind: "signal", txName: "wwv", country: "USA", n: 12 },
    ]);
    expect(answer.countries).toEqual([
      { country: "ROU", n: 50 },
      { country: "G", n: 40 },
      { country: "USA", n: 12 },
    ]);
  });

  // Value: protects=low-count rows are hidden, and the list stops at POPULAR_TOP; fails_when=a row under POPULAR_MIN_LISTENS is returned or the list runs long; why_new=new floor (#262); seam=popularSource; no_claim=coordinated stuffing
  it("hides rows under the floor and keeps the top only", async () => {
    const many = Array.from({ length: POPULAR_TOP + 5 }, (_, i) => tally(`Station ${i}`, POPULAR_MIN_LISTENS + i, TODAY, `C${i}`));
    const { db } = fakeDb([...many, tally("Lonely", POPULAR_MIN_LISTENS - 1, TODAY, "XYZ")]);
    const answer = await popularSource({ now: () => NOW })(db);
    expect(answer.stations).toHaveLength(POPULAR_TOP);
    expect(answer.stations[0]!.txName).toBe(`Station ${POPULAR_TOP + 4}`);
    expect(answer.stations.some((s) => s.txName === "Lonely")).toBe(false);
    expect(answer.countries.some((c) => c.country === "XYZ")).toBe(false);
    expect(answer.stations.every((s) => s.n >= POPULAR_MIN_LISTENS)).toBe(true);
  });

  // Value: protects=a station tallied under several countries (one unknown) shows the known one with the most listens; fails_when=a station is split into two rows or takes "" over a known country; why_new=new merge; seam=popularSource; no_claim=which country is right
  it("gives a station one row and its best-known country", async () => {
    const { db } = fakeDb([tally("BBC", 30, TODAY, ""), tally("BBC", 6, TODAY, "G"), tally("BBC", 2, TODAY, "CYP")]);
    const { stations } = await popularSource({ now: () => NOW })(db);
    expect(stations).toEqual([{ txKind: "eibi", txName: "BBC", country: "G", n: 38 }]);
  });

  // Value: protects=the database is read at most once per TTL, concurrent callers share one read; fails_when=each request reads; why_new=Neon sleep (#262); seam=popularSource with a fake clock and a counting db stub; no_claim=cross-instance caching
  it("reads at most once per TTL", async () => {
    let t = NOW;
    const { db, groupBy } = fakeDb([tally("BBC", 40, TODAY, "G")]);
    const get = popularSource({ now: () => t });
    await Promise.all([get(db), get(db), get(db)]);
    expect(groupBy).toHaveBeenCalledTimes(2); // one read: stations and countries
    t += POPULAR_TTL_MS - 1;
    await get(db);
    expect(groupBy).toHaveBeenCalledTimes(2);
    t += 1;
    await get(db);
    expect(groupBy).toHaveBeenCalledTimes(4);
  });

  // Value: protects=an empty or failing database shows an empty list, never an error, and a failure isn't retried on every request; fails_when=popular throws, or a failing database is read per request; why_new=new read (#262); seam=popularSource with a rejecting groupBy; no_claim=Prisma's own errors
  it("answers empty when the database fails, and backs off", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let t = NOW;
    const { db, groupBy } = fakeDb([], true);
    const get = popularSource({ now: () => t });
    expect(await get(db)).toMatchObject({ stations: [], countries: [] });
    expect(await get(db)).toMatchObject({ stations: [], countries: [] });
    expect(groupBy).toHaveBeenCalledTimes(2);
    t += POPULAR_TTL_MS;
    await get(db);
    expect(groupBy).toHaveBeenCalledTimes(4);
    expect(await popularSource({ now: () => NOW })(fakeDb([]).db)).toMatchObject({ stations: [], countries: [] });
  });

  // Value: protects=a failed read after a good one serves the good answer; fails_when=a blip blanks the list; why_new=new read (#262); seam=popularSource; no_claim=how stale is too stale
  it("serves the last good answer when a later read fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let t = NOW;
    let fail = false;
    const good = fakeDb([tally("BBC", 40, TODAY, "G")]);
    const db = {
      listenTally: {
        groupBy: async (a: never) => {
          if (fail) throw new Error("down");
          return good.groupBy(a);
        },
      },
    } as never;
    const get = popularSource({ now: () => t });
    await get(db);
    fail = true;
    t += POPULAR_TTL_MS;
    expect((await get(db)).stations).toHaveLength(1);
  });
});
