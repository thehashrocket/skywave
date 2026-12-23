import { TRPCError } from "@trpc/server";
import { getCache } from "@vercel/functions";
import { after } from "next/server";
import { isBlocked, parseBlocked } from "@/lib/blocklist";
import { KIWI_LIST_URL, LIST_MAX_AGE_MS, LIST_RETRY_MS, parseKiwiList, type Receiver } from "@/lib/kiwi-list";
import { readCapped } from "../read-capped";
import { publicProcedure, router } from "../trpc";

const TTL_MS = LIST_MAX_AGE_MS;
// Past this the list is still served (Pick best skips receivers that have
// gone), but marked stale so the picker can say how old it is.
const STALE_AFTER_MS = 2 * 60 * 60_000;
// After a failed refresh, keep serving what we have for a minute before
// asking the mirror again, so a down mirror isn't hit on every page load.
const RETRY_AFTER_MS = LIST_RETRY_MS;
// With nothing to serve, retry sooner, so "Try again" isn't a dead button.
const COLD_RETRY_AFTER_MS = 10_000;
const TIMEOUT_MS = 10_000;
// The real file is about 0.9 MB.
const MAX_BYTES = 5_000_000;
// The copy every instance shares (SharedCopy) is used up to this age: an older
// list names too many receivers that have gone, so it counts as none.
export const SHARED_MAX_AGE_MS = 24 * 60 * 60_000;
// A shared read slower than this counts as a miss, so it never adds much to a cold load.
const SHARED_READ_TIMEOUT_MS = 2_000;

type ReceiverList = {
  receivers: Receiver[];
  fetchedAt: number;
  /** The mirror hasn't answered for a while; this copy is more than two hours old. */
  stale: boolean;
};

/**
 * Where the last good list is kept for other server instances: each instance's
 * own copy dies with it, so a fresh one had nothing to serve while the mirror
 * was down or slow (production logged these as receivers.list errors, Nov–Dec
 * 2026). `load` answers null for none; either may reject.
 */
export type SharedCopy = {
  load: () => Promise<unknown>;
  save: (list: { receivers: Receiver[]; fetchedAt: number }) => Promise<void>;
};

type Options = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Keeps a background refresh running after the response is sent. */
  defer?: (task: Promise<unknown>) => void;
  /** The copy shared between instances; without one, each instance stands alone. */
  shared?: SharedCopy;
};

/** A shared copy as saved, or null for anything else: the store is ours, but its contents outlive a deploy. */
function readShared(value: unknown, t: number): { receivers: Receiver[]; fetchedAt: number } | null {
  if (typeof value !== "object" || value === null) return null;
  const { receivers, fetchedAt } = value as { receivers?: unknown; fetchedAt?: unknown };
  if (typeof fetchedAt !== "number" || !Number.isFinite(fetchedAt)) return null;
  // A time ahead of this server's clock (beyond skew) would never expire.
  if (fetchedAt > t + 60_000 || t - fetchedAt > SHARED_MAX_AGE_MS) return null;
  if (!Array.isArray(receivers) || receivers.length === 0) return null;
  const ok = receivers.every(
    (r: unknown) =>
      typeof r === "object" &&
      r !== null &&
      typeof (r as Receiver).host === "string" &&
      typeof (r as Receiver).port === "number" &&
      typeof (r as Receiver).name === "string",
  );
  return ok ? { receivers: receivers as Receiver[], fetchedAt } : null;
}

/**
 * Fetches the public receiver list at most once per TTL and shares one
 * request between concurrent callers. Once a list is cached, callers never
 * wait on the mirror: an expired list is served while a refresh runs in the
 * background, and kept if that refresh fails.
 *
 * The background refresh goes to `defer` (Next's `after` by default): on
 * Vercel an instance can be paused once the response is sent, which would
 * stall a refresh nobody is waiting on. `after` only works inside a request.
 *
 * With `shared`, every good fetch is also saved there, and an instance with no
 * list of its own reads that copy before asking the mirror: one under 15
 * minutes old is served with no fetch at all, an older one (up to
 * SHARED_MAX_AGE_MS) is served while a refresh runs in the background, so a
 * fresh instance no longer waits on, or fails with, a mirror that is down.
 */
export function receiverSource({
  fetchImpl = (...args) => fetch(...args),
  now = () => Date.now(),
  defer = after,
  shared,
}: Options = {}) {
  let cached: ReceiverList | null = null;
  let inflight: Promise<ReceiverList> | null = null;
  let lastFailure: { at: number; error: unknown } | null = null;
  let adopting: Promise<void> | null = null;
  let sharedMissAt: number | null = null;

  /** Saves a good fetch for other instances; a failed save only costs them the copy. */
  function saveShared(list: ReceiverList) {
    if (!shared) return;
    let task: Promise<void>;
    try {
      task = shared
        .save({ receivers: list.receivers, fetchedAt: list.fetchedAt })
        .catch((error: unknown) => console.warn("receivers.list: shared copy not saved:", error));
    } catch (error) {
      console.warn("receivers.list: shared copy not saved:", error);
      return;
    }
    try {
      defer(task);
    } catch {
      // Not in a request: the task is already running.
    }
  }

  /** With no list of its own, takes the shared copy if there is a usable one; one read between concurrent callers. */
  function adoptShared(): Promise<void> {
    if (!shared || cached) return Promise.resolve();
    // After a miss, don't ask again on every request while the mirror is down too.
    if (sharedMissAt !== null && now() - sharedMissAt < COLD_RETRY_AFTER_MS) return Promise.resolve();
    adopting ??= (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const slow = new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), SHARED_READ_TIMEOUT_MS);
        });
        const copy = readShared(await Promise.race([shared.load(), slow]), now());
        // A fetch that finished meanwhile is newer: keep it.
        if (copy && !cached) cached = { ...copy, stale: false };
        if (!copy) sharedMissAt = now();
      } catch (error) {
        sharedMissAt = now();
        console.warn("receivers.list: shared copy not read:", error);
      } finally {
        clearTimeout(timer);
        adopting = null;
      }
    })();
    return adopting;
  }

  async function refresh(): Promise<ReceiverList> {
    const res = await fetchImpl(KIWI_LIST_URL, {
      // A redirect from a plain-http mirror could point this server at an
      // internal address; treat it as a failed refresh instead.
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": "skywave (+https://github.com/thehashrocket/skywave)" },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Receiver list request failed: HTTP ${res.status}`);
    return {
      receivers: parseKiwiList((await readCapped(res, MAX_BYTES, "Receiver list")).toString("utf8")),
      fetchedAt: now(),
      stale: false,
    };
  }

  function startRefresh(): Promise<ReceiverList> {
    inflight ??= refresh()
      .then(
        (list) => {
          cached = list;
          lastFailure = null;
          saveShared(list);
          return list;
        },
        (error: unknown) => {
          lastFailure = { at: now(), error };
          throw error;
        },
      )
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  return async function get(): Promise<ReceiverList> {
    if (!cached) await adoptShared();
    if (cached && now() - cached.fetchedAt < TTL_MS) return cached;
    const retryAfter = cached ? RETRY_AFTER_MS : COLD_RETRY_AFTER_MS;
    const backingOff = lastFailure !== null && now() - lastFailure.at < retryAfter;
    if (cached) {
      // Nobody awaits a background refresh, so say here when one fails;
      // otherwise a dying mirror stays silent until the cached list expires.
      if (!backingOff)
        defer(startRefresh().catch((error: unknown) => console.warn("receivers.list: refresh failed:", error)));
      return now() - cached.fetchedAt >= STALE_AFTER_MS ? { ...cached, stale: true } : cached;
    }
    if (backingOff) throw lastFailure!.error;
    return startRefresh();
  };
}

/** The shared copy's key in Vercel's Runtime Cache; bump the suffix if the saved shape changes. */
const SHARED_KEY = "receivers:last-good:v1";

/**
 * The last good list in Vercel's Runtime Cache: one store per region and
 * environment (the function runs in one region), shared by every instance and
 * kept across deploys. No table and no migration; it can evict the entry when
 * full, which only puts a fresh instance back to asking the mirror. Outside
 * Vercel, getCache is an in-process map, so nothing is shared and nothing breaks.
 */
export const runtimeCacheCopy: SharedCopy = {
  load: () => getCache().get(SHARED_KEY),
  save: (list) =>
    getCache().set(SHARED_KEY, list, { ttl: SHARED_MAX_AGE_MS / 1000, name: "receivers-last-good" }),
};

/** The one cached list for this server: `receivers.list` serves it, and `reports.submit` checks against it. */
export const getReceivers = receiverSource({ shared: runtimeCacheCopy });

/** The list as the page gets it: receivers whose owners opted out (lib/blocklist) left out. */
export function servedReceivers(receivers: Receiver[]): Receiver[] {
  const blocked = parseBlocked(process.env.BLOCKED_RECEIVERS);
  return blocked.length ? receivers.filter((r) => !isBlocked(blocked, r.host, r.port)) : receivers;
}

export const receiversRouter = router({
  list: publicProcedure.query(async () => {
    try {
      const list = await getReceivers();
      const receivers = servedReceivers(list.receivers);
      // The copy's age by this server's clock, so the browser can time its next
      // poll without comparing two clocks.
      return { ...list, receivers, ageMs: Math.max(0, Date.now() - list.fetchedAt) };
    } catch (cause) {
      console.error("receivers.list:", cause);
      throw new TRPCError({ code: "BAD_GATEWAY", message: "Couldn't load the public receiver list.", cause });
    }
  }),
});
