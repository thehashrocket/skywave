import { z } from "zod";
import { type ListedBroadcast, listedOn } from "@/lib/eibi";
import { onAirSchedule, type OnAirRow, type PriyomCopy } from "@/lib/on-air";
import { MODES } from "@/lib/radio-types";
import { groupName, heldStationRow, stationSlug } from "@/lib/station-pages";
import { findStation } from "@/lib/signal-stations";
import { publicProcedure, router } from "../trpc";
import { MAX_CLOCK_SKEW_MS, MAX_PICK_STATION, pickStationOk, stationVouched } from "./reports";
import { getPriyomSchedule } from "./signals";
import { getSchedule } from "./stations";

/**
 * Site-wide listen counts (#261): one anonymous tally per UTC day, station,
 * broadcaster country and MHz band, for the "most listened" list (#262). No
 * listener id, IP, receiver or time of day is stored. Receivers are never
 * counted: a public "popular receivers" list would herd listeners onto a few
 * volunteer Kiwis.
 *
 * The page sends one call once a listen has played LISTEN_MIN_MS (lib/listen-count.ts) on one
 * receiver and frequency (use-listen-count.ts). The server, not the page, says
 * which station it was, from its own schedule at the listen's start, so a page
 * can't add a made-up name. A count is what the schedule listed there, never
 * what was heard.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The oldest listen start a count may name: a replayed or stored request older than this stores nothing. */
export const LISTEN_MAX_AGE_MS = 10 * MINUTE;
/**
 * Counts one listener id may add per hour, per server instance (owner decision on
 * #261: 30, in memory). Never written to the database; leaky across Vercel
 * instances, which is fine for a "popular" list at this traffic.
 */
export const LISTENS_PER_HOUR = 30;
/** Listener ids the limit remembers per instance; the least recently counted goes first past this. */
export const LIMIT_IDS_MAX = 10_000;

export const TALLY_KINDS = ["eibi", "signal", "none"] as const;
export type Tally = { txKind: (typeof TALLY_KINDS)[number]; txName: string; country: string };
const NONE: Tally = { txKind: "none", txName: "", country: "" };

const countInput = z.object({
  listenerId: z.uuid(),
  freqKhz: z.number().positive().max(32_000),
  mode: z.enum(MODES),
  /** When the listen started, on the page's server-corrected clock (serverNow). */
  slotMs: z.number().int(),
  /**
   * The station the dial names (a held Find a station or station-page pick, or a
   * signal pick): a catalog slug or "eibi:<station>@<site>", as a pick's station.
   * Counted only when stationVouched accepts it; otherwise ignored.
   */
  station: z.string().max(MAX_PICK_STATION).optional(),
});
export type ListenCountInput = z.infer<typeof countInput>;

/** Listener id → when its counts this hour were taken, oldest first. Map order: least recently counted first. */
const recent = new Map<string, number[]>();

/** Whether this listener id may add another count now, taking it if so. */
export function takeListen(id: string, now: number): boolean {
  const times = (recent.get(id) ?? []).filter((t) => t > now - HOUR);
  recent.delete(id);
  if (times.length >= LISTENS_PER_HOUR) {
    recent.set(id, times);
    return false;
  }
  times.push(now);
  recent.set(id, times);
  if (recent.size > LIMIT_IDS_MAX) recent.delete(recent.keys().next().value!);
  return true;
}

/** Tests only: forget every listener's counts. */
export function resetListenLimitsForTests(): void {
  recent.clear();
}

/** The UTC day of a moment, "YYYY-MM-DD". */
export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The MHz band a frequency counts toward: 9,535 kHz is 9. */
export const bandOf = (freqKhz: number) => Math.floor(freqKhz / 1000);

/** The merged schedule for one EiBi copy and one Priyom copy, worked out once per pair. */
let merged: { listed: readonly ListedBroadcast[]; priyom: PriyomCopy; rows: OnAirRow[] } | null = null;
function mergedFor(listed: readonly ListedBroadcast[], priyom: PriyomCopy): OnAirRow[] {
  if (merged?.listed !== listed || merged.priyom !== priyom) merged = { listed, priyom, rows: onAirSchedule(listed, priyom) };
  return merged.rows;
}

/** One country for rows that all agree on it; "" when they don't or have none. */
function oneCountry(rows: readonly { country?: string }[]): string {
  const codes = new Set(rows.map((r) => r.country ?? ""));
  return codes.size === 1 ? [...codes][0]! : "";
}

/**
 * Which station a listen on `freqKhz` starting at `atMs` counts for, from this
 * server's own schedule: never fetched (getSchedule.peek's live copy for that
 * moment's season, last season's near a turn; none, and the listen counts under
 * "none"). A held `station` the page names counts when stationVouched accepts
 * it. Otherwise the one station the schedule lists there then (EiBi spellings
 * of one station page are one; DRM listings, which no KiwiSDR decodes, and
 * numbers-station rows Priyom hasn't confirmed don't count); none, or several
 * the page didn't choose between, is "none". An EiBi station counts under its
 * page name (groupName); a catalog station under its slug.
 */
export function tallyFor(freqKhz: number, atMs: number, station?: string): Tally {
  const copy = getSchedule.peek(atMs);
  if (!copy) return NONE;
  const listed = copy.listed;
  const rows = listedOn(mergedFor(listed, getPriyomSchedule.peek()), freqKhz, atMs);
  const counted = rows.filter((r) => !r.unconfirmed && !(r.source === "eibi" && groupName(r.station).drm));

  if (station !== undefined && pickStationOk(station) && stationVouched({ station, freqKhz, pickedAtMs: atMs }, listed)) {
    if (!station.startsWith("eibi:")) {
      const st = findStation(station)!;
      return { txKind: "signal", txName: st.slug, country: oneCountry(counted.filter((r) => r.slug === st.slug)) };
    }
    const name = station.slice("eibi:".length, station.lastIndexOf("@"));
    const own = listedOn(listed, freqKhz, atMs).filter((r) => heldStationRow({ station: r.station, source: "eibi" }, name));
    return { txKind: "eibi", txName: groupName(name).name, country: oneCountry(own) };
  }

  const keys = new Set(counted.map((r) => (r.slug ? `signal:${r.slug}` : `eibi:${stationSlug(r.station)}`)));
  if (keys.size !== 1) return NONE;
  const first = counted[0]!;
  return first.slug
    ? { txKind: "signal", txName: first.slug, country: oneCountry(counted) }
    : { txKind: "eibi", txName: groupName(first.station).name, country: oneCountry(counted) };
}

export const listensRouter = router({
  /**
   * Add one listen to today's tally. Fire and forget: the answer only says
   * whether it counted, and the page never shows it. Nothing is stored for a
   * listen start more than LISTEN_MAX_AGE_MS old or in the future, or past the
   * listener id's LISTENS_PER_HOUR; a database failure is logged, not thrown.
   */
  count: publicProcedure.input(countInput).mutation(async ({ ctx, input }) => {
    const now = Date.now();
    const { listenerId, freqKhz, slotMs, station } = input;
    if (slotMs < now - LISTEN_MAX_AGE_MS || slotMs > now + MAX_CLOCK_SKEW_MS) return { counted: false };
    if (!takeListen(listenerId, now)) return { counted: false };
    let tally: Tally;
    try {
      tally = tallyFor(freqKhz, slotMs, station);
    } catch (error) {
      console.warn("listens: couldn't read the schedule for a count:", error);
      tally = NONE;
    }
    const key = { day: utcDay(slotMs), ...tally, band: bandOf(freqKhz) };
    try {
      await ctx.db.listenTally.upsert({
        where: { day_txKind_txName_country_band: key },
        create: { ...key, n: 1 },
        update: { n: { increment: 1 } },
      });
      return { counted: true };
    } catch (error) {
      console.warn("listens: couldn't save a count:", error);
      return { counted: false };
    }
  }),
});
