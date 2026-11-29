import { cache } from "react";
import { couldBeStationSlug, groupStations, type StationGroup } from "@/lib/station-pages";
import type { db as Db } from "./db";
import { getSchedule, type ListedSchedule } from "./routers/stations";
import { withTimeout } from "./with-timeout";

/** How long a page waits on the database before giving up (and answering 404). */
const READ_TIMEOUT_MS = 8_000;

type SeenClient = Pick<typeof Db, "seenStation">;

/**
 * Notes every station a live refresh lists (#129): new ones with the season
 * they were first seen in, every one with the season last seen in. Catalog
 * stations are left out: their pages are at /signals and never go missing.
 * Two statements, both idempotent, so two servers recording at once is fine.
 * Only a row whose season moves is updated (owner, #129 ship review): every
 * cold server records the schedule it fetched, and the same season again
 * writes nothing. So lastSeasonAt is when the station was first seen in its
 * lastSeason, which keeps an older fetch from moving the season back.
 */
export async function recordSeenStations(
  db: SeenClient,
  schedule: Pick<ListedSchedule, "season" | "broadcasts">,
  nowMs: number,
): Promise<void> {
  const groups = [...groupStations(schedule.broadcasts).values()].filter((g) => !g.catalog);
  if (!groups.length) return;
  const at = new Date(nowMs);
  await db.seenStation.createMany({
    data: groups.map((g) => ({
      slug: g.slug,
      name: g.name,
      firstSeason: schedule.season,
      firstSeenAt: at,
      lastSeason: schedule.season,
      lastSeasonAt: at,
    })),
    skipDuplicates: true,
  });
  await db.seenStation.updateMany({
    where: { slug: { in: groups.map((g) => g.slug) }, lastSeason: { not: schedule.season }, lastSeasonAt: { lt: at } },
    data: { lastSeason: schedule.season, lastSeasonAt: at },
  });
}

export type SeenStation = { name: string; lastSeason: string };

/** The whole seen list by slug (a few thousand rows). Throws when the database can't answer. */
export async function loadSeenStations(client?: SeenClient): Promise<Map<string, SeenStation>> {
  const db = client ?? (await import("./db")).db;
  const rows = await withTimeout(
    db.seenStation.findMany({ select: { slug: true, name: true, lastSeason: true } }),
    READ_TIMEOUT_MS,
    "stations.seen",
  );
  return new Map(rows.map(({ slug, ...seen }) => [slug, seen]));
}

const SEEN_TTL_MS = 60 * 60_000;
const SEEN_RETRY_MS = 60_000;

/**
 * Looks slugs up in a copy of the seen list loaded at most once an hour per
 * server, so a request for a made-up slug never reaches the database (owner,
 * #129 ship review). A failed load throws for the requests waiting on it and
 * is retried after a minute, not on every request.
 */
export function seenSource({
  load,
  now = () => Date.now(),
  ttlMs = SEEN_TTL_MS,
  retryMs = SEEN_RETRY_MS,
}: {
  load: () => Promise<Map<string, SeenStation>>;
  now?: () => number;
  ttlMs?: number;
  retryMs?: number;
}): (slug: string) => Promise<SeenStation | null> {
  let held: { at: number; failed: boolean; list: Promise<Map<string, SeenStation>> } | null = null;
  return async (slug) => {
    const t = now();
    if (!held || t - held.at >= (held.failed ? retryMs : ttlMs)) {
      const entry = { at: t, failed: false, list: load() };
      entry.list.catch(() => {
        entry.failed = true;
      });
      held = entry;
    }
    return (await held.list).get(slug) ?? null;
  };
}

/** A station seen in an earlier refresh, or null. Throws when the list can't be loaded. */
export const readSeenStation = seenSource({ load: () => loadSeenStations() });

/** What /stations/<slug> shows. */
export type StationPage =
  | { kind: "live"; group: StationGroup; season: string; bundled: boolean; targetNames: Record<string, string> }
  | { kind: "catalog"; slug: string }
  | { kind: "offAir"; name: string; lastSeason: string; season: string; bundled: boolean }
  | { kind: "missing" };

/**
 * A slug's page: this season's station (or its /signals page), else one seen
 * before, else nothing. Only a slug the schedule doesn't list reads the
 * database. A failed read is logged and counts as unseen (a 404): pages render
 * on request, so it lasts only while the database is down (owner, #129).
 */
export async function resolveStationPage(
  slug: string,
  schedule: Pick<ListedSchedule, "season" | "broadcasts" | "bundled" | "targetNames">,
  readSeen: (slug: string) => Promise<SeenStation | null> = readSeenStation,
): Promise<StationPage> {
  const group = groupStations(schedule.broadcasts).get(slug);
  if (group?.catalog) return { kind: "catalog", slug: group.catalog.slug };
  if (group)
    return { kind: "live", group, season: schedule.season, bundled: schedule.bundled, targetNames: schedule.targetNames };
  if (!couldBeStationSlug(slug)) return { kind: "missing" };
  const seen = await readSeen(slug).catch((error: unknown) => {
    console.warn("stations.seen: read failed, answering 404:", error);
    return null;
  });
  return seen
    ? { kind: "offAir", name: seen.name, lastSeason: seen.lastSeason, season: schedule.season, bundled: schedule.bundled }
    : { kind: "missing" };
}

/** One answer per request, shared by the page, its metadata and its card. */
export const stationPage = cache(async (slug: string) => resolveStationPage(slug, await getSchedule()));
