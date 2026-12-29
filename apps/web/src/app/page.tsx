"use client";

import { type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Dial } from "@/components/Dial";
import { FrequencyReadout } from "@/components/FrequencyReadout";
import { MapPanel, type MapTuneResult } from "@/components/MapPanel";
import { Presets } from "@/components/Presets";
import { SectionBody, SectionHeading } from "@/components/SectionHeading";
import { ReceiverPicker, type Playing } from "@/components/ReceiverPicker";
import { SignalList } from "@/components/SignalList";
import { StationSearch } from "@/components/StationSearch";
import { SiteFooter } from "@/components/SiteFooter";
import { SMeter } from "@/components/SMeter";
import { SpanPicker } from "@/components/SpanPicker";
import { DecodePanel } from "@/components/DecodePanel";
import { IdentField } from "@/components/IdentField";
import { KIND_LABELS, KindIcon } from "@/components/KindIcon";
import { AudioSpectrum } from "@/components/AudioSpectrum";
import { BeaconStrip, focusBeaconStrip } from "@/components/BeaconStrip";
import { BeaconsSection } from "@/components/BeaconsSection";
import { GhostNetStrip, type GhostPick } from "@/components/GhostNetStrip";
import { focusSignalStations, SignalStations } from "@/components/SignalStations";
import { ListenHistory } from "@/components/ListenHistory";
import { ListenTabs } from "@/components/ListenTabs";
import { onKhz } from "@/lib/signal-panel";
import { rankForSignal } from "@/lib/signal-rank";
import { activeChannelAt, findStation, type SignalChannel, type SignalStation } from "@/lib/signal-stations";
import { usePriyomCopy, usePriyomSchedule } from "@/lib/use-priyom-schedule";
import { onAirSchedule, stationNamed, type OnAirRow } from "@/lib/on-air";
import { useSignalLastHeard } from "@/lib/use-signal-last-heard";
import { type Fold, loadFolded, saveFolded, type SectionId } from "@/lib/section-folds";
import { initialTab, type ListenTabId, loadTab, saveTab, shownTab, TAB_IDS } from "@/lib/listen-tabs";
import {
  eventEnd,
  eventStart,
  EVENTS,
  isTuned,
  onSlotFrequency,
  rankForRegion,
  WEEK_MS,
  type Occurrence,
  type Slot,
} from "@/lib/ghostnet";
import { rankForBeacon } from "@/lib/beacon-rank";
import { beaconOnBand, IBP_BANDS_KHZ, ibpBandIndex, SLOT_MS } from "@/lib/ibp";
import { serverClockSettled, serverClockSettles, serverNow, settleServerClock } from "@/lib/server-clock";
import { setAudioHold } from "@/lib/release-watch";
import { signalKind } from "@/lib/signal-kind";
import { sunPosition } from "@/lib/solar";
import { useBeaconStatus, useRbnQuiet } from "@/lib/use-beacon-status";
import { useServerTick } from "@/lib/use-server-tick";
import { Waterfall } from "@/components/Waterfall";
import { WideWaterfall } from "@/components/WideWaterfall";
import { PowerButton } from "@/components/PowerButton";
import { AUTO_LABEL, ReceiverChip } from "@/components/ReceiverChip";
import { TuningBar } from "@/components/TuningBar";
import { UtcClock } from "@/components/UtcClock";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { ReceptionPrompt } from "@/components/ReceptionPrompt";
import { listedOn, rankBroadcasts, scheduledBetween, scheduledOn, shortLabel, stationLine } from "@/lib/eibi";
import { type BroadRegion, broadRegionAt } from "@/lib/eibi-targets";
import { covers, findReceiver, placeName, rankReceivers, receiverKey, type Receiver } from "@/lib/kiwi-list";
import {
  MODE_LABELS,
  MODES,
  bandLabel,
  clampKhz,
  guessMode,
  inAmericas,
  inTuneRange,
  isMode,
  nearestKhz,
  PASSBANDS,
  tuningStepKhz,
  type Mode,
} from "@/lib/radio-types";
import { DEFAULT_KIWI_PORT, isKiwiProxyHost, parseReceiver } from "@/lib/receiver";
import { keepsArrowKeys, keepsLetterKeys, modeForKey, pageStepKhz, steppedKhz } from "@/lib/tuning-keys";
import { buildShareLink, parseShareLink } from "@/lib/share-link";
import { isPresetsHash } from "@/lib/preset-transfer";
import { sitePublic } from "@/lib/site";
import type { PickSource } from "@/lib/pick-context";
import { stationChangeCounts, usePickBest, WATCH_MS, type DialStation } from "@/lib/use-pick-best";
import { LIST_FAILED_TEXT, listFailed, useMapList, useReceiverList } from "@/lib/use-receiver-list";
import { useWorldMapLayers } from "@/lib/use-world-map-layers";
import { type HeardVia, type StationRow, type StationSite } from "@/lib/station-map-model";
import { noiseKey, rankByNoise } from "@/lib/noise-rank";
import { channelAtDial, lastShownMessage, type NavtexChannel, type NavtexGroup } from "@/lib/navtex";
import { useNoise } from "@/lib/use-noise";
import { useHeld } from "@/lib/use-held";
import { offerText, stationOnDial, type OfferStation, type SearchPick } from "@/lib/better-receiver";
import { useBetterReceiver } from "@/lib/use-better-receiver";
import { useMapAdmission } from "@/lib/use-map-admission";
import { useListenCount } from "@/lib/use-listen-count";
import { useListenHistory, type ListenAt } from "@/lib/use-listen-history";
import { historyStation, type HeldStation, type ListenDetails } from "@/lib/listen-history";
import { forgetListenPress, noteListenPress, useListenTracking } from "@/lib/use-listen-tracking";
import { eibiLanguageFor, firstPicks, regionForTimeZone } from "@/lib/first-picks";
import { signalAsk, signalGroupAsk, type BeaconPick, type GroupAnswer, type Outcome } from "@/lib/reception";
import { useRadio, type DecodedOrigin } from "@/lib/use-radio";
import type { LatLon } from "@/lib/great-circle";
import { useReceptionPrompt } from "@/lib/use-reception-prompt";
import { useSubmitGroupReport, useSubmitReport } from "@/lib/use-submit-report";
import { useNextSeasonHints, useSchedule } from "@/lib/use-schedule";
import { groupName, heldStationRow, khzText, stationSlug } from "@/lib/station-pages";
import { clickMode } from "@/lib/station-search";
import { useSolarClock } from "@/lib/use-solar-clock";
import { bandAt, DEFAULT_SPAN, nextView, spanKhz, type SpanStep, type WideView } from "@/lib/wide-view";

/** The frequencies that count as on a signal station: `khz` (what's tuned) and its catalog channels. */
const stationKhzs = (station: SignalStation, khz: number) => [...new Set([khz, ...station.channels.map((c) => c.khz)])];

// The last receiver that played, however it was reached. It seeds Back on the
// next visit; it no longer picks the receiver (Auto does, unless one is pinned).
const STORAGE_KEY = "skywave.receiver";
// The receiver the listener pinned, saved once it plays. Its own key, so a
// save from before pins existed never reads as one.
const PIN_KEY = "skywave.pin";
const TUNING_KEY = "skywave.tuning";
// "off" once the listener turns the A/U/L/C mode keys off (WCAG 2.1.4, #89 D3); absent means on.
const LETTER_KEYS_KEY = "skywave.letterKeys";
const DEFAULT_TUNING = { freqKhz: 10_000, mode: "am" as Mode };
// The longest a station page's Pick best waits for the schedule before showing anyway (owner, 2026-12-05).
const LINK_PICK_WAIT_MS = 5_000;
// How long the dial rests before the frequency is saved.
const SAVE_TUNING_MS = 500;
const CW_PITCH_KHZ = 0.7;

/**
 * `fromList` marks a receiver from the public list, which the service dials
 * public-only; `secure` one that serves https only, dialed over wss://.
 */
type Saved = { host: string; port: string; fromList?: boolean; secure?: boolean };

/** A receiver to switch to: one from the list, or one heard earlier. */
type Target = { host: string; port: number; secure?: boolean; name?: string };

/** A receiver that played, so Back can return to it exactly as it was dialed. */
type Heard = { host: string; port: number; fromList: boolean; secure: boolean; label: string };

/** The last two receivers that played, for Back. */
type History = { last: Heard | null; previous: Heard | null };

/**
 * What the Receiver and Port fields hold. Separate from the receiver the page
 * is tuned to, so typing while listening never changes where dial moves go;
 * only Listen, Enter or Switch commits it.
 */
type Draft = { host: string; port: string; fromList: boolean; secure: boolean };

const BLANK_DRAFT: Draft = { host: "", port: String(DEFAULT_KIWI_PORT), fromList: false, secure: false };

function draftOf(r: Heard): Draft {
  return { host: r.host, port: String(r.port), fromList: r.fromList, secure: r.secure };
}

/** The newest receiver in the history that isn't the one with this key. */
/** The same receiver, whatever the case of its host (the service answers lowercased). */
function sameReceiver(a: { host: string; port: number | string }, b: { host: string; port: number | string }) {
  return a.host.toLowerCase() === b.host.toLowerCase() && Number(a.port) === Number(b.port);
}

function otherThan(h: History, key: string | undefined): Heard | null {
  return [h.last, h.previous].find((r) => r && receiverKey(r) !== key) ?? null;
}

function loadReceiver(): Saved {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    // Anything could be stored here (an old format, a hand edit); use only a
    // value with the shape we write.
    const r: unknown = raw ? JSON.parse(raw) : null;
    if (r && typeof r === "object" && "host" in r && "port" in r) {
      const { host, port, fromList, secure } = r as Record<string, unknown>;
      // A receiver behind kiwisdr.com's proxy, saved before #277, would be refused on every Listen.
      if (typeof host === "string" && typeof port === "string" && !isKiwiProxyHost(host)) {
        return { host, port, ...(fromList === true && { fromList }), ...(secure === true && { secure }) };
      }
    }
  } catch {
    /* storage unavailable or unreadable; fall through */
  }
  return { host: "", port: String(DEFAULT_KIWI_PORT) };
}

function saveReceiver(r: Saved) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(r));
  } catch {
    /* ignore */
  }
}

/** The frequency and mode last tuned, or the default for a first visit or a value we didn't write. */
function loadTuning(): { freqKhz: number; mode: Mode } {
  try {
    const raw = localStorage.getItem(TUNING_KEY);
    const t: unknown = raw ? JSON.parse(raw) : null;
    if (t && typeof t === "object" && "freqKhz" in t && "mode" in t) {
      const { freqKhz, mode } = t as Record<string, unknown>;
      if (typeof freqKhz === "number" && inTuneRange(freqKhz) && isMode(mode)) return { freqKhz, mode };
    }
  } catch {
    /* storage unavailable or unreadable; fall through */
  }
  return DEFAULT_TUNING;
}

function saveTuning(t: { freqKhz: number; mode: Mode }) {
  try {
    localStorage.setItem(TUNING_KEY, JSON.stringify(t));
  } catch {
    /* ignore */
  }
}

/**
 * A phone with no keyboard: touch only, no hover, narrow. globals.css hides the
 * A/U/L/C switch there, so the keys are off there too: a single-letter shortcut
 * never runs without its off switch in view (WCAG 2.1.4). Keep it the same as the CSS.
 */
const PHONE_QUERY = "(max-width: 520px) and (pointer: coarse) and (hover: none)";
const onPhone = () => typeof window !== "undefined" && window.matchMedia?.(PHONE_QUERY).matches === true;

function loadLetterKeys(): boolean {
  try {
    return localStorage.getItem(LETTER_KEYS_KEY) !== "off";
  } catch {
    return true;
  }
}

function saveLetterKeys(on: boolean) {
  try {
    if (on) localStorage.removeItem(LETTER_KEYS_KEY);
    else localStorage.setItem(LETTER_KEYS_KEY, "off");
  } catch {
    /* storage unavailable; the choice still holds this visit */
  }
}

function forgetReceiver() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/** The pinned receiver, or null (Auto) for none or anything we didn't write. */
function loadPin(): Heard | null {
  try {
    const raw = localStorage.getItem(PIN_KEY);
    const p: unknown = raw ? JSON.parse(raw) : null;
    if (p && typeof p === "object") {
      const { host, port, label, fromList, secure } = p as Record<string, unknown>;
      // A pin on a receiver behind kiwisdr.com's proxy (before #277) loads as Auto: it would refuse every Listen.
      if (
        typeof host === "string" &&
        host.trim() &&
        !isKiwiProxyHost(host) &&
        typeof port === "number" &&
        validPort(port) === String(port)
      ) {
        return {
          host,
          port,
          fromList: fromList === true,
          secure: secure === true,
          label: typeof label === "string" && label.trim() ? label : host,
        };
      }
    }
  } catch {
    /* storage unavailable or unreadable; fall through */
  }
  return null;
}

function savePin(p: Heard) {
  try {
    localStorage.setItem(
      PIN_KEY,
      JSON.stringify({
        host: p.host,
        port: p.port,
        label: p.label,
        ...(p.fromList && { fromList: true }),
        ...(p.secure && { secure: true }),
      }),
    );
  } catch {
    /* ignore */
  }
}

function forgetPin() {
  try {
    localStorage.removeItem(PIN_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * A port the service can dial, as typed; anything else (0, 70000, empty) is the
 * Kiwi default. Digits only: Number() would also read a stored "0x1F90" or "1e3".
 */
function validPort(raw: string | number): string {
  const text = String(raw).trim();
  const p = /^\d+$/.test(text) ? Number(text) : NaN;
  return p >= 1 && p <= 65_535 ? String(p) : String(DEFAULT_KIWI_PORT);
}

/** The draft with a pasted URL split into host and port; a bare hostname keeps the scheme it had. */
function parseDraft(d: Draft): Draft {
  const parsed = parseReceiver(d.host);
  return {
    host: parsed.host,
    port: validPort(parsed.port ?? d.port.trim()),
    fromList: d.fromList,
    secure: parsed.secure ?? d.secure,
  };
}

function listSource(fromList: boolean) {
  return fromList ? { source: "list" as const } : {};
}

function wss(secure: boolean) {
  return secure ? { secure: true as const } : {};
}

/** The World map heading's fold toggle: where focus returns from the drawer opened by Browse receivers (D29, E3). */
function focusMapHeading() {
  document.querySelector<HTMLElement>("#map-heading button")?.focus();
}

/** False until `on` is first true, then true for good. */
function useLatch(on: boolean): boolean {
  const [latched, setLatched] = useState(false);
  // Set during render (React re-renders at once), so there's no frame with it still false.
  if (on && !latched) setLatched(true);
  return latched || on;
}

/**
 * Where the receiver's own waterfall looks for this width and frequency. It
 * holds still while the frequency moves inside it (the same object), so only
 * a move near an edge, or another width, asks the receiver for a new view.
 */
function useWideView(step: SpanStep, freqKhz: number): WideView | null {
  const [view, setView] = useState<WideView | null>(null);
  const next = nextView(step, freqKhz, view);
  if (next !== view) setView(next);
  return next;
}

const STATE_TEXT = {
  idle: "Not listening",
  connecting: "Connecting…",
  listening: "Listening",
  stopped: "Stopped",
  error: "Problem",
} as const;

/**
 * How long a receiver plays before its band scan starts and its own waterfall
 * is asked for (both are streams on the volunteer's Kiwi): long enough that a
 * quick switch or a receiver refusing apps (about 10 s in) isn't asked for
 * nothing. The radio service caches each receiver's scan.
 */
const AUTO_SCAN_MS = 10_000;

/**
 * The radio service ends a listen after an hour (MAX_SESSION_MINUTES), so a tab
 * left open doesn't hold a volunteer's channel. In its last 5 minutes the status
 * row says so and offers Keep listening, which asks for another hour on the same
 * receiver (engagement review #7). The service takes it only this close to the end.
 */
const LIMIT_WARN_MS = 5 * 60_000;

/** The Decode choice under the mode buttons (#216): one decoder at a time, or none. */
const DECODE_CHOICES = [
  [null, "Off"],
  ["rtty", "RTTY"],
  ["navtex", "NAVTEX"],
] as const;

export default function ListenPage() {
  const radio = useRadio();
  const { decodeState, setDecode, clearDecoded, clearDecodedOn } = radio;
  const { status, meter, tune, refusal } = radio;
  const sun = useSolarClock();
  // The receiver the page is tuned to (or last was): where dial retunes go.
  // Only a tune sets it; the fields edit `draft`.
  const [host, setHost] = useState("");
  const [port, setPort] = useState(String(DEFAULT_KIWI_PORT));
  // Whether that receiver came from the public list (the service dials it public-only).
  const [fromList, setFromList] = useState(false);
  // Whether that receiver serves https only, dialed over wss://.
  const [secure, setSecure] = useState(false);
  // The Receiver and Port fields. Typing a host clears fromList and secure, typing a port clears fromList.
  const [draft, setDraft] = useState<Draft>(BLANK_DRAFT);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  // The receiver the listener chose; null is Auto (Listen picks the best for the frequency).
  const [pin, setPin] = useState<Heard | null>(null);
  const pinRef = useRef(pin);
  pinRef.current = pin;
  // The Back history. It changes only when a different receiver starts
  // playing, so retunes and errors keep it. Pick best reads it too, to return
  // to a receiver the page has moved on from.
  const [heard, setHeard] = useState<History>({ last: null, previous: null });
  const heardRef = useRef(heard);
  heardRef.current = heard;
  const [freqKhz, setFreqKhz] = useState(DEFAULT_TUNING.freqKhz);
  const [mode, setMode] = useState<Mode>(DEFAULT_TUNING.mode);
  // The mode a decoder was last on in, kept after it's turned off until the mode changes, so the
  // Decode RTTY switch just unticked in AM or CW doesn't vanish from under keyboard focus (#179).
  const [decodeSeenIn, setDecodeSeenIn] = useState<Mode | null>(null);
  const decodeSeenNext = decodeState !== null ? mode : decodeSeenIn === mode ? mode : null;
  if (decodeSeenNext !== decodeSeenIn) setDecodeSeenIn(decodeSeenNext);
  // Nor while it holds focus: a letter key (A, C) can change the mode with focus on it (#179, owner D4).
  const [decodeFocused, setDecodeFocused] = useState(false);
  // The decoder the Decode choice shows as on: none after an error, so it can be chosen again.
  const decodeOn = decodeState === null || decodeState.state === "error" ? null : decodeState.mode;
  // NAVTEX is offered where the service runs it, or before one has said; and while it's on or the
  // choice holds focus, so it never vanishes from under the listener (#179, #216).
  const navtexOffered =
    decodeOn === "navtex" || decodeFocused || radio.decodeModes === null || radio.decodeModes.includes("navtex");
  // Not until the saved tuning is restored: saving first would overwrite it with the default.
  const [tuningRestored, setTuningRestored] = useState(false);
  const [volume, setVolume] = useState(0.8);
  const [letterKeys, setLetterKeys] = useState(true);
  // The World map's fold (collapsible sections, D32): open in the server's render, then
  // this browser's saved fold before the first paint (below), so a returning listener
  // never sees it open and collapse.
  const [folded, setFolded] = useState<ReadonlySet<SectionId>>(() => new Set());
  // The tab shown under the waterfall (#242): Find a station in the server's render, then
  // before the first paint what a link opens for this visit, else the tab last chosen. A
  // Saved list link (Presets reads it, on a public site) opens Saved, as it did once Presets
  // took it; chosen here, before the first paint, the remembered tab never flashes first.
  const [tab, setTab] = useState<ListenTabId>("find");
  useLayoutEffect(() => {
    setFolded(loadFolded());
    // Read before the mount effect clears the query, and before Presets clears the fragment.
    const savedLink = sitePublic() && isPresetsHash(window.location.hash);
    setTab(savedLink ? "saved" : initialTab(parseShareLink(window.location.search), loadTab()));
  }, []);

  const foldOf = (id: SectionId): Fold => ({
    folded: folded.has(id),
    onToggle: () => {
      const nowFolded = !folded.has(id);
      const shown = new Set(folded);
      // What's remembered changes by this one section, read afresh: another browser tab
      // may have saved since this one loaded.
      const saved = new Set(loadFolded());
      for (const set of [shown, saved]) {
        if (nowFolded) set.add(id);
        else set.delete(id);
      }
      setFolded(shown);
      saveFolded(saved);
    },
  });
  const [browseOpen, setBrowseOpen] = useState(false);
  // The receiver drawer under the header strip: the Receiver field, Pick best, the map and the table.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  // The drawer was opened by the World map's Browse receivers (DD19): Back to map shows, and closing returns focus there (D29).
  const [fromMap, setFromMap] = useState(false);
  const fromMapRef = useRef(false);
  fromMapRef.current = fromMap;
  // Set when Pick best had no list to rank, shown in the status row. A fresh
  // object each press, so it's the newest message again; the text follows the
  // list as it loads or fails. `from` names the control to press again: after
  // the error link, Listen would redial the receiver that just failed.
  const [pageMessage, setPageMessage] = useState<{
    from: "listen" | "link" | "search" | "browse" | "station" | "map" | "clock";
  } | null>(null);
  // A beacon or GhostNet Listen's message, whose strips are outside the drawer (#236):
  // if the list fails, the drawer opens where the message points. Kept apart from the
  // message, so dropping it never makes the message newest again on the status row.
  const [drawerAsk, setDrawerAsk] = useState(false);
  // A broadcaster page's Listen (#129) opened this page with `pick=1`: the status row
  // offers Pick best for that frequency, whatever is pinned, until something plays or
  // the dial moves. A link can't start audio, so it's the listener's click. `station`
  // is the page's slug (`st`): at the click, the station of that slug on the air there
  // is held as a Find a station pick is, so a shared frequency ranks for it, in the
  // link's mode (`mode`, its row's), whatever the dial's mode by the click (owner,
  // 2026-12-06 run 20).
  const [linkPick, setLinkPick] = useState<{ khz: number; mode: Mode; station?: string } | null>(null);
  // A link naming its station holds its button for the schedule and the measured server
  // clock, which says who is on the air (owner, 2026-12-05), but never longer than
  // LINK_PICK_WAIT_MS: a request that hangs instead of failing mustn't keep it disabled.
  const linkStation = linkPick?.station !== undefined;
  const [linkWaitOver, setLinkWaitOver] = useState(false);
  // Whether the clock was measured when the wait last ended (false if it never was).
  const [linkClockReady, setLinkClockReady] = useState(serverClockSettled);
  // Bumped by a click that finds the clock gone back to the computer's (a sleep or a
  // change by hand since): the wait starts over, as on a cold load (owner, 2026-12-05).
  const [linkWaitRound, setLinkWaitRound] = useState(0);
  // serverClockSettles() when this round of the wait began: one measured since, even after
  // the wait ran out, counts as measured at the click (owner, 2026-12-05 run 17).
  const linkSettlesRef = useRef(0);
  useEffect(() => {
    if (!linkStation) return;
    let live = true;
    linkSettlesRef.current = serverClockSettles();
    setLinkWaitOver(false);
    setLinkClockReady(serverClockSettled());
    const t = setTimeout(() => setLinkWaitOver(true), LINK_PICK_WAIT_MS);
    // Resolves once settled, or at the limit unsettled (the wait is over then anyway).
    void settleServerClock(LINK_PICK_WAIT_MS).then(() => {
      if (live) setLinkClockReady(serverClockSettled());
    });
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [linkStation, linkWaitRound]);
  // Why the service refused the listener's own switch, while the old station plays on (#144).
  const [refusedNote, setRefusedNote] = useState<string | null>(null);
  // Where focus goes when the error link starts a run and goes away.
  const statusRef = useRef<HTMLDivElement>(null);
  // The sticky tuning bar (#90) shows once this group has scrolled up under it.
  const modeGroupRef = useRef<HTMLDivElement>(null);
  // Set by a Listen/Stop press in the tuning bar, read once by the submit it starts.
  const submitFromBar = useRef(false);
  // A Listen from the tuning bar still starting, as the listener-action count it started at:
  // if it ends in an error with nothing done since, the status row says why (D16). Null: none.
  const barListen = useRef<number | null>(null);

  useEffect(() => {
    const p = loadPin();
    if (p) {
      setHost(p.host);
      setPort(String(p.port));
      setFromList(p.fromList);
      setSecure(p.secure);
      setPin(p);
      setDraft(draftOf(p));
    }
    // The last receiver heard doesn't pin anything; Back offers it.
    const last = loadReceiver();
    if (last.host) {
      const port = Number(validPort(last.port));
      setHeard({
        last: {
          host: last.host,
          port,
          fromList: last.fromList === true,
          secure: last.secure === true,
          label: last.host,
        },
        previous: null,
      });
    }
    // A shared link (lib/share-link) says where to tune: it wins over what
    // this browser saved, and over a first visit's open list, so Listen is
    // the next click. Nothing plays until then.
    const shared = parseShareLink(window.location.search);
    const linked = shared?.receiver;
    if (linked) {
      // Pinned like a receiver chosen from the table, and saved only once it
      // plays. Dialed public-only, like the list: the link came from someone else.
      const h: Heard = { ...linked, fromList: true, label: linked.host };
      setHost(h.host);
      setPort(String(h.port));
      setFromList(true);
      setSecure(h.secure);
      setPin(h);
      setDraft(draftOf(h));
    }
    // First visit: the drawer stays shut so the dial and Listen are on the first
    // screen (Listen on Auto picks a receiver), but the list inside is open, so
    // "change" shows something to pick from.
    // A link that only names a tab (#242) tunes nothing: a first visit's list still opens.
    const tunes = shared && (shared.freqKhz !== undefined || shared.mode || shared.receiver || shared.signal);
    const firstVisit = !p && !last.host && !tunes;
    setBrowseOpen(firstVisit);
    setLetterKeys(loadLetterKeys());
    const t = loadTuning();
    // A link naming a signal station (#100) tunes it (its frequency now, when the link
    // gives none) and marks it in the Signal stations panel, so Listen ranks by its path.
    const station = shared?.signal ? findStation(shared.signal) : undefined;
    const linkKhz = shared?.freqKhz;
    // The link's frequency, if it's one of the station's catalog channels; else its channel now
    // (a day/night station's by the sun: EiBi's switch times aren't loaded yet at mount, #168;
    // Listen links always carry the frequency, so only a hand-made link lands here; #171).
    const linkCh = linkKhz === undefined ? undefined : station?.channels.find((c) => onKhz(linkKhz, c.khz));
    const stationCh = station && linkKhz === undefined ? activeChannelAt(station, serverNow()) : null;
    const startKhz = linkKhz ?? stationCh?.khz ?? t.freqKhz;
    setFreqKhz(startKhz);
    const startMode = shared?.mode ?? linkCh?.mode ?? stationCh?.mode ?? t.mode;
    setMode(startMode);
    if (station) setScrollToSignals(true);
    if (shared?.pick) setLinkPick({ khz: startKhz, mode: startMode, ...(shared.station && { station: shared.station }) });
    // Header Listen ranks by the station's path only when the dial is on a frequency of
    // it: a catalog channel, its channel now, or (for a numbers station, whose
    // frequencies come from Priyom's schedule) the one the link gives. A station off the
    // air for good, a numbers station named without its frequency, or a frequency that
    // isn't the station's just brings the panel into view.
    const onStation =
      linkKhz === undefined ? stationCh !== null : linkCh !== undefined || station?.priyom !== undefined;
    if (station?.tx && station.schedule.kind !== "defunct" && onStation)
      setSignalPick({ slug: station.slug, khzs: stationKhzs(station, startKhz), listened: false });
    setTuningRestored(true);
    if (shared) {
      // Applied once: a reload then keeps whatever the listener tunes to next.
      try {
        window.history.replaceState(window.history.state, "", window.location.pathname);
      } catch {
        /* ignore */
      }
    }
  }, []);

  // Remember where the dial rests, listening or not, for the next visit.
  useEffect(() => {
    if (!tuningRestored) return;
    const timer = setTimeout(() => saveTuning({ freqKhz, mode }), SAVE_TUNING_MS);
    return () => clearTimeout(timer);
  }, [freqKhz, mode, tuningRestored]);

  const live = status.state === "listening" || status.state === "connecting";
  // A tune from idle or an error is under way before the service says so;
  // the form treats it as connecting.
  const starting = radio.tuning && !live;
  const busy = live || starting;
  // Audio from the receiver playing is reaching the speakers (not just a connection).
  const playingAudio = status.state === "listening" && radio.heardAudio;
  // Shown only while a receiver plays: a Listen press resumes the sound itself.
  const soundPaused = status.state === "listening" && radio.audioSuspended;
  const shownState = starting ? "connecting" : status.state;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  // The update bar waits while anything is starting or playing, since a reload
  // would end it (#225); leaving the player lets it show on the next page.
  useEffect(() => setAudioHold(busy), [busy]);
  useEffect(() => () => setAudioHold(false), []);

  // Coalesce rapid dial drags into at most ~8 retunes a second.
  const pending = useRef<{ freqKhz: number; mode: Mode } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tuning = useRef({ host, port, fromList, secure });
  tuning.current = { host, port, fromList, secure };

  const sendRetune = useCallback(
    (next: { freqKhz: number; mode: Mode }) => {
      // While a tune starts, retune updates what it will send.
      if (!busy) return;
      pending.current = next;
      if (timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        const p = pending.current;
        // The attempt may have failed while we waited; a retune now would dial it again.
        // A retune with no receiver would only be refused.
        if (!p || !busyRef.current || !tuning.current.host.trim()) return;
        radio.retune({
          host: tuning.current.host.trim(),
          port: Number(tuning.current.port) || DEFAULT_KIWI_PORT,
          ...p,
          ...listSource(tuning.current.fromList),
          ...wss(tuning.current.secure),
        });
      }, 120);
    },
    [busy, radio],
  );

  // Goes up on everything the listener does to what's playing: a receiver chosen
  // (by hand, a typed address, Back), Pick best started, Stop, the dial, the mode,
  // beacon mode. Not on the drawer opened or closed (#236), nor on what a run does
  // by itself (its next receiver, a retry). A beacon Listen waiting on the clock goes ahead
  // only if it hasn't moved since the click, so it can never reopen a volunteer's
  // receiver after Stop or replace what the listener chose meanwhile.
  const acted = useRef(0);
  const changeFreq = useCallback(
    (khz: number, nextMode?: Mode) => {
      acted.current++;
      const m = nextMode ?? mode;
      setFreqKhz(khz);
      if (nextMode) setMode(nextMode);
      sendRetune({ freqKhz: khz, mode: m });
    },
    [mode, sendRetune],
  );

  // Copy link: where the dial is and, once a receiver has been tuned, which one.
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  const copyLink = () => {
    const rx = host.trim() ? { host: host.trim(), port: Number(port) || DEFAULT_KIWI_PORT, secure } : null;
    const url = buildShareLink(`${window.location.origin}${window.location.pathname}`, {
      freqKhz,
      // While a station page's offer shows (nothing plays yet), the link's own mode, so the
      // station is ranked as it is here (owner, 2026-12-06 run 20).
      mode: linkPick?.mode ?? mode,
      receiver: rx,
      signal: signalPick?.slug,
      // While a station page's offer shows, so whoever opens it gets the same offer and
      // station (owner, 2026-12-06 run 20).
      pick: linkPick !== null,
      station: linkPick?.station,
    });
    navigator.clipboard?.writeText(url).then(
      () => setCopied(true),
      () => window.prompt("Copy this link:", url),
    );
  };

  const changeMode = (m: Mode) => {
    acted.current++;
    setMode(m);
    sendRetune({ freqKhz, mode: m });
  };

  // Pull a host and port out of a pasted URL like http://f4kiy.ddns.net:8073/.
  const normalizeDraft = () => {
    const r = parseDraft(draft);
    setDraft(r);
    return r;
  };

  // Stable so Pick best's retry effect doesn't re-run on every frequency change.
  const latest = useRef({ freqKhz, mode });
  latest.current = { freqKhz, mode };

  // The service has answered every tune sent while it played, so its tuning is
  // what plays: move the dial back if it refused or failed the last one. A
  // move still queued goes out next and gets its own answer.
  const { settled } = radio;
  useEffect(() => {
    if (!settled || timer.current) return;
    if (settled.freqKhz !== undefined && settled.freqKhz !== latest.current.freqKhz) setFreqKhz(settled.freqKhz);
    if (settled.mode !== undefined && settled.mode !== latest.current.mode) setMode(settled.mode);
  }, [settled]);
  // What the receiver says it plays, for a map Tune's "Tuning to" (MapPanel): a new
  // value when a connecting receiver starts playing or the service has answered every
  // retune (settled); khz null when it stops or fails, so the line doesn't wait on.
  const [heardAt, setHeardAt] = useState<{ khz: number | null } | null>(null);
  const wasListening = useRef(false);
  useEffect(() => {
    const listening = status.state === "listening";
    if (listening && !wasListening.current) setHeardAt({ khz: status.freqKhz ?? null });
    else if (!listening && status.state !== "connecting") setHeardAt({ khz: null });
    wasListening.current = listening;
  }, [status]);
  useEffect(() => {
    if (settled?.freqKhz !== undefined) setHeardAt({ khz: settled.freqKhz });
  }, [settled]);
  // List names by host:port, so Back can say where it goes.
  const names = useRef(new Map<string, string>());
  /**
   * What a listener's own switch (pinTo) replaced: the pin and Receiver field,
   * for the receiver it switched to. Put back if the service refuses that
   * receiver while the station before it plays on (owner D7); dropped once the
   * switch is answered or another receiver is tuned (owner D2).
   */
  const switchUndo = useRef<{ to: Target; pin: Heard | null; draft: Draft } | null>(null);
  /** The tuning the last switch replaced, with its list tag and scheme: what a refused switch restores (owner D2). */
  const replaced = useRef<typeof tuning.current | null>(null);
  const tuneReceiver = useCallback(
    (r: Target, fromList: boolean) => {
      if (switchUndo.current && !sameReceiver(switchUndo.current.to, r)) switchUndo.current = null;
      if (!sameReceiver(tuning.current, r)) replaced.current = { ...tuning.current };
      // A dial retune still waiting on its timer would otherwise go to the old
      // receiver after this tune and switch the service back.
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      pending.current = null;
      if (r.name) names.current.set(receiverKey(r), r.name);
      setPageMessage(null);
      setRefusedNote(null);
      const secure = r.secure === true;
      tuning.current = { host: r.host, port: String(r.port), fromList, secure };
      setHost(r.host);
      setPort(String(r.port));
      setFromList(fromList);
      setSecure(secure);
      // Works while listening too: the radio service switches receivers.
      void tune({ host: r.host, port: r.port, ...latest.current, ...listSource(fromList), ...wss(secure) });
    },
    [tune],
  );
  // The dial can move during a run; only try receivers that still cover it.
  const coversDial = useCallback((r: Receiver) => covers(r, latest.current.freqKhz), []);
  /** Whether host:port is what the page is tuned to: the only receiver whose list tag and scheme we know. */
  const isTarget = useCallback((h: string, p: number) => {
    const t = tuning.current;
    return t.host === h && Number(t.port) === p;
  }, []);
  const provenance = useCallback(
    (h: string, p: number) => {
      const t = tuning.current;
      if (isTarget(h, p)) return { fromList: t.fromList, secure: t.secure };
      const { last, previous } = heardRef.current;
      const known = [last, previous].find((r) => r && r.host === h && r.port === p);
      return known ? { fromList: known.fromList, secure: known.secure } : { fromList: false, secure: false };
    },
    [isTarget],
  );
  // A switch the service refused before anything stopped (#144, owner D5-D8;
  // TODO "Restore the receiver after a refused switch"): the station in
  // stillOn plays on. Put the dial target back on it, or every dial move goes
  // to the refused receiver, and, for the listener's own switch, the pin and
  // Receiver field as they were before the click, with the reason. A Pick best
  // run moves on by itself (it reads the same refusal), retargeting the page.
  useEffect(() => {
    if (!refusal) return;
    if (!sameReceiver(tuning.current, refusal)) return;
    const { host: stillHost, port: stillPort } = refusal.stillOn;
    // The tuning the switch replaced knows the playing station's scheme even
    // while it was still connecting (it isn't in the heard history yet).
    const was = replaced.current;
    const { fromList: playingFromList, secure: playingSecure } =
      was && sameReceiver(was, refusal.stillOn) ? was : provenance(stillHost, stillPort);
    tuning.current = { host: stillHost, port: String(stillPort), fromList: playingFromList, secure: playingSecure };
    setHost(stillHost);
    setPort(String(stillPort));
    setFromList(playingFromList);
    setSecure(playingSecure);
    const undo = switchUndo.current;
    switchUndo.current = null;
    if (undo && sameReceiver(undo.to, refusal)) {
      setPin(undo.pin);
      setDraft(undo.draft);
      setRefusedNote(refusal.message || null);
    }
  }, [refusal, provenance]);
  // The switch was answered (it plays, or the receiver itself refused): nothing to put back later.
  useEffect(() => {
    const undo = switchUndo.current;
    if (!undo || !status.host || (status.state !== "listening" && status.state !== "error")) return;
    if (sameReceiver(undo.to, { host: status.host, port: status.port ?? DEFAULT_KIWI_PORT })) switchUndo.current = null;
  }, [status]);
  // Receivers already at Skywave's per-receiver cap (useHeld, below): Pick best tries them last.
  const heldRef = useRef<ReadonlySet<string>>(new Set());
  const isHeld = useCallback((r: Receiver) => heldRef.current.has(noiseKey(r)), []);
  const pickBest = usePickBest(status, tuneReceiver, coversDial, provenance, refusal, isHeld);
  // While Pick best runs (or watches), its run end counts its refusals.
  useListenTracking(status, radio.heardAudio, refusal, !pickBest.settled);
  const {
    cancel: cancelPickBest,
    stop: stopPickBest,
    start: startPicking,
    forgetOffFrequency,
    forget: forgetPick,
    detach: detachPick,
    followStation,
  } = pickBest;
  // A dial move off the frequency Pick best ranked for ends its claim on the
  // answer (issue #61), even if the dial comes back later.
  useEffect(() => forgetOffFrequency(freqKhz), [freqKhz, forgetOffFrequency]);
  const list = useReceiverList();
  const receivers = list.data?.receivers;
  const listGone = listFailed(list);
  // A failed list's message points at the Receiver field and Try again, in the drawer.
  // The beacon and GhostNet strips are outside it (#236), so their Listen's message opens
  // it: when pressed after the list failed, or when a list still loading then fails.
  // Once per message: closing the drawer while it shows, before or after the failure,
  // or during the beacon Listen's clock wait before it, leaves it closed (owner, #236
  // review rounds 3-4); the message itself stays. The opening effect sits by the status
  // row's message below: it opens only while this message is the one showing (round 5).
  useEffect(() => {
    if (pageMessage?.from !== "listen") setDrawerAsk(false);
  }, [pageMessage]);
  const drawerWasOpen = useRef(drawerOpen);
  // The beacon Listen waiting on the clock (its wait ticket, null for none), and whether
  // the drawer was closed during that wait. A ticket bumped since (the wait was
  // cancelled) no longer matches, so a later close isn't counted against it.
  const clockWaitTicket = useRef<number | null>(null);
  const closedDuringWait = useRef(false);
  useEffect(() => {
    if (drawerWasOpen.current && !drawerOpen) {
      setDrawerAsk(false);
      if (clockWaitTicket.current !== null && clockWaitTicket.current === beaconWait.current)
        closedDuringWait.current = true;
    }
    drawerWasOpen.current = drawerOpen;
  }, [drawerOpen]);
  // Each receiver's measured noise floor for the dial's band and this UTC
  // hour (issue #67): Pick best prefers a receiver quieter than its usual.
  const noise = useNoise(receivers, freqKhz);
  // Asked again whenever this page's receiver changes or stops, so one it just left stops reading as taken.
  const heldMine =
    (status.state === "listening" || status.state === "connecting") && status.host
      ? noiseKey({ host: status.host, port: status.port ?? DEFAULT_KIWI_PORT })
      : null;
  const held = useHeld(receivers, freqKhz, heldMine);
  heldRef.current = held;
  const noiseRef = useRef(noise);
  noiseRef.current = noise;
  // The station with a known transmitter on a frequency (transmitterAt, set once
  // the schedule is read further down), for Pick best's ranking.
  const transmitterAtRef = useRef<(khz: number) => OfferStation | null>(() => null);
  const lastSavedPin = useRef<Heard | null>(null);
  /**
   * Back to Auto. Only the choice changes: nothing is tuned or stopped, and
   * dial retunes keep going to the receiver that plays.
   */
  const clearPin = useCallback(() => {
    setPin(null);
    setDraft(BLANK_DRAFT);
    forgetPin();
    lastSavedPin.current = null;
  }, []);
  // IBP beacon mode (issue #59): the band strip under the map is open, and the map shows the beacons.
  const [beaconMode, setBeaconMode] = useState(false);
  // NCDXF's list of beacons off the air (#69), while beacon mode is on: marked in
  // the strip and dimmed on the map. They can still be picked and asked about, so
  // a listener can report one back on the air before the list catches up (owner).
  const offBeacons = useBeaconStatus(beaconMode);
  // And the beacons RBN's skimmers didn't spot all yesterday (#69 v2), marked the same way.
  const rbnQuiet = useRbnQuiet(beaconMode);
  // The beacon picked with Listen on the strip, its band, and when (server
  // time): the map draws its path, the strip follows it, and it's the only
  // beacon the reception prompt asks about. It lasts until the listener
  // retunes off its band or changes receiver (pickFrom, switchTo).
  const [beaconPick, setBeaconPick] = useState<(BeaconPick & { atMs: number }) | null>(null);
  if (beaconPick && ibpBandIndex(freqKhz) !== beaconPick.bandIndex) setBeaconPick(null);
  // The GhostNet net picked with Listen (#91), with its slots: it lasts while the
  // dial stays on any of that net's frequencies (following it to its next slot
  // keeps it, owner D11), past the window's end so the status row can say the
  // net is over, and ends like a beacon pick on a change of receiver.
  // It also ends once its net comes round again (nextStartMs), so a listener
  // parked on the frequency never sees a stale "has ended" (review D5).
  const [ghostPick, setGhostPick] = useState<(GhostPick & { slots: readonly Slot[]; nextStartMs: number }) | null>(
    null,
  );
  // Frequency only: moving to the next slot changes the dial and the mode in two steps.
  if (ghostPick && !ghostPick.slots.some((s) => onSlotFrequency(s, freqKhz))) setGhostPick(null);
  // The signal station picked with Listen or named by a shared link (#100), and the
  // frequencies that count as on it: it lasts while the dial stays on one, and ends
  // like the other picks on a change of receiver. Header Listen ranks by its path.
  // `listened`: it came from a Listen (a row's, or header Listen on it), not only a
  // link; only then is it asked about (#101: questions follow a Listen pick only).
  // `listenedKhz`: the frequency that Listen tuned. On another of the station's
  // channels that catalog stations share (WWV to 10 MHz from its 20 MHz Listen),
  // the listener could be hearing either, so #150's group question is asked there.
  const [signalPick, setSignalPick] = useState<{
    slug: string;
    khzs: readonly number[];
    listened: boolean;
    listenedKhz?: number;
  } | null>(null);
  if (signalPick && !signalPick.khzs.some((k) => onKhz(freqKhz, k))) setSignalPick(null);
  const signalPickRef = useRef(signalPick);
  signalPickRef.current = signalPick;
  // The signal pick a run cleared as it started, for the station-change check's
  // next look (stationChangeCounts): only that clear keeps the run's context.
  const runCleared = useRef<unknown>(null);
  // The station picked in Find a station and the mode it tuned, while the dial
  // stays on its frequency: on a shared frequency the better-receiver offer and
  // Pick best judge that one (stationOnDial). Kept in a ref too, since Pick best
  // starts in the same click. It wins over an earlier signal-station pick there
  // (transmitterAt). A later signal station's Listen ends it; a station page's Pick best
  // replaces it with that page's station, or ends it when that one isn't on the air there.
  const [searchPick, setSearchPick] = useState<SearchPick | null>(null);
  const searchPickRef = useRef<SearchPick | null>(null);
  if (searchPick && !onKhz(freqKhz, searchPick.khz)) {
    searchPickRef.current = null;
    setSearchPick(null);
  }
  // What's on the air at a frequency now, for the click below (set once the schedule is read).
  const onAirAtRef = useRef<(khz: number) => OnAirRow[]>(() => []);
  const noteSearchPick = useCallback(
    (picked: SearchPick | null) => {
      // Judged once, at the click: only a station on the air there now is held, so a
      // row that isn't on yet changes nothing, even once its slot starts.
      const mine = picked ? onAirAtRef.current(picked.khz).filter((r) => heldStationRow(r, picked.station)) : [];
      const pick = mine.length > 0 ? picked : null;
      const before = searchPickRef.current;
      searchPickRef.current = pick;
      setSearchPick(pick);
      if (!pick) return;
      // It ends a signal-station pick on that frequency unless it's that same station,
      // so the offer and the "Did you hear it?" question both follow the newest pick
      // (WWVH by name after WWV's Listen asks which was heard). A signal Listen's run
      // isn't tracked by followStation, so it's detached here: the answer is saved
      // without its context (#61). Runs ranked through transmitterAt detach themselves.
      if (signalPick?.khzs.some((k) => onKhz(pick.khz, k)) && !mine.some((r) => r.slug === signalPick.slug)) {
        setSignalPick(null);
        detachPick();
      } else if (before && onKhz(before.khz, pick.khz) && before.station !== pick.station) {
        // The same for an earlier Find a station pick of another station there, for
        // a run followStation doesn't track (owner, 2026-12-04: keep this check).
        detachPick();
      }
    },
    [signalPick, detachPick],
  );
  // The station-page offer stays until sound plays (owner, #129 ship review): a run that fails before any audio leaves it for another try.
  if (linkPick && (playingAudio || !onKhz(freqKhz, linkPick.khz))) setLinkPick(null);
  // A shared link naming a station brings the page to the panel once, after the first render.
  const [scrollToSignals, setScrollToSignals] = useState(false);
  useEffect(() => {
    if (!scrollToSignals) return;
    setScrollToSignals(false);
    focusSignalStations();
  }, [scrollToSignals]);
  // Priyom's numbers-station schedule for the panel; null while the server has none.
  const priyom = usePriyomSchedule();
  // The same with when it was fetched, for the merged schedule (#148): undefined while loading.
  const priyomCopy = usePriyomCopy();
  const signalHeard = useSignalLastHeard();
  // Asking skywave to choose (Pick best, blank Listen, the error link, the
  // better-receiver offer) is Auto, so a run that starts ends any pin. It's a
  // change of receiver too, which ends a beacon pick (beacon Listen sets its own after).
  // `station`: PickRun.station, given only by runs ranked through transmitterAt.
  const pickFrom = useCallback(
    (ranked: Receiver[], source: PickSource, known?: readonly Receiver[], station?: string | null) => {
      acted.current++;
      setPageMessage(null);
      setBeaconPick(null);
      setGhostPick(null);
      setSignalPick(null);
      // The dial is set before every run starts (beacon Listen sets it first), so this is what `ranked` is for.
      const cleared = signalPickRef.current;
      const started = startPicking(ranked, known, { source, freqKhz: latest.current.freqKhz, station });
      if (started) {
        clearPin();
        runCleared.current = cleared;
      }
      return started;
    },
    [startPicking, clearPin],
  );
  /**
   * Pick best from outside the Receivers section (a blank Listen, the error
   * link): with no list to rank, say why instead of reporting that nothing
   * covers the frequency.
   */
  const startPickBest = useCallback(
    (from: "listen" | "link" | "search" | "browse" | "station" | "map", bySnr = false): boolean => {
      acted.current++;
      if (receivers) {
        const khz = latest.current.freqKhz;
        // A station there with a known transmitter (a signal station, or an EiBi
        // broadcaster's placed site) is ranked by the path from it, as signal
        // Listen does, so the better-receiver offer doesn't argue with the pick.
        // `bySnr`: by listed SNR alone, naming no station.
        const station = bySnr ? null : transmitterAtRef.current(khz);
        const ranked = station
          ? rankForSignal(receivers, station.tx, khz, sunPosition(serverNow()), noiseRef.current, station.rules)
          : rankByNoise(rankReceivers(receivers, khz), noiseRef.current, khz);
        return pickFrom(ranked, from, undefined, station?.slug ?? null);
      }
      setPageMessage({ from });
      // The message points at the Receiver field and Try again, which are in the drawer.
      setDrawerOpen(true);
      return false;
    },
    [receivers, pickFrom],
  );
  /**
   * Pick best for a frequency named elsewhere (a Find a station note, a station
   * page's link), not wherever the dial has settled since (a refused retune
   * moves it back): set before the run starts, as beacon Listen does, since its
   * tunes read the dial from here.
   */
  const pickBestAt = useCallback(
    (
      khz: number,
      m: Mode,
      from: "search" | "browse" | "station" | "map",
      station?: string,
      bySnr = false,
      // The mode the station is held in, which sets its reach (a station page's link: its row's).
      heldMode: Mode = m,
    ): boolean => {
      const k = clampKhz(khz);
      noteSearchPick(station === undefined ? null : { station, khz: k, mode: heldMode });
      latest.current = { freqKhz: k, mode: m };
      setFreqKhz(k);
      setMode(m);
      // Nothing to try (no list, or nothing covers it): whatever plays is asked for
      // the frequency instead, so the dial settles on what really plays, as beacon Listen does.
      const started = startPickBest(from, bySnr);
      if (!started) sendRetune({ freqKhz: k, mode: m });
      return started;
    },
    [startPickBest, sendRetune, noteSearchPick],
  );
  // Beacon mode as last set; the strip can report it open again while open, which isn't a change.
  const beaconOn = useRef(false);
  const changeBeaconMode = useCallback((on: boolean) => {
    if (on !== beaconOn.current) acted.current++;
    beaconOn.current = on;
    setBeaconMode(on);
    if (!on) setBeaconPick(null);
  }, []);
  // The latest beacon Listen waiting on the clock; an earlier click that's still waiting does nothing.
  const beaconWait = useRef(0);
  /**
   * A schedule Listen (a beacon strip row or a GhostNet row): the dial to
   * `khz` in `m`, then Pick best over `rank(receivers)`. It's a listener
   * action, so it also drops a beacon Listen still waiting on the clock, list
   * or no list (#91 D10). Returns whether a run started.
   */
  const listenAt = useCallback(
    (
      khz: number,
      m: Mode,
      rank: (list: readonly Receiver[]) => Receiver[],
      source: PickSource,
      station?: string | null,
    ): boolean => {
      acted.current++;
      beaconWait.current++;
      // Set before the run starts: its tunes and coverage checks read the dial from here.
      latest.current = { freqKhz: khz, mode: m };
      setFreqKhz(khz);
      setMode(m);
      const started = receivers !== undefined && pickFrom(rank(receivers), source, receivers, station);
      if (receivers === undefined) {
        // With no list there's no run, but an earlier choice (an earlier
        // Listen's, on this frequency) mustn't ride along with this one's answer,
        // and a run still going mustn't note one for it either.
        detachPick();
        // The status row names the control to press again: a map Tune's says Tune.
        setPageMessage({ from: source === "map" ? "map" : "listen" });
        // A beacon or GhostNet Listen's message asks for the drawer once the list has failed (#236).
        setDrawerAsk(source === "beacon" || source === "ghostnet");
      }
      // Nothing to try (no list, nothing covers it, or every one just refused):
      // whatever plays moves to the new frequency instead. A GhostNet Listen
      // that starts nothing leaves no earlier pick's context on that receiver,
      // so a #61 answer isn't credited to a run for another frequency (review D2).
      if (!started && (source === "ghostnet" || source === "signal" || source === "navtex")) forgetPick();
      if (!started) sendRetune({ freqKhz: khz, mode: m });
      return started;
    },
    [receivers, pickFrom, sendRetune, forgetPick, detachPick],
  );
  /**
   * Listen on a strip row: the beacon on that band now, tuned in CW, through
   * Pick best with receivers ranked for where that beacon is (beacon-rank).
   */
  const listenToBeaconNow = useCallback(
    (band: number) => {
      const now = serverNow();
      const beacon = beaconOnBand(now, band);
      const khz = IBP_BANDS_KHZ[band]!;
      listenAt(khz, "cw", (list) => rankForBeacon(list, beacon, khz, sunPosition(now)), "beacon");
      // After the run starts, which ends any earlier pick.
      setBeaconPick({ call: beacon.call, bandIndex: band, atMs: now });
    },
    [listenAt],
  );
  /**
   * Which beacon is on the air depends on the clock to the second, so while the
   * page's clock is unsure (a forward jump not yet measured, or no measurement
   * yet) Listen first asks the server for its time, briefly, then picks.
   */
  // The current listenToBeaconNow, so a Listen after a wait uses the receiver list as it is then.
  const listenToBeaconLatest = useRef(listenToBeaconNow);
  listenToBeaconLatest.current = listenToBeaconNow;
  const listenToBeacon = useCallback(
    (band: number) => {
      const ticket = ++beaconWait.current;
      closedDuringWait.current = false;
      if (serverClockSettled()) return listenToBeaconNow(band);
      const at = acted.current;
      setPageMessage({ from: "clock" });
      clockWaitTicket.current = ticket;
      void settleServerClock().then(() => {
        setPageMessage((m) => (m?.from === "clock" ? null : m));
        if (clockWaitTicket.current === ticket) clockWaitTicket.current = null;
        const closed = closedDuringWait.current;
        if (beaconWait.current !== ticket) return; // cancelled, or a newer Listen owns the wait
        closedDuringWait.current = false;
        if (acted.current !== at) return;
        listenToBeaconLatest.current(band);
        // The drawer closed during the wait counts as closed on purpose (owner, #236).
        if (closed) setDrawerAsk(false);
      });
    },
    [listenToBeaconNow],
  );
  // The GhostNet strip (#91): open on its own, never touching beacon mode or a
  // beacon pick (owner D15). Opening or closing it is a listener action, as
  // beacon mode is.
  const [ghostNetOpen, setGhostNetOpen] = useState(false);
  const ghostNetOn = useRef(false);
  const changeGhostNet = useCallback((on: boolean) => {
    if (on !== ghostNetOn.current) acted.current++;
    ghostNetOn.current = on;
    setGhostNetOpen(on);
  }, []);
  /**
   * Listen on a GhostNet row: its dial and mode, through Pick best with the
   * receivers inside the net's region first (rankForRegion, owner D2). No wait
   * for the clock: windows run 30 minutes or more.
   */
  const listenToGhostNet = useCallback(
    (o: Occurrence) => {
      const { dialKhz, mode: m } = o.slot;
      if (dialKhz === null || m === null) return;
      // The RTTY slot is text: turn the decoder on with it (#92), switching
      // from NAVTEX if that's on (#216), as listenToNavtex does the other way.
      if (o.slot.kind === "rtty" && (!decodeState || decodeState.state === "error" || decodeState.mode !== "rtty"))
        setDecode({ mode: "rtty" });
      if (ghostPick?.eventId === o.event.id && status.state === "listening") {
        // Following the picked net to its next slot: the receiver playing it
        // moves to the new dial; no Pick best, which could switch receivers and
        // cut the audio (review D4). The pick carries on.
        acted.current++;
        beaconWait.current++;
        latest.current = { freqKhz: dialKhz, mode: m };
        setFreqKhz(dialKhz);
        setMode(m);
        sendRetune({ freqKhz: dialKhz, mode: m });
        return;
      }
      listenAt(dialKhz, m, (list) => rankForRegion(list, o.event.regions, dialKhz), "ghostnet");
      // After the run starts, which ends any earlier pick.
      setGhostPick({
        eventId: o.event.id,
        endMs: eventEnd(o),
        slots: o.event.slots,
        nextStartMs: eventStart(o) + WEEK_MS,
      });
    },
    [listenAt, ghostPick, status.state, sendRetune, decodeState, setDecode],
  );
  /**
   * A NAVTEX frequency from the decode panel (#216): its dial in USB, with the
   * NAVTEX decoder on. A receiver that's playing moves there, as a saved
   * frequency does; with nothing playing, Pick best runs for it (owner, #216).
   * Another channel starts with an empty panel, so stations' bulletins never
   * run together (#216 outside review): a playing receiver's once it is
   * listening there, after the old channel's last text, against the frequency
   * it is on, not the dial (a click back before the move went out moves
   * nothing); with nothing playing there's no late text, so at once, before
   * Pick best's tries (one that fails mustn't keep the old text, #216 review).
   */
  const listenToNavtex = useCallback(
    (ch: NavtexChannel) => {
      const { dialKhz } = ch;
      if (!decodeState || decodeState.state === "error" || decodeState.mode !== "navtex") setDecode({ mode: "navtex" });
      const another = dialKhz !== (status.freqKhz ?? freqKhz);
      if (status.state === "listening") {
        if (another) clearDecodedOn(dialKhz);
        changeFreq(dialKhz, "usb");
        return;
      }
      if (another) clearDecoded();
      listenAt(
        dialKhz,
        "usb",
        (list) => rankByNoise(rankReceivers(list, dialKhz), noiseRef.current, dialKhz),
        "navtex",
      );
    },
    [decodeState, setDecode, clearDecoded, clearDecodedOn, freqKhz, status.state, status.freqKhz, changeFreq, listenAt],
  );
  /**
   * Listen on a Signal stations row (#100), or header Listen on a station a
   * shared link named: its frequency and mode, through Pick best with receivers
   * ranked by the path from its transmitter at this moment (signal-rank, #99).
   * Returns whether a run started.
   */
  const listenToSignal = useCallback(
    (station: SignalStation, ch: SignalChannel): boolean => {
      const tx = station.tx;
      if (!tx) return false;
      // Now this station is the pick: an earlier Find a station one mustn't come back once a run clears it.
      noteSearchPick(null);
      const khzs = stationKhzs(station, ch.khz);
      if (signalPick?.slug === station.slug && status.state === "listening") {
        // The picked station on another of its frequencies (The Pip's day and night
        // channels): the receiver playing it moves; no Pick best, which could cut the audio.
        acted.current++;
        beaconWait.current++;
        latest.current = { freqKhz: ch.khz, mode: ch.mode };
        setFreqKhz(ch.khz);
        setMode(ch.mode);
        // A Listen on it, even if a link named it first: now it's asked about.
        setSignalPick({
          ...signalPick,
          khzs: [...new Set([...signalPick.khzs, ...khzs])],
          listened: true,
          listenedKhz: ch.khz,
        });
        sendRetune({ freqKhz: ch.khz, mode: ch.mode });
        return false;
      }
      const started = listenAt(
        ch.khz,
        ch.mode,
        (list) => rankForSignal(list, tx, ch.khz, sunPosition(serverNow()), noiseRef.current),
        "signal",
      );
      // With no list, the page message points at the Receiver field and Try again,
      // which are in the drawer (the panel and header Listen are outside it), as startPickBest does.
      if (receivers === undefined) setDrawerOpen(true);
      // After the run starts, which ends any earlier pick.
      setSignalPick({ slug: station.slug, khzs, listened: true, listenedKhz: ch.khz });
      return started;
    },
    [listenAt, signalPick, status.state, sendRetune, receivers, noteSearchPick],
  );
  // What the map draws, once per slot while beacon mode is on.
  const beaconSlot = useServerTick(SLOT_MS, beaconMode);
  const beaconLayer = useMemo(
    () =>
      beaconSlot === null
        ? null
        : {
            atMs: beaconSlot,
            selected: beaconPick?.call ?? null,
            off: [...new Set([...offBeacons.keys(), ...rbnQuiet.quiet.keys()])],
          },
    [beaconSlot, beaconPick, offBeacons, rbnQuiet],
  );
  // The list arriving (or coming back) answers "still loading" and "couldn't load".
  useEffect(() => {
    if (receivers) setPageMessage(null);
  }, [receivers]);
  // With nothing to go back to, stop the attempt that's still connecting too.
  const stopPicking = useCallback(() => {
    acted.current++;
    if (!stopPickBest()) radio.stop();
  }, [stopPickBest, radio]);
  /** Ends any Pick best run (and beacon or GhostNet pick), then tunes. Leaves the pin as it is (pinTo sets it). */
  const switchTo = useCallback(
    (r: Target, fromList: boolean) => {
      acted.current++;
      cancelPickBest();
      setBeaconPick(null);
      setGhostPick(null);
      setSignalPick(null);
      tuneReceiver(r, fromList);
    },
    [cancelPickBest, tuneReceiver],
  );
  /** The listener chose this receiver (the table, the map, a typed address): pin it and switch. */
  const pinTo = useCallback(
    (r: Target, fromList: boolean) => {
      const p: Heard = {
        host: r.host,
        port: r.port,
        fromList,
        secure: r.secure === true,
        label: r.name ?? names.current.get(receiverKey(r)) ?? r.host,
      };
      // The field as the page last set it (the pin, or blank in Auto): for a
      // typed switch draftRef already holds the address just typed.
      const before = pinRef.current;
      switchUndo.current = { to: r, pin: before, draft: before ? draftOf(before) : BLANK_DRAFT };
      setPin(p);
      setDraft(draftOf(p));
      switchTo(r, fromList);
    },
    [switchTo],
  );
  /**
   * A choice made in the drawer closes it. Focus inside it would vanish with
   * it, so it goes to "change", which opens it again; or, when the World map's
   * Browse receivers opened it, back to the map's heading (D29).
   */
  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    if (!drawerRef.current?.contains(document.activeElement)) return;
    if (fromMapRef.current) focusMapHeading();
    else changeRef.current?.focus();
  }, []);
  const chooseReceiver = useCallback(
    (r: Receiver) => {
      pinTo(r, true);
      closeDrawer();
    },
    [pinTo, closeDrawer],
  );
  /** Pins and tunes what the fields say. Unchanged fields keep the pin's name. */
  const commitDraft = () => {
    const d = normalizeDraft();
    const port = Number(d.port);
    const same = pin && receiverKey(pin) === receiverKey({ host: d.host, port });
    pinTo({ host: d.host, port, secure: d.secure, ...(same && { name: pin.label }) }, d.fromList);
    closeDrawer();
  };
  // The table's dot marks what's playing (or connecting), not what the fields
  // say. From the click until the service answers, that's the receiver being
  // tuned: the status still names the old one.
  const pendingHost = radio.tuning ? host : undefined;
  const pendingPort = radio.tuning ? Number(port) || DEFAULT_KIWI_PORT : undefined;
  const playingHost = pendingHost ?? (live ? status.host : undefined);
  const playingPort = pendingPort ?? (live ? status.port : undefined);
  const playingPhase = radio.tuning ? "connecting" : live ? (status.state as Playing["phase"]) : undefined;
  const current = useMemo(
    () =>
      playingHost && playingPort && playingPhase ? { host: playingHost, port: playingPort, phase: playingPhase } : null,
    [playingHost, playingPort, playingPhase],
  );

  // Remember a receiver only once it actually plays, so a typo or a failed
  // Pick best run never becomes the saved default. Only the receiver the page
  // is tuned to: a late "listening" from an attempt Pick best already left
  // isn't one we know the list tag of.
  const lastSaved = useRef<string | null>(null);
  useEffect(() => {
    if (status.state !== "listening" || !status.host || !isTarget(status.host, status.port ?? DEFAULT_KIWI_PORT))
      return;
    const t = tuning.current;
    const target = { host: t.host, port: Number(t.port) };
    const playing: Heard = {
      ...target,
      fromList: t.fromList,
      secure: t.secure,
      label: names.current.get(receiverKey(target)) ?? t.host,
    };
    setHeard((h) => {
      const key = receiverKey(playing);
      if (h.last && receiverKey(h.last) === key) {
        // The same receiver again; keep how it was reached this time.
        const same =
          h.last.fromList === playing.fromList && h.last.secure === playing.secure && h.last.label === playing.label;
        return same ? h : { ...h, last: playing };
      }
      // With no last (a refused one was dropped), the previous one stays, unless it's this one.
      return { last: playing, previous: otherThan(h, key) };
    });
    // The pin too, once it plays: a typo or a receiver that refuses is never saved as one.
    const p = pinRef.current;
    if (p && p !== lastSavedPin.current && receiverKey(p) === receiverKey(target)) {
      lastSavedPin.current = p;
      savePin(p);
    }
    const saved = JSON.stringify({
      host: t.host,
      port: t.port,
      ...(t.fromList && { fromList: true }),
      ...(t.secure && { secure: true }),
    } satisfies Saved);
    // Each retune while listening is a new status; don't rewrite the same value.
    if (saved === lastSaved.current) return;
    lastSaved.current = saved;
    saveReceiver(JSON.parse(saved));
  }, [status, isTarget]);

  // A receiver that only takes listeners on its own web page plays for about
  // 10 s before it refuses, so by then it's saved. It will refuse every time;
  // don't offer it as the default again. Nor one behind kiwisdr.com's proxy,
  // which the service refuses as blocked (#277): one pinned or saved before
  // the list dropped them, or typed in this visit.
  useEffect(() => {
    if (status.state !== "error" || !status.host) return;
    const always = status.code === "no_apps" || (status.code === "blocked" && isKiwiProxyHost(status.host));
    if (!always) return;
    // Nor as the place Back goes.
    const refused = receiverKey({ host: status.host, port: status.port ?? DEFAULT_KIWI_PORT });
    const keep = (r: Heard | null) => (r && receiverKey(r) === refused ? null : r);
    setHeard((h) => ({ last: keep(h.last), previous: keep(h.previous) }));
    // A pin on it goes back to Auto: it would refuse every Listen.
    const pinned = pinRef.current ?? loadPin();
    if (pinned && receiverKey(pinned) === refused) clearPin();
    const saved = loadReceiver();
    if (saved.host !== status.host || Number(saved.port) !== (status.port ?? DEFAULT_KIWI_PORT)) return;
    forgetReceiver();
    lastSaved.current = null;
  }, [status, clearPin]);

  // The receiver playing now, as the service names it.
  const playingNow = useMemo(
    () =>
      status.state === "listening" && status.host
        ? { host: status.host, port: status.port ?? DEFAULT_KIWI_PORT }
        : null,
    [status.state, status.host, status.port],
  );

  // Back goes to the last receiver that played, unless the page is showing
  // that one; then to the one before. "Showing" is the receiver playing or
  // connecting, else the one the status names (a failed switch), else the one
  // in the fields (after Stop, or when the service drops). So a switch that
  // fails or is stopped offers the receiver you were just hearing.
  const fieldsHost = host.trim();
  const fieldsPort = Number(validPort(port));
  const backTo = useMemo(() => {
    const shown =
      current ??
      (status.host ? { host: status.host, port: status.port ?? DEFAULT_KIWI_PORT } : null) ??
      (fieldsHost ? { host: fieldsHost, port: fieldsPort } : null);
    return otherThan(heard, shown ? receiverKey(shown) : undefined);
  }, [heard, current, status.host, status.port, fieldsHost, fieldsPort]);

  // A receiver earns its scan and its own waterfall once it has played for
  // AUTO_SCAN_MS and Pick best is done with it: not during its attempts, nor
  // its watch for a late refusal. Any other receiver, or none, starts over.
  // The scan also waits for someone to see it (#243): the On this receiver tab shown, or
  // Find a station, whose "strong here" tags it feeds (#242). Shown after the wait, it starts
  // at once. Another tab doesn't stop a scan already running. It never starts mid-switch: the
  // status still names the receiver being left, and its scan would reach the new one unsettled.
  const { canScan, scan, startScan } = radio;
  // A radio service that can't scan has no On this receiver tab; its listener sees Find a station.
  const tabs = radio.scanOff ? TAB_IDS.filter((id) => id !== "signals") : TAB_IDS;
  const listenTab = shownTab(tab, tabs);
  const scanSeen = listenTab === "signals" || listenTab === "find";
  const playingKey = playingNow && receiverKey(playingNow);
  const scannedKey = scan ? receiverKey(scan) : null;
  const [settledKey, setSettledKey] = useState<string | null>(null);
  if (settledKey !== null && settledKey !== playingKey) setSettledKey(null);
  const settledHere = settledKey !== null && settledKey === playingKey;
  useEffect(() => {
    if (!playingKey || !radio.heardAudio || !pickBest.settled || settledKey === playingKey) return;
    const timer = setTimeout(() => setSettledKey(playingKey), AUTO_SCAN_MS);
    return () => clearTimeout(timer);
  }, [playingKey, settledKey, radio.heardAudio, pickBest.settled]);
  useEffect(() => {
    if (settledHere && canScan && scanSeen && !radio.tuning && scannedKey !== playingKey) startScan();
  }, [settledHere, canScan, scanSeen, radio.tuning, scannedKey, playingKey, startScan]);

  // The map waits for the radio: the session's first audio, or 5 s with nothing to wait
  // for; and (useWorldMapLayers' latch, below) for its section to come near the screen.
  const mapAdmitted = useMapAdmission({ heardAudio: radio.heardAudio, busy });
  const lastPlace = useMemo(() => backTo && { host: backTo.host, port: backTo.port }, [backTo]);
  // Browse receivers on the World map (DD19, D43): the drawer opens at its table, with
  // Back to map at its top; a receiver chosen there brings focus back to the map (D29).
  const [browseFocus, setBrowseFocus] = useState(0);
  const browseFromMap = useCallback(() => {
    acted.current++;
    setFromMap(true);
    setDrawerOpen(true);
    setBrowseOpen(true);
    setBrowseFocus((n) => n + 1);
  }, []);
  useEffect(() => {
    if (!browseFocus) return;
    // Once the drawer is interactive: the table's summary, or with no table yet (the list
    // loading or failed, whose line is a status span that can't take focus) the drawer itself.
    const target = drawerRef.current?.querySelector<HTMLElement>(".receivers-browse summary") ?? drawerRef.current;
    target?.scrollIntoView?.({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    target?.focus({ preventScroll: true });
  }, [browseFocus]);
  useEffect(() => {
    if (!drawerOpen) setFromMap(false);
  }, [drawerOpen]);

  const onDial = useCallback(
    (khz: number) => {
      // Dragging across band edges picks the conventional mode for you.
      const suggested = guessMode(khz);
      changeFreq(khz, suggested !== guessMode(freqKhz) ? suggested : undefined);
    },
    [changeFreq, freqKhz],
  );

  // ← → tune from anywhere on the page, and A/U/L/C pick the mode (#89), so a listener
  // who clicked a saved frequency can fine-tune without going back up to the dial.
  // Controls with keys of their own keep them (lib/tuning-keys), and the dial marks
  // the keys it took. One listener for the page's life; it calls this render's handler,
  // so a retune goes out with what's playing now, not what played at mount.
  const onPageKey = useRef<(e: globalThis.KeyboardEvent) => void>(() => {});
  const modeAnchorRef = useRef<HTMLSpanElement>(null);
  onPageKey.current = (e) => {
    if (e.defaultPrevented) return;
    const step = pageStepKhz(e);
    if (step !== undefined) {
      if (keepsArrowKeys(e.target)) return;
      e.preventDefault();
      // At either end of the dial the key changes nothing, so it isn't a listener action either.
      const next = steppedKhz(freqKhz, step);
      if (next !== freqKhz) onDial(next);
      return;
    }
    // Letters work on the mode radios too: only their arrows are their own.
    const m = letterKeys && !onPhone() ? modeForKey(e) : undefined;
    if (!m || keepsLetterKeys(e.target)) return;
    e.preventDefault();
    // A held key, or the mode already on, changes nothing, so it isn't a listener
    // action: it mustn't drop a beacon Listen waiting on the clock (D4).
    if (e.repeat || m === mode) return;
    changeMode(m);
  };
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => onPageKey.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onWaterfallClick = (hz: number) => {
    const base = mode === "cw" ? freqKhz - CW_PITCH_KHZ : freqKhz;
    changeFreq(clampKhz(Math.round((base + hz / 1000) * 100) / 100));
  };

  // A typed address that isn't what's tuned can be switched to while listening.
  const typed = draft.host.trim() ? parseDraft(draft) : null;
  const canSwitch = busy && typed !== null && !isTarget(typed.host, Number(typed.port));

  // While listening, Enter in a field switches to what it says (or does
  // nothing); it never means Stop, which is the button's job.
  const onFieldKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || !busy) return;
    e.preventDefault();
    if (canSwitch) commitDraft();
  };

  // The status row shows whichever message is newest: Pick best's note, the
  // service's message, or the page's own. A finished run's note doesn't hide
  // what happens next, and a new press isn't hidden by an older failure.
  const [newest, setNewest] = useState<"note" | "service" | "page" | "refused" | null>(null);
  useEffect(() => {
    if (pickBest.note) setNewest("note");
  }, [pickBest.note]);
  useEffect(() => {
    if (status.message) setNewest("service");
  }, [status]);
  useEffect(() => {
    if (pageMessage) setNewest("page");
  }, [pageMessage]);
  useEffect(() => {
    if (refusedNote) setNewest("refused");
  }, [refusedNote]);
  const serviceMessage = starting ? undefined : status.message;
  const messages = {
    note: pickBest.note,
    service: serviceMessage,
    refused: refusedNote ?? undefined,
    page:
      pageMessage &&
      (pageMessage.from === "clock"
        ? "Checking the time with the server…"
        : listGone
          ? `${LIST_FAILED_TEXT} Paste a receiver address, or try again below.`
          : `The receiver list is still loading. Press ${
              pageMessage.from === "link"
                ? "Pick best receiver"
                : pageMessage.from === "map"
                  ? "Tune"
                  : pageMessage.from === "search" || pageMessage.from === "browse" || pageMessage.from === "station"
                    ? `Pick best for ${freqKhz.toLocaleString("en-US", { maximumFractionDigits: 2 })} kHz`
                    : "Listen"
            } again in a moment.`),
  };
  // While a run is going, only its note shows: it names each refusal and
  // what's next, and the bare refusal lands a render before the note does.
  const source = pickBest.running ? "note" : newest && messages[newest] ? newest : "service";
  // Once the picked GhostNet net is over and its receiver still plays, the status
  // row asks to free the volunteer's slot, strip open or not (owner D8, D11).
  const ghostMinute = useServerTick(60_000, ghostPick !== null);
  if (ghostPick && ghostMinute !== null && ghostMinute >= ghostPick.nextStartMs) setGhostPick(null);
  const ghostEnded =
    ghostPick && ghostMinute !== null && ghostMinute >= ghostPick.endMs && status.state === "listening"
      ? `${EVENTS.find((e) => e.id === ghostPick.eventId)?.name ?? "The GhostNet net"} has ended. Stop when you're done: the receiver is a volunteer's.`
      : undefined;
  // A finished run's note (e.g. "Back on <receiver>.") would otherwise hide it (review D1),
  // and so would a page message about the list or the clock, which can stay up for
  // as long as the list is down (#236 review round 5, owner).
  const message =
    ghostEnded && (source === "note" || source === "page") && !pickBest.running
      ? ghostEnded
      : (messages[source] ?? ghostEnded);
  // A beacon or GhostNet Listen's failed-list message opens the drawer, where it points,
  // only while it's the message the status row shows (#236).
  const pageShown = source === "page" && message === messages.page;
  useEffect(() => {
    if (listGone && drawerAsk && pageShown) setDrawerOpen(true);
  }, [listGone, drawerAsk, pageShown]);
  // The session limit near (LIMIT_WARN_MS): minutes left, rounded up, or null.
  const { sessionEndsAt } = radio;
  const [limitNow, setLimitNow] = useState(() => Date.now());
  useEffect(() => {
    if (sessionEndsAt === null) return;
    const tick = () => setLimitNow(Date.now());
    tick();
    const id = setInterval(tick, 10_000);
    return () => clearInterval(id);
  }, [sessionEndsAt]);
  const limitLeftMs = sessionEndsAt !== null && status.state === "listening" ? sessionEndsAt - limitNow : null;
  const limitMinutes =
    limitLeftMs !== null && limitLeftMs > 0 && limitLeftMs <= LIMIT_WARN_MS ? Math.ceil(limitLeftMs / 60_000) : null;
  const messageTone =
    source === "service"
      ? status.state === "error"
      : // A note reads as a failure only once nothing plays or connects (not while going back).
        source === "note" && !pickBest.running && !busy;

  // The receiver playing, as the list knows it (none for a typed one).
  const playingListed = useMemo(
    () => (playingNow ? findReceiver(receivers, playingNow.host, playingNow.port) : undefined),
    [receivers, playingNow],
  );
  // Where it is, when the list says.
  const listedPlace = playingListed ? placeName(playingListed.location) : "";
  // Its position, for Find a station's area suggestion (#109 eng D2): only a listed receiver with both.
  const receiverPlace = useMemo(
    () =>
      playingListed?.lat !== undefined && playingListed.lon !== undefined
        ? { lat: playingListed.lat, lon: playingListed.lon }
        : undefined,
    [playingListed],
  );
  // Where each NAVTEX message header came in (#217 review), from where the service
  // was when it sent it: the NAVTEX frequency (null off all three) and that
  // receiver's position, kept from the first time the list gives it (#217 final
  // review): a list refresh that moves or drops that receiver renames nothing.
  // The decode panel names each message's station by these, so a retune or a
  // receiver switch renames none either.
  const originPlaces = useRef(new WeakMap<DecodedOrigin, LatLon>());
  const headerOrigins = useMemo(
    () =>
      radio.decodedOrigins.map((o) => {
        if (!o) return { khz: null, place: undefined };
        let place = originPlaces.current.get(o);
        if (!place) {
          const r = findReceiver(receivers, o.host, o.port);
          if (r?.lat !== undefined && r.lon !== undefined) {
            place = { lat: r.lat, lon: r.lon };
            originPlaces.current.set(o, place);
          }
        }
        return { khz: channelAtDial(o.freqKhz)?.khz ?? null, place };
      }),
    [radio.decodedOrigins, receivers],
  );
  // The NAVTEX stations the map draws while the NAVTEX decoder is on (#217): the
  // frequency tuned, and the letter of the last message the decode panel shows
  // (#217 final review: not one its type filter hides), its sender ringed as the
  // panel names it. Primitives first, so the layer is a new object only when one changes.
  const navtexOn = decodeOn === "navtex";
  const navtexKhz = navtexOn ? (channelAtDial(freqKhz)?.khz ?? null) : null;
  const [navtexHidden, setNavtexHidden] = useState<ReadonlySet<NavtexGroup>>(() => new Set());
  const lastShown = useMemo(
    () => (navtexOn ? lastShownMessage(radio.decoded, navtexHidden) : null),
    [navtexOn, radio.decoded, navtexHidden],
  );
  const navtexHeard = lastShown?.station ?? null;
  const heardFrom = lastShown ? headerOrigins[lastShown.index] : undefined;
  const heardKhz = heardFrom?.khz ?? null;
  const heardLat = heardFrom?.place?.lat;
  const heardLon = heardFrom?.place?.lon;
  const navtexLayer = useMemo(
    () =>
      navtexOn
        ? {
            khz: navtexKhz,
            heard: navtexHeard,
            heardKhz,
            place: heardLat !== undefined && heardLon !== undefined ? { lat: heardLat, lon: heardLon } : undefined,
          }
        : null,
    [navtexOn, navtexKhz, navtexHeard, heardKhz, heardLat, heardLon],
  );
  // Where audio comes from, as the strip, the status row and the tuning bar all name it.
  const playingPlace = playingNow ? listedPlace || playingNow.host : "";
  // Back names its receiver the way the strip does: by place when the list has
  // one, else by host. A list's full name can be 90 characters or more (#176).
  // When another receiver plays in that same place, the host tells the two apart
  // (Back can be the one still playing while a switch connects). Screen readers
  // get the full name too, from the list when Back only remembered the host (a
  // saved receiver or a shared link).
  const back = useMemo(() => {
    if (!backTo) return { text: "", name: "" };
    const listedBack = findReceiver(receivers, backTo.host, backTo.port);
    const place = listedBack ? placeName(listedBack.location) : "";
    const samePlaceElsewhere = place === playingPlace && playingKey !== receiverKey(backTo);
    const name = (backTo.label === backTo.host && listedBack?.name) || backTo.label;
    return { text: place && !samePlaceElsewhere ? place : backTo.host, name };
  }, [backTo, receivers, playingPlace, playingKey]);
  // One wheel notch over the readout. Medium wave channels are 10 kHz apart in
  // the Americas, 9 elsewhere: go by where the receiver playing is, 9 if unknown.
  const wheelStep = tuningStepKhz(freqKhz, mode, inAmericas(playingListed?.lon));

  // The waterfall opens on the visit's first audio and stays open, so Stop and
  // Listen never resize it again.
  const waterfallOpen = useLatch(radio.heardAudio);

  // Before the visit's first audio, on a phone, Listen sits at the top and the status row a
  // screen below it: a Pick best run can take 30 s there with only Stop in view. The intro
  // line's slot repeats the status meanwhile (narrow screens only, by CSS; aria-hidden,
  // since the status row is the live region).
  const statusEcho =
    !waterfallOpen && (busy || pickBest.running || shownState === "error" || (messageTone && !!message))
      ? { state: STATE_TEXT[shownState], message }
      : null;
  // Where the intro line names WWV (#177): the default tuning, 10,000 kHz AM.
  const onDefaultTuning = freqKhz === DEFAULT_TUNING.freqKhz && mode === DEFAULT_TUNING.mode;

  // How wide the waterfall looks. The receiver's own waterfall needs a radio
  // service that streams it; "band" needs the dial in a band, and falls back
  // to the default width when it leaves one.
  const [spanStep, setSpanStep] = useState<SpanStep>(DEFAULT_SPAN);
  const dialBand = bandAt(freqKhz);
  if (spanStep === "band" && !dialBand) setSpanStep(DEFAULT_SPAN);
  const wideView = useWideView(spanStep, freqKhz);
  // Only once the receiver playing has earned it (the scan's wait, above);
  // until then, and after an error or Stop, the audio waterfall shows.
  const showWide = waterfallOpen && radio.canView && wideView !== null && settledHere;
  // Waiting for that, with a wide width chosen: the picker says so.
  const wideWaiting = radio.canView && wideView !== null && !settledHere && (busy || playingNow !== null);
  const { showView } = radio;
  useEffect(() => {
    showView(showWide ? wideView : null);
  }, [showView, showWide, wideView]);
  // Where the Kiwi is tuned (CW sits below the signal, at its pitch) and what it passes, in RF.
  const kiwiKhz = mode === "cw" ? freqKhz - CW_PITCH_KHZ : freqKhz;
  const passband: [number, number] = [kiwiKhz + PASSBANDS[mode][0] / 1000, kiwiKhz + PASSBANDS[mode][1] / 1000];

  // Station names from the EiBi schedule, by the minute: nothing until the page
  // has the schedule and its own clock (the server's time isn't the viewer's).
  const scheduleQuery = useSchedule();
  const eibiSchedule = scheduleQuery.data?.broadcasts;
  // The one schedule the readout, waterfall, Strong signals, Find a station and the
  // signal question read (#148): EiBi, Priyom and the catalog merged (on-air.ts), so
  // they agree with each other and with the Signal stations panel. EiBi's reception
  // question reads `askableEibi` below, so on a shared frequency it can ask about a
  // station other than the one the readout names (WWV named, PPE asked on 10 MHz, #152).
  const schedule = useMemo(
    () => (eibiSchedule ? onAirSchedule(eibiSchedule, priyomCopy) : undefined),
    [eibiSchedule, priyomCopy],
  );
  onAirAtRef.current = (khz) => (schedule ? listedOn(schedule, khz, serverNow()) : []);
  // A station page's link naming its station: its Pick best shows at once but waits,
  // disabled, for this schedule (or its failure) and the measured clock, or at most
  // LINK_PICK_WAIT_MS, so the click knows the station (owner, 2026-12-05). The schedule
  // includes Priyom's copy: until then numbers stations aren't on it, and a station sharing
  // their frequency would look like the only one there (owner, run 15). With none (Priyom
  // down, which the server says at once) it waits the full LINK_PICK_WAIT_MS all the same
  // (owner, 2026-12-06 run 20), then ranks by listed SNR as the fallback does.
  const linkScheduleLoading =
    (!schedule && !(scheduleQuery.isError && !scheduleQuery.data)) || priyomCopy == null;
  const linkWaiting = linkPick?.station !== undefined && !linkWaitOver && (!linkClockReady || linkScheduleLoading);
  // Said on screen and in the button's title while it waits (owner, 2026-12-05 run 14).
  const linkWaitText = "Preparing the best receiver for this station\u2026";
  // Waiting again after a click found the clock gone back to the computer's: say why
  // the click did nothing (owner, 2026-12-05).
  const linkRewait = linkWaiting && linkWaitRound > 0;
  const searchSchedule = useMemo(
    () => (scheduleQuery.data && schedule ? { ...scheduleQuery.data, broadcasts: schedule } : undefined),
    [scheduleQuery.data, schedule],
  );
  // What an EiBi question may name (#148 D12, D9): EiBi's rows less the Priyom stations',
  // whose answers the server refuses. Catalog stations sharing a frequency keep EiBi's
  // names there, the ones the server checks.
  const askableEibi = useMemo(() => eibiSchedule?.filter((b) => !stationNamed(b.station)?.priyom), [eibiSchedule]);
  // The server-corrected minute (D14), the one clock everything "on now" reads.
  const clock = sun?.at ?? null;
  // "Scheduled now" under Listen until the visit's first audio (analytics review 2026-12-18): a
  // few voice broadcasts the schedule lists now, aimed where the browser's clock says the listener
  // is, in their language first. Only once the page has its clock, so the server render has none.
  const picks = useMemo(() => {
    if (!searchSchedule || clock === null) return [];
    let tz: string | undefined;
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      tz = undefined;
    }
    return firstPicks(searchSchedule.broadcasts, clock, searchSchedule.season, {
      region: regionForTimeZone(tz),
      lang: eibiLanguageFor(typeof navigator === "undefined" ? undefined : navigator.language),
    });
  }, [searchSchedule, clock]);
  // Where the audio comes from, for which of a shared frequency's stations leads (#115):
  // while a receiver plays, its listed position only (none if the list doesn't say, or
  // it's typed in); with nothing playing, the region Find a station is filtered to. A
  // saved filter never reorders what a receiver plays, and the reception prompt, whose
  // answers are saved under the station it names (#61's data), always ranks the same.
  const [finderRegion, setFinderRegion] = useState<BroadRegion | undefined>(undefined);
  const receiverRegion = receiverPlace ? broadRegionAt(receiverPlace.lat, receiverPlace.lon) : undefined;
  const audioRegion = playingNow ? receiverRegion : finderRegion;
  // The readout names each station's country and, when it's another, its transmitter's (#263).
  const countryNames = scheduleQuery.data?.countryNames;
  const listedNow = useMemo(
    () => (schedule && clock !== null ? scheduledOn(schedule, freqKhz, clock, audioRegion) : []),
    [schedule, clock, freqKhz, audioRegion],
  );
  const stationNow = useMemo(() => stationLine(listedNow, { countryNames }), [listedNow, countryNames]);
  // What sort of station the first one is, the one the readout names, when the schedule says.
  const kindNow = schedule && listedNow[0] ? signalKind(listedNow[0], schedule) : undefined;
  // In the weeks before a season change, the readout links the named station's filed plans (#130).
  const nextSeasonHints = useNextSeasonHints(clock).data;
  const nextSeason = useMemo(() => {
    // Hints held from before a season change describe a season that has started: no link.
    if (!stationNow || !nextSeasonHints || clock === null || clock >= nextSeasonHints.switchMs) return null;
    const slug = stationSlug(stationNow.station);
    return Object.hasOwn(nextSeasonHints.changes, slug)
      ? { href: `/stations/${slug}#station-next-season`, changes: nextSeasonHints.changes[slug]! }
      : null;
  }, [stationNow, nextSeasonHints, clock]);
  const stationAt = useCallback(
    (khz: number) => (schedule && clock !== null ? stationLine(scheduledOn(schedule, khz, clock, audioRegion)) : null),
    [schedule, clock, audioRegion],
  );
  // The mode the station the readout names there is tuned in, when its source says
  // (Priyom, the catalog: a numbers station in USB, #148), for Strong signals' clicks;
  // else the click's AM.
  const modeAt = useCallback(
    (khz: number) => (schedule && clock !== null ? scheduledOn(schedule, khz, clock, audioRegion)[0]?.mode : undefined),
    [schedule, clock, audioRegion],
  );
  const wideStations = useMemo(() => {
    if (!schedule || clock === null || !wideView) return [];
    // Twice the view's width: a receiver can show a view off-centre, near the edge of what it covers.
    const span = spanKhz(wideView.zoom);
    return scheduledBetween(schedule, wideView.cfKhz - span, wideView.cfKhz + span, clock, audioRegion).map((c) => ({
      khz: c.khz,
      label: shortLabel(rankBroadcasts(c.broadcasts, audioRegion))!,
    }));
  }, [schedule, clock, wideView, audioRegion]);

  // "Did you hear it?" after a minute on a scheduled station (issue #60), only
  // on a listed receiver: the server keeps no report about one typed in.
  // The signal station a question would be about (#101, #148): the one a Listen
  // picked, while it's on the air on the dial's frequency; or, tuned by hand, the
  // one catalog station on the dial (D3), when it's the only station there (D12)
  // and not a season row standing in for Priyom's (D5); or, tuned by hand to a
  // frequency two or more catalog stations are on (WWV and WWVH, #150), all of
  // them in one question, instead of D12's EiBi one. Worked out again each
  // minute, so a slot starting while the dial waits on it is asked about; the
  // prompt waits out the dwell itself.
  const signalQuestion = useMemo(() => {
    // Re-run each corrected minute (`clock`); before the first, nothing is asked.
    if (clock === null) return null;
    const now = serverNow();
    const picked = signalPick?.listened ? findStation(signalPick.slug) : undefined;
    const group = signalGroupAsk(freqKhz, priyom, now);
    // A Listen pick is asked about alone where that Listen tuned, or where no other
    // catalog station is on the air; moved by hand onto a channel it shares, the
    // listener is asked which they heard (#150 review).
    const onListened = signalPick?.listenedKhz === undefined || onKhz(freqKhz, signalPick.listenedKhz);
    if (picked && (!group || onListened)) return signalAsk(picked, freqKhz, priyom, now);
    if (group) return group;
    const onDial = schedule ? listedOn(schedule, freqKhz, now) : [];
    const stations = new Set(onDial.map((r) => r.slug ?? `eibi:${r.station}`));
    const only: OnAirRow | undefined = onDial[0];
    if (stations.size !== 1 || !only?.slug || only.unconfirmed || only.source === "eibi") return null;
    const station = findStation(only.slug);
    return station ? signalAsk(station, freqKhz, priyom, now) : null;
  }, [signalPick, freqKhz, priyom, schedule, clock]);
  // The station on the dial, with its transmitter, for the better-receiver
  // offer: the station picked in Find a station (searchPick) while it's on the
  // air there, else the signal station a Listen (or a link) picked, else the one
  // station on the air on the dial's frequency, a catalog station's transmitter
  // or an EiBi broadcaster's placed site (stationOnDial). Several sharing it
  // leave the offer to listed SNR. A Find a station pick still held is the
  // newest choice: a signal station's Listen ends it.
  // Pick best for the dial ranks by the same transmitter (startPickBest).
  const scheduleSites = scheduleQuery.data?.sites;
  // The station the dial names at `khz` given a held Find a station pick and a
  // signal pick: transmitterAt's rule, also asked for the picks a click is about to make.
  const transmitterFor = useCallback(
    (
      khz: number,
      held: SearchPick | null,
      sig: { slug: string; khzs: readonly number[] } | null,
    ): OfferStation | null => {
      // Only what's on the air there: a link naming a station whose slot is over
      // (or that's on another frequency) mustn't rank a run into silence (#148 D16).
      const rows = schedule ? listedOn(schedule, khz, serverNow()) : [];
      // The Find a station pick, on the air there, is newer than any signal pick (listenToSignal ends it).
      const picked = held && onKhz(khz, held.khz) && rows.some((r) => heldStationRow(r, held.station)) ? held : undefined;
      // Else a picked signal station on the air there wins over others sharing it (WWV over WWVH).
      if (!picked && sig?.khzs.some((k) => onKhz(khz, k)) && rows.some((r) => r.slug === sig.slug)) {
        const st = findStation(sig.slug);
        if (st?.tx) return { slug: st.slug, name: st.name, tx: st.tx };
      }
      return stationOnDial(rows, scheduleSites, findStation, picked);
    },
    [schedule, scheduleSites],
  );
  const transmitterAt = useCallback(
    (khz: number): OfferStation | null => transmitterFor(khz, searchPickRef.current, signalPick),
    // searchPick: re-read when the held pick changes (the ref holds its value).
    [transmitterFor, signalPick, searchPick],
  );
  transmitterAtRef.current = transmitterAt;
  // Re-read each corrected minute (`clock`), as the station on the air changes.
  // Pick best reads it without waiting for the clock (pathStation); the offer waits.
  const pathStation = useMemo(() => transmitterAt(freqKhz), [transmitterAt, freqKhz, clock]);
  const offerStation = clock === null ? null : pathStation;
  // One anonymous site-wide count per 30 s listen (#261), with the station the dial names; never the receiver.
  useListenCount(status, radio.heardAudio, pathStation?.slug ?? null);
  // This browser's own listening history (#258), never sent anywhere: the receiver's listed name
  // and place, and the station listed at the listen's start, or the one held there (a Find a
  // station or station-page pick, else a signal station's Listen), so a shared frequency's
  // listen isn't logged under whichever station the readout names first.
  const historyDetails = useCallback(
    ({ host, port, freqKhz: khz, atMs }: ListenAt): ListenDetails => {
      const r = findReceiver(receivers, host, port);
      const rows = schedule ? scheduledOn(schedule, khz, atMs, audioRegion) : [];
      const pick = searchPickRef.current;
      const held: HeldStation | null =
        pick && onKhz(khz, pick.khz)
          ? { station: pick.station }
          : signalPick?.khzs.some((k) => onKhz(khz, k))
            ? { slug: signalPick.slug }
            : null;
      const location = r ? placeName(r.location) : "";
      return {
        ...(r && { name: r.name }),
        ...(location && { location }),
        ...historyStation(rows, held, { countryNames }, scheduleSites),
      };
    },
    [receivers, schedule, audioRegion, signalPick, countryNames, scheduleSites],
  );
  const history = useListenHistory(status, radio.heardAudio, historyDetails);
  // A run ranked for one station loses its claim on the answer once a slot, a
  // Find a station pick or the schedule names another there (stationChangeCounts, #61).
  // Without the signal pick: what a run clearing it, as it starts, leaves the dial naming.
  const bareStation = useMemo(
    () => (signalPick ? (transmitterFor(freqKhz, searchPickRef.current, null)?.slug ?? null) : (pathStation?.slug ?? null)),
    [transmitterFor, freqKhz, clock, searchPick, signalPick, pathStation],
  );
  const dialNow: DialStation = { station: pathStation?.slug ?? null, freqKhz, signalPick, bare: bareStation };
  const dialBefore = useRef(dialNow);
  useEffect(() => {
    const before = dialBefore.current;
    const cleared = runCleared.current;
    dialBefore.current = dialNow;
    runCleared.current = null;
    if (stationChangeCounts(before, dialNow, cleared)) followStation(dialNow.station);
  });

  // "Switch to a better receiver?" once the dial rests somewhere the receiver
  // playing can't tune, or after a big move with a much stronger one listed, or,
  // with a signal station on the dial, when another is better placed for its
  // transmitter (the path tests Listen ranks by). Only offered; the button switches, and through Pick best, so a switch that
  // fails goes back to this receiver.
  const {
    offer,
    dismiss: dismissOffer,
    excluded,
    notePick,
  } = useBetterReceiver({
    enabled: playingNow !== null && !radio.tuning && pickBest.settled,
    receivers,
    playing: playingNow,
    freqKhz,
    isRefused: pickBest.isRefused,
    // Never offered (the switch would be refused, skywave_cap), but the switch itself still tries it last.
    isHeld,
    station: offerStation,
    now: serverNow,
  });

  // The World map (D1, D23): stations on the air from the page's schedule, the dial's
  // lit sites, the listener's location and the view choices; it loads once its
  // section nears the screen (D13), never while folded (D32).
  const mapFold = foldOf("map");
  const [mapSection, setMapSection] = useState<HTMLElement | null>(null);
  const world = useWorldMapLayers({
    schedule,
    sites: scheduleSites,
    khz: freqKhz,
    now: clock ?? serverNow(),
    section: mapSection,
    folded: mapFold.folded,
  });
  // Admitted, near the screen and unfolded at once; then for good, so a loaded map keeps its canvas when folded (D32).
  const mapLoads = useLatch(mapAdmitted && world.inView && !mapFold.folded);
  const mapList = useMapList();
  // "heard via" the receiver playing (D27): its place, panned to when the list places it, else its host.
  const heardVia = useMemo<HeardVia>(() => {
    if (current?.phase !== "listening") return null;
    const r = mapList.receivers?.find((x) => receiverKey(x) === receiverKey(current));
    if (!r) return { name: current.host };
    const name = placeName(r.location) || r.host;
    return r.lat !== undefined && r.lon !== undefined ? { name, lat: r.lat, lon: r.lon } : { name: r.host };
  }, [current, mapList.receivers]);
  // Retry for the schedule (D34): the query the page already runs; the server's cache answers repeats.
  const mapSchedule = useMemo(
    () => ({
      failed: scheduleQuery.isError && !scheduleQuery.data,
      retrying: scheduleQuery.isFetching,
      retry: () => void scheduleQuery.refetch(),
    }),
    [scheduleQuery.isError, scheduleQuery.data, scheduleQuery.isFetching, scheduleQuery.refetch],
  );
  /**
   * Tune on a map row (D8, D17, X5): with a receiver playing, the dial moves there
   * (the better-receiver offer judges that station, as a Find a station pick);
   * with nothing playing, Pick best starts for it, ranked by its transmitter. A
   * catalog station becomes the signal pick, not listened to (with nothing
   * playing, the run ranks by its transmitter's path); any other row ends one,
   * so a report isn't put down to the wrong station (CX4). Any other row drawn
   * at a site ranks by the path from that site, so on a shared frequency the
   * run favours the broadcaster the listener chose.
   */
  const tuneStation = useCallback(
    (row: StationRow, site?: StationSite | null): MapTuneResult => {
      const k = clampKhz(row.khz);
      const m = row.mode ?? clickMode(k, row.lang, row.listed);
      const station = row.slug ? findStation(row.slug) : undefined;
      const tx =
        station?.tx ?? (site && { lat: site.lat, lon: site.lon, label: site.label, confidence: site.confidence });
      if (!busy && tx) {
        // Nothing playing: Pick best ranked by the path from the transmitter, as a Listen
        // ranks, but not a Listen (owner 2026-12-03): no "Did you hear it?" and no
        // signal-pick row, only the map Tune's own "map" run (#61 tells it from a station page's).
        noteSearchPick({ station: row.listed, khz: k, mode: m });
        // The run is ranked for this row: it follows the station the dial names
        // once the picks below are made (followStation, #61). Only when the dial
        // names this row's own station and site: a row not on the air now, one whose
        // station is on the air only from another site, or one the dial can't name
        // (on the air from several sites) has its run go without context (owner, 2026-12-04).
        const sig = station?.tx ? { slug: station.slug, khzs: stationKhzs(station, k) } : null;
        const named = transmitterFor(k, searchPickRef.current, sig);
        const own = sig?.slug ?? (site?.source === "eibi" ? `eibi:${row.listed}@${site.key.slice("eibi:".length)}` : null);
        const onDial = named !== null && named.slug === own;
        const started = listenAt(
          k,
          m,
          (list) => rankForSignal(list, tx, k, sunPosition(serverNow()), noiseRef.current),
          "map",
          named?.slug ?? null,
        );
        if (started && !onDial) detachPick();
        // With no list, the page message points at the drawer's Receiver field and Try again.
        if (receivers === undefined) setDrawerOpen(true);
        // After the run starts, which ends any earlier pick.
        setSignalPick(station?.tx ? { slug: station.slug, khzs: stationKhzs(station, k), listened: false } : null);
        return started ? "finding" : null;
      }
      let result: MapTuneResult;
      if (busy) {
        noteSearchPick({ station: row.listed, khz: k, mode: m });
        notePick(k);
        changeFreq(k, m);
        // "Tuned to" only once the receiver says it plays it (heardAt, below): a
        // connecting one may still fail, and a playing one may refuse the retune.
        // Already playing it in that mode, nothing is sent, so it's tuned now.
        result = status.state === "listening" && status.freqKhz === k && status.mode === m ? "tuned" : "tuning";
      } else result = pickBestAt(k, m, "map", row.listed) ? "finding" : null;
      if (station?.tx) setSignalPick({ slug: station.slug, khzs: stationKhzs(station, k), listened: false });
      else setSignalPick(null);
      return result;
    },
    [
      busy,
      status.state,
      status.freqKhz,
      status.mode,
      noteSearchPick,
      notePick,
      changeFreq,
      pickBestAt,
      listenAt,
      receivers,
      transmitterFor,
      detachPick,
    ],
  );
  // The offered receiver first, then the rest that cover the dial, minus the
  // one playing and any it would leave out; the whole list names the way back.
  const switchToBetter = () => {
    if (!offer || !receivers) return;
    const skip = new Set([receiverKey(offer.playing), receiverKey(offer.target)]);
    const k = latest.current.freqKhz;
    const ranked = offerStation
      ? rankForSignal(receivers, offerStation.tx, k, sunPosition(serverNow()), noiseRef.current, offerStation.rules)
      : rankReceivers(receivers, k);
    const rest = ranked.filter((r) => !skip.has(receiverKey(r)) && !excluded(r));
    dismissOffer();
    const station = offerStation?.slug ?? null;
    pickFrom([offer.target, ...rest], "better", receivers, station);
    // Before the clock is measured the offer ranks by listed SNR while the dial may
    // name a station: the answer goes without context rather than be read as
    // path-ranked (owner, 2026-12-04: keep the order, drop the context).
    if (station !== (pathStation?.slug ?? null)) detachPick();
    // The prompt (and the button) goes away; the status row reports the switch.
    statusRef.current?.focus();
  };

  const reception = useReceptionPrompt(
    status,
    radio.heardAudio,
    askableEibi,
    playingListed !== undefined,
    beaconPick,
    receiverRegion,
    signalQuestion,
  );
  const submitReport = useSubmitReport();
  const receptionPlace = useMemo(() => {
    const p = reception.prompt;
    const listed = p ? findReceiver(receivers, p.host, p.port) : undefined;
    return listed ? placeName(listed.location) : "";
  }, [reception.prompt, receivers]);
  // A question about a beacon, with the beacon strip shown (beacon mode on and
  // the Beacons and nets tab shown, #236, #242), is asked in the strip under its band's row
  // instead of on the status line; its thanks follow it.
  // How Pick best chose this receiver (issue #61), read when the question
  // appears, not when it's answered: a run started in between (or one that
  // failed and moved the dial) must not lend its choice to this answer. Only
  // while the dial is still where it ranked for; a hand pick has none.
  // Snapshotted with the hook's drop count, so the answer can tell whether that
  // choice was ever dropped in between.
  const { pickedFor, dropCount } = pickBest;
  const promptPick = useMemo(() => {
    const p = reception.prompt;
    const pick = p ? pickedFor(p.host, p.port) : null;
    return pick && pick.freqKhz === p?.freqKhz ? { pick, drops: dropCount() } : undefined;
  }, [reception.prompt, pickedFor, dropCount]);
  const promptBand = reception.prompt?.tx.kind === "beacon" ? ibpBandIndex(reception.prompt.freqKhz) : -1;
  // The beacon strip shows while beacon mode is on and its tab is shown (#236, #242; it was the drawer).
  const stripShown = beaconMode && listenTab === "beacons";
  // Leaving Beacons and nets, however it's left (a tab, or a Saved list link opening Saved),
  // cancels a beacon Listen still waiting on the clock (owner, #236 review, kept for tabs in
  // #242): its "Listening for" line would be hidden, so the dial would jump with nothing
  // saying why. Showing the tab doesn't. In the same call that changes the tab, not an effect
  // after it renders: a clock answer landing in between would still tune (#242 review).
  const shownNow = useRef(listenTab);
  shownNow.current = listenTab;
  const showTab = useCallback((id: ListenTabId) => {
    if (shownNow.current === "beacons" && id !== "beacons") beaconWait.current++;
    setTab(id);
  }, []);
  // A click or key on a tab: shown and remembered. A link's tab (showTab, via ListenTabs'
  // onReveal) is this visit's only.
  const chooseTab = (id: ListenTabId) => {
    showTab(id);
    saveTab(id);
  };
  const promptInStrip = stripShown && promptBand >= 0;
  const [thanksBand, setThanksBand] = useState<number | null>(null);
  if (thanksBand !== null && !reception.thanked) setThanksBand(null);
  // The buttons go away with the prompt; leave focus where it was asked: the
  // strip, or the status row beside the line (moving to the other would scroll the page).
  const focusAfterPrompt = (inStrip: boolean) => (inStrip ? focusBeaconStrip() : statusRef.current?.focus());
  // Anything that has dropped the hook's choice since the question appeared (a
  // hand pick, a failed or abandoned run, a dial move, even one followed by a
  // run that picks the same receiver again) revokes the snapshot. A newer run
  // that replaced the choice without a drop, on the same frequency and
  // receiver, leaves the snapshot as is.
  const keptPick = () => {
    const p = reception.prompt;
    const live = p && promptPick ? pickedFor(p.host, p.port) : null;
    const kept = promptPick && live && live.freqKhz === promptPick.pick.freqKhz && dropCount() === promptPick.drops;
    return kept ? promptPick.pick : undefined;
  };
  const afterAnswer = (sent: boolean) => {
    reception.answered(sent);
    if (promptInStrip) setThanksBand(promptBand);
    focusAfterPrompt(promptInStrip);
  };
  const answerReception = (outcome: Outcome, comment: string) => {
    const p = reception.prompt;
    if (p) submitReport(p, outcome, comment, keptPick());
    afterAnswer(true);
  };
  const submitGroupReport = useSubmitGroupReport();
  const answerReceptionGroup = (answer: GroupAnswer, comment: string) => {
    const p = reception.prompt;
    afterAnswer(p ? submitGroupReport(p, answer, comment, keptPick()) : false);
  };
  const receptionPrompt = reception.prompt && (
    <ReceptionPrompt
      key={`${reception.prompt.host}:${reception.prompt.port}:${reception.prompt.freqKhz}`}
      prompt={reception.prompt}
      place={receptionPlace}
      onAnswer={answerReception}
      onAnswerGroup={answerReceptionGroup}
      onClose={() => {
        reception.dismiss();
        focusAfterPrompt(promptInStrip);
      }}
    />
  );
  const thanks = <span>Thanks for the report.</span>;

  // A bar Listen that ends in a receiver's error (full, blocked, unreachable), once Pick best
  // has nothing left to try, takes focus to the status row that says so. Not once it plays or
  // ends idle, not after any other listener action since (a map pick, a beacon Listen, Stop),
  // and not if focus has moved on from the bar: then the error isn't the bar's to report.
  useEffect(() => {
    const at = barListen.current;
    if (at === null) return;
    const settled = !starting && pickBest.settled;
    if (acted.current !== at || status.state === "listening" || (settled && status.state === "idle")) {
      barListen.current = null;
    } else if (settled && status.state === "error") {
      barListen.current = null;
      const active = document.activeElement;
      if (!active || active === document.body || active.closest(".tuning-bar")) statusRef.current?.focus();
    }
  }, [status.state, starting, pickBest.settled]);
  /**
   * The tuning bar's receiver button (#90): what "change" does, but it only
   * opens. Like "change", it leaves a beacon Listen waiting on the clock alone
   * (#236); the page goes to the top and focus to the drawer once it has
   * rendered open.
   */
  const [drawerFocus, setDrawerFocus] = useState(0);
  const openDrawerFromBar = () => {
    setDrawerOpen(true);
    window.scrollTo?.({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    setDrawerFocus((n) => n + 1);
  };
  useEffect(() => {
    // preventScroll: a focus mid-way through the smooth scroll would cut it short.
    if (drawerFocus) drawerRef.current?.focus({ preventScroll: true });
  }, [drawerFocus]);

  return (
    <main className="console">
      <header className="console-header">
        {/* The wordmark and the UTC clock (#106) share the first row; the clock wraps under the wordmark only when it can't fit. */}
        <div className="brand-row">
          <h1 className="wordmark">skywave</h1>
          <UtcClock />
        </div>
        <div className="tuned-to">
          {playingNow ? (
            <span className="tuned-to-text">
              Listening via <span className="tuned-to-place">{playingPlace}</span>
              {listedPlace && <span className="tuned-to-host"> · {playingNow.host}</span>}
            </span>
          ) : (
            <ReceiverChip pinned={pin?.label ?? null} />
          )}
          <button
            ref={changeRef}
            type="button"
            className="link-button inline tuned-to-change"
            aria-label="Change receiver"
            aria-expanded={drawerOpen}
            aria-controls="receiver-drawer"
            // Not a listener action (#236): with the strips out of the drawer, opening or closing it
            // leaves a beacon Listen waiting on the clock alone.
            onClick={() => setDrawerOpen((o) => !o)}
          >
            change
          </button>
        </div>
        {/* The receiver form's submit button, kept in the strip so it's always in reach. */}
        <PowerButton busy={busy} />
      </header>

      {/* What skywave is and what Listen will play (#177), on every visit until its first audio,
          which is already the one layout change. Plain text, not a live region: read in order, never
          announced as the dial moves. "Usually": the schedule is a hint, not a promise WWV is on.
          Both versions share one grid cell, the other hidden, so the line keeps the taller one's
          height: on a phone they wrap differently, and a switch would move the dial under a finger. */}
      {!waterfallOpen && (
        <p className="console-intro" data-echo={statusEcho !== null || undefined}>
          <span aria-hidden={!onDefaultTuning || undefined}>
            Shortwave and ham radio, live through receivers that volunteers run around the world. Press Listen for
            10,000 kHz, where WWV in Colorado usually ticks off the seconds and reads out the time each minute.
          </span>
          <span aria-hidden={onDefaultTuning || undefined}>
            Shortwave and ham radio, live through receivers that volunteers run around the world. Press Listen to hear
            what&apos;s on this frequency.
          </span>
          {statusEcho !== null && (
            <span
              className="console-intro-echo"
              aria-hidden="true"
              data-state={statusEcho.state}
              data-message={statusEcho.message || undefined}
              // A stale error under a new Listen isn't a failure yet.
              data-tone={messageTone && shownState !== "connecting" ? "danger" : undefined}
            >
              {/* Drawn by CSS from these: a picture of the status row, not a second copy of its text. */}
            </span>
          )}
        </p>
      )}
      {!waterfallOpen && picks.length > 0 && (
        <div className="first-picks" role="group" aria-labelledby="first-picks-label">
          <span id="first-picks-label" className="first-picks-label">
            Scheduled now
          </span>
          {picks.map((p) => (
            <button
              key={`${p.khz}|${p.station}`}
              type="button"
              className="first-pick"
              disabled={busy}
              onClick={() => {
                noteListenPress("picks", "auto");
                pickBestAt(p.khz, p.mode, "browse", p.station);
              }}
            >
              <span className="first-pick-station">{p.station}</span>
              <span className="first-pick-khz">{khzText(p.khz)}</span>
            </button>
          ))}
        </div>
      )}

      <section
        id="receiver-drawer"
        ref={drawerRef}
        className="drawer"
        aria-label="Choose a receiver"
        inert={!drawerOpen}
        // Focusable by script only: where the tuning bar's receiver button lands (#90).
        tabIndex={-1}
      >
        {fromMap && (
          // Opened from the World map's Browse receivers (DD19, D43): the way back, first in the drawer.
          <button
            type="button"
            className="link-button inline map-back"
            onClick={() => {
              setDrawerOpen(false);
              focusMapHeading();
            }}
          >
            Back to map
          </button>
        )}
        <form
          id="receiver-form"
          className="receiver"
          onSubmit={(e) => {
            e.preventDefault();
            const fromBar = submitFromBar.current;
            submitFromBar.current = false;
            barListen.current = null;
            acted.current++;
            cancelPickBest();
            if (busy) forgetListenPress();
            else noteListenPress(fromBar ? "bar" : "header", !draft.host.trim() ? "auto" : pin ? "pinned" : "typed");
            if (busy) radio.stop();
            // A blank receiver is Auto: skywave picks one. When it can't start, the
            // reason is in the status row; from the tuning bar, far down the page,
            // bring that row into view (D16), now or when the receiver refuses.
            else if (!draft.host.trim()) {
              // A station a shared link named (#100), on the air on the dial's frequency now
              // (#148 D16: an old link's frequency may not be the one it's on): rank by its path.
              const linked = signalPick && findStation(signalPick.slug);
              const started =
                linked?.tx && signalAsk(linked, latest.current.freqKhz, priyom, serverNow()) !== null
                  ? listenToSignal(linked, { khz: latest.current.freqKhz, mode: latest.current.mode })
                  : startPickBest("listen");
              if (started) barListen.current = fromBar ? acted.current : null;
              else if (fromBar) statusRef.current?.focus();
            } else {
              commitDraft();
              barListen.current = fromBar ? acted.current : null;
            }
          }}
        >
          <div className="field field-host">
            {/* The choice and the hint sit on the label row (wrapping when narrow), not under the
                  input, so the form's inputs stay bottom-aligned; unlike a placeholder, the hint stays
                  visible once an address is typed. */}
            <div className="field-head">
              <label htmlFor="host">Receiver</label>
              <ReceiverChip
                id="host-choice"
                pinned={pin?.label ?? null}
                onUnpin={() => {
                  clearPin();
                  // The ✕ goes away with the pin; leave focus where an address is typed.
                  document.getElementById("host")?.focus();
                }}
              />
              <span id="host-hint" className="field-hint">
                or type an address
              </span>
            </div>
            <input
              id="host"
              aria-describedby="host-choice host-hint"
              value={draft.host}
              onChange={(e) => setDraft((d) => ({ ...d, host: e.target.value, fromList: false, secure: false }))}
              onBlur={normalizeDraft}
              onKeyDown={onFieldKey}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="field field-port">
            <label htmlFor="port">Port</label>
            <input
              id="port"
              value={draft.port}
              onChange={(e) => setDraft((d) => ({ ...d, port: e.target.value.replace(/\D/g, ""), fromList: false }))}
              onKeyDown={onFieldKey}
              inputMode="numeric"
            />
          </div>
          {canSwitch && (
            <button
              type="button"
              className="receiver-switch"
              onClick={(e) => {
                if (e.detail <= 1) commitDraft();
              }}
            >
              Switch
            </button>
          )}
        </form>
        <ReceiverPicker
          freqKhz={freqKhz}
          current={current}
          sun={sun}
          open={browseOpen}
          onOpenChange={setBrowseOpen}
          onChoose={chooseReceiver}
          onPickBest={(ranked) => {
            const started = pickFrom(rankByNoise(ranked, noise, latest.current.freqKhz), "drawer");
            if (started) closeDrawer();
            return started;
          }}
          picking={pickBest.running}
          onStopPicking={stopPicking}
          held={held}
        >
          <p className="receiver-help">
            Let skywave pick a receiver, choose one from the list, or paste any address from{" "}
            <a href="http://kiwisdr.com/public/" target="_blank" rel="noreferrer">
              kiwisdr.com/public
            </a>
            . They're run by volunteers and most allow only a handful of listeners, so stop when you're done. Run a
            Kiwi? {/* A new tab: leaving this page would stop what's playing. */}
            <a href="/owners" target="_blank" rel="noopener">
              How skywave uses it
            </a>
            .
          </p>
        </ReceiverPicker>
        <IdentField />
      </section>

      <h2 className="visually-hidden">Tuner</h2>
      {/* Compact from the visit's first audio, with the waterfall opening: one change, then it stays. */}
      <Dial freqKhz={freqKhz} onChange={onDial} compact={waterfallOpen} />

      <section className="controls" aria-label="Tuning">
        {/* Copy link shares what the readout shows, so it sits under the station line, on a line of its own:
            a station arriving or "+N more" opening only pushes it down, and its text can't move the digits. */}
        <div className="readout-col">
          <FrequencyReadout
            freqKhz={freqKhz}
            onChange={(k) => changeFreq(k)}
            step={wheelStep}
            station={stationNow}
            nextSeason={nextSeason}
          />
          <div className="readout-foot">
            <button type="button" className="link-button readout-copy" onClick={copyLink}>
              {copied ? "Link copied" : "Copy link"}
            </button>
            {/* The dial's band, and what sort of station the line above names, as Find a station marks its rows. */}
            <span className="station-band">{bandLabel(freqKhz)}</span>
            {kindNow && (
              <span className="readout-kind">
                <KindIcon kind={kindNow} />
                <span className="readout-kind-word">{KIND_LABELS[kindNow]}</span>
              </span>
            )}
          </div>
        </div>

        <div className="mode-group" ref={modeGroupRef}>
          <fieldset className="modes">
            <legend className="visually-hidden">Mode</legend>
            {MODES.map((m) => (
              <label key={m} className="mode">
                <input
                  type="radio"
                  name="mode"
                  value={m}
                  checked={mode === m}
                  onChange={() => changeMode(m)}
                  // A mouse click leaves focus here in most browsers, where ← → would pick
                  // the next mode; move it to the anchor after the modes so they tune (D1)
                  // and Tab goes on to the next control, which a blur to the page body may
                  // not. Keyboard selection keeps it on the radio.
                  onClick={(e) => {
                    if (e.detail > 0) modeAnchorRef.current?.focus();
                  }}
                />
                <span>{MODE_LABELS[m]}</span>
              </label>
            ))}
          </fieldset>
          {/* Focusable by script only: where a mouse click on a mode leaves focus (D1). */}
          <span className="mode-anchor" ref={modeAnchorRef} tabIndex={-1} />
          {/* Single-letter shortcuts need an off switch (WCAG 2.1.4): speech input can type them. */}
          <label className="letter-keys">
            <input
              type="checkbox"
              checked={letterKeys}
              onChange={(e) => {
                setLetterKeys(e.target.checked);
                saveLetterKeys(e.target.checked);
              }}
            />
            Letter keys change mode (A U L C)
          </label>
          {/* RTTY and NAVTEX are tuned in USB or LSB, so the choice shows there; and whenever a decoder
              is on or has failed, so it can always be turned off after a mode change, staying until the
              next one once it is. Its line is held either way. One decoder runs at a time, so it's one
              choice (owner, #216); NAVTEX only where the service runs it, or before one has said. */}
          <div className="decode-slot">
            {(mode === "usb" || mode === "lsb" || decodeState !== null || decodeSeenIn === mode || decodeFocused) && (
              <div
                className="decode-choice"
                role="radiogroup"
                aria-label="Decode"
                onFocus={() => setDecodeFocused(true)}
                // Not when the window loses focus: the choice stays the active element, and focus
                // comes back to it on return (owner D5). Nor when focus moves to another of its options.
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget) && document.activeElement !== e.target) {
                    setDecodeFocused(false);
                  }
                }}
              >
                <span aria-hidden="true">Decode:</span>
                {DECODE_CHOICES.filter(([m]) => m !== "navtex" || navtexOffered).map(([m, label]) => (
                  <label key={m ?? "off"} className="letter-keys">
                    <input
                      type="radio"
                      name="decode"
                      checked={decodeOn === m}
                      onChange={() => setDecode(m === null ? null : { mode: m })}
                    />
                    {label}
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>

        <SMeter meter={meter} />

        <div className="volume">
          <label htmlFor="volume">Volume</label>
          <input
            id="volume"
            type="range"
            min={0}
            max={1.5}
            step={0.01}
            value={volume}
            onChange={(e) => {
              const v = Number(e.target.value);
              setVolume(v);
              radio.setVolume(v);
            }}
          />
        </div>

        {/* With the waterfall, from the visit's first audio: the same one layout change. */}
        {waterfallOpen && (
          <AudioSpectrum
            getAnalyser={radio.getAnalyser}
            active={playingAudio}
            sampleRate={status.sampleRate ?? 12000}
          />
        )}
      </section>

      <TuningBar
        watch={modeGroupRef}
        freqKhz={freqKhz}
        mode={mode}
        onMode={changeMode}
        busy={busy}
        onPower={() => {
          submitFromBar.current = true;
        }}
        receiverText={playingPlace || (pin?.label ?? AUTO_LABEL)}
        onChangeReceiver={openDrawerFromBar}
      />

      <div className="status-row">
        <div className="status" role="status" data-state={shownState} ref={statusRef} tabIndex={-1}>
          <span className="status-lamp" aria-hidden="true" />
          <span className="status-state">{STATE_TEXT[shownState]}</span>
          {/* The strip shows where; this live region says it too, so a switch is heard. */}
          {playingNow && <span className="visually-hidden"> via {playingPlace}</span>}
          {soundPaused && <span className="visually-hidden"> Sound paused.</span>}
          {message && (
            <span className="status-message" data-tone={messageTone ? "danger" : undefined}>
              {message}
            </span>
          )}
          {linkRewait && !message && (
            <span className="status-message">Checking the time after a pause. Click again in a moment.</span>
          )}
          {/* The first wait says why Pick best is greyed, on screens with no hover too (owner, 2026-12-05 run 13). */}
          {linkWaiting && !linkRewait && !message && <span className="status-message">{linkWaitText}</span>}
          {/* Beside another message too, shortened: Keep listening shows either way and needs its reason. */}
          {limitMinutes !== null && (
            <span className="status-message">
              Stops in {limitMinutes} min.
              {!message &&
                " Listens end after an hour so a tab left open doesn\u2019t hold a volunteer\u2019s receiver."}
            </span>
          )}
        </div>
        {/* Outside the live region, so a new Back target isn't announced. */}
        {backTo && (
          <button
            type="button"
            className="link-button status-back"
            // Spoken: the visible words first (so voice control finds it), then the full name.
            aria-label={back.name === back.text ? undefined : `Back to ${back.text}, ${back.name}`}
            onClick={(e) => {
              // The button flips to the receiver just left; a double-click would switch straight back.
              if (e.detail > 1) return;
              // Back is undo, not a new choice: a pin moves with it, Auto stays Auto.
              if (pin) pinTo({ ...backTo, name: backTo.label }, backTo.fromList);
              else switchTo(backTo, backTo.fromList);
            }}
          >
            Back to {back.text}
          </button>
        )}
        {/* The phone stopped the sound while the tab was hidden and wants a tap to start it again (#137). */}
        {soundPaused && (
          <button type="button" className="link-button status-resume" onClick={radio.resumeAudio}>
            Tap to resume audio
          </button>
        )}
        {/* Another hour on the same receiver, near the session limit (engagement review #7). */}
        {limitMinutes !== null && (
          <button type="button" className="link-button status-keep" onClick={radio.keepListening}>
            Keep listening
          </button>
        )}
        {/* A station page's Listen (#129): its frequency, ready for the click that picks a receiver. */}
        {/* One naming its station is disabled while it waits for the schedule and clock (linkWaiting). */}
        {linkPick && !starting && !live && pickBest.settled && (
          <button
            type="button"
            className="link-button status-pick"
            aria-disabled={linkWaiting || undefined}
            title={linkRewait ? "Checking the time\u2026" : linkWaiting ? linkWaitText : undefined}
            onClick={(e) => {
              if (e.detail > 1 || linkWaiting) return;
              // Measured once but not now: wait again rather than name who's on from the
              // computer's clock. A clock never measured this round (the wait ran out, and
              // nothing measured it since) isn't asked again.
              const measured = linkClockReady || serverClockSettles() !== linkSettlesRef.current;
              if (linkPick.station && measured && !serverClockSettled()) {
                setLinkWaitRound((n) => n + 1);
                return;
              }
              // A clock never measured (the wait ran out): who's on the air can't be known, so
              // rank by listed SNR alone, naming no station (owner, 2026-12-05 run 14).
              if (linkPick.station && !serverClockSettled()) {
                pickBestAt(linkPick.khz, mode, "station", undefined, true);
                return;
              }
              // The page's station, if it's on the air here now (EiBi's own name for it, never
              // its DRM listing, which no KiwiSDR decodes); else as before (v17): for the one
              // station on the dial, or by listed SNR.
              const slug = linkPick.station;
              const named = slug
                ? onAirAtRef.current(linkPick.khz).find((r) => !groupName(r.station).drm && stationSlug(r.station) === slug)
                : undefined;
              // Not on the air here, past the wait with no Priyom copy: still loading (numbers
              // stations are missing from the schedule, so the one station left on the dial
              // may not be alone; owner, 2026-12-05 run 16) or failed (EiBi's season rows stand
              // in for them, less sure; owner, 2026-12-06 run 18): by listed SNR, naming none.
              if (slug && !named && priyomCopy == null) {
                pickBestAt(linkPick.khz, mode, "station", undefined, true);
                return;
              }
              pickBestAt(linkPick.khz, mode, "station", named?.station, false, linkPick.mode);
            }}
          >
            Pick best for {linkPick.khz.toLocaleString("en-US", { maximumFractionDigits: 2 })} kHz
          </button>
        )}
        {/* Only once nothing else is handling the error: not during a run, nor its watch for a late refusal. */}
        {/* Only a receiver's own (coded) error: the service rejecting a tune, a down service or blocked audio isn't the receiver's fault. */}
        {/* Skywave being full (skywave_full) is coded but not the receiver's: every other receiver would be refused too (#146). */}
        {status.state === "error" &&
          status.host &&
          status.code &&
          status.code !== "skywave_full" &&
          !starting &&
          pickBest.settled && (
            <button
              type="button"
              className="link-button status-pick"
              onClick={(e) => {
                if (e.detail > 1) return;
                // A run hides this link; keep focus on the row that reports it.
                if (startPickBest("link")) statusRef.current?.focus();
              }}
            >
              Pick best receiver
            </button>
          )}
      </div>

      {/* Always rendered, so a screen reader hears the offer when it appears; its line is reserved so nothing moves. */}
      {/* The reception question shares the line, and waits while an offer is showing; one about
          a beacon goes in the open beacon strip instead (promptInStrip). */}
      <div className="switch-prompt" role="status">
        {!offer && !promptInStrip && receptionPrompt}
        {!offer && !reception.prompt && reception.thanked && (thanksBand === null || !stripShown) && thanks}
        {offer && (
          <>
            <span>{offerText(offer, freqKhz)} Switch to a better receiver?</span>
            <button
              type="button"
              className="link-button inline"
              onClick={(e) => {
                if (e.detail <= 1) switchToBetter();
              }}
            >
              Switch to {offer.target.name}
            </button>
            <button
              type="button"
              className="link-button inline"
              onClick={() => {
                dismissOffer();
                // The button goes away with the offer; leave focus on the status row beside it.
                statusRef.current?.focus();
              }}
            >
              Not now
            </button>
          </>
        )}
      </div>

      <h2 className="visually-hidden">Waterfall</h2>
      {waterfallOpen && (
        <SpanPicker
          step={radio.canView ? spanStep : "audio"}
          waiting={wideWaiting}
          band={dialBand}
          canView={radio.canView}
          onChange={setSpanStep}
        />
      )}
      {showWide ? (
        <WideWaterfall
          // A receiver of its own: a switch starts a blank picture, not the last one's.
          key={playingKey ?? "none"}
          view={wideView}
          freqKhz={freqKhz}
          passband={passband}
          frozen={scan?.state === "scanning"}
          error={radio.viewError}
          subscribe={radio.onWideFrame}
          // On the channel grid the wheel steps on, so a click lands on the station.
          onTune={(khz) => changeFreq(nearestKhz(khz, wheelStep))}
          stations={wideStations}
        />
      ) : (
        <Waterfall
          expanded={waterfallOpen}
          connecting={busy}
          mode={mode}
          sampleRate={status.sampleRate ?? 12000}
          active={status.state === "listening"}
          subscribe={radio.onSpectrum}
          onClickOffset={onWaterfallClick}
        />
      )}

      {decodeState && (
        <DecodePanel
          state={decodeState}
          text={radio.decoded}
          canDecode={radio.decodeModes?.includes(decodeState.mode) === true}
          playing={status.state === "listening"}
          tunedKhz={freqKhz}
          headerOrigins={headerOrigins}
          onReverse={() => setDecode({ mode: decodeState.mode, reverse: !decodeState.reverse })}
          onClear={radio.clearDecoded}
          onOff={() => setDecode(null)}
          onTuneNavtex={listenToNavtex}
          onHiddenChange={setNavtexHidden}
        />
      )}

      {/* Right under the waterfall and any decoded text (#237, #242): one tabbed panel of things
          to listen to, a tool at a time, in lib/listen-tabs' order. Each section's body is its
          tab's panel; every one stays mounted. */}
      <ListenTabs
        tabs={tabs}
        selected={listenTab}
        onSelect={chooseTab}
        onReveal={showTab}
        after={
          // A folded map opens as the link scrolls to it, and stays open, as its heading's
          // toggle does (owner, #242 review).
          <a className="listen-tabs-map" href="#map-heading" onClick={() => mapFold.folded && mapFold.onToggle()}>
            World map ↓
          </a>
        }
      >
        <SignalList
          scan={scan}
          scanOff={radio.scanOff}
          listening={status.state === "listening"}
          freqKhz={freqKhz}
          scanDelayMs={pickBest.settled ? AUTO_SCAN_MS : WATCH_MS + AUTO_SCAN_MS}
          checking={!pickBest.settled}
          waitsForShown={!scanSeen}
          onTune={(khz) => changeFreq(khz, modeAt(khz) ?? "am")}
          onScanAgain={() => startScan(true)}
          stationAt={stationAt}
        />
        <StationSearch
          schedule={searchSchedule}
          loadFailed={scheduleQuery.isError}
          onRetry={() => void scheduleQuery.refetch()}
          clock={clock}
          freqKhz={freqKhz}
          strong={scan?.state === "done" && scannedKey === playingKey ? scan.signals : null}
          idle={!busy}
          reaches={status.state === "listening" && playingListed ? (khz) => covers(playingListed, khz) : undefined}
          onTune={(khz, m, station) => {
            const k = clampKhz(khz);
            noteSearchPick({ station, khz: k, mode: m });
            // A broadcast picked to hear: offer a much stronger receiver for it, however near the dial was.
            notePick(k);
            changeFreq(k, m);
          }}
          onPickBest={pickBestAt}
          receiverPlace={receiverPlace}
          onAreaRegion={setFinderRegion}
        />
        <SignalStations
          freqKhz={freqKhz}
          mode={mode}
          priyom={priyom}
          schedule={schedule ?? (scheduleQuery.isError ? undefined : null)}
          heard={signalHeard}
          picked={signalPick?.slug ?? null}
          connecting={busy && !playingAudio}
          playing={playingAudio}
          onListen={listenToSignal}
        />
        <BeaconsSection>
          <BeaconStrip
            open={beaconMode}
            onOpenChange={changeBeaconMode}
            tunedBand={ibpBandIndex(freqKhz)}
            pick={beaconPick}
            off={offBeacons}
            rbn={rbnQuiet}
            audioStartMs={reception.beaconAudioStartMs}
            askSlotMs={reception.beaconAskSlotMs}
            questionsOff={reception.questionsOff}
            // Busy with no audio on the picked channel yet: the hook's own record, set in the
            // same pass as its plan, so the note never flashes "no question" in between.
            connecting={busy && reception.beaconAudioStartMs === null}
            onListen={listenToBeacon}
            prompt={promptInStrip ? receptionPrompt : thanksBand !== null ? thanks : null}
            promptBand={promptInStrip ? promptBand : (thanksBand ?? -1)}
          />
          <GhostNetStrip
            open={ghostNetOpen}
            onOpenChange={changeGhostNet}
            freqKhz={freqKhz}
            mode={mode}
            pick={ghostPick}
            // Busy with no audio heard yet (owner D8).
            connecting={busy && !playingAudio}
            playing={playingAudio}
            onListen={listenToGhostNet}
          />
        </BeaconsSection>
        <Presets
          freqKhz={freqKhz}
          mode={mode}
          onSelect={(p) => changeFreq(clampKhz(p.freqKhz), p.mode)}
        />
        <ListenHistory
          entries={history.entries}
          kept={history.kept}
          receivers={receivers}
          freqKhz={freqKhz}
          mode={mode}
          onSelect={(p) => changeFreq(clampKhz(p.freqKhz), p.mode)}
          onReceiver={chooseReceiver}
          onClear={history.clear}
        />
      </ListenTabs>

      {/* The World map (D1, D33): its own foldable section below the tabs (owner, #242), which link to it. */}
      <section ref={setMapSection} className="presets world-map" aria-label="World map">
        <SectionHeading section="map" fold={mapFold}>
          World map · {khzText(freqKhz)}
        </SectionHeading>
        {/* A loaded map keeps its canvas while folded (D32). */}
        <SectionBody section="map" fold={mapFold}>
          <MapPanel
            admitted={mapLoads}
            busy={radio.tuning || status.state === "connecting" || pickBest.running}
            list={mapList}
            freqKhz={freqKhz}
            sun={sun}
            playing={current}
            last={lastPlace}
            onListen={chooseReceiver}
            onBrowse={browseFromMap}
            beacons={beaconLayer}
            navtex={navtexLayer}
            world={world}
            schedule={mapSchedule}
            heardVia={heardVia}
            onTune={tuneStation}
            heardAt={heardAt}
          />
        </SectionBody>
      </section>

      <SiteFooter onPlayer />
    </main>
  );
}
