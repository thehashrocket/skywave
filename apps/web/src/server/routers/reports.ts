import { after } from "next/server";
import { z } from "zod";
import { listedOn, MATCH_KHZ, onAirBetween, scheduledOn, type Broadcast, type ListedBroadcast } from "@/lib/eibi";
import { byKey, candidateFor, type SiteCandidate, type SiteTable } from "@/lib/eibi-sites";
import { isBroadRegion } from "@/lib/eibi-targets";
import { beaconOnBand, ibpBandIndex, SLOT_MS } from "@/lib/ibp";
import { findReceiver, MAX_PLAUSIBLE_SNR, MAX_ROWS, type Receiver } from "@/lib/kiwi-list";
import { MAX_CANDIDATES, MAX_USERS, PICK_CONTEXT_VERSION, PICK_SOURCES, pickKey } from "@/lib/pick-context";
import { PRIYOM_ON_AIR_MS, type PriyomTx } from "@/lib/priyom-schedule";
import { MODES } from "@/lib/radio-types";
import {
  ASK_RULE_VERSION,
  BEACON_MIN_HEARD_MS,
  COMMENT_MAX,
  GROUP_ANSWERS,
  GROUP_MAX,
  groupOutcomes,
  LISTING_GRACE_MS,
  signalGroupAsk,
  MAX_LISTED,
  OUTCOMES,
  SAME_CHANNEL_MS,
  signalAsk,
  STREAM_LATENCY_MS,
  TX_KINDS,
  TX_NAME_SEPARATOR,
} from "@/lib/reception";
import { stationNamed } from "@/lib/on-air";
import { findStation, SIGNAL_STATIONS, type SignalStation } from "@/lib/signal-stations";
import { groupName, heldStationRow } from "@/lib/station-pages";
import { publicProcedure, router, type createContext } from "../trpc";
import { getBeaconStatus, rbnDays } from "./beacons";
import { getReceivers, servedReceivers } from "./receivers";
import { getPriyomSchedule, PRIYOM_VOUCH_MS, readPriyomFeed } from "./signals";
import { getSchedule, getSites } from "./stations";

const MINUTE = 60_000;

/**
 * Whether any station in txName ("A", or "A / B / C") is one whose times come
 * from Priyom (#148 D9): matched on each whole name, never a part of one. The
 * page asks about those as signal stations; an EiBi answer naming one comes
 * from a page older than #148 and is refused.
 */
export function namesPriyomStation(txName: string): boolean {
  return txName.split(TX_NAME_SEPARATOR).some((n) => stationNamed(n)?.priyom !== undefined);
}

/**
 * Whether every station in txName ("A", or "A / B / C") was scheduled on this
 * frequency at some minute in the last LISTING_GRACE_MS, by this server's
 * clock. The schedule works in whole minutes, so each minute is checked.
 */
export function scheduledRecently(schedule: readonly Broadcast[], txName: string, freqKhz: number, ms: number) {
  const names = txName.split(TX_NAME_SEPARATOR);
  if (names.length > MAX_LISTED) return false;
  const onAir = new Set<string>();
  for (let t = ms - LISTING_GRACE_MS; t <= ms; t += MINUTE) {
    for (const b of scheduledOn(schedule, freqKhz, t)) onAir.add(b.station);
  }
  return names.every((n) => onAir.has(n));
}

/**
 * The transmitters an EiBi answer could have been about (#72 eng review,
 * D8/D10/D12): for each station in txName, every listing on this frequency
 * (within MATCH_KHZ, any language, every site) at the latest minute of the
 * last LISTING_GRACE_MS it was on the air, so a changeover at :00 or :30
 * doesn't add the outgoing slot's site. One candidate per distinct site,
 * sorted for a stable row.
 */
export function sitesHeard(
  schedule: readonly ListedBroadcast[],
  sites: SiteTable,
  txName: string,
  freqKhz: number,
  ms: number,
): SiteCandidate[] {
  const names = txName.split(TX_NAME_SEPARATOR);
  const latest = new Map<string, ListedBroadcast[]>();
  for (let t = ms - LISTING_GRACE_MS; t <= ms; t += MINUTE) {
    const onAir = onAirBetween(schedule, freqKhz - MATCH_KHZ, freqKhz + MATCH_KHZ, t);
    for (const name of names) {
      const rows = onAir.filter((b) => b.station === name);
      if (rows.length > 0) latest.set(name, rows);
    }
  }
  const out = new Map<string, SiteCandidate>();
  for (const b of [...latest.values()].flat()) {
    const c = candidateFor(sites, b.site, b.country);
    out.set(c.key ?? `?${c.country}`, c);
  }
  return [...out].sort(byKey).map(([, c]) => c);
}

/**
 * How far ahead of this server's clock a slot may start: the page corrects
 * its clock from a Date header to about a second, and asks only after a slot
 * has ended, so more than this is a made-up slot.
 */
export const MAX_CLOCK_SKEW_MS = 5_000;

/**
 * Whether the page's report names the beacon that really was on the air:
 * `slotStartMs` starts a 10 s slot, within the last LISTING_GRACE_MS by this
 * server's clock (and no more than MAX_CLOCK_SKEW_MS ahead of it), and the
 * schedule has `call` on the band `freqKhz` is tuned to in that slot. The
 * page asks once the slot's end reaches the listener and closes the prompt
 * well before the slot leaves this window.
 */
export function beaconSlotChecks(call: string, freqKhz: number, slotStartMs: number, ms: number) {
  const band = ibpBandIndex(freqKhz);
  return (
    band >= 0 &&
    slotStartMs % SLOT_MS === 0 &&
    slotStartMs >= ms - LISTING_GRACE_MS &&
    slotStartMs <= ms + MAX_CLOCK_SKEW_MS &&
    beaconOnBand(slotStartMs, band).call === call
  );
}

/**
 * Whether a signal-station report (#101) names a station that really was on
 * the air on `freqKhz`, by this server's clock: a catalog station that isn't
 * defunct, on a channel it was on at some minute in the last LISTING_GRACE_MS
 * (either of a day/night station's, as the page allows). A numbers station's
 * times come from Priyom: `slotStartMs` must be the start of one of its
 * transmissions on that frequency in this server's copy of the schedule
 * (`priyom`, null when it has none: then nothing can be vouched for), started
 * no more than MAX_CLOCK_SKEW_MS ahead and on the air (PRIYOM_ON_AIR_MS)
 * within the last LISTING_GRACE_MS.
 */
export function signalChecks(
  slug: string,
  freqKhz: number,
  slotStartMs: number | undefined,
  priyom: readonly PriyomTx[] | null,
  ms: number,
): boolean {
  return signalChannel(slug, freqKhz, slotStartMs, priyom, ms) !== null;
}

/**
 * The channel a signal-station answer is about, as signalChecks vouches for it,
 * or null when it can't vouch: the catalog channel nearest the dial (within
 * MATCH_KHZ), or the Priyom slot's frequency. Stored as txDetail, so answers
 * about one channel group together whatever the dial; freqKhz keeps the dial
 * (owner, #148 review: D10 widened the match to half a kHz).
 */
export function signalChannel(
  slug: string,
  freqKhz: number,
  slotStartMs: number | undefined,
  priyom: readonly PriyomTx[] | null,
  ms: number,
): number | null {
  const station = findStation(slug);
  if (!station) return null;
  if (station.priyom) {
    if (slotStartMs === undefined || !priyom) return null;
    const slot = priyom.find(
      (t) => t.station === station.priyom && t.startMs === slotStartMs && t.khz !== null && Math.abs(freqKhz - t.khz) <= MATCH_KHZ,
    );
    const onTime = slotStartMs <= ms + MAX_CLOCK_SKEW_MS && slotStartMs + PRIYOM_ON_AIR_MS >= ms - LISTING_GRACE_MS;
    return slot && onTime ? slot.khz : null;
  }
  for (let t = ms - LISTING_GRACE_MS; t <= ms; t += MINUTE)
    if (signalAsk(station, freqKhz, null, t)) {
      const s = station.schedule;
      const khzs = s.kind === "dayNight" ? [s.dayKhz, s.nightKhz] : station.channels.map((c) => c.khz);
      return khzs.reduce((best, k) => (Math.abs(freqKhz - k) < Math.abs(freqKhz - best) ? k : best));
    }
  return null;
}

/**
 * Whether `slugs` are exactly the stations a shared-frequency question (#150)
 * names on `freqKhz` (signalGroupAsk) at some minute of the last
 * LISTING_GRACE_MS, by this server's clock, in any order: the page asks about
 * all of them, so a subset, or one that adds a station, is no question it
 * asked. `priyom`: this server's copy of Priyom's schedule, null with none.
 */
export function askedTogether(
  slugs: readonly string[],
  freqKhz: number,
  priyom: readonly PriyomTx[] | null,
  ms: number,
  stations: readonly SignalStation[] = SIGNAL_STATIONS,
): boolean {
  const named = [...slugs].sort().join("\n");
  for (let t = ms - LISTING_GRACE_MS; t <= ms; t += MINUTE) {
    const asks = signalGroupAsk(freqKhz, priyom, t, stations);
    if (asks && asks.map((a) => a.slug).sort().join("\n") === named) return true;
  }
  return false;
}

/** The public list as the page is served it (opted-out owners left out), or null with none to check against. */
async function servedList(): Promise<readonly Receiver[] | null> {
  try {
    return servedReceivers((await getReceivers()).receivers);
  } catch {
    // The mirror is down on a fresh server: can't vouch for any receiver.
    return null;
  }
}

/**
 * How many of a context's candidates are on the public list now. A forged key
 * can't be; a real receiver that left the list since the pick (up to 3 hours
 * ago) isn't either, so the context is kept and the replay decides.
 */
export function listedCandidates(candidates: readonly string[], served: readonly Receiver[]): number {
  const keys = new Set(served.map(pickKey));
  return candidates.filter((k) => keys.has(k)).length;
}

/** Reports one listener may send in a rolling hour. */
export const REPORTS_PER_HOUR = 10;

export { SAME_CHANNEL_MS };

/**
 * Reports about one receiver in a rolling hour, from everyone. The listener
 * id is made by the browser, so a script can send a fresh one with every
 * report and never meet the per-listener limits; this cap bounds what such
 * a flood can add to any one receiver's data (issue #60's "cap per receiver
 * per hour"). It counts rows, so a shared-frequency answer (#150) costs one
 * per station it files and the bound holds whatever the grouping. A real hour seldom sees more than a handful. The cost: a flood
 * also crowds out genuine reports for that receiver until the hour rolls.
 */
export const RECEIVER_REPORTS_PER_HOUR = 30;

/**
 * How old a pick may be: a listening session lasts at most an hour on the
 * radio service, so anything much older is a page bug or made up.
 */
export const MAX_PICK_AGE_MS = 3 * 60 * MINUTE;

/** The longest key pickKey writes: a 253-character hostname, a colon, a 5-digit port. */
const MAX_CANDIDATE_KEY = 253 + 1 + 5;
/** The longest PickContext.station kept: "eibi:" plus an EiBi name and site key, with room to spare. */
export const MAX_PICK_STATION = 200;
/** Sources whose runs rank their own way and never carry a station (PickRun.station left out). */
const OWN_WAY_SOURCES: ReadonlySet<string> = new Set(["beacon", "signal", "drawer", "ghostnet", "navtex"]);

/** The first PICK_CONTEXT_VERSION whose context names a station: an earlier one carrying it is forged. */
export const PICK_STATION_SINCE = 18; // pregate-literal: PICK_CONTEXT_VERSION=18 the version station links came in, fixed for good
/**
 * What a station of a form the page never writes becomes: stored as pickStation
 * null with pickStationRefused true. No key the page writes can equal it (a
 * control character fails EIBI_KEY, and no catalog slug has one).
 */
const STATION_REFUSED = "\u0000refused";
/** An EiBi key: a name of printable characters, not blank at either end, then "@" and a site key. */
const EIBI_KEY = /^eibi:\S(?:[^\x00-\x1f\x7f]*\S)?@([^@\s\x00-\x1f\x7f]+)$/;

/**
 * Whether a pick's station has a form the page writes (better-receiver transmitterFor):
 * a signal station's catalog slug, or "eibi:<station>@<site>". Whether it was on
 * the air there is stationVouched's question.
 */
export function pickStationOk(station: string): boolean {
  return EIBI_KEY.test(station) || findStation(station)?.slug === station;
}

/**
 * Whether a pick's station (a form pickStationOk passed) was on the air where and
 * when the pick says (owner, 2026-12-05 runs 14 and 15): a catalog station the
 * signal question's rule (signalAsk) has on the air there at `pickedAtMs` (a
 * numbers station by this server's Priyom copy, never fetched), or an EiBi listing there at `pickedAtMs` from that site
 * under that name or another EiBi spelling of it (heldStationRow, never its DRM
 * listing, nor a DRM key at all), with none of its listings there then from
 * another site (stationOnDial's rule; owner, run 15). On a
 * frequency several stations share, a held Listen or Find a station pick lets the
 * page name one of them, which the server can't see: it doesn't ask that the
 * station was the only one there (owner, run 15). Checked against `listed` when the answer already read the schedule,
 * the live copy for this season (pickListed's, which loads it on a cold server as a page
 * load does; never the bundled copy: owner, run 17). One that
 * can't be checked isn't vouched for; the answer is kept either way.
 */
export function stationVouched(
  pick: Pick<PickInput, "station" | "freqKhz" | "pickedAtMs">,
  listed?: readonly ListedBroadcast[] | null,
  priyom?: readonly PriyomTx[] | null,
): boolean {
  const { station, freqKhz, pickedAtMs } = pick;
  if (station === undefined || station === STATION_REFUSED) return false;
  try {
    const eibi = EIBI_KEY.exec(station);
    if (!eibi) {
      // A catalog station by the signal question's own rule (its channels, hours or day/night
      // pair), a numbers station by Priyom's copy (`priyom`, pickPriyom's; else this
      // server's, peeked: no fetch; none, not vouched).
      const st = findStation(station);
      const copy = st?.priyom ? (priyom !== undefined ? priyom : (getPriyomSchedule.peek()?.transmissions ?? null)) : null;
      return st !== undefined && signalAsk(st, freqKhz, copy, pickedAtMs) !== null;
    }
    const name = station.slice("eibi:".length, station.length - eibi[1]!.length - 1);
    // The page never holds a DRM listing ("… DIGITAL"), which no KiwiSDR decodes (owner, run 15).
    if (groupName(name).drm) return false;
    // As the page names one (stationOnDial): every listing of that station on the dial then
    // from the one site. Whether the site is placed isn't asked: this server's site table can
    // be older than the page's (owner, run 15).
    const site = eibi[1]!;
    // The live copy for this season (pickListed's; else this server's, peeked). None (the
    // EiBi fetch failed, or last season's still held), not vouched: the key is kept (owner, run 17).
    const schedule = listed === undefined ? getSchedule.peek(pickedAtMs)?.listed : listed;
    if (!schedule) return false;
    const rows = listedOn(schedule, freqKhz, pickedAtMs).filter((r) =>
      heldStationRow({ station: r.station, source: "eibi" }, name),
    );
    return rows.length > 0 && rows.every((r) => r.site === site);
  } catch (error) {
    console.warn("reports: couldn't check a pick station against the schedule:", error);
    return false;
  }
}

/**
 * Whether a candidate is a receiver key exactly as pickKey writes it, so two
 * spellings of one receiver can't pass as two: a lowercase hostname or IPv4
 * address (at most 253 characters, no trailing dot) or a bare IPv6 address in
 * its compressed form (parseReceiver drops the brackets), a colon, then a
 * port from 1 to 65535 with no leading zero. A URL round trip is the
 * canonical form, as it is for the list's own hosts. Every key the page
 * writes passes, so one that doesn't comes from a broken or forged page, and
 * the whole context goes: dropping just that key would shift the list under
 * rankPos.
 */
export function candidateKeyOk(key: string): boolean {
  // Before any parsing: a forged key of any length mustn't cost a regex and a URL parse.
  if (key.length > MAX_CANDIDATE_KEY) return false;
  const m = key.match(/^(.+):([1-9][0-9]{0,4})$/);
  if (!m || Number(m[2]) > 65_535) return false;
  const host = m[1]!;
  const ipv6 = host.includes(":");
  if (!ipv6 && !/^(?=.{1,253}$)[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/.test(host)) return false;
  const bracketed = ipv6 ? `[${host}]` : host;
  try {
    return new URL(`http://${bracketed}/`).hostname === bracketed;
  } catch {
    return false;
  }
}

/**
 * How Pick best chose the receiver (issue #61, lib/pick-context.ts). The page
 * can't be vouched for, so this is checked, and bad context costs only
 * itself: owner decision D6 keeps the answer, which is the scarce part. The
 * values themselves (position, SNR, users) can't be checked against the list
 * as it was at pick time; only their shape and ranges are.
 */
const pickInput = z
  .object({
    // Absent from pages built before PICK_CONTEXT_VERSION existed (stored as null).
    version: z.number().int().min(2).max(PICK_CONTEXT_VERSION).optional(),
    pickedAtMs: z.number().int().positive(),
    pickSource: z.enum(PICK_SOURCES),
    // A place in a list of at most MAX_ROWS receivers, from 0.
    rankPos: z.number().int().min(0).max(MAX_ROWS - 1),
    candidates: z
      .array(z.string().refine(candidateKeyOk, "not a receiver key"))
      .min(1)
      .max(MAX_CANDIDATES)
      .refine((keys) => new Set(keys).size === keys.length, "duplicate candidate"),
    freqKhz: z.number().positive().max(32_000),
    lat: z.number().min(-90).max(90).optional(),
    lon: z.number().min(-180).max(180).optional(),
    snr: z.number().min(0).max(MAX_PLAUSIBLE_SNR).nullable(),
    users: z.number().int().min(0).max(MAX_USERS),
    // PickContext.station: a catalog slug or "eibi:<station>@<site>". One of another form, or
    // one not on the air there then (stationVouched), drops only the station, keeping the
    // rest of the context (owner, 2026-12-05 runs 13 and 14). Any station at all, even a
    // malformed one, on a source that ranks its own way or before PICK_STATION_SINCE drops
    // the whole context (the refines below): the page never sends one there, so it's forged.
    station: z
      .string()
      .max(MAX_PICK_STATION)
      .refine(pickStationOk, "not a station key")
      .optional()
      .catch(() => {
        console.warn("reports: dropped a pick station of a form the page never writes");
        return STATION_REFUSED;
      }),
  })
  // pickContext keeps a position only when both halves are known.
  .refine((p) => (p.lat === undefined) === (p.lon === undefined), { path: ["lat"], message: "lat without lon" })
  .refine((p) => p.station === undefined || !OWN_WAY_SOURCES.has(p.pickSource), {
    path: ["station"],
    message: "a station on a source that ranks its own way",
  })
  // Pages before PICK_STATION_SINCE never name a station (owner, 2026-12-05 run 13).
  .refine((p) => p.station === undefined || (p.version ?? 0) >= PICK_STATION_SINCE, {
    path: ["station"],
    message: "a station on a version before station links",
  });
type PickInput = z.infer<typeof pickInput>;

/**
 * The latest a pick can come in a beacon slot that's then asked about. The
 * page asks about a slot only if BEACON_MIN_HEARD_MS of it played after first
 * audio plus STREAM_LATENCY_MS (heardEnough), and the pick precedes the audio:
 * so a pick at or after slot start + SLOT_MS - BEACON_MIN_HEARD_MS -
 * STREAM_LATENCY_MS can't be the one that led to it. Both times are the page's
 * serverNow(), so its clock error cancels.
 */
export const PICK_IN_SLOT_MS = SLOT_MS - BEACON_MIN_HEARD_MS - STREAM_LATENCY_MS;

/**
 * Whether a well-formed pick fits the report it came with: ranked for the
 * frequency answered about, made before the beacon slot asked about could
 * still be heard (and not in the future or long ago, by this server's clock),
 * naming the answered receiver at its rank when that's among the candidates,
 * and from the button that can lead to this kind of question: the page asks
 * about a beacon only after beacon Listen chose the receiver (any other run
 * clears that choice first), and beacon Listen leads to no other question.
 * Any other pick can lead to a signal-station question (#101): since #148 (D3)
 * a listener who reached a catalog station by search, a link or Pick best is
 * asked about it too, and keeps the pick (D15).
 */
export function pickChecks(
  pick: PickInput,
  report: { receiverHost: string; receiverPort: number; freqKhz: number; txKind: string; slotStartMs?: number },
  ms: number,
): boolean {
  const { rankPos, candidates, pickedAtMs } = pick;
  const key = pickKey({ host: report.receiverHost, port: report.receiverPort });
  const named =
    rankPos < candidates.length
      ? candidates[rankPos] === key
      : // Past the stored head: the list was longer than it, and the receiver isn't in it.
        candidates.length === MAX_CANDIDATES && !candidates.includes(key);
  return (
    named &&
    pick.freqKhz === report.freqKhz &&
    (pick.pickSource === "beacon") === (report.txKind === "beacon") &&
    pickedAtMs <= ms + MAX_CLOCK_SKEW_MS &&
    pickedAtMs >= ms - MAX_PICK_AGE_MS &&
    // Beacon Listen picks the beacon on the air, so the slot asked about can be
    // the one that was already on when it picked.
    (report.slotStartMs === undefined || pickedAtMs < report.slotStartMs + PICK_IN_SLOT_MS)
  );
}

/** Blank text is no text. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((s) => s || undefined);

/** Pick best's context, dropped (and logged under `procedure`'s name) when malformed, keeping the answer. */
const pickField = (procedure: "submit" | "submitGroup") =>
  pickInput.optional().catch(({ error }) => {
    console.warn(
      `reports.${procedure}: dropped malformed pick context:`,
      error.issues.map((i) => i.path.join(".") || "(root)").join(", "),
    );
    return undefined;
  });

/**
 * An optional marker the page sends with an answer: a bad value is dropped
 * (and logged) rather than failing the whole report, as malformed pick
 * context is.
 */
const droppable = <T extends z.ZodType>(name: string, schema: T) =>
  // Logs the kind of value only: the input is untrusted, and superjson can deliver
  // values (a BigInt) that JSON.stringify would throw on, failing the whole report.
  schema.optional().catch(({ input }) => {
    console.warn(`reports.submit: dropped malformed ${name} (${typeof input})`);
    return undefined;
  });

const reportInput = z.object({
  listenerId: z.uuid(),
  // Lowercase, as receiverKey compares them, so one receiver isn't two in the data.
  receiverHost: z.string().trim().toLowerCase().min(1).max(253),
  receiverPort: z.number().int().min(1).max(65_535),
  freqKhz: z.number().positive().max(32_000),
  mode: z.enum(MODES),
  // An EiBi listing, an IBP beacon (#59) by callsign, or a signal station (#101) by slug; the column is text.
  txKind: z.enum(TX_KINDS),
  txName: z.string().trim().min(1).max(200),
  txDetail: optionalText(100),
  // Beacons: the UTC start of the 10 s slot asked about (beaconSlotChecks).
  // Numbers stations: the start of Priyom's transmission asked about (signalChecks).
  slotStartMs: z.number().int().optional(),
  // EiBi answers: which rules chose the station asked about and the region they ranked
  // by (#115; lib/reception.ts ASK_RULE_VERSION). The page's word; kept for EiBi rows only.
  askRule: droppable("askRule", z.number().int().min(1).max(ASK_RULE_VERSION)),
  askRegion: droppable("askRegion", z.string().refine(isBroadRegion)),
  outcome: z.enum(OUTCOMES),
  comment: optionalText(COMMENT_MAX),
  // Malformed context is dropped here rather than failing the whole report.
  pick: pickField("submit"),
});

export type ReportInput = z.input<typeof reportInput>;

/**
 * A shared-frequency answer (#150): the stations the question named (each with
 * its Priyom slot, for a numbers station) and which choice was picked. The
 * server maps the choice to each station's outcome (groupOutcomes), so a page
 * can't file a combination the question doesn't offer. "can't tell" files
 * nothing, so the page never sends it. A shape no question makes (one
 * station, a repeated one, "can't tell") is refused quietly by the mutation,
 * like every other answer the server can't take; only one with no stations,
 * or more than any question names (past GROUP_MAX), fails the input check.
 */
const groupInput = reportInput
  .pick({ listenerId: true, receiverHost: true, receiverPort: true, freqKhz: true, mode: true, comment: true })
  .extend({
    pick: pickField("submitGroup"),
    stations: z
      .array(z.object({ slug: z.string().trim().min(1).max(100), slotStartMs: z.number().int().optional() }))
      .min(1)
      .max(GROUP_MAX),
    answer: z.union([z.object({ heard: z.string().trim().min(1).max(100) }), z.enum(GROUP_ANSWERS)]),
  });

export type GroupReportInput = z.input<typeof groupInput>;

type Db = Awaited<ReturnType<typeof createContext>>["db"];
type ReportWhere = NonNullable<Parameters<Db["receptionReport"]["findMany"]>[0]>["where"];

/**
 * How many answers the rows matching `where` hold, counted in the database: a
 * shared-frequency answer's rows (one askGroup, #150) are one answer. The
 * groups come back one row each.
 */
async function answersWhere(db: Db, where: ReportWhere): Promise<number> {
  const [single, groups] = await Promise.all([
    db.receptionReport.count({ where: { ...where, askGroup: null } }),
    db.receptionReport.groupBy({ by: ["askGroup"], where: { ...where, askGroup: { not: null } } }),
  ]);
  return single + groups.length;
}

/**
 * Whether another answer is within the limits: REPORTS_PER_HOUR answers from
 * this listener, a shared-frequency answer counting once (#150), so asking
 * about WWV and WWVH together doesn't cost two of a listener's ten;
 * RECEIVER_REPORTS_PER_HOUR rows about this receiver, every row counted, so
 * the bound on what a flood with fresh listener ids adds to one receiver's
 * data holds however answers are grouped (#150 review; a group then costs
 * its station count); and none in SAME_CHANNEL_MS matching `sameChannel`
 * (this listener and receiver, a frequency within MATCH_KHZ, plus the kind and
 * names the caller adds). `rows` is how many rows this answer would add.
 */
async function withinLimits(
  db: Db,
  a: { listenerId: string; receiverHost: string; receiverPort: number; freqKhz: number },
  sameChannel: ReportWhere,
  now: number,
  rows = 1,
): Promise<boolean> {
  const { listenerId, receiverHost, receiverPort, freqKhz } = a;
  const hourAgo = new Date(now - 60 * MINUTE);
  const [lastHour, receiverHour, sameCount] = await Promise.all([
    answersWhere(db, { listenerId, createdAt: { gte: hourAgo } }),
    db.receptionReport.count({ where: { receiverHost, receiverPort, createdAt: { gte: hourAgo } } }),
    db.receptionReport.count({
      // Within MATCH_KHZ, as the station itself is matched: an exact frequency let a
      // 10 Hz nudge of the dial file a second answer about the same station.
      where: {
        listenerId,
        receiverHost,
        receiverPort,
        freqKhz: { gte: freqKhz - MATCH_KHZ, lte: freqKhz + MATCH_KHZ },
        ...sameChannel,
        createdAt: { gte: new Date(now - SAME_CHANNEL_MS) },
      },
    }),
  ]);
  return lastHour < REPORTS_PER_HOUR && receiverHour + rows <= RECEIVER_REPORTS_PER_HOUR && sameCount === 0;
}

/**
 * Pick best's context as stored, when it fits the report (pickChecks); else
 * nothing, the answer kept, and a warning under `procedure`'s name.
 */
function pickColumns(
  procedure: "submit" | "submitGroup",
  pick: PickInput | undefined,
  report: Parameters<typeof pickChecks>[1],
  served: readonly Receiver[],
  now: number,
  answered: Answered,
  listed?: readonly ListedBroadcast[] | null,
  priyom?: readonly PriyomTx[] | null,
) {
  if (!pick) return {};
  if (!pickChecks(pick, report, now)) {
    console.warn(`reports.${procedure}: dropped pick context that doesn't fit the report`);
    return {};
  }
  return {
    pickVersion: pick.version,
    pickedAtMs: BigInt(pick.pickedAtMs),
    pickSource: pick.pickSource,
    rankPos: pick.rankPos,
    candidates: pick.candidates,
    candidatesListed: listedCandidates(pick.candidates, served),
    pickLat: pick.lat,
    pickLon: pick.lon,
    pickSnr: pick.snr,
    pickUsers: pick.users,
    ...stationColumns(procedure, pick, answered, listed, priyom),
  };
}

/**
 * The Priyom copy a pick naming a numbers station is checked against: the newer of
 * this server's (peek) and the one every instance shares in the database
 * (readPriyomFeed, #147; one read per such pick), so neither a cold
 * server nor one holding an old copy decides alone; and only one fetched within
 * PRIYOM_VOUCH_MS of `now`, so an outdated slot isn't stored as on the air (owner,
 * 2026-12-05 run 16). Neither read fetches from Priyom. undefined when the pick names
 * no numbers station; null when no fresh copy can be had (not vouched; the answer is kept).
 */
async function pickPriyom(
  db: Db,
  pick: PickInput | undefined,
  now: number,
): Promise<readonly PriyomTx[] | null | undefined> {
  const station = pick?.station;
  if (station === undefined || station === STATION_REFUSED || !findStation(station)?.priyom) return undefined;
  const fresh = (copy: { fetchedAt: number } | null | undefined) => !!copy && now - copy.fetchedAt <= PRIYOM_VOUCH_MS;
  const own = getPriyomSchedule.peek();
  let shared: { transmissions: readonly PriyomTx[]; fetchedAt: number } | null = null;
  try {
    shared = await readPriyomFeed(db);
  } catch (error) {
    console.warn("reports: couldn't read the shared Priyom copy for a pick station:", error);
  }
  const newest = own && (!shared || own.fetchedAt >= shared.fetchedAt) ? own : shared;
  return fresh(newest) ? newest!.transmissions : null;
}

/**
 * The Priyom copy a numbers-station answer is checked against: this server's own
 * (getPriyomSchedule, as before), and when it has none (a fresh server while Priyom
 * is down or slow) the one every instance shares in the database (readPriyomFeed,
 * #147), so the answer isn't dropped though a copy lists the slot. The shared copy
 * counts only when fetched within PRIYOM_VOUCH_MS of `now`, the same age limit a
 * pick station's check uses. Null when neither can be had.
 */
async function answerPriyom(db: Db, now: number): Promise<readonly PriyomTx[] | null> {
  const own = await getPriyomSchedule();
  if (own) return own.transmissions;
  try {
    const shared = await readPriyomFeed(db);
    return shared && now - shared.fetchedAt <= PRIYOM_VOUCH_MS ? shared.transmissions : null;
  } catch (error) {
    console.warn("reports: couldn't read the shared Priyom copy for an answer:", error);
    return null;
  }
}

/** How long a report waits for a cold server's schedule load before refusing its pick station (owner, run 18). */
export const PICK_SCHEDULE_WAIT_MS = 1_000;

/**
 * The EiBi listings a pick's EiBi station is checked against: this server's live copy for
 * the season the pick was made in, loaded if the server has none (getSchedule, as a Listen
 * page load does: at most one EiBi fetch per server a day; owner, 2026-12-05 run 17). The
 * answer waits for that load PICK_SCHEDULE_WAIT_MS at most, so a slow EiBi never holds a
 * report up; a load still out then finishes after the response, for the next report
 * (owner, 2026-12-06 run 18). Never the bundled copy getSchedule falls back to when the
 * fetch fails. undefined when the pick names no EiBi station; null when no live copy is
 * had in time (not vouched; the key is kept, and the answer).
 */
async function pickListed(pick: PickInput | undefined): Promise<readonly ListedBroadcast[] | null | undefined> {
  const station = pick?.station;
  if (station === undefined || station === STATION_REFUSED || !EIBI_KEY.test(station)) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // A pick from the season before now's on a server that started after the turn: that
    // season's file, fetched once (owner, 2026-12-06 run 20), started beside this season's
    // load so the wait covers both, not one after the other (owner, run 21). null when the
    // server has that season's copy, or the pick is from this season.
    const lastSeason = getSchedule
      .loadPrevious(pick!.pickedAtMs, MAX_PICK_AGE_MS)
      ?.catch((error: unknown) => console.warn("reports: couldn't load last season's schedule:", error));
    // The load, and a refresh it started for a copy past its age (owner, run 19).
    const thisSeason = getSchedule()
      .then(() => getSchedule.refreshing()?.catch(() => undefined))
      .catch((error: unknown) => console.warn("reports: couldn't load the schedule:", error));
    const load = Promise.all([thisSeason, lastSeason]).then(() => true);
    const late = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), PICK_SCHEDULE_WAIT_MS);
    });
    if (!(await Promise.race([load, late]))) {
      const rest = load.catch((error: unknown) => console.warn("reports: couldn't load the schedule:", error));
      try {
        after(rest);
      } catch {
        // Not in a request (a test): it runs on regardless.
      }
    }
    // The copy for the season the pick was made in: a pick up to MAX_PICK_AGE_MS old can
    // predate the season's turn (owner, run 18).
    // Never one past its refresh age, which may miss a change to the season (owner, run 19).
    return getSchedule.peek(pick!.pickedAtMs, true)?.listed ?? null;
  } catch (error) {
    console.warn("reports: couldn't load the schedule for a pick station:", error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A pick's station as stored: pickStation when stationVouched; else, for one the
 * page sent, null with pickStationRefused true and, when its form is one the page
 * writes, the key kept as pickStationRefusedKey, so a schedule this server lacked
 * (an older copy than the page's) loses nothing (owner, 2026-12-05 run 14).
 */
/** The stations an answer is about: catalog slugs (a signal or group question) and EiBi names. */
export type Answered = { slugs: readonly string[]; eibi: readonly string[] };

/**
 * Whether a vouched pick station is one the answer is about (pickStationAnswered; owner,
 * 2026-12-06 run 20): the same catalog slug, or an EiBi name that is that station's
 * (stationNamed); for an EiBi key, a name the question gave that is its station under any
 * spelling (heldStationRow, DRM kept apart), or the catalog station EiBi's name is. The
 * site isn't compared: stationVouched has placed the station. A real run's station needn't
 * be answered about (a held pick on a frequency the WWV/WWVH group question covers, a
 * fourth station the EiBi question doesn't name, version 17's kept context), so a false
 * isn't refused; it marks a station only the client vouches for.
 */
export function pickStationAnswered(station: string, answered: Answered): boolean {
  const eibi = EIBI_KEY.exec(station);
  if (!eibi) return answered.slugs.includes(station) || answered.eibi.some((n) => stationNamed(n)?.slug === station);
  const name = station.slice("eibi:".length, station.length - eibi[1]!.length - 1);
  if (answered.eibi.some((n) => heldStationRow({ station: n, source: "eibi" }, name))) return true;
  const catalog = stationNamed(name)?.slug;
  return catalog !== undefined && answered.slugs.includes(catalog);
}

function stationColumns(
  procedure: "submit" | "submitGroup",
  pick: PickInput,
  answered: Answered,
  listed?: readonly ListedBroadcast[] | null,
  priyom?: readonly PriyomTx[] | null,
) {
  const { station } = pick;
  const none = { pickStation: null, pickStationRefused: null, pickStationRefusedKey: null, pickStationAnswered: null };
  if (station === undefined) return none;
  if (stationVouched(pick, listed, priyom))
    return { ...none, pickStation: station, pickStationAnswered: pickStationAnswered(station, answered) };
  if (station !== STATION_REFUSED) console.warn(`reports.${procedure}: pick station not on the air there then`);
  return {
    ...none,
    pickStationRefused: true,
    pickStationRefusedKey: station === STATION_REFUSED ? null : station,
  };
}

/**
 * A signal answer's txDetail and slot (#101): the channel signalChannel matched,
 * with the designator Priyom listed the slot under when it isn't the station's
 * own ("17529.875 F06a", #148), and the Priyom slot for a numbers station. Null
 * when the station wasn't on the air there.
 */
async function signalColumns(
  db: Db,
  slug: string,
  freqKhz: number,
  slotStartMs: number | undefined,
  now: number,
): Promise<{ txDetail: string; slot?: number } | null> {
  const designated = findStation(slug)?.priyom;
  const priyom = designated !== undefined ? await answerPriyom(db, now) : null;
  const channel = signalChannel(slug, freqKhz, slotStartMs, priyom, now);
  if (channel === null) return null;
  if (designated === undefined) return { txDetail: String(channel) };
  const designator = priyom?.find(
    (t) => t.startMs === slotStartMs && t.station === designated && t.khz !== null && Math.abs(freqKhz - t.khz) <= MATCH_KHZ,
  )?.designator;
  return { txDetail: designator ? `${channel} ${designator}` : String(channel), slot: slotStartMs };
}

export const reportsRouter = router({
  /**
   * Store one reception report. Over a limit, or about a receiver or station
   * the server can't vouch for, it answers { accepted: false } rather than an
   * error: the listener has nothing to fix, so nothing to show.
   *
   * The limits are counted in the database, not memory: Vercel's function
   * instances don't share memory. Two reports racing past the count can both
   * land; at these limits that's harmless. Per-listener limits only hold for
   * honest clients (the id is the browser's own); RECEIVER_REPORTS_PER_HOUR
   * is the one a script can't sidestep, and a per-IP rate limit belongs in
   * Vercel's firewall, since nothing here sees or stores addresses.
   */
  submit: publicProcedure.input(reportInput).mutation(async ({ ctx, input }) => {
    const now = Date.now();
    const { receiverHost, receiverPort, freqKhz } = input;
    // Only what the page could really have asked about: a listed receiver,
    // and a station the schedule had on that frequency just now (or the
    // beacon the schedule had on that band in the slot asked about, or the signal
    // station on the air there). From this server's cached copies; none fetches per
    // request, except Priyom's on a server that has no copy yet.
    const { slotStartMs, pick, askRule, askRegion, ...report } = input;
    let listed: readonly ListedBroadcast[] | undefined;
    // The slot kept with the answer: a beacon's, or a numbers station's Priyom transmission.
    let slot: number | undefined;
    // A signal answer's channel as the server matched it (signalColumns): stored as txDetail.
    let signalDetail: string | undefined;
    if (input.txKind === "beacon") {
      if (slotStartMs === undefined || !beaconSlotChecks(input.txName, freqKhz, slotStartMs, now))
        return { accepted: false };
      slot = slotStartMs;
    } else if (input.txKind === "signal") {
      const columns = await signalColumns(ctx.db, input.txName, freqKhz, slotStartMs, now);
      if (!columns) return { accepted: false };
      ({ txDetail: signalDetail, slot } = columns);
    } else {
      // A station Priyom drives is asked about as itself, never by EiBi's season name (#148 D9).
      if (namesPriyomStation(input.txName)) return { accepted: false };
      ({ listed } = await getSchedule());
      if (!scheduledRecently(listed, input.txName, freqKhz, now)) return { accepted: false };
    }
    const served = await servedList();
    if (!served || !findReceiver(served, receiverHost, receiverPort)) return { accepted: false };
    // Each kind counts only its own answers, so a signal answer doesn't block the
    // EiBi question on a frequency the station shares (WWV with BPM on 10 MHz,
    // #148 D12), nor the other way round. A beacon frequency carries a
    // new beacon every 10 s: each callsign is its own channel. Signal stations
    // share frequencies too (WWV and WWVH): each is its own.
    const sameChannel = { txKind: input.txKind, ...(input.txKind !== "eibi" && { txName: input.txName }) };
    if (!(await withinLimits(ctx.db, input, sameChannel, now))) return { accepted: false };
    // The pick station's lookups (a cold server's schedule load, Priyom's shared record) only
    // for an answer the limits take, then the limits again, so the lookups don't widen the
    // gap between counting this answer's channel and saving it (owner, 2026-12-06 run 19).
    const [pickSchedule, pickCopy] = await Promise.all([pickListed(pick), pickPriyom(ctx.db, pick, now)]);
    if ((pickSchedule !== undefined || pickCopy !== undefined) && !(await withinLimits(ctx.db, input, sameChannel, now)))
      return { accepted: false };
    // NCDXF's word on the beacon now, from this server's cached copy (null until it has one).
    const official =
      input.txKind === "beacon" ? (await getBeaconStatus())?.beacons.find((b) => b.call === input.txName) : undefined;
    // RBN's count for the last day this server has saved (never downloads here).
    const rbnDay = input.txKind === "beacon" ? await rbnDays.peek() : null;
    const rbn = rbnDay?.beacons.find((b) => b.call === input.txName);
    // Where the station could have been sent from (#72). A failure here costs
    // only the sites: the answer is kept (D1), and null means "lookup failed".
    let txSites: SiteCandidate[] | undefined;
    if (listed) {
      try {
        txSites = sitesHeard(listed, getSites(), input.txName, freqKhz, now);
      } catch (error) {
        console.warn("reports.submit: couldn't work out the transmitter sites:", error);
      }
    }
    await ctx.db.receptionReport.create({
      data: {
        ...report,
        // A signal station's detail is the channel the server matched, not the page's word nor
        // the dial (freqKhz keeps that), and the designator Priyom used when it isn't the
        // station's own ("17529.875 F06a").
        ...(signalDetail !== undefined && { txDetail: signalDetail }),
        // The slot is kept for beacons and Priyom's numbers stations only.
        ...(slot !== undefined && { slotStartMs: BigInt(slot) }),
        ...(official && { beaconStatus: official.off ? "OFF" : "OK" }),
        ...(rbn && rbnDay && { rbnSpots: rbn.spots, rbnDay: rbnDay.day }),
        ...(txSites && { txSites }),
        // The question's rule and region, for a station only; a region only with a rule.
        ...(input.txKind === "eibi" && askRule !== undefined && { askRule, ...(askRegion && { askRegion }) }),
        // Only a beacon's slot bounds when the pick was made (PICK_IN_SLOT_MS).
        ...pickColumns(
          "submit",
          pick,
          { ...input, slotStartMs: input.txKind === "beacon" ? slot : undefined },
          served,
          now,
          {
            slugs: input.txKind === "signal" ? [input.txName] : [],
            eibi: input.txKind === "eibi" ? input.txName.split(TX_NAME_SEPARATOR) : [],
          },
          pickSchedule,
          pickCopy,
        ),
      },
    });
    return { accepted: true };
  }),

  /**
   * Store a shared-frequency answer (#150): one "signal" report per station the
   * question named, outcomes from groupOutcomes, all sharing a new askGroup id
   * so analysis can tell they came from one question. Only when every station
   * is a distinct catalog station on the air on that frequency now, as for one
   * station's answer (signalColumns), and they are exactly the stations the
   * question names there (askedTogether), two to GROUP_MAX of them; else
   * nothing is stored. The listener's limit counts the group as one answer,
   * the receiver's counts its rows (withinLimits), and either refuses it if any
   * station it names was answered about here in SAME_CHANNEL_MS. Each row
   * carries the comment and Pick best's context.
   */
  submitGroup: publicProcedure.input(groupInput).mutation(async ({ ctx, input }) => {
    const now = Date.now();
    const { listenerId, receiverHost, receiverPort, freqKhz, mode, comment, pick, stations, answer } = input;
    const slugs = stations.map((s) => s.slug);
    if (slugs.length < 2 || new Set(slugs).size !== slugs.length) return { accepted: false };
    const outcomes = groupOutcomes(slugs, answer);
    if (!outcomes || outcomes.length === 0) return { accepted: false };
    const columns = await Promise.all(stations.map((s) => signalColumns(ctx.db, s.slug, freqKhz, s.slotStartMs, now)));
    if (columns.some((c) => c === null)) return { accepted: false };
    // Exactly the stations the question names there, not a set the page chose. Priyom's
    // schedule only when a named station runs on it, as for one station's answer: a
    // WWV/WWVH answer mustn't wait on a fetch it doesn't need (up to 10 s on a fresh
    // server). So a Priyom station the page left out isn't seen here; none shares a
    // channel with a catalog station today.
    const priyom = slugs.some((s) => findStation(s)?.priyom) ? await answerPriyom(ctx.db, now) : null;
    if (!askedTogether(slugs, freqKhz, priyom, now)) return { accepted: false };
    const served = await servedList();
    if (!served || !findReceiver(served, receiverHost, receiverPort)) return { accepted: false };
    const limits = () => withinLimits(ctx.db, input, { txKind: "signal", txName: { in: slugs } }, now, outcomes.length);
    if (!(await limits())) return { accepted: false };
    // The pick station's lookups only for an answer the limits take, then the limits again,
    // as for one answer (owner, run 19).
    const [pickSchedule, pickCopy] = await Promise.all([pickListed(pick), pickPriyom(ctx.db, pick, now)]);
    if ((pickSchedule !== undefined || pickCopy !== undefined) && !(await limits())) return { accepted: false };
    const picked = pickColumns(
      "submitGroup",
      pick,
      { receiverHost, receiverPort, freqKhz, txKind: "signal" },
      served,
      now,
      { slugs, eibi: [] },
      pickSchedule,
      pickCopy,
    );
    const askGroup = crypto.randomUUID();
    await ctx.db.receptionReport.createMany({
      data: outcomes.map(({ slug, outcome }, i) => {
        const { txDetail, slot } = columns[i]!;
        return {
          listenerId,
          receiverHost,
          receiverPort,
          freqKhz,
          mode,
          txKind: "signal",
          txName: slug,
          txDetail,
          outcome,
          ...(comment !== undefined && { comment }),
          ...(slot !== undefined && { slotStartMs: BigInt(slot) }),
          askGroup,
          ...picked,
        };
      }),
    });
    return { accepted: true };
  }),
});
