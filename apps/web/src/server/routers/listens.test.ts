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
const { LISTEN_MAX_AGE_MS, LISTENS_PER_HOUR, resetListenLimitsForTests } = await import("./listens");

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
