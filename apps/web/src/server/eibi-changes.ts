import { createHash } from "node:crypto";
import { after } from "next/server";
import { cache } from "react";
import {
  describeDiff,
  diffSchedules,
  HOLD_MS,
  looksTruncated,
  parseCopy,
  parseSeasonSwitch,
  parseStationDetail,
  toCopy,
  type ScheduleCopy,
  type SeasonSwitch,
  type StationChange,
} from "@/lib/eibi-changes";
import type { db as Db } from "./db";
import type { ListedSchedule } from "./routers/stations";
import { withTimeout } from "./with-timeout";

/** The one row EibiCopy holds. */
const COPY_ID = "eibi";
/** How long a change stays in the log (owner, #127). */
export const CHANGE_RETENTION_MS = 30 * 24 * 60 * 60_000;
/** How long a page waits on the database before rendering without the changes. */
const READ_TIMEOUT_MS = 8_000;
/** At most this many changes are read: 30 days of EiBi's edits are a few hundred. */
const READ_LIMIT = 5_000;

type ChangesClient = Pick<typeof Db, "eibiCopy" | "eibiChange" | "$transaction">;

/** The copy's hash: its JSON is built in a fixed order (slugs, then slots, sorted). */
export function hashCopy(copy: ScheduleCopy): string {
  return createHash("sha256").update(JSON.stringify(copy)).digest("hex");
}

/**
 * Compares a live refresh with the copy any server last recorded and keeps
 * what changed (#127). A refresh like the last costs one small read. The
 * copy, its changes and the 30-day prune are written in one transaction, and
 * only if the stored copy is still the one compared with and older than this
 * one: of several servers fetching the same new file, one records it, and a
 * late write of an older fetch can't flip the copy back. The first copy is
 * only stored. A short file (looksTruncated) is held, not recorded, until the
 * same file has kept coming back for HOLD_MS.
 */
export async function recordScheduleChanges(
  db: ChangesClient,
  schedule: Pick<ListedSchedule, "season" | "broadcasts">,
  nowMs: number,
): Promise<void> {
  const next = toCopy(schedule.broadcasts, schedule.season);
  const hash = hashCopy(next);
  const at = new Date(nowMs);
  const head = await db.eibiCopy.findUnique({
    where: { id: COPY_ID },
    select: { hash: true, heldHash: true, heldSince: true },
  });
  if (head?.hash === hash) {
    // The good file is back: a short file held earlier hasn't kept coming back, so its wait ends.
    if (head.heldHash !== null)
      await db.eibiCopy.updateMany({ where: { id: COPY_ID, hash }, data: { heldHash: null, heldSince: null } });
    return;
  }
  if (!head) {
    const { count } = await db.eibiCopy.createMany({
      data: [{ id: COPY_ID, season: next.season, hash, trackedSince: at, fetchedAt: at, copy: next }],
      skipDuplicates: true,
    });
    if (count) console.info(`stations.changes: first copy recorded (${next.season}, ${Object.keys(next.stations).length} stations)`);
    return;
  }
  const heldLongEnough = head.heldHash === hash && head.heldSince !== null && nowMs - head.heldSince.getTime() >= HOLD_MS;
  // Already refused and not yet held long enough: no need to load the copy again.
  if (head.heldHash === hash && !heldLongEnough) return;

  // Only now load the ~300 KB copy, read again with its hash: another server may have replaced it since.
  const row = await db.eibiCopy.findUnique({ where: { id: COPY_ID }, select: { hash: true, copy: true } });
  if (!row || row.hash === hash) return;
  const prev = parseCopy(row.copy);
  const swap = { season: next.season, hash, fetchedAt: at, copy: next, heldHash: null, heldSince: null };
  /** The stored copy is still the one compared with, and older than this fetch. */
  const current = { id: COPY_ID, hash: row.hash, fetchedAt: { lt: at } };
  if (!prev) {
    // A copy this version can't read: start again from this one.
    await db.eibiCopy.updateMany({ where: current, data: swap });
    console.warn("stations.changes: the stored copy couldn't be read; replaced it, nothing compared");
    return;
  }
  const diff = diffSchedules(prev, next);
  if (looksTruncated(prev, diff) && !heldLongEnough) {
    // The hold belongs to the copy compared with; a new file (another server's swap) ends it.
    await db.eibiCopy.updateMany({ where: { id: COPY_ID, hash: row.hash }, data: { heldHash: hash, heldSince: at } });
    console.warn(`stations.changes: not recorded, looks like a short file (${describeDiff(diff)})`);
    return;
  }
  const rows = diff.season
    ? [{ at, season: next.season, refreshHash: hash, kind: "season", detail: diff.season }]
    : diff.stations.map(({ slug, name, ...detail }) => ({
        at,
        season: next.season,
        refreshHash: hash,
        kind: detail.kind,
        slug,
        name,
        detail,
      }));
  const won = await db.$transaction(async (tx) => {
    const { count } = await tx.eibiCopy.updateMany({ where: current, data: swap });
    if (!count) return false;
    if (rows.length) await tx.eibiChange.createMany({ data: rows });
    await tx.eibiChange.deleteMany({ where: { at: { lt: new Date(nowMs - CHANGE_RETENTION_MS) } } });
    return true;
  });
  if (won && rows.length) console.info(`stations.changes: ${describeDiff(diff)}`);
}

/** One recorded change, newest first in a ChangeSet. */
export type ChangeEntry = { at: number; refreshHash: string; season: string } & (
  | { kind: "season"; switch: SeasonSwitch }
  | StationChange
);

/** The log: changes of the last 30 days, and when it began (null before any copy). */
export type ChangeSet = { trackedSince: number | null; entries: ChangeEntry[] };

/** Kinds the pages know; a row of any other kind (a later version's) is skipped. */
const STATION_KINDS = new Set(["new", "dropped", "changed"]);

/** The change log, newest first. Throws when the database can't answer. */
export async function loadChanges(client?: Pick<ChangesClient, "eibiCopy" | "eibiChange">, nowMs = Date.now()): Promise<ChangeSet> {
  const db = client ?? (await import("./db")).db;
  const [copy, rows] = await withTimeout(
    Promise.all([
      db.eibiCopy.findUnique({ where: { id: COPY_ID }, select: { trackedSince: true } }),
      db.eibiChange.findMany({
        where: { at: { gte: new Date(nowMs - CHANGE_RETENTION_MS) } },
        orderBy: [{ at: "desc" }, { id: "asc" }],
        take: READ_LIMIT,
      }),
    ]),
    READ_TIMEOUT_MS,
    "stations.changes",
  );
  const entries: ChangeEntry[] = [];
  // Every row is checked by kind: one this build can't show is skipped, never rendered (#127 ship review).
  for (const r of rows) {
    const base = { at: r.at.getTime(), refreshHash: r.refreshHash, season: r.season };
    if (r.kind === "season") {
      const season = parseSeasonSwitch(r.detail);
      if (season) entries.push({ ...base, kind: "season", switch: season });
      continue;
    }
    const detail = STATION_KINDS.has(r.kind) && r.slug && r.name ? parseStationDetail(r.detail) : null;
    if (detail && detail.kind === r.kind) entries.push({ ...base, ...detail, slug: r.slug!, name: r.name! });
  }
  return { trackedSince: copy?.trackedSince.getTime() ?? null, entries };
}

const CHANGES_TTL_MS = 60 * 60_000;
const CHANGES_RETRY_MS = 60_000;

/**
 * The log, loaded at most once an hour per server, like the seen list, so
 * crawling thousands of station pages reads it once. A failed load throws for
 * the requests waiting on it and is retried after a minute.
 */
export function changesSource({
  load,
  now = () => Date.now(),
}: {
  load: () => Promise<ChangeSet>;
  now?: () => number;
}): () => Promise<ChangeSet> {
  let held: { at: number; failed: boolean; set: Promise<ChangeSet> } | null = null;
  return () => {
    const t = now();
    if (!held || t - held.at >= (held.failed ? CHANGES_RETRY_MS : CHANGES_TTL_MS)) {
      const entry = { at: t, failed: false, set: load() };
      entry.set.catch(() => {
        entry.failed = true;
      });
      held = entry;
    }
    return held.set;
  };
}

/** A load that warns once when it fails, not once per request it fails for (#127 ship review). */
export const loggedLoad = (load: () => Promise<ChangeSet>) => () =>
  load().catch((error: unknown) => {
    console.warn("stations.changes: read failed, pages render without it:", error);
    throw error;
  });

const readChanges = changesSource({ load: loggedLoad(() => loadChanges()) });

/** The log for this request, or null when it can't be read (logged once per load): pages render without it. */
export const recentChanges = cache((): Promise<ChangeSet | null> => readChanges().catch(() => null));

/** How long a station page waits for the log before rendering without it. */
const STATION_PAGE_BUDGET_MS = 300;

/**
 * The log for a station page, or null when it isn't in hand within
 * `budgetMs` (owner, #127 ship review): the schedule and Listen never wait on
 * a slow database. The read carries on and fills the hourly cache for later
 * requests. It is handed to after() so a server suspended once the response
 * is sent doesn't leave it half-done in the cache (#127 ship review).
 */
export async function changesWithin(
  budgetMs = STATION_PAGE_BUDGET_MS,
  keepAlive: (task: Promise<unknown>) => void = after,
): Promise<ChangeSet | null> {
  const read = recentChanges();
  try {
    keepAlive(read);
  } catch {
    // Not in a request (a build or a test): the read just runs.
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), budgetMs);
  });
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/** A station's own changes, newest first, at most `limit` entries. */
export function changesFor(set: ChangeSet, slug: string, limit = 5): (ChangeEntry & StationChange)[] {
  return set.entries.filter((e): e is ChangeEntry & StationChange => e.kind !== "season" && e.slug === slug).slice(0, limit);
}

/** One refresh's changes. */
export type Refresh = { refreshHash: string; at: number; season: string; entries: ChangeEntry[] };

/** The log as refreshes, newest first, each with its changes in station order. */
export function byRefresh(set: ChangeSet): Refresh[] {
  const refreshes = new Map<string, Refresh>();
  for (const e of set.entries) {
    const key = `${e.at}|${e.refreshHash}`;
    let r = refreshes.get(key);
    if (!r) refreshes.set(key, (r = { refreshHash: e.refreshHash, at: e.at, season: e.season, entries: [] }));
    r.entries.push(e);
  }
  return [...refreshes.values()];
}
