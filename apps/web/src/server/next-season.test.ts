import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseEibi, seasonFor, seasonStartMs } from "@/lib/eibi";
import { sitesFromJson } from "@/lib/eibi-sites";
import snapshot from "./eibi-snapshot.json";
import { nextSeasonSource } from "./next-season";

// The real module opens a Prisma client at import (via the routers); the source never uses it.
vi.mock("@/server/db", () => ({ db: {} }));

const read = (name: string) => readFileSync(new URL(`../lib/fixtures/hfcc/${name}`, import.meta.url));

/** A zip of stored entries, as unzipFile reads them (no CRC check). */
function storedZip(files: Record<string, Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

// The B26 slice dressed as A27's file: named A27, its dates moved to the summer.
const a27Schedule = Buffer.from(
  read("B26all00.TXT")
    .toString("latin1")
    .replace("; B26 ALL", "; A27 ALL")
    .replace(/251026 2[78]0327/g, "290327 241027"),
  "latin1",
);
const zip = storedZip({
  "A27all00.TXT": a27Schedule,
  "site.txt": read("site.txt"),
  "broadcas.txt": read("broadcas.txt"),
  "language.txt": read("language.txt"),
});
const listed = parseEibi(read("eibi-b26-slice.csv").toString("utf8"), "b26");
// One table, as getSites hands out until it refreshes: the match is kept while neither side changes.
const sites = sitesFromJson(snapshot.sites);

const DAY = 86_400_000;
const SWITCH = seasonStartMs("a27");
const IN_WINDOW = SWITCH - 10 * DAY;

function setup({ responses = [] as (() => Response)[], season = "b26", bundled = false } = {}) {
  let t = IN_WINDOW;
  const tasks: Promise<unknown>[] = [];
  const fetchImpl = vi.fn(async () => (responses.shift() ?? (() => new Response(new Uint8Array(zip))))());
  const get = nextSeasonSource({
    fetchImpl: fetchImpl as unknown as typeof fetch,
    now: () => t,
    defer: (task) => tasks.push(task),
    schedule: async () => ({ season, listed, bundled }),
    sites: () => sites,
  });
  return {
    get,
    fetchImpl,
    settle: async () => {
      await Promise.all(tasks.splice(0));
    },
    at: (ms: number) => {
      t = ms;
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("nextSeasonSource (#130)", () => {
  // Value: protects=#130 owner: outside the four weeks before a season change nothing is fetched and nothing shown; fails_when=HFCC is asked year-round or a preview shows mid-season; why_new=#130; seam=fetch and clock injected; no_claim=none
  it("fetches nothing outside the window", async () => {
    const s = setup();
    s.at(Date.parse("2026-11-28T12:00:00Z"));
    expect(await s.get()).toBeNull();
    await s.settle();
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });

  // Value: protects=#130 owner: a server with no copy yet waits for a quick HFCC on its first request only, so its first visitor gets the plans while a request arriving meanwhile renders at once without them, with one fetch however many arrive, from the season's URL; fails_when=a cold server never shows plans to its first visitor, other requests wait too, or each request fetches again; why_new=#130 owner: wait up to 3 s, once per server; seam=fetch, clock and defer injected; no_claim=HFCC's real latency
  it("waits for a quick HFCC on a cold server's first request, fetching once", async () => {
    const s = setup();
    const [first, second] = await Promise.all([s.get(), s.get()]);
    expect(s.fetchImpl).toHaveBeenCalledTimes(1);
    expect(s.fetchImpl.mock.calls[0]).toEqual([
      "https://new.hfcc.org/data/a27/a27allx2.zip",
      expect.objectContaining({ redirect: "error", cache: "no-store" }),
    ]);
    expect(first?.planSeason).toBe("a27");
    expect(first?.switchMs).toBe(SWITCH);
    expect(first?.byStation.get("voice-of-america")?.entries.length).toBeGreaterThan(10);
    expect(second).toBeNull();
    expect(await s.get()).toBe(first);
  });

  // Value: protects=#130 owner ("never waits more than once per instance"): after a server's one cold wait, a down HFCC retried every ten minutes never makes another page wait; each request renders at once without plans while the retry runs; fails_when=every retry against a slow or down HFCC brings another stretch of 3-second station pages; why_new=#130 follow-up (the wait repeated per retry); seam=fetch, clock and defer injected, fake timers; no_claim=HFCC's real failure modes
  it("waits only once per server, not again on each retry", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const s = setup({ responses: [() => new Response("oops", { status: 500 })] });
      // The one cold wait: a failing HFCC answers at once, nothing held.
      expect(await s.get()).toBeNull();
      await s.settle();
      // Ten minutes on, the retry hangs; this request must not wait for it.
      s.at(IN_WINDOW + 10 * 60_000);
      s.fetchImpl.mockImplementationOnce(() => new Promise(() => {}));
      let settled = false;
      const retry = s.get().then((plans) => {
        settled = true;
        return plans;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(true);
      expect(await retry).toBeNull();
      expect(s.fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=#130 final review (Codex): a fresh server reads the EiBi schedule while it waits for HFCC, not after, so its first request waits for the slower of the two (EiBi's own fetch, as station pages already do) rather than both in turn; fails_when=the schedule read starts only after the HFCC wait, stacking up to 3 s on EiBi's up to 10 s; why_new=the reads ran one after the other; seam=fetch, clock, defer and schedule injected; no_claim=real latencies
  it("reads the schedule while it waits for HFCC", async () => {
    let release!: () => void;
    const tasks: Promise<unknown>[] = [];
    const schedule = vi.fn(async () => ({ season: "b26", listed }));
    const get = nextSeasonSource({
      fetchImpl: (() =>
        new Promise<Response>((resolve) => (release = () => resolve(new Response(new Uint8Array(zip)))))) as typeof fetch,
      now: () => IN_WINDOW,
      defer: (task) => tasks.push(task),
      schedule,
      sites: () => sites,
    });
    const first = get();
    await Promise.resolve();
    expect(schedule).toHaveBeenCalledTimes(1);
    release();
    await Promise.all(tasks);
    expect((await first)?.planSeason).toBe("a27");
  });

  // Value: protects=#130 owner: a slow HFCC costs a cold server's page at most 3 s: it then renders without plans while the fetch runs on in the background, and a later request has them; a server holding a copy never waits; fails_when=a station page hangs on a slow HFCC, or the slow fetch is dropped; why_new=#130 owner: wait up to 3 s cold; seam=fetch, clock and defer injected, fake timers; no_claim=Vercel keeping the background task alive (after())
  it("stops waiting for a slow HFCC after three seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let release!: () => void;
      const slow = () => new Response(new Uint8Array(zip));
      const s = setup();
      s.fetchImpl.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(slow()))));
      const first = s.get();
      await vi.advanceTimersByTimeAsync(2_999);
      let settled = false;
      void first.then(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await first).toBeNull();
      release();
      await s.settle();
      expect((await s.get())?.planSeason).toBe("a27");
      expect(s.fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=#130 a 404 for the season's zip inside the window asks again hourly (not every request), and warns with the address and where to check it, since HFCC publishes months before a change and a 404 this late most likely means the zip's name changed; fails_when=a wrong address looks like normal waiting (a quiet info line) for the only four weeks the preview exists, or HFCC is asked every request; why_new=#130 review: silent failure; seam=fetch and clock injected; no_claim=that HFCC keeps the a26/b26 naming for a27
  it("warns hourly while the season's zip isn't found", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const notFound = () => new Response("Not Found", { status: 404 });
    const s = setup({ responses: [notFound, notFound] });
    await s.get();
    await s.settle();
    s.at(IN_WINDOW + 59 * 60_000);
    expect(await s.get()).toBeNull();
    await s.settle();
    expect(s.fetchImpl).toHaveBeenCalledTimes(1);
    s.at(IN_WINDOW + 60 * 60_000);
    await s.get();
    await s.settle();
    expect(s.fetchImpl).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenCalledWith(
      "stations.nextSeason: no a27 zip at https://new.hfcc.org/data/a27/a27allx2.zip (404). HFCC opens a season's data months before it starts (A26's on 8 Dec 2025), so this close to the change the address is likely wrong: check the zip's name on https://new.hfcc.org/data/a27/index.phtml and hfccZipUrl in lib/hfcc.ts.",
    );
  });

  // Value: protects=#130 a failed daily refresh (an error, a broken file) keeps serving the last good plans and asks again in ten minutes; when the window closes at the change the plans go, and nothing more is fetched; fails_when=an HFCC outage blanks the preview, or a preview lingers into the season it previewed; why_new=#130; seam=fetch and clock injected; no_claim=none
  it("keeps the last good copy through a failure, and drops it at the change", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup({
      responses: [
        () => new Response(new Uint8Array(zip)),
        () => new Response("oops", { status: 500 }),
        () => new Response("not a zip"),
      ],
    });
    await s.get();
    await s.settle();
    const good = await s.get();
    expect(good).not.toBeNull();
    s.at(IN_WINDOW + DAY);
    expect(await s.get()).toBe(good);
    await s.settle();
    s.at(IN_WINDOW + DAY + 9 * 60_000);
    expect(await s.get()).toBe(good);
    await s.settle();
    expect(s.fetchImpl).toHaveBeenCalledTimes(2);
    s.at(IN_WINDOW + DAY + 10 * 60_000);
    expect(await s.get()).toBe(good);
    await s.settle();
    expect(s.fetchImpl).toHaveBeenCalledTimes(3);
    s.at(SWITCH);
    expect(await s.get()).toBeNull();
    await s.settle();
    expect(s.fetchImpl).toHaveBeenCalledTimes(3);
  });

  // Value: protects=#130 review: a season's 404 back-off doesn't carry into the next window, which asks HFCC at once; fails_when=autumn's preview starts up to an hour late because spring's last ask failed; why_new=#130 review finding; seam=fetch and clock injected; no_claim=none
  it("forgets a season's failure when the next window opens", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup({ responses: [() => new Response("Not Found", { status: 404 })] });
    s.at(SWITCH - 1);
    await s.get();
    await s.settle();
    s.at(seasonStartMs("b27") - 20 * DAY);
    await s.get();
    await s.settle();
    expect(s.fetchImpl.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      "https://new.hfcc.org/data/a27/a27allx2.zip",
      "https://new.hfcc.org/data/b27/b27allx2.zip",
    ]);
  });

  // Value: protects=#130 when the server's EiBi copy isn't this season's (a stale bundled copy), no plans are shown, since nothing could tie and every filing would read as unmatched; fails_when=a stale schedule makes every station look like it's dropping out; why_new=#130; seam=schedule injected; no_claim=none
  it("shows nothing against another season's schedule", async () => {
    const s = setup({ season: "a26" });
    await s.get();
    await s.settle();
    expect(await s.get()).toBeNull();
  });

  // Value: protects=#130 final review (Codex): no plans are shown against the EiBi copy bundled with the app (a fresh server's first request, or eibispace.de down), which can be weeks old, so stale slots never produce change tags; fails_when=an EiBi outage publishes changes measured against an old schedule; why_new=only the season was checked; seam=schedule injected; no_claim=how old the bundled copy is
  it("shows nothing against the bundled schedule", async () => {
    const s = setup({ bundled: true });
    await s.get();
    await s.settle();
    expect(await s.get()).toBeNull();
  });

  // Value: protects=#130 a server with no request between two windows never shows the earlier season's plans in the next window: spring's copy is dropped when autumn's window opens, and a failed autumn fetch leaves nothing shown; fails_when=the season check on the held copy goes, so A27's filings show as next season in B27's window; why_new=other tests always pass through the out-of-window reset; seam=fetch, clock, defer and schedule injected; no_claim=none
  it("never shows one season's plans in the next season's window", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let t = IN_WINDOW;
    const tasks: Promise<unknown>[] = [];
    // Every fetch answers with A27's zip: right for spring's window, refused for autumn's.
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array(zip)));
    const get = nextSeasonSource({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => t,
      defer: (task) => tasks.push(task),
      // The server's schedule is always the current season's, so matching would run.
      schedule: async () => ({ season: seasonFor(t), listed }),
      sites: () => sites,
    });
    await get();
    await Promise.all(tasks.splice(0));
    expect((await get())?.planSeason).toBe("a27");
    t = seasonStartMs("b27") - 20 * DAY;
    expect(await get()).toBeNull();
    await Promise.all(tasks.splice(0));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(await get()).toBeNull();
  });

  // Value: protects=#130 "never throws": when matching fails (the schedule read rejects), a station page or the index still renders, with no preview and a warning; fails_when=the catch goes and /stations and every station page error while HFCC's file is held; why_new=no test drives the matching error path; seam=fetch, clock, defer and schedule injected; no_claim=which real errors matching can raise
  it("shows no preview, without throwing, when matching fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tasks: Promise<unknown>[] = [];
    const get = nextSeasonSource({
      fetchImpl: (async () => new Response(new Uint8Array(zip))) as unknown as typeof fetch,
      now: () => IN_WINDOW,
      defer: (task) => tasks.push(task),
      schedule: async () => {
        throw new Error("schedule unavailable");
      },
      sites: () => sites,
    });
    await get();
    await Promise.all(tasks.splice(0));
    await expect(get()).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith("stations.nextSeason: matching failed, showing no preview:", expect.any(Error));
  });
});
