import { covers, findReceiver, isFull, rankReceivers, receiverKey, type Receiver } from "./kiwi-list";
import type { Mode } from "./radio-types";
import { MAX_SIGNAL_KM, NIGHT_BELOW_KHZ, rankForSignal, signalFit, UTILITY_MAX_KM, type PathRules, type SignalFit } from "./signal-rank";
import { groupName, heldStationRow } from "./station-pages";
import { clickMode } from "./station-search";
import type { Transmitter } from "./signal-stations";
import type { SunPosition } from "./solar";

/**
 * The list's SNR is one figure for the whole HF range, not per frequency, so a
 * stronger receiver is only worth mentioning after a real move: at least this
 * far from where the playing receiver started (or where the listener last said
 * "Not now"). Picking a broadcast to hear skips this (anchorKhz null).
 */
export const JUMP_KHZ = 1_000;

/** How much stronger (listed HF SNR) another receiver must be: about two S-units. */
export const BETTER_SNR_DB = 12;

/** The station picked in Find a station, the frequency it tuned and the mode it tuned there. */
export type SearchPick = { station: string; khz: number; mode: Mode };

/** Why the playing receiver is badly placed for a transmitter (signal-rank's two path tests). */
export type PathFault =
  | { kind: "far"; km: number } // Past MAX_SIGNAL_KM, or a utility station's UTILITY_MAX_KM (and the position's slack).
  | { kind: "near"; km: number } // Inside the skip zone, from DAY_FROM_KHZ up (not for broadcasts: PathRules).
  | { kind: "light"; needs: "dark" | "day" }; // The path's midpoint has the wrong light for the frequency.

export type Suggestion = { target: Receiver; playing: Receiver } & (
  | { reason: "uncovered" } // The playing receiver can't tune the frequency.
  | { reason: "stronger"; gapDb: number } // Whole dB, rounded down so it never overstates.
  /** Better placed for the station on the dial (signal-rank): meets more of the path tests than the one playing. */
  | { reason: "path"; station: string; fault: PathFault }
);

/** A station on the dial whose transmitter is known: judge receivers by the path from it, not listed SNR. */
export type PathContext = { station: string; tx: Transmitter; sun: SunPosition; rules?: PathRules };

const met = (f: SignalFit) => Number(f.inRange) + Number(f.lightOk);

function faultOf(f: SignalFit, khz: number, rules: PathRules = {}): PathFault {
  // Out of range past the outer edge (a utility station's shorter one included) is too far; short of the inner one, the skip zone.
  const far = f.distanceKm! >= (rules.maxKm ?? MAX_SIGNAL_KM);
  if (!f.inRange) return far ? { kind: "far", km: f.distanceKm! } : { kind: "near", km: f.distanceKm! };
  // lightOk fails only below NIGHT_BELOW_KHZ (wants darkness) or from DAY_FROM_KHZ up (wants daylight).
  return { kind: "light", needs: khz < NIGHT_BELOW_KHZ ? "dark" : "day" };
}

/**
 * Whether to offer a better receiver for the dial's frequency. Never acts: the
 * page only shows the offer, and switching takes a click.
 *
 * A receiver the list doesn't know (typed in) gets no offer, since its range
 * and signal are unknown. The target is the best-ranked receiver that covers
 * the frequency, isn't the one playing, isn't full and isn't excluded (it
 * just refused, or the listener already said Not now to it).
 *
 * With a station's transmitter known (`path`), "best-ranked" is rankForSignal's
 * order, and the offer is made only when that receiver passes more of the path
 * tests (distance, the midpoint's light) than the one playing, whatever the
 * move; listed SNR isn't consulted. When the receiver playing or that one has
 * no position, the path can't judge them, so the offer falls back to the rule
 * without a station: a real move (or a pick) and one listed much stronger.
 */
export function suggestBetter(a: {
  receivers: readonly Receiver[];
  playing: { host: string; port: number };
  freqKhz: number;
  /** Where "a real move" is measured from; null when the listener just picked a broadcast here, which needs no move. */
  anchorKhz: number | null;
  exclude: (r: Receiver) => boolean;
  path?: PathContext | null;
}): Suggestion | null {
  const playing = findReceiver(a.receivers, a.playing.host, a.playing.port);
  if (!playing) return null;
  const playingKey = receiverKey(playing);
  const path = a.path ?? null;
  const pick = (ranked: readonly Receiver[]) => ranked.find((r) => receiverKey(r) !== playingKey && !isFull(r) && !a.exclude(r));
  const byPath = path ? pick(rankForSignal(a.receivers, path.tx, a.freqKhz, path.sun, null, path.rules)) : undefined;
  if (byPath && !covers(playing, a.freqKhz)) return { reason: "uncovered", target: byPath, playing };
  if (path && byPath) {
    const here = signalFit(playing, path.tx, a.freqKhz, path.sun, path.rules);
    const there = signalFit(byPath, path.tx, a.freqKhz, path.sun, path.rules);
    // Both placed: judged by the path alone. Either without a position: the path
    // can't judge it, so the listed-stronger rule below decides (owner, 2026-12-03).
    if (here.distanceKm !== null && there.distanceKm !== null) {
      if (met(there) <= met(here)) return null;
      return { reason: "path", station: path.station, fault: faultOf(here, a.freqKhz, path.rules), target: byPath, playing };
    }
  }
  const target = pick(rankReceivers(a.receivers, a.freqKhz));
  if (!target) return null;
  if (!covers(playing, a.freqKhz)) return { reason: "uncovered", target, playing };
  if (a.anchorKhz !== null && Math.abs(a.freqKhz - a.anchorKhz) < JUMP_KHZ) return null;
  if (target.snr === null || playing.snr === null) return null;
  const gap = target.snr - playing.snr;
  return gap >= BETTER_SNR_DB ? { reason: "stronger", gapDb: Math.floor(gap), target, playing } : null;
}

/**
 * A station whose transmitter the offer and Pick best can judge by, as the
 * hook takes it; `slug` keys it. `rules` carries the path tests' exceptions
 * (a schedule broadcast drops the skip zone).
 */
export type OfferStation = { slug: string; name: string; tx: Transmitter; rules?: PathRules };

/** A placed EiBi site as the page's schedule carries it (stations.ts PageSite). */
type Site = { lat: number; lon: number; group?: true };

/**
 * The station the dial is on, with a transmitter to judge receivers by, from
 * the rows on the air there (on-air.ts): null unless exactly one station is
 * on (WWV and WWVH, or two broadcasters, leave the offer to listed SNR). A
 * catalog station uses its own transmitter; an EiBi broadcaster its row's
 * site, when the schedule places one and its rows there agree on it. A
 * group of transmitters (`group`) counts as an approximate position. A
 * broadcaster's high power is often heard inside the skip zone, so its
 * nearby receivers aren't marked down for it (owner, 2026-12-03); a catalog
 * station keeps the full rules. An EiBi row Find a station tunes in USB
 * (clickMode: aircraft and ship traffic, VOLMET, fax, coast guard) is a
 * low-power utility station, heard to UTILITY_MAX_KM rather than
 * MAX_SIGNAL_KM (owner, 2026-12-03).
 *
 * `picked` is the station the listener chose in Find a station for this
 * frequency: on a shared one (New York Radio and San Francisco Radio on
 * 6640 kHz) its rows are the ones judged, as a picked signal station wins
 * over WWVH, and the mode Find a station tuned for the clicked row says
 * whether it's a utility station. Not on the air there, it changes nothing.
 * A DRM listing is never the station named (owner, 2026-12-05 run 16).
 */
export function stationOnDial(
  all: readonly { station: string; slug?: string; source: string; site?: string; khz: number; lang: string; mode?: Mode }[],
  sites: Readonly<Record<string, Site>> | undefined,
  catalog: (slug: string) => { slug: string; name: string; tx?: Transmitter } | undefined,
  picked?: SearchPick,
): OfferStation | null {
  const mine = picked === undefined ? [] : all.filter((r) => heldStationRow(r, picked.station));
  const rows = mine.length ? mine : all;
  const only = rows[0];
  // A held station's spellings are one station (heldStationRow); otherwise each name is its own.
  const name = mine.length ? picked!.station : only?.station;
  if (!only || new Set(rows.map((r) => r.slug ?? `eibi:${mine.length ? name : r.station}`)).size !== 1) return null;
  // Never a DRM listing ("… DIGITAL"), which no KiwiSDR decodes: alone on the dial, it ranks by
  // listed SNR, as the server refuses its key (owner, 2026-12-05 run 16).
  if (groupName(name!).drm) return null;
  if (only.slug) {
    const st = catalog(only.slug);
    if (st?.tx) return { slug: st.slug, name: st.name, tx: st.tx };
    if (only.source !== "eibi") return null;
  }
  const keys = new Set(rows.map((r) => r.site));
  const key = only.site;
  const site = key !== undefined && keys.size === 1 && sites && Object.hasOwn(sites, key) ? sites[key] : undefined;
  if (!site) return null;
  const tuned = mine.length ? picked!.mode : (only.mode ?? clickMode(only.khz, only.lang, only.station));
  const utility = tuned === "usb";
  return {
    slug: `eibi:${name}@${key}`,
    name: name!,
    tx: { lat: site.lat, lon: site.lon, label: key!, confidence: site.group ? "approx" : "known" },
    rules: utility ? { skipZone: false, maxKm: UTILITY_MAX_KM } : { skipZone: false },
  };
}

/**
 * The offer's opening sentence, before "Switch to a better receiver?". One
 * sentence: the button names the receiver offered, and the prompt's line is
 * reserved for about one line on a phone (owner, 2026-12-03).
 */
export function offerText(s: Suggestion, freqKhz: number): string {
  const khz = freqKhz.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (s.reason === "uncovered") return `${s.playing.name} can't tune ${khz} kHz.`;
  if (s.reason === "stronger") return `${s.target.name} is listed ${s.gapDb} dB stronger.`;
  const km = (n: number) => `${Math.round(n).toLocaleString("en-US")} km`;
  const f = s.fault;
  if (f.kind === "far") return `${s.playing.name} is ${km(f.km)} from ${s.station}'s transmitter, too far to hear it well.`;
  if (f.kind === "near")
    return `${s.playing.name} is only ${km(f.km)} from ${s.station}'s transmitter, inside its skip zone on ${khz} kHz.`;
  return `The path from ${s.station} to ${s.playing.name} is in ${f.needs === "dark" ? "daylight" : "darkness"}; ${khz} kHz needs ${f.needs === "dark" ? "darkness" : "daylight"}.`;
}
