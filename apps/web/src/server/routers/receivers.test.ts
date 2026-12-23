import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

// The real module opens a Prisma client at import; this router never uses it.
vi.mock("@/server/db", () => ({ db: {} }));

const { receiverSource, SHARED_MAX_AGE_MS } = await import("./receivers");

const FIXTURE = readFileSync(new URL("../../lib/fixtures/kiwisdr_com.txt", import.meta.url), "utf8");
const MINUTE = 60_000;
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  let clock = 1_000_000;
  const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(FIXTURE));
  // Next's `after` needs a request scope; these tests have none.
  const defer = vi.fn((_task: Promise<unknown>) => {});
  const get = receiverSource({ fetchImpl: fetchImpl as unknown as typeof fetch, now: () => clock, defer });
  return {
    get,
    fetchImpl,
    defer,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("receiverSource", () => {
  it("fetches once and serves the cached list within 15 minutes", async () => {
    const { get, fetchImpl, advance } = setup();
    const first = await get();
    advance(14 * MINUTE);
    expect(await get()).toBe(first);
    expect(first.receivers).toHaveLength(4);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("refetches after 15 minutes", async () => {
    const { get, fetchImpl, advance } = setup();
    await get();
    advance(15 * MINUTE);
    await get();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("shares one request between concurrent callers", async () => {
    const { get, fetchImpl } = setup();
    const [a, b] = await Promise.all([get(), get()]);
    expect(a).toBe(b);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("refuses redirects", async () => {
    const { get, fetchImpl } = setup();
    await get();
    expect(fetchImpl.mock.calls[0]![1]).toMatchObject({ redirect: "error" });
  });

  it.each([
    ["the mirror is down", () => Promise.reject(new TypeError("fetch failed"))],
    ["the mirror returns an error page", async () => new Response("oops", { status: 503 })],
    ["the format changed", async () => new Response("<html>moved</html>")],
  ])("keeps the last good list when %s", async (_, failure) => {
    const { get, fetchImpl, advance } = setup();
    const good = await get();
    advance(16 * MINUTE);
    fetchImpl.mockImplementationOnce(failure);
    expect(await get()).toBe(good);
    await settled(); // the failed background refresh must not replace it
    expect(await get()).toBe(good);
  });

  it("waits a minute before asking a failing mirror again", async () => {
    const { get, fetchImpl, advance } = setup();
    await get();
    advance(16 * MINUTE);
    fetchImpl.mockRejectedValue(new TypeError("fetch failed"));
    await get();
    await settled(); // the refresh runs in the background; let its failure land
    advance(30_000);
    await get();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    advance(31_000);
    await get();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  // Value: protects=an expired list is served at once while the mirror is slow; fails_when=get() awaits the refresh again; why_new=earlier tests only used instant fetches; seam=none; no_claim=real network latency
  it("serves the expired list right away and refreshes in the background", async () => {
    const { get, fetchImpl, advance } = setup();
    const old = await get();
    advance(16 * MINUTE);
    let finish!: (r: Response) => void;
    fetchImpl.mockImplementationOnce(() => new Promise<Response>((resolve) => (finish = resolve)));
    expect(await get()).toBe(old);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    finish(new Response(FIXTURE));
    await vi.waitFor(async () => expect(await get()).not.toBe(old));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  // Value: protects=a background refresh outlives the response on Vercel; fails_when=the expired-list branch stops handing its refresh to defer, or hands over one that can reject; why_new=no test saw where the refresh promise went; seam=defer option (production passes Next's after); no_claim=Vercel's real suspend behavior
  it("hands the background refresh to defer, and only that", async () => {
    const { get, fetchImpl, defer, advance } = setup();
    await get(); // a cold load is awaited, not deferred
    advance(14 * MINUTE);
    await get();
    expect(defer).not.toHaveBeenCalled();

    advance(2 * MINUTE);
    fetchImpl.mockRejectedValueOnce(new TypeError("fetch failed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await get();
    expect(defer).toHaveBeenCalledTimes(1);
    // The deferred task logs its failure instead of rejecting.
    await expect(defer.mock.calls[0]![0]).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("receivers.list: refresh failed:", expect.any(TypeError));
    warn.mockRestore();
  });

  // Value: protects=a down mirror isn't hit on every page load during a cold start, yet "Try again" works soon; fails_when=the cold path ignores the retry window or uses the full minute; why_new=D5 shortened the cold window to 10 s; seam=none; no_claim=real network
  it("waits 10 seconds before asking a failing mirror again when nothing is cached", async () => {
    const { get, fetchImpl, advance } = setup();
    fetchImpl.mockRejectedValue(new TypeError("fetch failed"));
    await expect(get()).rejects.toThrow("fetch failed");
    advance(9_000);
    await expect(get()).rejects.toThrow("fetch failed");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    advance(2_000);
    fetchImpl.mockResolvedValueOnce(new Response(FIXTURE));
    await expect(get()).resolves.toMatchObject({ stale: false });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  // Value: protects=a long mirror outage keeps Browse and Pick best working on a list marked stale; fails_when=the old list is dropped (BAD_GATEWAY) or served without the flag; why_new=D7 reversed the 2-hour cutoff; seam=none; no_claim=real outage timing
  it("keeps serving a list more than two hours old, marked stale", async () => {
    const { get, fetchImpl, advance } = setup();
    const good = await get();
    expect(good.stale).toBe(false);
    fetchImpl.mockRejectedValue(new TypeError("fetch failed"));
    advance(119 * MINUTE);
    await expect(get()).resolves.toMatchObject({ stale: false });
    await settled();
    advance(2 * MINUTE);
    const old = await get();
    expect(old).toMatchObject({ stale: true, fetchedAt: good.fetchedAt });
    expect(old.receivers).toBe(good.receivers);

    await settled();
    advance(61_000);
    fetchImpl.mockResolvedValueOnce(new Response(FIXTURE));
    await get();
    await vi.waitFor(async () => expect((await get()).stale).toBe(false));
  });

  it("throws when the first fetch fails and there's nothing cached", async () => {
    const { get, fetchImpl } = setup();
    fetchImpl.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(get()).rejects.toThrow("fetch failed");
  });

  it("rejects a response far larger than the real list", async () => {
    const { get, fetchImpl } = setup();
    fetchImpl.mockResolvedValueOnce(new Response("x".repeat(5_000_001)));
    await expect(get()).rejects.toThrow(/larger than expected/);
  });
});

describe("receiverSource with a shared copy", () => {
  /** One store, as every instance sees the Runtime Cache; `instance` is a server with no list of its own. */
  function fleet() {
    let clock = 1_000_000;
    let stored: unknown = null;
    const shared = {
      load: vi.fn(async () => stored),
      save: vi.fn(async (list: unknown) => {
        stored = structuredClone(list);
      }),
    };
    const up = vi.fn(async () => new Response(FIXTURE));
    const down = vi.fn(async (): Promise<Response> => {
      throw new TypeError("fetch failed");
    });
    const instance = (fetchImpl: typeof up | typeof down) =>
      receiverSource({ fetchImpl: fetchImpl as unknown as typeof fetch, now: () => clock, defer: () => {}, shared });
    return {
      shared,
      up,
      down,
      instance,
      store: (value: unknown) => {
        stored = value;
      },
      advance: (ms: number) => {
        clock += ms;
      },
      now: () => clock,
    };
  }

  // Value: protects=an instance with no list of its own serves the last good copy another instance saved while the mirror is down, marked stale past two hours, and never waits on the mirror for it; fails_when=a cold instance throws (production's receivers.list TimeoutError and ECONNREFUSED on fresh instances, Nov–Dec 2026) though a copy was saved, or a good fetch isn't saved; why_new=whole-repo review 2026-12-22: each instance kept its list only in memory; seam=an in-memory object stands in for Vercel's Runtime Cache; no_claim=that the Runtime Cache keeps the entry (it can evict), or its behaviour across regions
  it("serves a fresh instance the copy another one saved while the mirror is down", async () => {
    const { shared, up, down, instance, advance } = fleet();
    const first = await instance(up)();
    await settled();
    expect(shared.save).toHaveBeenCalledTimes(1);

    advance(30 * MINUTE);
    const cold = instance(down);
    const list = await cold();
    expect(list.receivers).toEqual(first.receivers);
    expect(list.fetchedAt).toBe(first.fetchedAt);
    expect(list.stale).toBe(false);
    // Older than 15 minutes: one background try at the mirror, then the one-minute wait a warm instance keeps.
    await settled();
    await cold();
    expect(down).toHaveBeenCalledTimes(1);

    advance(2 * 60 * MINUTE);
    expect((await instance(down)()).stale).toBe(true);
  });

  // Value: protects=a fresh instance takes a shared copy under 15 minutes old without asking the volunteer-run mirror at all; fails_when=every new instance fetches the mirror though another just did; why_new=new shared copy; seam=as above; no_claim=how many instances Vercel starts
  it("doesn't ask the mirror when the shared copy is still fresh", async () => {
    const { up, instance, advance } = fleet();
    await instance(up)();
    await settled();
    advance(14 * MINUTE);
    expect((await instance(up)()).receivers).toHaveLength(4);
    expect(up).toHaveBeenCalledTimes(1);
  });

  // Value: protects=a shared copy that is missing, too old, from the future, malformed, slow or unreadable counts as none: the mirror is asked as before, and its failure is the failure reported; a failed save never fails a good load; fails_when=a bad or ancient entry is served as the list, a store error reaches the listener, or a hung read holds a cold load; why_new=new shared copy, whose contents outlive a deploy; seam=as above, fake timers for the slow read; no_claim=the Runtime Cache's own error shapes
  it.each([
    ["nothing saved", () => null],
    ["a copy past the age limit", (t: number) => ({ receivers: [{ host: "a", port: 1, name: "a" }], fetchedAt: t - SHARED_MAX_AGE_MS - 1 })],
    ["a copy from the future", (t: number) => ({ receivers: [{ host: "a", port: 1, name: "a" }], fetchedAt: t + 10 * MINUTE })],
    ["an empty list", (t: number) => ({ receivers: [], fetchedAt: t })],
    ["rows of another shape", (t: number) => ({ receivers: [{ url: "a" }], fetchedAt: t })],
    ["a stray string", () => "oops"],
  ])("ignores %s in the shared store", async (_, value) => {
    const { up, down, instance, store, now } = fleet();
    store(value(now()));
    await expect(instance(down)()).rejects.toThrow("fetch failed");
    store(value(now()));
    expect((await instance(up)()).receivers).toHaveLength(4);
  });

  // Value: protects=the shared store can only help: a read that rejects or hangs past its 2 s limit falls through to the mirror, and a save that rejects leaves the good load standing, each said once in the log; fails_when=a store error or a hung read fails or stalls receivers.list; why_new=new shared copy on a store that can be unavailable; seam=as above, fake timers for the hung read; no_claim=the Runtime Cache's real latency
  it("treats a store that fails or hangs as no copy, and survives a failed save", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { shared, up, down, instance } = fleet();
    shared.load.mockRejectedValueOnce(new Error("cache down"));
    shared.save.mockRejectedValueOnce(new Error("cache down"));
    expect((await instance(up)()).receivers).toHaveLength(4);
    await settled();
    expect(warn).toHaveBeenCalledWith("receivers.list: shared copy not read:", expect.any(Error));
    expect(warn).toHaveBeenCalledWith("receivers.list: shared copy not saved:", expect.any(Error));

    vi.useFakeTimers();
    shared.load.mockReturnValueOnce(new Promise(() => {}));
    const pending = instance(down)();
    const failed = expect(pending).rejects.toThrow("fetch failed");
    await vi.advanceTimersByTimeAsync(2_000);
    await failed;
    vi.useRealTimers();
    warn.mockRestore();
  });
});

describe("unbatched tRPC paths", () => {
  // Value: protects=the slow mirror call stays out of the batch; fails_when=receivers.list is renamed and the client's split silently stops matching; why_new=the path was an untyped string; seam=none; no_claim=network behaviour of httpLink
  it("all name real procedures", async () => {
    const { appRouter } = await import("@/server/root");
    const { UNBATCHED_PATHS } = await import("@/lib/unbatched");
    for (const path of UNBATCHED_PATHS) expect(Object.keys(appRouter._def.procedures)).toContain(path);
  });

  // Value: protects=#130 final review: the next-season hints, which can wait on HFCC and eibispace.de on a fresh server, go on their own request, so the listening page's quick batched queries (beacon status, last heard) aren't held up behind them; fails_when=nextSeason.hints rejoins the batch; why_new=Red Team found it batched twice; seam=none; no_claim=network behaviour of httpLink
  it("sends the next-season hints on their own", async () => {
    const { UNBATCHED_PATHS } = await import("@/lib/unbatched");
    expect(UNBATCHED_PATHS.has("nextSeason.hints")).toBe(true);
  });
});

describe("receivers.list", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("turns a failed first load into a clean BAD_GATEWAY", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { appRouter } = await import("@/server/root");
    const caller = appRouter.createCaller({ db: {} } as never);

    await expect(caller.receivers.list()).rejects.toMatchObject({
      code: "BAD_GATEWAY",
      message: "Couldn't load the public receiver list.",
    });
  });

  // Value: protects=the browser can time its poll from the server's own clock; fails_when=list stops reporting ageMs or measures it from another clock; why_new=red team + Claude adversarial (PR 1): clock skew; seam=fake system time; no_claim=network latency
  it("reports how old its copy is by its own clock", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // Past the failed load's 10-second cold retry above.
      vi.setSystemTime(Date.now() + 60_000);
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(FIXTURE)),
      );
      const { appRouter } = await import("@/server/root");
      const caller = appRouter.createCaller({ db: {} } as never);
      expect((await caller.receivers.list()).ageMs).toBe(0);
      vi.setSystemTime(Date.now() + 5 * MINUTE);
      expect((await caller.receivers.list()).ageMs).toBe(5 * MINUTE);
    } finally {
      vi.useRealTimers();
    }
  });
});
