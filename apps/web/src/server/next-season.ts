import { after } from "next/server";
import { previewWindow, seasonFor } from "@/lib/eibi";
import type { SiteTable } from "@/lib/eibi-sites";
import { HFCC_PAGE, hfccZipUrl, parseHfcc, type HfccData } from "@/lib/hfcc";
import { matchNextSeason, type NextSeasonPlans } from "./next-season-match";
import { readCapped } from "./read-capped";
import { getSchedule, getSites, type ListedSchedule } from "./routers/stations";
import { unzipFile } from "./unzip";

// HFCC updates its public file as broadcasters upload; once a day is plenty.
const TTL_MS = 24 * 60 * 60_000;
// After a failed fetch, ask again in ten minutes.
const RETRY_AFTER_MS = 10 * 60_000;
// A 404: no zip at the address. Asked hourly, since the answer won't change soon.
const NOT_OPEN_RETRY_MS = 60 * 60_000;
const TIMEOUT_MS = 20_000;
// How long a request on a server with no copy yet waits for HFCC before rendering without it.
const COLD_WAIT_MS = 3_000;
// The real B26 zip is 165 KB, its schedule 0.5 MB, its language table 0.8 MB.
const MAX_ZIP_BYTES = 5_000_000;
const MAX_FILE_BYTES = 5_000_000;

/**
 * A 404 for the season's zip. Inside the preview window that isn't waiting:
 * HFCC publishes months earlier, so it's most likely a changed address, and
 * it's logged as a warning, not news (#130 review), while asking on hourly.
 */
class NotFound extends Error {}

type Held = { data: HfccData; fetchedAt: number };

type Options = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Keeps the background fetch running after the response is sent. */
  defer?: (task: Promise<unknown>) => void;
  schedule?: () => Promise<Pick<ListedSchedule, "season" | "listed"> & Partial<Pick<ListedSchedule, "bundled">>>;
  sites?: () => SiteTable;
};

/** One season's zip from HFCC, parsed. Throws NotFound on a 404, any other error otherwise. */
async function fetchHfcc(fetchImpl: typeof fetch, season: string): Promise<HfccData> {
  const res = await fetchImpl(hfccZipUrl(season), {
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "user-agent": "skywave (+https://github.com/thehashrocket/skywave)" },
    cache: "no-store",
  });
  if (res.status === 404)
    throw new NotFound(
      `no ${season} zip at ${hfccZipUrl(season)} (404). HFCC opens a season's data months before it starts ` +
        `(A26's on 8 Dec 2025), so this close to the change the address is likely wrong: check the zip's name ` +
        `on ${HFCC_PAGE}${season}/index.phtml and hfccZipUrl in lib/hfcc.ts.`,
    );
  if (!res.ok) throw new Error(`HFCC request failed: HTTP ${res.status}`);
  const zip = await readCapped(res, MAX_ZIP_BYTES, "The HFCC zip");
  const file = (suffix: string, encoding: BufferEncoding) => unzipFile(zip, suffix, MAX_FILE_BYTES).toString(encoding);
  return parseHfcc(
    {
      schedule: file("all00.txt", "latin1"),
      sites: file("site.txt", "latin1"),
      broadcasters: file("broadcas.txt", "latin1"),
      // The one table HFCC writes in UTF-8 (with a byte-order mark, which the parser drops).
      languages: file("language.txt", "utf8"),
    },
    season,
  );
}

/** Resolves when `task` settles or after `ms`, whichever is first; the timer never outlives it. */
async function settledWithin(task: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([task, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The next season's filed plans, tied to this season's stations (#130), only
 * in the four weeks before a season change (previewWindow) and only once
 * HFCC's file has been fetched. A request gets what this server already
 * holds. On a server with nothing yet, the first request waits for HFCC at
 * most COLD_WAIT_MS, once in the server's life (owner, #130: "never waits more
 * than once per instance"); every other request renders at once without the
 * preview while a fetch runs, so a slow or down HFCC, retried every ten
 * minutes, costs one page a few seconds per server, never a stream of slow
 * pages. Refreshed once a day in the background; after a failure the last
 * good copy stays. Outside the window it holds nothing and fetches nothing.
 * Never throws.
 */
export function nextSeasonSource({
  fetchImpl = (...args) => fetch(...args),
  now = () => Date.now(),
  defer = after,
  schedule = getSchedule,
  sites = getSites,
}: Options = {}) {
  let held: Held | null = null;
  let inflight: Promise<void> | null = null;
  let failure: { season: string; at: number; retryMs: number } | null = null;
  let memo: { held: Held; listed: ListedSchedule["listed"]; sites: SiteTable; plans: NextSeasonPlans } | null = null;
  /** Whether this server has spent its one cold wait on HFCC. */
  let coldWaitSpent = false;

  function startFetch(season: string) {
    inflight = fetchHfcc(fetchImpl, season)
      .then(
        (data) => {
          held = { data, fetchedAt: now() };
          failure = null;
        },
        (error: unknown) => {
          const notFound = error instanceof NotFound;
          failure = { season, at: now(), retryMs: notFound ? NOT_OPEN_RETRY_MS : RETRY_AFTER_MS };
          if (notFound) console.warn(`stations.nextSeason: ${error.message}`);
          else console.warn("stations.nextSeason: HFCC fetch failed, keeping what this server has:", error);
        },
      )
      .finally(() => {
        inflight = null;
      });
    try {
      defer(inflight);
    } catch {
      // Not in a request (a build or a script): the fetch is already running.
    }
  }

  return async function get(): Promise<NextSeasonPlans | null> {
    const t = now();
    const window = previewWindow(t);
    if (!window) {
      held = null;
      memo = null;
      failure = null;
      return null;
    }
    if (held && held.data.season !== window.season) held = null;
    const stale = !held || t - held.fetchedAt >= TTL_MS;
    // A failure is for the season it fetched: a new window asks at once.
    const backingOff = failure?.season === window.season && t - failure.at < failure.retryMs;
    if (stale && !backingOff && !inflight) startFetch(window.season);
    // The schedule is read alongside the HFCC wait, never after it: on a fresh server it waits
    // for eibispace.de too, and one after the other they'd add up (final review, Codex).
    const scheduled = schedule().then(
      (current) => ({ current }),
      (error: unknown) => ({ error }),
    );
    // A server with nothing yet gives HFCC a moment, once (owner, #130: up to COLD_WAIT_MS,
    // a normal fetch and parse take 1-2 s): only the first such request waits; requests
    // during that wait, and every retry after a failure, render at once without the
    // preview while the fetch runs. A server holding a copy never waits.
    if (!held && inflight && !coldWaitSpent) {
      coldWaitSpent = true;
      await settledWithin(inflight, COLD_WAIT_MS);
    }
    // This request's copy: another request may drop or replace `held` while this one waits.
    const copy = held as Held | null;
    if (!copy || copy.data.season !== window.season) return null;
    try {
      const read = await scheduled;
      if ("error" in read) throw read.error;
      const { current } = read;
      // Only against the live schedule: the copy bundled with the app (a fresh server's
      // first request, or eibispace.de down) can be weeks old, or another season's.
      if (current.bundled || current.season !== seasonFor(t)) return null;
      const table = sites();
      if (memo?.held !== copy || memo.listed !== current.listed || memo.sites !== table) {
        const plans = matchNextSeason({
          planSeason: window.season,
          switchMs: window.switchMs,
          listed: current.listed,
          hfcc: copy.data,
          eibiSites: table,
        });
        memo = { held: copy, listed: current.listed, sites: table, plans };
      }
      return memo.plans;
    } catch (error) {
      console.warn("stations.nextSeason: matching failed, showing no preview:", error);
      return null;
    }
  };
}

/** The one next-season source for this server: station pages, the index and the readout's hints read it. */
export const getNextSeason = nextSeasonSource();
