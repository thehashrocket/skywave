import { afterEach, describe, expect, it, vi } from "vitest";
import type { Broadcast } from "@/lib/eibi";
import { stationChangeLines } from "@/lib/eibi-changes";

// The real modules open a Prisma client at import and fetch EiBi; these tests pass their own.
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("@/server/routers/stations", () => ({ getSchedule: vi.fn() }));

const { byRefresh, changesFor, changesSource, changesWithin, loadChanges, loggedLoad, recordScheduleChanges } =
  await import("./eibi-changes");

const b = (station: string, over: Partial<Broadcast> = {}): Broadcast => ({
  khz: 9410,
  start: 360,
  end: 420,
  days: "",
  station,
  lang: "E",
  target: "Eu",
  ...over,
});

const HOUR = 60 * 60_000;
const T0 = Date.parse("2026-12-01T00:00:00Z");

type CopyRow = {
  id: string;
  season: string;
  hash: string;
  trackedSince: Date;
  fetchedAt: Date;
  copy: unknown;
  heldHash: string | null;
  heldSince: Date | null;
};
type ChangeRow = { id: number; at: Date; season: string; refreshHash: string; kind: string; slug?: string | null; name?: string | null; detail: unknown };

/** In-memory EibiCopy and EibiChange with the calls the recorder and loader make; a transaction rolls back on a throw. */
function fakeDb() {
  const state = { copy: null as CopyRow | null, changes: [] as ChangeRow[], nextId: 1 };
  const copyMatches = (where: { id: string; hash?: string; fetchedAt?: { lt: Date } }) =>
    state.copy &&
    state.copy.id === where.id &&
    (where.hash === undefined || state.copy.hash === where.hash) &&
    (where.fetchedAt === undefined || state.copy.fetchedAt < where.fetchedAt.lt);
  const pick = (row: CopyRow, select?: Record<string, boolean>) =>
    select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k as keyof CopyRow]])) : { ...row };
  const eibiCopy = {
    findUnique: vi.fn(async ({ select }: { where: { id: string }; select?: Record<string, boolean> }) =>
      state.copy ? pick(state.copy, select) : null,
    ),
    createMany: vi.fn(async ({ data }: { data: Omit<CopyRow, "heldHash" | "heldSince">[] }) => {
      if (state.copy) return { count: 0 };
      state.copy = { heldHash: null, heldSince: null, ...structuredClone(data[0]!) };
      return { count: 1 };
    }),
    updateMany: vi.fn(async ({ where, data }: { where: { id: string; hash?: string; fetchedAt?: { lt: Date } }; data: Partial<CopyRow> }) => {
      if (!copyMatches(where)) return { count: 0 };
      Object.assign(state.copy!, structuredClone(data));
      return { count: 1 };
    }),
  };
  const eibiChange = {
    createMany: vi.fn(async ({ data }: { data: Omit<ChangeRow, "id">[] }) => {
      for (const r of data) state.changes.push({ id: state.nextId++, ...structuredClone(r) });
      return { count: data.length };
    }),
    deleteMany: vi.fn(async ({ where }: { where: { at: { lt: Date } } }) => {
      const before = state.changes.length;
      state.changes = state.changes.filter((r) => r.at >= where.at.lt);
      return { count: before - state.changes.length };
    }),
    findMany: vi.fn(async ({ where }: { where: { at: { gte: Date } } }) =>
      state.changes
        .filter((r) => r.at >= where.at.gte)
        .sort((a, b) => b.at.getTime() - a.at.getTime() || a.id - b.id)
        .map((r) => ({ slug: null, name: null, ...r })),
    ),
  };
  const $transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
    const saved = structuredClone({ copy: state.copy, changes: state.changes });
    try {
      return await fn({ eibiCopy, eibiChange });
    } catch (error) {
      Object.assign(state, saved);
      throw error;
    }
  });
  return { db: { eibiCopy, eibiChange, $transaction } as never, state, eibiCopy, eibiChange };
}

const record = (db: never, broadcasts: Broadcast[], at: number, season = "b26") =>
  recordScheduleChanges(db, { season, broadcasts }, at);

afterEach(() => vi.restoreAllMocks());

describe("recordScheduleChanges (#127)", () => {
  // Value: protects=#127 the first live refresh anywhere only stores the copy (nothing to compare with), and the same file again costs one hash-only read and writes nothing; fails_when=the first refresh logs every station as new, or each cold server loads the ~400 KB copy; why_new=#127 storage design (hash first); seam=in-memory db; no_claim=Postgres's JSONB
  it("stores the first copy, then skips an unchanged file on the hash alone", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { db, state, eibiCopy } = fakeDb();
    await record(db, [b("BBC")], T0);
    expect(state.copy).toMatchObject({ season: "b26", trackedSince: new Date(T0) });
    expect(state.changes).toEqual([]);
    expect(info).toHaveBeenCalledWith("stations.changes: first copy recorded (b26, 1 stations)");
    eibiCopy.findUnique.mockClear();
    await record(db, [b("BBC")], T0 + 24 * HOUR);
    expect(eibiCopy.findUnique).toHaveBeenCalledTimes(1);
    expect(eibiCopy.findUnique.mock.calls[0]![0]).toMatchObject({ select: { hash: true, heldHash: true, heldSince: true } });
    expect(state.copy!.fetchedAt).toEqual(new Date(T0));
  });

  // Value: protects=#127 a changed file swaps the copy, stores one row per station tied by the refresh, and logs one line; fails_when=changes aren't stored, the copy doesn't advance (so they repeat every refresh), or the log line is missing; why_new=#127 change log; seam=in-memory db; no_claim=none
  it("records a changed file's stations and logs one line", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { db, state } = fakeDb();
    await record(db, [b("BBC"), b("Radio Y")], T0);
    await record(db, [b("BBC", { khz: 9420 }), b("Radio Y"), b("Radio Z")], T0 + 24 * HOUR);
    expect(state.changes.map((r) => [r.kind, r.slug])).toEqual([
      ["changed", "bbc"],
      ["new", "radio-z"],
    ]);
    expect(new Set(state.changes.map((r) => r.refreshHash))).toEqual(new Set([state.copy!.hash]));
    expect(state.changes[0]!.detail).toEqual({ kind: "changed", changes: [{ kind: "moved", fromKhz: 9410, toKhz: 9420, start: 360, end: "420" }] });
    expect(info).toHaveBeenLastCalledWith("stations.changes: 1 new, 0 dropped, 1 changed: BBC (1 moved); Radio Z new");
    // The next refresh of the same file adds nothing.
    await record(db, [b("BBC", { khz: 9420 }), b("Radio Y"), b("Radio Z")], T0 + 48 * HOUR);
    expect(state.changes).toHaveLength(2);
  });

  // Value: protects=#127 of two servers comparing the same old copy with the same new file, one records the change and the other writes nothing; a late write of an older fetch can't flip the copy back; fails_when=the swap isn't conditioned on the old hash and fetch time, so changes are stored twice or reversed; why_new=#127 race between instances; seam=in-memory db, the second server's view simulated by swapping first; no_claim=Postgres row locking
  it("records a change once when servers race, and never goes back to an older fetch", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { db, state, eibiCopy } = fakeDb();
    await record(db, [b("BBC")], T0);
    // Server 2 reads the old copy, then server 1 records the same new file before server 2 swaps.
    const realUpdate = eibiCopy.updateMany.getMockImplementation()!;
    let raced = false;
    eibiCopy.updateMany.mockImplementation(async (args) => {
      if (!raced) {
        raced = true;
        await record(db, [b("BBC", { khz: 9420 })], T0 + 2 * HOUR);
      }
      return realUpdate(args);
    });
    await record(db, [b("BBC", { khz: 9420 })], T0 + 3 * HOUR);
    expect(state.changes).toHaveLength(1);
    eibiCopy.updateMany.mockImplementation(realUpdate);
    // A server that fetched before the stored copy, with the old file, writes nothing.
    await record(db, [b("BBC")], T0 + HOUR);
    expect(state.changes).toHaveLength(1);
    expect(state.copy!.fetchedAt).toEqual(new Date(T0 + 2 * HOUR));
  });

  // Value: protects=#127 acceptance: a season switch is stored as one "season" row, not a row per station; fails_when=a new season writes thousands of rows; why_new=#127 issue: report as new season; seam=in-memory db; no_claim=none
  it("stores a season switch as one row", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { db, state } = fakeDb();
    await record(db, [b("BBC"), b("Radio Y")], T0, "a26");
    await record(db, [b("BBC", { khz: 6195 }), b("Radio Z")], T0 + 24 * HOUR, "b26");
    expect(state.changes).toHaveLength(1);
    expect(state.changes[0]).toMatchObject({ kind: "season", season: "b26" });
    expect(state.changes[0]!.slug).toBeUndefined();
    expect(state.copy!.season).toBe("b26");
  });

  // Value: protects=#127 owner: a same-season file dropping over 20% of stations is held, not recorded, and the copy kept; the same file still coming back 48 h after it was first refused is recorded, so a real drop can't freeze the log until next season; a different file restarts the wait; fails_when=a short file is logged as mass drops, or a real drop is refused forever; why_new=#127 owner: short-file guard with a 48 h way out; seam=in-memory db; no_claim=how often EiBi's file is broken
  it("holds a short file, and records it once it has stayed the same for 48 hours", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db, state } = fakeDb();
    const five = ["A", "B", "C", "D", "E"].map((s) => b(`Radio ${s}`));
    const short = five.slice(2);
    const otherShort = [...five.slice(2), b("Radio F")];
    await record(db, five, T0);
    const kept = state.copy!.hash;
    await record(db, short, T0 + HOUR);
    expect(state.copy!.hash).toBe(kept);
    expect(state.changes).toEqual([]);
    expect(state.copy!.heldSince).toEqual(new Date(T0 + HOUR));
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^stations\.changes: not recorded, looks like a short file/));
    // Another short file restarts the wait.
    await record(db, otherShort, T0 + 10 * HOUR);
    expect(state.copy!.heldSince).toEqual(new Date(T0 + 10 * HOUR));
    await record(db, otherShort, T0 + 57 * HOUR);
    expect(state.copy!.hash).toBe(kept);
    await record(db, otherShort, T0 + 58 * HOUR);
    expect(state.copy!.hash).not.toBe(kept);
    expect(state.copy).toMatchObject({ heldHash: null, heldSince: null });
    expect(state.changes.map((r) => [r.kind, r.slug])).toEqual([
      ["dropped", "radio-a"],
      ["dropped", "radio-b"],
      ["new", "radio-f"],
    ]);
  });

  // Value: protects=#127 owner: a short file must keep coming back to get through; once the good file returns the hold ends, so the same short file seen again 48 h after its first refusal is held afresh, not recorded; fails_when=a stale hold lets a stray old broken file (a stale cache) through as mass drops; why_new=#127 bug review: hold never cleared; seam=in-memory db; no_claim=none
  it("ends a hold when the good file comes back", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db, state } = fakeDb();
    const five = ["A", "B", "C", "D", "E"].map((s) => b(`Radio ${s}`));
    await record(db, five, T0);
    const kept = state.copy!.hash;
    await record(db, five.slice(2), T0 + HOUR);
    expect(state.copy!.heldSince).toEqual(new Date(T0 + HOUR));
    await record(db, five, T0 + 2 * HOUR);
    expect(state.copy).toMatchObject({ hash: kept, heldHash: null, heldSince: null });
    await record(db, five.slice(2), T0 + 50 * HOUR);
    expect(state.copy!.hash).toBe(kept);
    expect(state.copy!.heldSince).toEqual(new Date(T0 + 50 * HOUR));
    expect(state.changes).toEqual([]);
  });

  // Value: protects=#127 a pending hold ends when a different, normal file arrives: that file is compared with the last good copy, recorded, and the hold cleared; fails_when=a hold blocks a good file, or the swap leaves heldHash set so a later stray short file gets through early; why_new=state-machine review: untested cell held-short-file x other-normal-file; seam=in-memory db; no_claim=none
  it("records a normal edit that follows a held short file, and ends the hold", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db, state } = fakeDb();
    const five = ["A", "B", "C", "D", "E"].map((s) => b(`Radio ${s}`));
    await record(db, five, T0);
    await record(db, five.slice(2), T0 + HOUR);
    expect(state.copy!.heldHash).not.toBeNull();
    await record(db, [b("Radio A", { khz: 9420 }), ...five.slice(1)], T0 + 2 * HOUR);
    expect(state.copy).toMatchObject({ heldHash: null, heldSince: null, fetchedAt: new Date(T0 + 2 * HOUR) });
    expect(state.changes.map((r) => [r.kind, r.slug])).toEqual([["changed", "radio-a"]]);
  });

  // Value: protects=#127 owner: changes are kept 30 days, pruned in the same write that adds new ones; fails_when=the table grows without end or prunes fresh rows; why_new=#127 retention, first prune in the codebase; seam=in-memory db; no_claim=none
  it("prunes changes older than 30 days when it records", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { db, state } = fakeDb();
    await record(db, [b("BBC")], T0);
    await record(db, [b("BBC", { khz: 9420 })], T0 + HOUR);
    await record(db, [b("BBC", { khz: 9430 })], T0 + 29 * 24 * HOUR);
    expect(state.changes).toHaveLength(2);
    await record(db, [b("BBC", { khz: 9440 })], T0 + 31 * 24 * HOUR);
    expect(state.changes.map((r) => r.at)).toEqual([new Date(T0 + 29 * 24 * HOUR), new Date(T0 + 31 * 24 * HOUR)]);
  });

  // Value: protects=#127 a stored copy this version can't read is replaced, nothing compared, with a warning; fails_when=a bad copy throws on every refresh (the log stops for good) or diffs into nonsense; why_new=#127 versioned copy; seam=in-memory db; no_claim=none
  it("replaces a copy it can't read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { db, state } = fakeDb();
    await record(db, [b("BBC")], T0);
    state.copy!.copy = { v: 0 };
    await record(db, [b("BBC", { khz: 9420 })], T0 + HOUR);
    expect(state.changes).toEqual([]);
    expect(state.copy!.copy).toMatchObject({ v: 2 });
    expect(warn).toHaveBeenCalledWith("stations.changes: the stored copy couldn't be read; replaced it, nothing compared");
  });
});

describe("loadChanges (#127)", () => {
  // Value: protects=#127 the pages read the last 30 days newest first, grouped by refresh, a station's own changes by slug, and when tracking began; fails_when=a page shows another station's change, old changes, or refreshes out of order; why_new=#127 page read; seam=in-memory db; no_claim=none
  it("reads the log by refresh and by station", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { db } = fakeDb();
    await record(db, [b("BBC"), b("Radio Y")], T0);
    await record(db, [b("BBC", { khz: 9420 }), b("Radio Y")], T0 + HOUR);
    await record(db, [b("BBC", { khz: 9420 }), b("Radio Y", { lang: "F" }), b("Radio Z")], T0 + 2 * HOUR);
    const set = await loadChanges(db, T0 + 3 * HOUR);
    expect(set.trackedSince).toBe(T0);
    expect(byRefresh(set).map((r) => [r.at, r.entries.map((e) => (e.kind === "season" ? "season" : e.slug))])).toEqual([
      [T0 + 2 * HOUR, ["radio-y", "radio-z"]],
      [T0 + HOUR, ["bbc"]],
    ]);
    expect(changesFor(set, "bbc").map((e) => e.kind)).toEqual(["changed"]);
    expect(changesFor(set, "radio-q")).toEqual([]);
  });

  // Value: protects=#127 a stored season row reads back as a season entry with its counts; a row of a kind this version doesn't know (a later deploy's, on the shared database) or without a slug is skipped; with no copy yet trackedSince is null; fails_when=a season row loses its switch (the page throws) or an unknown kind reaches the pages; why_new=the other read test has no season, unknown or slugless row; seam=in-memory db; no_claim=Prisma's JSON types
  it("reads a season row, and skips rows it doesn't know", async () => {
    const { db, state } = fakeDb();
    const season = { from: "a26", to: "b26", stationsBefore: 2, stationsAfter: 3, stationsNew: 1, stationsDropped: 0 };
    const row = { at: new Date(T0), season: "b26", refreshHash: "h1" };
    state.changes = [
      { id: 1, ...row, kind: "season", slug: null, name: null, detail: season },
      { id: 2, ...row, kind: "closed", slug: "bbc", name: "BBC", detail: { kind: "closed" } },
      { id: 3, ...row, kind: "changed", slug: null, name: null, detail: { kind: "changed", changes: [] } },
      { id: 4, ...row, kind: "new", slug: "radio-y", name: "Radio Y", detail: { kind: "new", slots: 1, freqs: [6000] } },
    ];
    const set = await loadChanges(db, T0 + HOUR);
    expect(set).toEqual({
      trackedSince: null,
      entries: [
        { at: T0, refreshHash: "h1", season: "b26", kind: "season", switch: season },
        { at: T0, refreshHash: "h1", season: "b26", kind: "new", slug: "radio-y", name: "Radio Y", slots: 1, freqs: [6000] },
      ],
    });
    expect(changesFor(set, "bbc")).toEqual([]);
  });

  // Value: protects=#127 ship review: a row of a known kind whose detail this build can't show (another build's field, a missing count) is skipped on load, so rendering never throws and a station page with Listen never 500s over the log; fails_when=detail is cast without checking and a bad row reaches slotChangeText or seasonSwitchText; why_new=#127 adversarial finding (shared database, previews and rollbacks); seam=in-memory db; no_claim=every shape a future build could write
  it("skips a known kind whose detail it can't show", async () => {
    const { db, state } = fakeDb();
    const row = { at: new Date(T0), season: "b26", refreshHash: "h1" };
    const moved = { kind: "moved", fromKhz: 9410, toKhz: 9420, start: 360, end: "420" };
    state.changes = [
      { id: 1, ...row, kind: "season", slug: null, name: null, detail: { from: "a26", to: "b26" } },
      { id: 2, ...row, kind: "new", slug: "radio-y", name: "Radio Y", detail: { kind: "new", slots: 1 } },
      {
        id: 3,
        ...row,
        kind: "changed",
        slug: "radio-z",
        name: "Radio Z",
        detail: { kind: "changed", changes: [{ kind: "edited", khz: 9410, start: 360, fields: [{ field: "power", from: "1", to: "2" }] }] },
      },
      { id: 4, ...row, kind: "dropped", slug: "radio-q", name: "Radio Q", detail: { kind: "changed", changes: [moved] } },
      { id: 5, ...row, kind: "changed", slug: "bbc", name: "BBC", detail: { kind: "changed", changes: [moved] } },
    ];
    const set = await loadChanges(db, T0 + HOUR);
    expect(set.entries.map((e) => (e.kind === "season" ? "season" : e.slug))).toEqual(["bbc"]);
    expect(stationChangeLines(changesFor(set, "bbc")[0]!)).toEqual(["Moved from 9410 to 9420 kHz, 0600–0700 UTC"]);
  });

  // Value: protects=#127 ship review: a failed load warns once, however many page requests it fails for, so a crawler during a database outage doesn't flood the log; fails_when=the warning moves back to the per-request catch; why_new=#127 red-team finding; seam=load stubbed, clock injected; no_claim=none
  it("warns once per failed load, not once per request", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const read = changesSource({ load: loggedLoad(async () => Promise.reject(new Error("db down"))), now: () => 0 });
    for (let i = 0; i < 5; i++) await read().catch(() => null);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  // Value: protects=#127 ship review: a station page hands its change-log read to after(), so a server suspended right after the response doesn't leave a half-done read in the hourly cache; fails_when=the read is no longer registered; why_new=#127 red-team finding; seam=keepAlive injected; no_claim=Vercel's suspension behaviour
  it("keeps the station page's read alive past the response", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const kept: Promise<unknown>[] = [];
    await changesWithin(10, (task) => kept.push(task));
    expect(kept).toHaveLength(1);
    // Outside a request after() throws: the page still gets an answer.
    const outside = changesWithin(10, () => {
      throw new Error("after() outside a request");
    });
    await expect(outside).resolves.toBeNull();
  });

  // Value: protects=#127 the log is loaded at most once an hour per server, and a failed load is retried after a minute, not on every request; fails_when=every station page hit reads the database, or one failure hides the log for an hour; why_new=#127 read cache like seenSource; seam=load stubbed, clock injected; no_claim=none
  it("holds the log an hour, and retries a failed load after a minute", async () => {
    let t = 0;
    const load = vi.fn(async () => ({ trackedSince: null, entries: [] }));
    const read = changesSource({ load, now: () => t });
    await read();
    t = HOUR - 1;
    await read();
    expect(load).toHaveBeenCalledTimes(1);
    t = HOUR;
    await read();
    expect(load).toHaveBeenCalledTimes(2);
    load.mockRejectedValueOnce(new Error("db down"));
    t = 2 * HOUR;
    await expect(read()).rejects.toThrow("db down");
    t = 2 * HOUR + 59_000;
    await expect(read()).rejects.toThrow("db down");
    t = 2 * HOUR + 60_000;
    await expect(read()).resolves.toEqual({ trackedSince: null, entries: [] });
  });
});
