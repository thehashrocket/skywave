import { receiverKey, type Receiver } from "./kiwi-list";

/**
 * How Pick best came to choose the receiver a reception report is about
 * (issue #61): stored beside the answer so a later replay can compare
 * "spots near this receiver" with the order Pick best really walked, using
 * only what existed when it chose. Owner decisions D5/D6 (2026-11-18).
 */

/** Which button started the run. "better" lists the offered receiver first by hand, not by rank. */
export const PICK_SOURCES = [
  "beacon",
  "listen",
  "link",
  "drawer",
  "better",
  "search",
  "ghostnet",
  "browse",
  "signal",
  "station",
  "navtex",
  "map",
] as const;
export type PickSource = (typeof PICK_SOURCES)[number];

/**
 * Which rules made a report's context, stored with it as pickVersion so the
 * replay can tell them apart. None (null): PR #73, before the edge-case fixes
 * (a stale question could take a later run's context, case-variant hosts and
 * looser server checks); a tab loaded before a deploy keeps sending that
 * until reloaded. 2: those fixes (PR #74). 3: round 2, where an answer keeps
 * its question's context only if no choice was dropped since the question
 * appeared (a dial move away and back no longer keeps it), a beacon Listen
 * with no receiver list drops the earlier choice, and candidates must be
 * canonical. 4: the clock behind `pickedAtMs` counts from this page's
 * monotonic clock and is measured again after the computer's clock jumps
 * (lib/server-clock.ts), and a beacon question starts its plan over when the
 * offset changes. 5: a re-measure keeps the time shown unless it's over 2 s
 * off, every switch between the page's two clocks re-plans the beacon
 * question, a question whose turn is too old to be taken isn't asked, and a
 * pick made through a forward clock jump not yet re-measured loses its
 * context if the time then moves before a measurement (a change by hand
 * corrected; a sleep keeps it); the page asks for that measurement as soon as
 * it switches clocks. 6: the clock is measured to the millisecond (a server
 * time header) every 5 minutes and on wake, corrected whenever it's off by more
 * than its error (at least half a second), and any correction drops a held
 * pick's context; the gap timers run on the server's clock; beacon Listen
 * waits for a measurement while the clock is unsure. 7: a run can start from
 * station search's Pick best button (source "search"); the pick rules are
 * those of 6, so the #61 replay should group 6 and 7 as one rule set (owner,
 * station search build). 8: a run can start from a GhostNet row's Listen
 * (source "ghostnet", issue #91), ranked by the net's region (lib/ghostnet.ts);
 * again the pick rules are those of 6, so group 6, 7 and 8. GhostNet
 * frequencies rarely get a reception question (only when EiBi lists a station
 * there), so few rows will carry it (owner D11). 9: station search lists
 * what's on now when no name is typed (#109/#110), and its Pick best from
 * that list is source "browse"; "search" stays for a typed name (eng D9), so
 * #61 can tell browsing from searching. Pick rules are again those of 6:
 * group 6 to 9. 10: a run can start from a signal station's Listen (source
 * "signal", issues #99/#100), ranked by the path from the station's
 * transmitter (lib/signal-rank.ts): a panel row's Listen, or header Listen
 * while the dial is on a station the panel or a shared link picked and it's
 * on the air (the two aren't told apart); the pick rules are again those of 6, so
 * group 6 to 10. 11: a run tries receivers another Skywave listener already
 * holds (GET /held, #155) after the others, so the order it walks can differ
 * from `ranked`, whose positions rankPos still counts; the context doesn't
 * say which were held. Otherwise the pick rules are those of 6: group 6 to 11.
 * 12: a run can start from a broadcaster page's Listen (source "station",
 * #129): the page opens tuned with `pick=1`, and its Pick best button starts
 * the run, ranked by frequency as "search" is; the pick rules are again those
 * of 6, so group 6 to 12. 13: a run can start from a NAVTEX frequency in the
 * decode panel (source "navtex", #216) with nothing playing, ranked by
 * frequency as "search" is; the pick rules are again those of 6, so group 6 to 13.
 * 14: the better-receiver offer (source "better") also comes with a station on
 * the dial whose transmitter is known (a signal station's, or an EiBi
 * broadcaster's placed site), when another receiver passes more of
 * signal-rank's path tests than the one playing, with no 1 MHz move; such a
 * run lists the offered receiver first, then the rest by the path from that
 * transmitter (rankForSignal) instead of by listed SNR, and `ranked` (so
 * rankPos and candidates) is that list. A broadcast picked in Find a station
 * also gets the 12 dB SNR offer without the move. And Pick best for the dial
 * (sources "listen", "link", "search", "browse", "station") on a frequency
 * where one station with a known transmitter is on the air ranks by the path
 * from it (rankForSignal) instead of listed SNR and noise, so an EiBi
 * broadcast with a placed site is ranked as a signal station is, except that
 * it has no skip zone (PathRules: a receiver under 1,000 km isn't marked
 * down from 10 MHz up, in the ranking or the offer); one with no site, or a
 * group of transmitters spread over 300 km (left unplaced), and "drawer",
 * "beacon", "ghostnet", "navtex" and "signal" runs, are unchanged. The pick
 * rules are otherwise those of 6: group 6 to 14, and split runs at 14 for
 * anything that reads `ranked`'s order (rankPos, candidates). Which of the two
 * rankings a version 14 run used isn't stored (owner, 2026-12-03): the replay
 * infers it from the time, frequency, schedule and site table (TODOS.md,
 * "count pick version 14 in #61"), and a page that hadn't loaded them ranked
 * by SNR without saying so.
 * 15 (owner, 2026-12-03, after New York Radio on 6640 kHz gave FREITAL
 * static and no offer) changes which transmitter and reach a path ranking
 * uses, for the `better` offer and the same Pick best sources as 14: on a
 * frequency several stations share, the station picked in Find a station
 * (by a result's click or its Pick best) is judged alone while the dial
 * stays on its frequency and nothing else is picked there, where 14 used SNR; and an EiBi row Find a station
 * tunes in USB (for a picked one, the row clicked; aircraft and ship traffic, VOLMET, fax, coast guard: about a
 * ninth of b26's rows) is a utility station heard to 4,000 km
 * (UTILITY_MAX_KM) instead of 8,000. Group 6 to 15 as 14 says, splitting at
 * 14 and at 15 anything that reads `ranked`'s order; which station a v15 run
 * was judged by isn't stored either, and a shared-frequency pick can't be
 * inferred from the schedule alone (the station picked isn't saved).
 * 16: a run can start from a World map station's Tune (source "map") with
 * nothing playing. A row whose transmitter is known (a signal station's, or
 * the map site the row is drawn at: an EiBi site, or a catalog station's
 * place, which may be a country's centre) ranks by the path from it
 * (rankForSignal, no PathRules); otherwise the run ranks as "search" does.
 * Other sources are unchanged from 15: group 6 to 16 as 15 says, and read a
 * "map" run's `ranked` order by its own source.
 * 17 (owner, 2026-12-04) changes when a choice is kept, not how runs rank: a
 * run ranked for one station (Listen, link, search, browse, station page, a
 * World map Tune, the better-receiver offer) loses its context once the
 * station on the dial becomes another (a slot starting or ending, a Find a
 * station or map pick, the schedule arriving), and a map Tune keeps none
 * unless the dial names its row's own station and site. So a 17 answer's
 * context was ranked for the station on the dial when it was asked, with one
 * exception: a run that clears, as it starts, the signal pick it was ranked
 * for keeps that context while the dial then names another station, or none
 * (the WWV/WWVH group question); a map Tune of a row with no transmitter is
 * such a run when a signal pick was held. A 16 answer's may not have been.
 * Group 6 to 17 as 16 says.
 * 18 (owner, 2026-12-05) changes which station a "station" run is ranked for:
 * a broadcaster page's Listen link now names the page's station (`st`), and
 * its Pick best holds that station, when it's on the air there, as a Find a
 * station pick (searchPick), so on a frequency several stations share the run
 * is judged by that station's transmitter and reach where 17 judged whichever
 * station the dial named (SNR when none). The button waits up to 5 s for the
 * schedule (the full 5 s when Priyom's copy is missing; owner, run 20); a click with no schedule yet, or with the page's station off the
 * air there, ranks as 17 did. From 18 every run also records the station
 * whose transmitter it ranked by (`station`, stored as pickStation; owner,
 * 2026-12-05: what the ranking used, not what was picked), so those cases
 * show as another station or none; one the server's live schedule (never the
 * bundled copy) doesn't have on the air there then (an EiBi one from a single site and never its DRM
 * listing, as the page names it) is stored as none with pickStationRefused set and its key
 * kept as pickStationRefusedKey. A kept one is marked pickStationAnswered: whether
 * it is one of the stations the answer is about (owner, 2026-12-06 run 20; false is
 * unconfirmed, and real for a held pick the question doesn't name). A click whose clock was never measured since
 * its wait began (the 5 s wait ran out) ranks by listed SNR, naming none, as does one past the wait
 * with no Priyom copy (loading or failed) whose station isn't on the air there. 18 also holds a picked station across
 * its EiBi spellings ("New York Radio", "NEW YORK RADIO") for every source:
 * two spellings of it on that frequency from two sites at once now rank by
 * listed SNR (pickStation none) where 17 ranked by the picked spelling's site.
 * Otherwise other sources rank as before: group 6 to 18 as 17 says, and read
 * a "station" run's `ranked` order by its version.
 * The server still accepts 2 to 17 from tabs opened before those deploys.
 * Raise it whenever what the page records, or when it records it, changes.
 */
export const PICK_CONTEXT_VERSION = 18;

/** How many of the ranked list's receivers a report keeps, best first. */
export const MAX_CANDIDATES = 10;

/**
 * The most users a pick records; the list's own count has no upper bound, and
 * an operator's odd value mustn't cost the whole context (reports.submit
 * refuses more).
 */
export const MAX_USERS = 1_000;

export type PickContext = {
  /** PICK_CONTEXT_VERSION when it was made. */
  version: number;
  /** When Pick best tuned this receiver, by the server's clock (serverNow). */
  pickedAtMs: number;
  pickSource: PickSource;
  /** Its place in the ranked list the run was given, from 0; can be MAX_CANDIDATES or more. */
  rankPos: number;
  /** The first MAX_CANDIDATES of that list, as receiverKey (host:port, host lowercased). */
  candidates: string[];
  /** The dial when the run started: the list was ranked for this frequency. */
  freqKhz: number;
  /** From the public list at pick time, which refetches every 15 minutes. */
  lat?: number;
  lon?: number;
  snr: number | null;
  users: number;
  /**
   * The station the run ranked for (PickRun.station): a catalog slug, or
   * "eibi:<station>@<site>". Left out when it ranked by listed SNR or its own way.
   */
  station?: string;
};

/** The key a report names a receiver by: host lowercased, as reports.submit stores it. */
export const pickKey = (r: { host: string; port: number }) => receiverKey({ host: r.host.toLowerCase(), port: r.port });

/** The context for `chosen`, the receiver a run is about to tune from `ranked`. */
export function pickContext(
  ranked: readonly Receiver[],
  chosen: Receiver,
  pickSource: PickSource,
  freqKhz: number,
  pickedAtMs: number,
  station?: string | null,
): PickContext {
  const key = pickKey(chosen);
  return {
    version: PICK_CONTEXT_VERSION,
    // serverNow() carries half a millisecond when the clock offset came from an
    // odd round trip; the server takes whole milliseconds only.
    pickedAtMs: Math.round(pickedAtMs),
    pickSource,
    rankPos: ranked.findIndex((r) => pickKey(r) === key),
    candidates: ranked.slice(0, MAX_CANDIDATES).map(pickKey),
    freqKhz,
    ...(chosen.lat !== undefined && chosen.lon !== undefined && { lat: chosen.lat, lon: chosen.lon }),
    snr: chosen.snr,
    users: Math.min(chosen.users, MAX_USERS),
    ...(station && { station }),
  };
}
