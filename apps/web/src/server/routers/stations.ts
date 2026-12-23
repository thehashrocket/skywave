import { after } from "next/server";
import { forPage, parseEibi, scheduleUrl, seasonFor, type Broadcast, type ListedBroadcast } from "@/lib/eibi";
import { unmappedNumbers } from "@/lib/on-air";
import { parseSites, placeName, SITES_URL, sitesFromJson, type SiteTable } from "@/lib/eibi-sites";
import { displayName, targetName, type TargetTable } from "@/lib/eibi-targets";
import { distanceKm } from "@/lib/great-circle";
import { SLACK_KM } from "@/lib/signal-rank";
import snapshot from "../eibi-snapshot.json";
import { readCapped } from "../read-capped";
import { publicProcedure, router } from "../trpc";

// EiBi updates its file every few days; once a day is plenty.
const TTL_MS = 24 * 60 * 60_000;
// After a failed fetch, serve what we have and ask again in ten minutes.
const RETRY_AFTER_MS = 10 * 60_000;
const TIMEOUT_MS = 10_000;
// The real file is about 0.5 MB.
const MAX_BYTES = 3_000_000;

export type Schedule = {
  season: string;
  broadcasts: Broadcast[];
  /** The copy bundled with this app, served because eibispace.de couldn't be reached. */
  bundled: boolean;
  /**
   * Names for the target codes the broadcasts use ("Eu" → "Europe"), from the
   * README's lists bundled in the snapshot (station search, re-check D5). A
   * code with no name is left out.
   */
  targetNames: Record<string, string>;
};

/**
 * The schedule as the server keeps it: `broadcasts` for the page (with each
 * row's country since #263, without its site key), and the same rows with
 * their site in `listed`, for reports.submit.
 * Both are made once per refresh (#72 eng review, D13).
 */
export type ListedSchedule = Schedule & { listed: ListedBroadcast[] };

type Cached = ListedSchedule & { fetchedAt: number };

/** Names for the target codes these broadcasts use, from the bundled README lists. */
function namesFor(broadcasts: readonly Broadcast[], targets: TargetTable | undefined): Record<string, string> {
  const names: Record<string, string> = {};
  if (!targets) return names;
  for (const { target } of broadcasts) {
    if (Object.hasOwn(names, target)) continue;
    const name = targetName(targets, target);
    if (name) names[target] = name;
  }
  return names;
}

function fromCsv(csv: string, season: string, targets: TargetTable | undefined) {
  const listed = parseEibi(csv, season);
  const broadcasts = listed.map(forPage);
  return { season, listed, broadcasts, targetNames: namesFor(broadcasts, targets) };
}

type Options = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Keeps a background refresh running after the response is sent. */
  defer?: (task: Promise<unknown>) => void;
  /** The fallback copy: the season it's for and the file's text. */
  bundled?: { season: string; csv: string };
  /** The target names bundled in the snapshot (README sections II and III). */
  targets?: TargetTable;
  /**
   * Runs once per live fetch, after the response (station pages' seen list,
   * #129). Never for the bundled copy, never awaited by a caller; a failure is
   * logged and the schedule served as usual.
   */
  onFresh?: (schedule: ListedSchedule, nowMs: number) => Promise<void>;
};

/**
 * One of EiBi's files as text, the same way for the schedule and the site
 * table: no redirects, the timeout, a size cap, and Latin-1 (both files are).
 */
async function fetchLatin1(fetchImpl: typeof fetch, url: string, what: string): Promise<string> {
  const res = await fetchImpl(url, {
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "user-agent": "skywave (+https://github.com/thehashrocket/skywave)" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`${what} request failed: HTTP ${res.status}`);
  return (await readCapped(res, MAX_BYTES, `The ${what}`)).toString("latin1");
}

/**
 * The season's EiBi schedule, fetched at most once a day and shared between
 * concurrent callers, like `receiverSource`. It never fails: until a fetch
 * succeeds, and whenever eibispace.de is down with nothing fetched yet, it
 * serves the copy bundled with the app. Only the first request on a fresh
 * server waits for eibispace.de; later ones get the cached copy while any
 * refresh runs in the background. A new season counts as expired.
 */
export function scheduleSource({
  fetchImpl = (...args) => fetch(...args),
  now = () => Date.now(),
  defer = after,
  bundled = snapshot,
  targets = snapshot.targets,
  onFresh,
}: Options = {}) {
  let cached: Cached | null = null;
  /** The live copy of the season before cached's, once the season has turned: peek's, for older picks. */
  let previous: Cached | null = null;
  /** Live fetches onFresh has been given, so each runs it once. */
  const noted = new WeakSet<Cached>();
  let fallback: Cached | null = null;
  let inflight: Promise<Cached> | null = null;
  let lastFailureAt: number | null = null;
  /** A fetch of the season before now's (loadPrevious), and when the last one failed. */
  let previousInflight: Promise<Cached> | null = null;
  let previousFailureAt: number | null = null;

  async function refresh(): Promise<Cached> {
    const season = seasonFor(now());
    const csv = await fetchLatin1(fetchImpl, scheduleUrl(season), "EiBi schedule");
    const schedule = fromCsv(csv, season, targets);
    // A numbers station EiBi lists under a name the catalog doesn't know: its season
    // grid would show as plain EiBi rows (#148). Said once per fetch, nothing changed.
    const unmapped = unmappedNumbers(schedule.listed);
    if (unmapped.length)
      console.warn(
        `stations.schedule: ${season} lists numbers stations no catalog station names (add them to an eibi field in signal-stations.ts): ${unmapped.join("; ")}`,
      );
    return { ...schedule, bundled: false, fetchedAt: now() };
  }

  function startRefresh(): Promise<Cached> {
    inflight ??= refresh()
      .then(
        (schedule) => {
          // Last season's copy stays for a pick made before the turn (owner, 2026-12-06 run 19).
          if (cached && cached.season !== schedule.season) previous = cached;
          cached = schedule;
          lastFailureAt = null;
          return schedule;
        },
        (error: unknown) => {
          lastFailureAt = now();
          throw error;
        },
      )
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  function bundledCopy(): Cached {
    fallback ??= { ...fromCsv(bundled.csv, bundled.season, targets), bundled: true, fetchedAt: -Infinity };
    return fallback;
  }

  const strip = ({ fetchedAt: _, ...schedule }: Cached): ListedSchedule => schedule;

  /** Hands a live fetch to onFresh once; the task never rejects. */
  function noteFresh(fresh: Cached): Promise<void> {
    if (!onFresh || noted.has(fresh)) return Promise.resolve();
    noted.add(fresh);
    return Promise.resolve()
      .then(() => onFresh(strip(fresh), now()))
      .catch((error: unknown) => console.warn("stations.seen: not recorded:", error));
  }

  /**
   * The live copy this server has for the season of `atMs` (now by default), never starting
   * a fetch: a report's pick-station check (owner, 2026-12-05 run 14), asked for the season
   * the pick was made in, which near a season's turn needn't be now's (owner, run 18). Null
   * on a server that hasn't fetched one yet, or holds another season's: the bundled copy can
   * be months old, so a station isn't vouched from it (owner, 2026-12-05 run 17). Once a
   * refresh has brought the next season, the last season's live copy still answers for a
   * time in it (owner, 2026-12-06 run 19). `fresh` asks for this season's copy only within
   * its refresh age (TTL_MS), as a pick station's check does (owner, run 19): one past it
   * waits for its refresh. A season that has ended doesn't change, so its copy has no age.
   */
  function peek(atMs: number = now(), fresh = false): ListedSchedule | null {
    const season = seasonFor(atMs);
    if (cached?.season === season)
      return !fresh || season !== seasonFor(now()) || now() - cached.fetchedAt < TTL_MS ? strip(cached) : null;
    return previous?.season === season ? strip(previous) : null;
  }

  /** The refresh under way, if any (it rejects if the fetch fails): a pick station's check may wait for it. */
  function refreshing(): Promise<unknown> | null {
    return inflight;
  }

  /**
   * On a server that started after a season's turn, the season before now's, fetched once
   * from EiBi for a pick made in it (owner, 2026-12-06 run 20): only when `atMs` is in that
   * season and at most `maxAgeMs` ago (a report's pick age limit), so no pick can ask for an
   * older one, and never while a fetch of it is under way or failed within RETRY_AFTER_MS.
   * Kept as `previous`, for peek; never given to onFresh (the station pages and change log
   * follow the current season). Null when there's nothing to fetch; rejects if the fetch fails.
   */
  function loadPrevious(atMs: number, maxAgeMs: number): Promise<unknown> | null {
    const t = now();
    const season = seasonFor(atMs);
    if (t - atMs > maxAgeMs || atMs > t || season === seasonFor(t) || season !== seasonFor(t - maxAgeMs)) return null;
    if (previous?.season === season || cached?.season === season) return null;
    if (previousInflight) return previousInflight;
    if (previousFailureAt !== null && t - previousFailureAt < RETRY_AFTER_MS) return null;
    previousInflight = fetchLatin1(fetchImpl, scheduleUrl(season), "EiBi schedule")
      .then(
        (csv) => {
          const copy: Cached = { ...fromCsv(csv, season, targets), bundled: false, fetchedAt: now() };
          if (previous?.season !== season && cached?.season !== season) previous = copy;
          previousFailureAt = null;
          return copy;
        },
        (error: unknown) => {
          previousFailureAt = now();
          throw error;
        },
      )
      .finally(() => {
        previousInflight = null;
      });
    return previousInflight;
  }

  async function get(): Promise<ListedSchedule> {
    const t = now();
    if (cached && t - cached.fetchedAt < TTL_MS && cached.season === seasonFor(t)) return strip(cached);
    const backingOff = lastFailureAt !== null && t - lastFailureAt < RETRY_AFTER_MS;
    if (cached) {
      if (!backingOff)
        defer(
          startRefresh()
            .then(noteFresh)
            .catch((error: unknown) => console.warn("stations.schedule: refresh failed:", error)),
        );
      return strip(cached);
    }
    // After a first failed load, later tries run behind the response: the bundled copy
    // is already in hand, so nobody waits out EiBi's timeout for it every RETRY_AFTER_MS.
    if (!backingOff && lastFailureAt !== null) {
      const task = startRefresh()
        .then(noteFresh)
        .catch((error: unknown) => console.warn("stations.schedule: refresh failed:", error));
      try {
        defer(task);
      } catch {
        // Not in a request (a build): the task is already running.
      }
      return strip(bundledCopy());
    }
    if (!backingOff) {
      try {
        const fresh = await startRefresh();
        if (onFresh) {
          const task = noteFresh(fresh);
          try {
            defer(task);
          } catch {
            // Not in a request (a build): the task is already running.
          }
        }
        return strip(fresh);
      } catch (error) {
        console.warn("stations.schedule: serving the bundled copy:", error);
      }
    }
    return strip(bundledCopy());
  }
  return Object.assign(get, { peek, refreshing, loadPrevious });
}

/**
 * The one cached schedule for this server: `stations.schedule` serves it,
 * `reports.submit` checks against it, and each live fetch's stations are
 * noted for the station pages (#129) and compared with the last copy for the
 * change log (#127). Each write is on its own: one failing doesn't skip the other.
 * Only production writes the change log (owner, #127 ship review): previews
 * share its database, and a branch that builds the copy differently would
 * write changes EiBi never made into the public log.
 */
export const getSchedule = scheduleSource({
  onFresh: async (schedule, nowMs) => {
    const [{ recordSeenStations }, { recordScheduleChanges }, { db }] = await Promise.all([
      import("../station-pages"),
      import("../eibi-changes"),
      import("../db"),
    ]);
    await Promise.all([
      recordSeenStations(db, schedule, nowMs).catch((error: unknown) => console.warn("stations.seen: not recorded:", error)),
      process.env.VERCEL_ENV === "production" &&
        recordScheduleChanges(db, schedule, nowMs).catch((error: unknown) =>
          console.warn("stations.changes: not recorded:", error),
        ),
    ]);
  },
});

/**
 * A transmitter site as the page gets it: one point, the centre of a group's
 * transmitters (`group`), with its place name ("Nauen") and its host
 * country's name ("Germany"), each left out when EiBi gives none (D31).
 */
export type PageSite = { lat: number; lon: number; group?: true; name?: string; country?: string };

/**
 * Shorter names for the map's caption and headings, where EiBi's are long or
 * inverted (owner, 2026-12-03): keyed by ITU code; every other country keeps
 * its README name as rows show it.
 */
export const SHORT_COUNTRY: Readonly<Record<string, string>> = {
  G: "United Kingdom",
  USA: "United States",
  KOR: "South Korea",
  KRE: "North Korea",
  HKG: "Hong Kong",
  MYA: "Myanmar",
  COD: "DR Congo",
  BES: "Caribbean Netherlands",
};

/**
 * The schedule as stations.schedule sends it: placed sites, and the names of
 * the broadcaster and transmitter countries its rows use ("G" → "United Kingdom", #263).
 */
export type PageSchedule = Schedule & { sites: Record<string, PageSite>; countryNames: Record<string, string> };

/** Names for the broadcaster and transmitter countries these rows use, as the page shows them; a code with no listed name is left out. */
function countryNamesFor(broadcasts: readonly Broadcast[], countries: Readonly<Record<string, string>>): Record<string, string> {
  const names: Record<string, string> = {};
  for (const { country, siteCountry } of broadcasts)
    for (const code of [country, siteCountry]) {
      if (code === undefined || Object.hasOwn(names, code)) continue;
      const name = countryName(countries, code);
      if (name) names[code] = name;
    }
  return names;
}

/** An ITU country code's name for the page ("D" → "Germany", "G" → "United Kingdom"); undefined when unlisted. */
function countryName(countries: Readonly<Record<string, string>>, code: string): string | undefined {
  if (!Object.hasOwn(countries, code)) return undefined;
  return Object.hasOwn(SHORT_COUNTRY, code) ? SHORT_COUNTRY[code] : displayName(countries[code]!);
}

/** An ITU country code's name from the bundled country list, as the page shows it; undefined when unlisted (#262). */
export const countryNameOf = (code: string) => countryName(snapshot.targets.countries, code);

/**
 * What the page gets: the schedule without the server-only listing (#72 eng
 * review, D7), with each broadcast's own country (ITU column) and its
 * transmitter's when that's another, and in `countryNames` a name for every
 * code the rows use and no others (#263 reversed #72's server-only country),
 * and with each broadcast's transmitter
 * site when the site table places it and its transmitters lie close together
 * (placeSite; its key on the row, the point once in `sites`), for the
 * better-receiver offer's path tests and the world map. A placed site carries
 * its place name and its host country's name, both names from `countries` (the
 * README's country list bundled in the snapshot), for the readout, the map's
 * caption and list headings (D31). The full listing and a site the table
 * doesn't place stay on the server. Worked out once per schedule and tables:
 * keyed on the broadcasts array, which each getSchedule() call shares (this
 * season's copy and last season's alike, both made by fromCsv), since the
 * object it returns is new every time.
 */
export function forPageSchedule(
  schedule: ListedSchedule,
  sites?: SiteTable,
  countries: Readonly<Record<string, string>> = snapshot.targets.countries,
): PageSchedule {
  const cached = placed.get(schedule.broadcasts);
  if (cached && cached.table === sites && cached.countries === countries) return cached.page;
  const { listed, ...rest } = schedule;
  const points: Record<string, PageSite> = {};
  const unplaced = new Set<string>();
  const broadcasts = rest.broadcasts.map((b, i) => {
    const key = listed[i]?.site;
    if (!sites || !key || unplaced.has(key)) return b;
    if (!Object.hasOwn(points, key)) {
      const site = sites.get(key);
      const point = placeSite(site?.coords ?? []);
      if (!site || !point) {
        unplaced.add(key);
        return b;
      }
      const country = countryName(countries, site.country);
      const name = placeName(site.name);
      points[key] = { ...point, ...(name && { name }), ...(country && { country }) };
    }
    return { ...b, site: key };
  });
  const page = { ...rest, broadcasts, sites: points, countryNames: countryNamesFor(rest.broadcasts, countries) };
  placed.set(schedule.broadcasts, { table: sites, countries, page });
  return page;
}
/**
 * A site's one point for the page: its transmitter, or a group's centre
 * (`group`, judged as an approximate position). A group whose farthest
 * transmitter is more than the approximate slack (SLACK_KM.approx) from that
 * centre isn't placed: the centre could be where no transmitter stands, so
 * its broadcasts rank by listed SNR as unplaced ones do (owner, 2026-12-03).
 */
function placeSite(coords: readonly (readonly [number, number])[]): PageSite | null {
  if (coords.length === 0) return null;
  const mean = (i: 0 | 1) => coords.reduce((s, c) => s + c[i], 0) / coords.length;
  const centre = { lat: mean(0), lon: mean(1) };
  if (coords.some(([lat, lon]) => distanceKm(centre, { lat, lon }) > SLACK_KM.approx)) return null;
  // About a kilometre: enough for distance and daylight, and short on the wire.
  const round = (n: number) => Math.round(n * 100) / 100;
  return { lat: round(centre.lat), lon: round(centre.lon), ...(coords.length > 1 && { group: true as const }) };
}
const placed = new WeakMap<
  Schedule["broadcasts"],
  { table: SiteTable | undefined; countries: Readonly<Record<string, string>>; page: PageSchedule }
>();

type SiteOptions = Pick<Options, "fetchImpl" | "now" | "defer"> & {
  /** The fallback table, the one bundled in eibi-snapshot.json. */
  bundled?: () => SiteTable;
};

/**
 * EiBi's transmitter-site table (lib/eibi-sites.ts), for reports.submit and
 * the page schedule's placed sites (forPageSchedule):
 * it answers at once from what it has, the bundled table until a fetch
 * succeeds, and refreshes README.TXT in the background at most once a day,
 * so no answer and no page load waits on eibispace.de (#72 eng review, D9).
 * A failed or broken fetch keeps the last good table and asks again in ten
 * minutes (D6, D11). A new table is checked against the largest one this
 * server has accepted, the bundled one included, so a run of slightly short
 * READMEs can't step the bar down one refresh at a time (#72 follow-up, D6).
 */
export function siteSource({
  fetchImpl = (...args) => fetch(...args),
  now = () => Date.now(),
  defer = after,
  bundled = () => sitesFromJson(snapshot.sites),
}: SiteOptions = {}) {
  let table: SiteTable | null = null;
  /** The largest table accepted so far: the bar a new one must clear. */
  let best: SiteTable | null = null;
  let fetchedAt = -Infinity;
  let lastFailureAt: number | null = null;
  let inflight: Promise<void> | null = null;

  async function refresh(): Promise<SiteTable> {
    return parseSites(await fetchLatin1(fetchImpl, SITES_URL, "EiBi README"), best ?? undefined);
  }

  /** The table this server has now, never starting a fetch: the page schedule's read (owner, 2026-12-03). */
  function peek(): SiteTable {
    table ??= bundled();
    best ??= table;
    return table;
  }

  function get(): SiteTable {
    peek();
    const t = now();
    const backingOff = lastFailureAt !== null && t - lastFailureAt < RETRY_AFTER_MS;
    if (!inflight && !backingOff && t - fetchedAt >= TTL_MS) {
      inflight = refresh()
        .then(
          (fresh) => {
            table = fresh;
            if (fresh.size > best!.size) best = fresh;
            fetchedAt = now();
            lastFailureAt = null;
          },
          (error: unknown) => {
            lastFailureAt = now();
            console.warn("stations.sites: refresh failed, keeping the last good table:", error);
          },
        )
        .finally(() => {
          inflight = null;
        });
      defer(inflight);
    }
    return table!;
  }
  return Object.assign(get, { peek });
}

/** The one site table for this server: `reports.submit` reads (and refreshes) it, the page schedule only peeks. */
export const getSites = siteSource();

/**
 * The site table for the page schedule, as this server has it: the bundled
 * one, or a fresher one an answer fetched. A page load never fetches EiBi's
 * README itself, so visits add no traffic to eibispace.de (owner, 2026-12-03).
 * Never fails the schedule, which is served without sites instead.
 */
function sitesOrNone(): SiteTable | undefined {
  try {
    return getSites.peek();
  } catch (error) {
    console.warn("stations.schedule: serving without sites:", error);
    return undefined;
  }
}

export const stationsRouter = router({
  schedule: publicProcedure.query(async () => forPageSchedule(await getSchedule(), sitesOrNone())),
});
