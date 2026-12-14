"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadIdent } from "./listener-ident";
import { appendTagged, channelAtDial, type TaggedText } from "./navtex";
import { inTuneRange, isMode, type Mode } from "./radio-types";
import type { WideView } from "./wide-view";

export type RadioState = "idle" | "connecting" | "listening" | "stopped" | "error";

export type Tuning = {
  host: string;
  port: number;
  freqKhz: number;
  mode: Mode;
  /** "list" for a receiver taken from the public list, which the service dials on public addresses only. */
  source?: "list";
  /** The receiver serves https only; the service dials it over wss://. */
  secure?: true;
};

/**
 * Every `code` the radio service puts on an error status: KiwiError codes
 * (apps/radio/skywave_radio/kiwi.py), HostRejected codes (hostguard.py) and
 * the service's own coded refusals (BadRequest in session.py).
 * apps/radio/tests/test_error_codes.py fails if the two sides drift.
 */
export const RADIO_ERROR_CODES = [
  "busy",
  // The service already has its most listeners on that receiver (MAX_SESSIONS_PER_RECEIVER).
  "skywave_cap",
  // The service is at its overall listener limit (MAX_SESSIONS, #146). Not about
  // any receiver: Pick best stops on it, as on an uncoded error.
  "skywave_full",
  // The receiver allows one connection per address, and every Skywave listener shares ours (a Kiwi's badp=5).
  "same_source",
  "no_apps",
  "down",
  "unreachable",
  "timeout",
  "password",
  "redirect",
  "bad_rate",
  "closed",
  "invalid",
  "dns",
  "blocked",
] as const;

export type RadioErrorCode = (typeof RADIO_ERROR_CODES)[number];

const KNOWN_CODES: ReadonlySet<string> = new Set(RADIO_ERROR_CODES);
/**
 * Codes the service sends only to a page that lists them on its tune: a page
 * built before one would read it as the service's own failure (#144).
 */
const NEW_CODES: readonly RadioErrorCode[] = ["skywave_cap", "skywave_full", "same_source"];
// How long a new connection to the radio service may take to open.
const CONNECT_TIMEOUT_MS = 10_000;
/**
 * How long a session may sit with the sound paused by the browser (a phone hid
 * the tab, or a call came in) before the page stops it, freeing the
 * volunteer's Kiwi channel (#141, owner: 5 minutes).
 */
export const PAUSED_STOP_MS = 5 * 60_000;
/** What the status row says after such a stop. */
export const PAUSED_STOP_TEXT =
  "Stopped after 5 minutes with the sound paused, so the volunteer's receiver is free for others. Press Listen to start again.";

// The service closes a socket left idle (nothing playing, no messages) with
// this code. It's a quiet hang-up, not an outage: the next tune reconnects.
// Keep in step with IDLE_CLOSE_CODE in apps/radio/skywave_radio/server.py.
export const IDLE_CLOSE_CODE = 4000;
// The service refuses a socket when this browser's address already holds too
// many. Keep in step with TOO_MANY_SOCKETS_CODE in apps/radio/skywave_radio/server.py.
export const TOO_MANY_SOCKETS_CODE = 4001;

export type RadioStatus = {
  state: RadioState;
  message?: string;
  /**
   * Why an error happened. Errors from our side (a bad request, a lost
   * connection) have none, and neither do codes from a newer radio service than
   * this build; our listener limits have their own (skywave_cap, skywave_full).
   */
  code?: RadioErrorCode;
  /** On an uncoded error: the same receiver may work if tried again after this long. */
  retryAfterMs?: number;
  /**
   * On a coded error: the service replayed a refusal it heard from this receiver
   * moments ago instead of dialing it again (#283), so no volunteer was asked.
   */
  backoff?: true;
  sampleRate?: number;
  host?: string;
  port?: number;
  /** Where the receiver is tuned, as the service has it (it keeps the old one after a refused retune). */
  freqKhz?: number;
  mode?: Mode;
};

/**
 * A switch the service refused before anything stopped (#144, owner D5/D8): the
 * receiver asked for (`host`/`port`, refused with `code`) never started, and
 * the one in `stillOn` plays on. Its own state, not a status, so a status
 * arriving with it can't overwrite it; `seq` tells one refusal from the next.
 */
export type RadioRefusal = {
  seq: number;
  host: string;
  port: number;
  code: RadioErrorCode;
  message: string;
  stillOn: { host: string; port: number };
  /** A replayed refusal, as on RadioStatus. */
  backoff?: true;
};

/** The service's tuning once it has answered every tune sent while it played. */
export type Settled = { freqKhz?: number; mode?: Mode };

export type Meter = { rssi: number; overflow: boolean };

/** One strong broadcast signal from a band scan. */
export type ScanSignal = { freqKhz: number; snrDb: number; band: string };

/**
 * The band scan of the receiver being listened to (apps/radio's session.py,
 * "scan" messages). Only the newest request's reply for that receiver lands.
 */
export type ScanState =
  | { state: "scanning"; host: string; port: number }
  | {
      state: "done";
      host: string;
      port: number;
      signals: ScanSignal[];
      /** Flat-topped signals (digital, jamming) left out of the list. */
      hidden: number;
      bandsDone: number;
      bandsTotal: number;
      /** Only some bands were scanned (the receiver was slow or stalled); not cached by the service. */
      partial: boolean;
    }
  | { state: "error"; host: string; port: number; message: string };

/** The decoders the web app knows (session.py DECODERS): RTTY (#92) and NAVTEX (#216). */
export const DECODE_MODES = ["rtty", "navtex"] as const;
export type DecodeMode = (typeof DECODE_MODES)[number];

/**
 * The decoders a status says its service runs: none without "decode" in
 * "features", RTTY alone for a service from before "decodeModes" (#215).
 */
export function decodeModesOf(msg: { [k: string]: unknown }): DecodeMode[] {
  if (!Array.isArray(msg.features) || !msg.features.includes("decode")) return [];
  const listed = msg.decodeModes;
  return Array.isArray(listed) ? DECODE_MODES.filter((m) => listed.includes(m)) : ["rtty"];
}

/** A decoder the browser asks the service to run (session.py, "decode"). */
export type DecodeRequest = {
  mode: DecodeMode;
  /** Mark tone's offset from the dial in Hz (its USB pitch); leave out to find the tones automatically. */
  markHz?: number;
  /** Mark on the lower tone instead of the higher. */
  reverse?: boolean;
};

/** What the service says its decoder is doing. */
export type DecodeState = {
  /** The decoder asked for (or, after an error, the one that failed). */
  mode: DecodeMode;
  state: "searching" | "locked" | "off" | "error";
  markHz?: number;
  reverse: boolean;
  message?: string;
};

// Decoded text kept for the panel; older text scrolls away.
export const DECODED_MAX_CHARS = 4000;

/**
 * Where the service was listening when it sent a NAVTEX message's header
 * (#217 review): the receiver and the dial it confirmed, so the page names the
 * sender for that frequency and that receiver's position, whatever the dial or
 * the receiver is by the time the listener reads it.
 */
export type DecodedOrigin = { host: string; port: number; freqKhz: number };

const NO_DECODED: TaggedText<DecodedOrigin> = { text: "", tags: [] };

/**
 * Two origins are one place when the receiver and the NAVTEX frequency match
 * (or both are unknown): a repeated status, or a dial nudged for better copy
 * (#217 review D2), is no retune, so a header split across them stays whole.
 */
function sameOrigin(a: DecodedOrigin | null, b: DecodedOrigin | null): boolean {
  if (a === null || b === null) return a === b;
  const channel = (o: DecodedOrigin) => channelAtDial(o.freqKhz)?.khz ?? o.freqKhz;
  return a.host === b.host && a.port === b.port && channel(a) === channel(b);
}

type SpectrumListener = (row: Float32Array, sampleRate: number) => void;

/** One row of the receiver's own waterfall: where it really landed (RF kHz), and one level per bin. */
export type WideFrame = { startKhz: number; spanKhz: number; row: Float32Array };
type WideListener = (frame: WideFrame) => void;

// Frame tags: 3 is int16 audio, 4 is a float32 base dB then a uint8 per bin.
// 1 and 2 (float32 audio and dB) are what a radio service from before the
// switch sends; reading them lets the web app deploy first.
const AUDIO_TAG = 3;
const SPECTRUM_TAG = 4;
const AUDIO_F32_TAG = 1;
const SPECTRUM_F32_TAG = 2;
// 5 is the receiver's own waterfall: a uint32 view id, float32 start and span
// in kHz, then a uint8 per bin (session.py, VIEW_TAG).
const VIEW_TAG = 5;
const VIEW_BINS = 1024;
const VIEW_HEADER = 12;
// Must match SPECTRUM_STEP_DB in apps/radio/skywave_radio/dsp.py.
const SPECTRUM_STEP_DB = 0.5;
// Must match Spectrum's bins in apps/radio/skywave_radio/dsp.py. A row of any
// other length is skipped: the waterfall sizes its canvas to the row.
const SPECTRUM_BINS = 512;
// The radio service takes Kiwi frames up to MAX_FRAME_BYTES (1 MiB) in
// apps/radio/skywave_radio/kiwi.py, at most 2**18 samples each, and sends each
// as one audio frame. Keep this at least that; bigger frames are skipped.
const MAX_AUDIO_SAMPLES = 2 ** 18;
// Real rows sit around -200 to +60 dB. A value past this (or NaN) would drag
// the waterfall's running floor for minutes, so its row is skipped.
const MAX_ABS_DB = 300;
const DEFAULT_RATE = 12000;
const SERVICE_URL = process.env.NEXT_PUBLIC_RADIO_WS_URL ?? "ws://localhost:8765/ws";

/**
 * iOS plays Web Audio on the ringer channel: with the phone on silent, the
 * page plays to nothing and no error says so (the spectrum still moves).
 * The Audio Session API (Safari 16.4+) marks the page as a media player, so
 * it plays through silent mode like a video. Set before the AudioContext
 * exists; other browsers don't have it.
 */
export function playThroughSilentMode(): void {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (!session || session.type === "playback") return;
  try {
    session.type = "playback";
  } catch {
    // An older engine that rejects the value: same as not having the API.
  }
}

/** A service on this machine is a developer's; anywhere else, a listener is reading. */
const SERVICE_IS_LOCAL = /^wss?:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(SERVICE_URL);

/**
 * Why Listen couldn't open a socket. In production that's usually not an
 * outage: a VPN or blocker's DNS filter (NordVPN Threat Protection, say) can
 * refuse the radio host while the site itself loads, so name it.
 */
export function unreachableMessage(): string {
  if (SERVICE_IS_LOCAL) return `Can't reach the radio service at ${SERVICE_URL}. Start it with pnpm dev:radio.`;
  let host = SERVICE_URL;
  try {
    host = new URL(SERVICE_URL).host;
  } catch {}
  return `Can't reach the radio service. If you use a VPN, ad blocker or firewall, it may be blocking ${host}: allow it or turn the filter off. Otherwise try again in a minute.`;
}

function serviceUrl() {
  const token = process.env.NEXT_PUBLIC_RADIO_TOKEN;
  return token ? `${SERVICE_URL}?token=${encodeURIComponent(token)}` : SERVICE_URL;
}

/**
 * Owns the WebSocket to the radio service and the Web Audio graph.
 * Audio and spectrum frames bypass React state entirely; only status and
 * the S-meter re-render.
 */
/** Two frequencies the same as the service echoes them (it returns the one sent). */
const sameKhz = (a: number, b: number) => Math.abs(a - b) < 1e-6;

export function useRadio() {
  const [status, setStatus] = useState<RadioStatus>({ state: "idle" });
  const [meter, setMeter] = useState<Meter | null>(null);
  // A tune is waiting on audio, the socket or the service's first answer. The
  // status alone can't say so: it stays as it was until the service replies.
  const [tuning, setTuning] = useState(false);
  // Sound has arrived since the latest tune: what "it's playing" really means.
  // Per tune, so it drops on every switch; anything that should stay once
  // sound has played (the map, once mounted) must latch it.
  const [heardAudio, setHeardAudio] = useState(false);
  // The browser has stopped playing (a phone hid the tab, or a call came in)
  // and won't start again without a tap (#137).
  const [audioSuspended, setAudioSuspended] = useState(false);
  // When the service's session limit will stop this listen (Date.now() terms), from
  // endsInMs on its playing statuses and its "limit" reply to Keep listening;
  // null when nothing is playing or the service doesn't say (engagement review #7).
  const [sessionEndsAt, setSessionEndsAt] = useState<number | null>(null);
  // When the browser last stopped the sound (Date.now()), or null while it plays.
  // A session paused for PAUSED_STOP_MS is stopped to free the Kiwi channel (#141).
  const pausedAtRef = useRef<number | null>(null);
  // The audio setup under way, shared so two Listens at once build one context (#135).
  const audioPromiseRef = useRef<Promise<void> | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const nodeRef = useRef<AudioWorkletNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rateRef = useRef(DEFAULT_RATE);
  const volumeRef = useRef(0.8);
  const listenersRef = useRef(new Set<SpectrumListener>());
  const stoppingRef = useRef(false);
  // False once the page using the radio has unmounted. A tune still waiting
  // on audio, or one a caller makes late (a Pick best retry), must then open
  // nothing: no UI is left to stop it, and it would hold a Kiwi channel (#133).
  const mountedRef = useRef(true);
  // Whether this socket already warned about a frame we can't read.
  const warnedFrameRef = useRef(false);
  // Bumped by every tune and stop, so a tune still waiting on audio or the
  // socket can tell it was superseded and must not send.
  const generationRef = useRef(0);
  // Mirrors tuning for the frame handler. Audio still in flight from the last
  // receiver arrives before the service answers a tune; it doesn't count.
  const tuningRef = useRef(false);
  const heardAudioRef = useRef(false);
  // The tune in progress: which receiver an answer must name to end it (a
  // dial retune on the last receiver can still be answered after a switch).
  const pendingRef = useRef<Tuning | null>(null);
  // What the tune in progress will send: its own tuning, then any dial move
  // for the same receiver made while audio or the socket start. Unlike
  // pendingRef, a dropped socket doesn't clear it (the tune still goes out on
  // a new socket and must carry the newest dial); only tune and stop do.
  const latestRef = useRef<Tuning | null>(null);
  // tune(), for a socket's close handler that must send a tune again.
  const retryTuneRef = useRef<((t: Tuning) => Promise<void>) | null>(null);
  // The socket a dial move for the tune in progress already went out on: on
  // that socket the service has the newer tuning, and the tune's own send
  // would undo it. (A fresh socket has had nothing, so the tune must go.)
  const retunedRef = useRef<WebSocket | null>(null);
  // A channel change's clear (#216), see clearDecodedOn: asked for, then armed by
  // the tune that goes there, then done by its "listening" status.
  const clearAskRef = useRef<number | null>(null);
  const clearAtRef = useRef<number | null>(null);
  const dropClear = useCallback(() => {
    clearAskRef.current = null;
    clearAtRef.current = null;
  }, []);
  // Tunes sent while the service was playing that it hasn't answered yet. It
  // answers each with one status carrying its tuning: the new one, or the old
  // one if it failed or refused it (an uncoded error first, for a refusal);
  // or, if the tune broke the connection or the session was already ending,
  // by that ending, which forgets the count.
  // Counted per message here, not per render, so no answer is lost.
  const owedRef = useRef(0);
  const serviceLiveRef = useRef(false);
  // The last status was an uncoded error: a refusal's status may come next.
  const refusedRef = useRef(false);
  const forgetOwed = useCallback(() => {
    owedRef.current = 0;
    serviceLiveRef.current = false;
    refusedRef.current = false;
  }, []);
  const [settled, setSettled] = useState<Settled | null>(null);
  const [refusal, setRefusal] = useState<RadioRefusal | null>(null);
  const refusalSeq = useRef(0);
  // retune: a dial move, which the service applies only to a session still
  // playing; one that arrives after its session ended opens no Kiwi channel.
  const sendTune = useCallback((ws: WebSocket, t: Tuning, retune = false) => {
    if (serviceLiveRef.current) owedRef.current++;
    // The clear waits on a tune to its frequency; one anywhere else (a later
    // dial move, or a click back before this one went out) drops it (#216).
    const clear = clearAskRef.current ?? clearAtRef.current;
    clearAskRef.current = null;
    clearAtRef.current = clear !== null && sameKhz(t.freqKhz, clear) ? clear : null;
    // A new connection carries the listener's name for the receiver's user
    // list (#108); a retune keeps the one it joined with, so it isn't sent.
    const ident = retune ? undefined : loadIdent();
    ws.send(
      JSON.stringify(
        retune
          ? { type: "tune", ...t, retune: true, codes: NEW_CODES }
          : { type: "tune", ...t, codes: NEW_CODES, ...(ident ? { ident } : {}) },
      ),
    );
  }, []);
  // Band scan. canScan: the service said it can ("features" on its statuses);
  // an older one would answer a scan request with an error status.
  const [canScan, setCanScan] = useState(false);
  // scanOff: a status said the service can't scan. Unlike canScan, a closed socket leaves it as
  // it was: not knowing isn't "can't", and Strong signals now holds its place until told (#237).
  const [scanOff, setScanOff] = useState(false);
  const [scan, setScanState] = useState<ScanState | null>(null);
  const scanValueRef = useRef<ScanState | null>(null);
  const setScan = useCallback((s: ScanState | null) => {
    scanValueRef.current = s;
    setScanState(s);
  }, []);
  // The scan a switch cleared, with its request, until that switch is answered: a
  // switch refused while the old receiver plays on gets it back, so the page doesn't
  // ask that volunteer's Kiwi for a second scan (#243).
  const setAsideRef = useRef<{ asked: { id: number; host: string; port: number }; scan: ScanState } | null>(null);
  // The receiver being listened to, for scan requests and replies.
  const listeningRef = useRef<{ host: string; port: number } | null>(null);
  // The newest scan request; replies for any other are late and ignored.
  const scanRef = useRef<{ id: number; host: string; port: number } | null>(null);
  const scanIdRef = useRef(0);
  const clearScan = useCallback(() => {
    scanRef.current = null;
    setScan(null);
  }, []);
  // The receiver's own waterfall. canView: the service can stream it. The
  // view asked for is kept across receivers and sent again to each one; its
  // id tells its frames and errors from those of the one before.
  const [canView, setCanView] = useState(false);
  const canViewRef = useRef(false);
  const viewRef = useRef<(WideView & { id: number }) | null>(null);
  const viewIdRef = useRef(0);
  const [viewError, setViewError] = useState<string | null>(null);
  const wideListenersRef = useRef(new Set<WideListener>());
  // Decoding. Like the view, the request is kept across receivers and sent
  // again to each one; the service also keeps it while the socket lasts.
  // The decoders this socket's service runs; null until its first status says
  // (nothing playing yet), so the page can still offer every mode.
  const [decodeModes, setDecodeModes] = useState<readonly DecodeMode[] | null>(null);
  const decodeModesRef = useRef<readonly DecodeMode[] | null>(null);
  const setDecodeModesBoth = useCallback((m: readonly DecodeMode[] | null) => {
    decodeModesRef.current = m;
    setDecodeModes(m);
  }, []);
  const decodeRef = useRef<DecodeRequest | null>(null);
  const [decodeState, setDecodeState] = useState<DecodeState | null>(null);
  // The text and, for NAVTEX, each message header's origin, set together so they agree.
  const [decodedLog, setDecodedLog] = useState(NO_DECODED);
  // Where the service last said it's listening: what decoded text arriving now
  // came from. A retune's old-frequency text comes before its new status (see
  // clearDecodedOn), so this still names the old frequency for it.
  const onAirRef = useRef<DecodedOrigin | null>(null);
  const sendDecode = useCallback((ws: WebSocket | null) => {
    const modes = decodeModesRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !modes?.length) return;
    const d = decodeRef.current;
    // A mode the service doesn't run is never asked for (it would answer with an
    // error); the service is told to stop whatever it was decoding instead, and
    // the panel says the mode isn't available here.
    ws.send(JSON.stringify(d && modes.includes(d.mode) ? { type: "decode", ...d } : { type: "decode", mode: null }));
  }, []);
  const sendView = useCallback((ws: WebSocket | null) => {
    if (!ws || ws.readyState !== WebSocket.OPEN || !canViewRef.current || !listeningRef.current) return;
    const v = viewRef.current;
    ws.send(
      JSON.stringify(v ? { type: "view", id: v.id, zoom: v.zoom, cfKhz: v.cfKhz } : { type: "view", zoom: null }),
    );
  }, []);

  const setTuningBoth = useCallback((v: boolean) => {
    tuningRef.current = v;
    if (!v) pendingRef.current = null;
    setTuning(v);
  }, []);
  const setHeardAudioBoth = useCallback((v: boolean) => {
    heardAudioRef.current = v;
    setHeardAudio(v);
  }, []);

  const buildAudio = useCallback(async () => {
    playThroughSilentMode();
    let ctx: AudioContext;
    try {
      // Running the context at the radio's rate lets the browser do the
      // high-quality resampling to the sound card.
      ctx = new AudioContext({ sampleRate: DEFAULT_RATE, latencyHint: "playback" });
    } catch {
      ctx = new AudioContext({ latencyHint: "playback" });
    }
    let node: AudioWorkletNode;
    let gain: GainNode;
    let analyser: AnalyserNode;
    try {
      await ctx.audioWorklet.addModule("/worklets/radio-player.js");
      // The page unmounted while the worklet loaded: its cleanup found no
      // context to close, so this one is closed below.
      if (!mountedRef.current) throw new Error("unmounted");
      node = new AudioWorkletNode(ctx, "radio-player", { numberOfInputs: 0, outputChannelCount: [1] });
      gain = ctx.createGain();
      gain.gain.value = volumeRef.current;
      node.connect(gain).connect(ctx.destination);
      // The audio spectrum taps the player before the volume, so turning it
      // down doesn't shrink the picture. Not connected onward: it only looks.
      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.6;
      node.connect(analyser);
    } catch (e) {
      // Nothing else holds this context, so nothing else would close it, and
      // each retry would leave another one open (#135).
      ctx.close().catch(() => {});
      throw e;
    }
    node.port.postMessage({ type: "rate", rate: rateRef.current });
    ctxRef.current = ctx;
    nodeRef.current = node;
    gainRef.current = gain;
    analyserRef.current = analyser;
    const onState = () => {
      if (ctxRef.current !== ctx) return;
      const running = ctx.state === "running";
      // What the player held when it stopped is stale now: drop it, or the
      // sound would play late from then on.
      if (running) node.port.postMessage({ type: "reset" });
      const paused = !running && ctx.state !== "closed";
      if (!paused) pausedAtRef.current = null;
      else if (pausedAtRef.current === null) pausedAtRef.current = Date.now();
      setAudioSuspended(paused);
    };
    ctx.onstatechange = onState;
    // A pause while the worklet loaded (a call, a tab switch) fired before
    // anything listened for it.
    onState();
    await ctx.resume();
  }, []);

  const ensureAudio = useCallback(async () => {
    if (ctxRef.current) {
      await ctxRef.current.resume();
      return;
    }
    // A second Listen while the first is still building (a double click) waits
    // for the same context instead of building one nobody would close (#135).
    let build = audioPromiseRef.current;
    if (!build) {
      build = buildAudio();
      audioPromiseRef.current = build;
      const done = () => {
        if (audioPromiseRef.current === build) audioPromiseRef.current = null;
      };
      build.then(done, done);
    }
    await build;
  }, [buildAudio]);

  /** Start the sound again after the browser stopped it. Call from a tap: iOS may refuse otherwise. */
  const resumeAudio = useCallback(() => {
    ctxRef.current?.resume().catch(() => {});
  }, []);

  const handleText = useCallback(
    (raw: string) => {
      let msg: { type: string; [k: string]: unknown };
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (msg.type === "status") {
        const sampleRate = typeof msg.sampleRate === "number" ? msg.sampleRate : undefined;
        if (sampleRate && Math.abs(sampleRate - rateRef.current) > 0.5) {
          rateRef.current = sampleRate;
          nodeRef.current?.port.postMessage({ type: "rate", rate: sampleRate });
        }
        const state = msg.state as RadioState;
        const host = typeof msg.host === "string" ? msg.host : undefined;
        const port = typeof msg.port === "number" ? msg.port : undefined;
        const pending = pendingRef.current;
        // An unknown code would read as "X undefined" in Pick best's note; treat
        // it as uncoded, which stops Pick best like any service-side error.
        const code =
          typeof msg.code === "string" && KNOWN_CODES.has(msg.code) ? (msg.code as RadioErrorCode) : undefined;
        // A tune the service rejects outright (an uncoded error) still names the
        // old receiver, and does end it. A coded error naming the old receiver is
        // that receiver dropping as we leave it; the new tune is still coming.
        const rejected = state === "error" && !code;
        const forAnother =
          pending !== null &&
          !rejected &&
          host !== undefined &&
          (host.toLowerCase() !== pending.host.toLowerCase() || (port !== undefined && port !== pending.port));
        if (!forAnother) setTuningBoth(false);
        if (state !== "listening") {
          setMeter(null);
          setHeardAudioBoth(false);
          setSessionEndsAt(null);
        } else if (typeof msg.endsInMs === "number" && Number.isFinite(msg.endsInMs) && msg.endsInMs >= 0) {
          setSessionEndsAt(Date.now() + msg.endsInMs);
        }
        setCanScan(Array.isArray(msg.features) && msg.features.includes("scan"));
        setScanOff(!(Array.isArray(msg.features) && msg.features.includes("scan")));
        canViewRef.current = Array.isArray(msg.features) && msg.features.includes("view");
        setCanView(canViewRef.current);
        const askedDecode = decodeRef.current?.mode;
        const couldDecode = askedDecode !== undefined && decodeModesRef.current?.includes(askedDecode) === true;
        setDecodeModesBoth(decodeModesOf(msg));
        const canDecodeNow = askedDecode !== undefined && decodeModesRef.current?.includes(askedDecode) === true;
        const before = listeningRef.current;
        listeningRef.current =
          state === "listening" && host !== undefined && port !== undefined ? { host, port } : null;
        const now = listeningRef.current;
        // A receiver that has just started playing gets the view asked for, or
        // the "none" that replaced it (a retune of the same one already has it).
        if (now && viewIdRef.current > 0 && (!before || before.host !== now.host || before.port !== now.port)) {
          // Under a new id: a frame or error from the last receiver, still in
          // flight, then can't land on this one's picture. Its error is moot.
          if (viewRef.current && canViewRef.current) viewRef.current = { ...viewRef.current, id: ++viewIdRef.current };
          setViewError(null);
          sendView(wsRef.current);
        }
        // A new socket's service knows nothing of the decoder asked for: tell it
        // once it says it runs that mode.
        if (canDecodeNow && !couldDecode) sendDecode(wsRef.current);
        const freqKhz =
          typeof msg.freqKhz === "number" && Number.isFinite(msg.freqKhz) && inTuneRange(msg.freqKhz)
            ? msg.freqKhz
            : undefined;
        const mode = isMode(msg.mode) ? msg.mode : undefined;
        // The move clearDecodedOn waits for: the service sends the old decoder's
        // last text before this status, so it goes too. Connecting (another
        // receiver on that frequency) waits on; a refusal or an ending keeps
        // the text (#216), and drops a clear not yet sent with its tune too, so a
        // later Listen there doesn't wipe the panel (#216 final review).
        const clearAt = clearAtRef.current;
        if (clearAt !== null && state === "listening" && freqKhz !== undefined && sameKhz(freqKhz, clearAt)) {
          dropClear();
          setDecodedLog(NO_DECODED);
        } else if (rejected || state === "idle" || state === "stopped") {
          dropClear();
        }
        onAirRef.current =
          state === "listening" && host !== undefined && port !== undefined && freqKhz !== undefined
            ? { host, port, freqKhz }
            : null;
        if (state === "listening") {
          serviceLiveRef.current = true;
          refusedRef.current = false;
          if (owedRef.current > 0 && --owedRef.current === 0) setSettled({ freqKhz, mode });
        } else if (rejected && !refusedRef.current) {
          // Maybe a refusal, with the playing status next (owner D1, round 3d).
          refusedRef.current = true;
        } else {
          // Connecting, stopped, a coded ending, or an uncoded error nothing
          // followed: nothing it owes will come.
          forgetOwed();
        }
        // The service drops a scan when its receiver connection ends, without a
        // reply. Clear ours too, or a reconnect to the same receiver would keep
        // "Scanning…" (or an old list) and never scan again.
        const asked = scanRef.current;
        if (asked && (state !== "listening" || host !== asked.host || port !== asked.port)) clearScan();
        // Another receiver playing: the switch went through, and the set-aside scan is moot.
        const aside = setAsideRef.current;
        if (aside && state === "listening" && (host !== aside.asked.host || port !== aside.asked.port))
          setAsideRef.current = null;
        setStatus({
          state,
          message: typeof msg.message === "string" ? msg.message : undefined,
          code,
          retryAfterMs: typeof msg.retryAfterMs === "number" && msg.retryAfterMs > 0 ? msg.retryAfterMs : undefined,
          ...(code && msg.backoff === true && { backoff: true as const }),
          sampleRate,
          host,
          port,
          freqKhz,
          mode,
        });
      } else if (msg.type === "refused") {
        // A switch refused before anything stopped: the receiver in stillOn
        // plays on, and the service's own status for it follows (which settles
        // the tune's owed answer as usual). Malformed ones are ignored.
        const host = typeof msg.host === "string" ? msg.host : undefined;
        const port = typeof msg.port === "number" ? msg.port : undefined;
        const code =
          typeof msg.code === "string" && KNOWN_CODES.has(msg.code) ? (msg.code as RadioErrorCode) : undefined;
        const still = msg.stillOn as { host?: unknown; port?: unknown } | undefined;
        if (
          host === undefined ||
          port === undefined ||
          !code ||
          !still ||
          typeof still.host !== "string" ||
          typeof still.port !== "number"
        )
          return;
        const pending = pendingRef.current;
        if (pending && pending.host.toLowerCase() === host.toLowerCase() && pending.port === port) setTuningBoth(false);
        // The receiver still playing gets back the scan the switch cleared.
        const aside = setAsideRef.current;
        setAsideRef.current = null;
        if (
          aside &&
          !scanRef.current &&
          aside.asked.host.toLowerCase() === still.host.toLowerCase() &&
          aside.asked.port === still.port
        ) {
          scanRef.current = aside.asked;
          setScan(aside.scan);
        }
        setRefusal({
          seq: ++refusalSeq.current,
          host,
          port,
          code,
          message: typeof msg.message === "string" ? msg.message : "",
          stillOn: { host: still.host, port: still.port },
          ...(msg.backoff === true && { backoff: true as const }),
        });
      } else if (msg.type === "view") {
        // Only about the view asked for now: an older one's error is moot.
        if (msg.state === "error" && viewRef.current && msg.id === viewRef.current.id) {
          setViewError(typeof msg.message === "string" ? msg.message : "Couldn't show this receiver's waterfall.");
        }
      } else if (msg.type === "decode") {
        const state = msg.state;
        if (state !== "searching" && state !== "locked" && state !== "off" && state !== "error") return;
        // "off" answers a request to stop: nothing more to show. One that comes
        // while a decoder is asked for is the service catching up; the request
        // that follows answers it.
        if (state === "off") {
          if (!decodeRef.current) setDecodeState(null);
          return;
        }
        // A state from before the listener turned it off, still in flight,
        // must not bring the panel back.
        if (!decodeRef.current && state !== "error") return;
        // Nor one from the decoder before a switch of mode (#216).
        if (decodeRef.current && typeof msg.mode === "string" && msg.mode !== decodeRef.current.mode) return;
        const decodeMode = decodeRef.current?.mode ?? (msg.mode === "navtex" ? "navtex" : "rtty");
        if (state === "error") decodeRef.current = null;
        setDecodeState({
          mode: decodeMode,
          state,
          markHz: typeof msg.markHz === "number" && Number.isFinite(msg.markHz) ? msg.markHz : undefined,
          reverse: msg.reverse === true,
          message: typeof msg.message === "string" ? msg.message : undefined,
        });
      } else if (msg.type === "decoded") {
        if (!decodeRef.current || typeof msg.text !== "string") return;
        // Late text from the decoder before a switch of mode doesn't join the new one's (#216).
        if (typeof msg.mode === "string" && msg.mode !== decodeRef.current.mode) return;
        const text = msg.text;
        const mode = decodeRef.current.mode;
        // NAVTEX keeps whole messages at the front, so the type filter still sees their headers (#216).
        const origin = onAirRef.current;
        setDecodedLog((old) =>
          mode === "navtex"
            ? appendTagged(old, text, origin, DECODED_MAX_CHARS, sameOrigin)
            : { text: (old.text + text).slice(-DECODED_MAX_CHARS), tags: [] },
        );
      } else if (msg.type === "limit") {
        // The answer to Keep listening: the session's end, moved or not.
        if (listeningRef.current && typeof msg.endsInMs === "number" && Number.isFinite(msg.endsInMs) && msg.endsInMs >= 0)
          setSessionEndsAt(Date.now() + msg.endsInMs);
      } else if (msg.type === "meter") {
        setMeter({ rssi: Number(msg.rssi), overflow: Boolean(msg.overflow) });
      } else if (msg.type === "scan") {
        const current = scanRef.current;
        const aside = setAsideRef.current;
        const matches = (a: { id: number; host: string; port: number } | null | undefined) =>
          !!a && msg.id === a.id && msg.host === a.host && msg.port === a.port;
        // A reply for an older request or another receiver arrives after a
        // switch or Scan again; it must not fill the current list. One for the
        // scan a switch set aside updates that copy, in case the switch is refused.
        const intoAside = !matches(current) && matches(aside?.asked);
        if (!matches(current) && !intoAside) return;
        const asked = intoAside ? aside!.asked : current!;
        const put = (s: ScanState) => {
          if (intoAside) aside!.scan = s;
          else setScan(s);
        };
        const { host, port } = asked;
        if (msg.state === "scanning") put({ state: "scanning", host, port });
        else if (msg.state === "done" && Array.isArray(msg.signals)) {
          put({
            state: "done",
            host,
            port,
            signals: msg.signals.filter(
              (s): s is ScanSignal =>
                typeof s?.freqKhz === "number" && typeof s?.snrDb === "number" && typeof s?.band === "string",
            ),
            hidden: typeof msg.hidden === "number" ? msg.hidden : 0,
            bandsDone: Number(msg.bandsDone) || 0,
            bandsTotal: Number(msg.bandsTotal) || 0,
            partial: msg.partial === true,
          });
        } else if (msg.state === "error") {
          const message = typeof msg.message === "string" ? msg.message : "Couldn't scan this receiver.";
          put({ state: "error", host, port, message });
        }
      }
    },
    [setTuningBoth, setHeardAudioBoth, clearScan, forgetOwed, sendView, sendDecode, setDecodeModesBoth, dropClear],
  );

  const handleBinary = useCallback(
    (buf: ArrayBuffer) => {
      const tag = new Uint8Array(buf)[0]; // undefined for an empty frame, which is skipped
      const size = buf.byteLength - 1;
      if (tag === VIEW_TAG && size === VIEW_HEADER + VIEW_BINS) {
        const id = new Uint32Array(buf.slice(1, 5))[0]!;
        const [startKhz, spanKhz] = new Float32Array(buf.slice(5, 13));
        // Frames for a view since replaced are still in flight for a moment.
        if (id !== viewRef.current?.id) return;
        // A span past any receiver's coverage, or NaN, would draw nonsense.
        if (!(spanKhz! > 0 && spanKhz! <= 64_000 && Math.abs(startKhz!) <= 1_000_000)) return;
        const row = Float32Array.from(new Uint8Array(buf, 1 + VIEW_HEADER));
        for (const fn of wideListenersRef.current) fn({ startKhz: startKhz!, spanKhz: spanKhz!, row });
        return;
      }
      let audio: Float32Array | null = null;
      let row: Float32Array | null = null;
      // Typed arrays need their element alignment, so copy past the 1-byte tag.
      // A frame that doesn't fit its tag (empty, misaligned, audio over
      // MAX_AUDIO_SAMPLES, a row that isn't SPECTRUM_BINS long) falls through.
      if (tag === AUDIO_TAG && size > 0 && size % 2 === 0 && size / 2 <= MAX_AUDIO_SAMPLES) {
        // The usual int16 scale: the service sends at most 32767, so this stays in [-1, 1].
        audio = Float32Array.from(new Int16Array(buf.slice(1)), (v) => v / 32768);
      } else if (tag === SPECTRUM_TAG && size === 4 + SPECTRUM_BINS) {
        const base = new Float32Array(buf.slice(1, 5))[0]!;
        row = Float32Array.from(new Uint8Array(buf, 5), (v) => base + v * SPECTRUM_STEP_DB);
      } else if (tag === AUDIO_F32_TAG && size > 0 && size % 4 === 0 && size / 4 <= MAX_AUDIO_SAMPLES) {
        audio = new Float32Array(buf.slice(1));
      } else if (tag === SPECTRUM_F32_TAG && size === 4 * SPECTRUM_BINS) {
        row = new Float32Array(buf.slice(1));
      }
      // A row with a value past MAX_ABS_DB is skipped too; NaN fails the check.
      if (row && !row.every((v) => Math.abs(v) <= MAX_ABS_DB)) row = null;
      if (!audio && !row && !warnedFrameRef.current) {
        // Otherwise sound and waterfall just stop while the status says listening.
        warnedFrameRef.current = true;
        const what =
          buf.byteLength === 0 ? "an empty frame" : `a frame this page can't read (type ${tag}, ${size} bytes)`;
        console.warn(`The radio service sent ${what}. Try reloading.`);
      }
      if (audio) {
        // Nothing plays while the browser has the sound stopped (a phone's
        // hidden tab): queued, it would make the sound run late on resume (#137).
        if (ctxRef.current?.state === "running") {
          nodeRef.current?.port.postMessage({ type: "samples", data: audio }, [audio.buffer]);
        }
        if (!heardAudioRef.current && !tuningRef.current) setHeardAudioBoth(true);
      }
      if (row) for (const fn of listenersRef.current) fn(row, rateRef.current);
    },
    [setHeardAudioBoth],
  );

  const ensureSocket = useCallback((): Promise<WebSocket> => {
    const existing = wsRef.current;
    if (!mountedRef.current) return Promise.reject(new Error("unmounted"));
    if (existing && existing.readyState === WebSocket.OPEN) return Promise.resolve(existing);
    if (existing && existing.readyState === WebSocket.CONNECTING) {
      return new Promise((resolve, reject) => {
        existing.addEventListener("open", () => resolve(existing), { once: true });
        existing.addEventListener("error", () => reject(new Error("socket")), { once: true });
        // The connect timeout closes it; don't rely on the browser firing error first.
        existing.addEventListener("close", () => reject(new Error("socket")), { once: true });
      });
    }
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(serviceUrl());
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;
      stoppingRef.current = false;
      warnedFrameRef.current = false;
      // A service behind an address that drops packets never answers; don't
      // leave the page connecting until the browser gives up.
      const timer = setTimeout(() => {
        if (ws.readyState !== WebSocket.CONNECTING) return;
        if (wsRef.current === ws) wsRef.current = null;
        ws.close();
        reject(new Error("timeout"));
      }, CONNECT_TIMEOUT_MS);
      ws.onopen = () => {
        opened = true;
        clearTimeout(timer);
        resolve(ws);
      };
      // Whether this socket ever opened. One that didn't was reported by tune()
      // as unreachable; its close must not add "the connection was lost too".
      let opened = false;
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error("socket"));
      };
      ws.onmessage = (e) => {
        // A closing socket can still deliver a status that's no longer true.
        if (wsRef.current !== ws) return;
        if (typeof e.data === "string") handleText(e.data);
        else handleBinary(e.data as ArrayBuffer);
      };
      ws.onclose = (event) => {
        // Only the live socket may touch audio and status. After Stop and a
        // quick Listen, the old socket's close arrives while a new one plays.
        if (wsRef.current !== ws) return;
        // A Listen that crossed an idle hang-up in flight: send it again below.
        const crossed = event.code === IDLE_CLOSE_CODE && tuningRef.current ? latestRef.current : null;
        wsRef.current = null;
        nodeRef.current?.port.postMessage({ type: "reset" });
        listeningRef.current = null;
        forgetOwed();
        // A move this socket owed won't come; a later visit there mustn't clear (#216).
        dropClear();
        setCanScan(false);
        canViewRef.current = false;
        setCanView(false);
        setViewError(null);
        // The next socket is told again (on its first status that lists the mode).
        setDecodeModesBoth(null);
        clearScan();
        setAsideRef.current = null;
        setMeter(null);
        setTuningBoth(false);
        setHeardAudioBoth(false);
        if (!opened) {
          // Settles the promise if no error came first (a no-op if one did); tune()
          // then reports it as unreachable, a fresh uncoded error like the one below.
          clearTimeout(timer);
          reject(new Error("socket"));
          return;
        }
        // Hung up for being idle: nothing was playing, so the status stands.
        if (event.code === IDLE_CLOSE_CODE) {
          if (crossed && !stoppingRef.current) void retryTuneRef.current?.(crossed);
          return;
        }
        if (event.code === TOO_MANY_SOCKETS_CODE) {
          setStatus({
            state: "error",
            message:
              "Too many radio connections are open from your network (your other tabs, or others sharing it). Close a skywave tab, or try again later.",
          });
          return;
        }
        if (!stoppingRef.current) {
          // Always a fresh, uncoded error: anything waiting on this socket
          // (Pick best's retries) must see that nothing more is coming.
          setStatus((s) => ({
            state: "error",
            // Keep a receiver's own explanation ("needs a password"); it's
            // still true. But say the service went too, or nobody learns it's down.
            message:
              s.state === "error" && s.message
                ? `${s.message} The connection to the radio service was lost too.`
                : "Lost the connection to the radio service. Press Listen to reconnect.",
          }));
        }
      };
    });
  }, [
    handleBinary,
    handleText,
    setTuningBoth,
    setHeardAudioBoth,
    clearScan,
    forgetOwed,
    setDecodeModesBoth,
    dropClear,
  ]);

  /** Start listening, or retune if already connected. Call from a click so audio can start. */
  const tune = useCallback(
    async (t: Tuning) => {
      if (!mountedRef.current) return;
      const generation = ++generationRef.current;
      pendingRef.current = t;
      latestRef.current = t;
      retunedRef.current = null;
      const asked = scanRef.current;
      const kept = scanValueRef.current;
      setAsideRef.current = null;
      if (asked && (asked.host !== t.host || asked.port !== t.port)) {
        if (kept) setAsideRef.current = { asked, scan: kept };
        clearScan();
      }
      setTuningBoth(true);
      setHeardAudioBoth(false);
      try {
        await ensureAudio();
      } catch {
        if (generation !== generationRef.current) return;
        setTuningBoth(false);
        setStatus({ state: "error", message: "This browser blocked audio. Click Listen again." });
        return;
      }
      if (generation !== generationRef.current) return;
      let ws: WebSocket;
      try {
        ws = await ensureSocket();
      } catch {
        if (generation !== generationRef.current) return;
        setTuningBoth(false);
        setStatus({
          state: "error",
          message: unreachableMessage(),
        });
        return;
      }
      if (generation !== generationRef.current) return;
      // A dial move while audio woke already went out for this receiver; sending now would undo it.
      if (retunedRef.current === ws) return;
      sendTune(ws, latestRef.current ?? t);
    },
    [ensureAudio, ensureSocket, setTuningBoth, setHeardAudioBoth, clearScan, sendTune],
  );
  useEffect(() => {
    retryTuneRef.current = tune;
  }, [tune]);

  /**
   * Retune the receiver being listened to or tuned; never opens a connection
   * on its own. A tune still starting sends this instead of what it began with.
   */
  const retune = useCallback(
    (t: Tuning) => {
      const pending = pendingRef.current;
      const forPending = !!pending && pending.host === t.host && pending.port === t.port;
      if (forPending) {
        pendingRef.current = t;
        latestRef.current = t;
      }
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        // For the tune still starting it stands in for that tune's own send
        // (see retunedRef), so it must be able to start the session.
        sendTune(ws, t, !forPending);
        if (forPending) retunedRef.current = ws;
      }
    },
    [sendTune],
  );

  const stop = useCallback(() => {
    generationRef.current++;
    stoppingRef.current = true;
    latestRef.current = null;
    const ws = wsRef.current;
    if (ws) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "stop" }));
      ws.close();
      wsRef.current = null;
    }
    setSessionEndsAt(null);
    nodeRef.current?.port.postMessage({ type: "reset" });
    listeningRef.current = null;
    onAirRef.current = null;
    forgetOwed();
    clearScan();
    setAsideRef.current = null;
    dropClear();
    // The socket's close is ignored after a Stop, so reset what it would have.
    canViewRef.current = false;
    setCanView(false);
    setViewError(null);
    // The request stays for the next Listen; what the old socket said doesn't.
    setDecodeModesBoth(null);
    const d = decodeRef.current;
    if (d) setDecodeState({ mode: d.mode, state: "searching", reverse: d.reverse === true });
    setMeter(null);
    setTuningBoth(false);
    setHeardAudioBoth(false);
    setStatus({ state: "idle" });
  }, [setTuningBoth, setHeardAudioBoth, clearScan, forgetOwed, setDecodeModesBoth, dropClear]);

  /**
   * Scan the receiver being listened to for strong broadcast signals. `fresh`
   * skips the service's 10-minute cache. Does nothing unless the service
   * supports it and a receiver is playing.
   */
  const startScan = useCallback(
    (fresh = false) => {
      const ws = wsRef.current;
      const playing = listeningRef.current;
      if (!canScan || !playing || !ws || ws.readyState !== WebSocket.OPEN) return;
      const id = ++scanIdRef.current;
      scanRef.current = { id, ...playing };
      setScan({ state: "scanning", ...playing });
      ws.send(JSON.stringify({ type: "scan", id, fresh }));
    },
    [canScan],
  );

  const setVolume = useCallback((v: number) => {
    volumeRef.current = v;
    const gain = gainRef.current;
    if (gain && ctxRef.current) gain.gain.setTargetAtTime(v, ctxRef.current.currentTime, 0.02);
  }, []);

  /** What's going to the speaker, for the audio spectrum; null until audio has started once. */
  const getAnalyser = useCallback(() => analyserRef.current, []);

  const onSpectrum = useCallback((fn: SpectrumListener) => {
    listenersRef.current.add(fn);
    return () => {
      listenersRef.current.delete(fn);
    };
  }, []);

  /**
   * Ask for the receiver's own waterfall (or, with null, none). Kept and sent
   * to every receiver that plays from now on; frames go to onWideFrame.
   */
  const showView = useCallback(
    (v: WideView | null) => {
      const old = viewRef.current;
      if (v && old && old.zoom === v.zoom && old.cfKhz === v.cfKhz) return;
      if (!v && !old) return;
      viewRef.current = v ? { ...v, id: ++viewIdRef.current } : null;
      setViewError(null);
      sendView(wsRef.current);
    },
    [sendView],
  );

  /**
   * Run a decoder (or, with null, none) on whatever plays, from now on and on
   * every receiver after. Turning it on clears the text from before.
   */
  const setDecode = useCallback(
    (d: DecodeRequest | null) => {
      const was = decodeRef.current;
      decodeRef.current = d;
      if (!d) {
        setDecodeState(null);
        dropClear();
      } else {
        // A new decoder starts a clean panel: RTTY's text isn't NAVTEX's.
        if (!was || was.mode !== d.mode) {
          setDecodedLog(NO_DECODED);
          dropClear();
        }
        setDecodeState({ mode: d.mode, state: "searching", markHz: d.markHz, reverse: d.reverse === true });
      }
      sendDecode(wsRef.current);
    },
    [sendDecode, dropClear],
  );

  const clearDecoded = useCallback(() => setDecodedLog(NO_DECODED), []);
  /**
   * Empties the decoded text once the service says it's listening on
   * `freqKhz`, not now: a retune first sends what the old frequency's decoder
   * still held, which would otherwise start the new channel's text (#216).
   * Only if the next tune sent goes there, and nothing ends or refuses it first.
   */
  const clearDecodedOn = useCallback((freqKhz: number) => {
    clearAskRef.current = freqKhz;
  }, []);

  const onWideFrame = useCallback((fn: WideListener) => {
    wideListenersRef.current.add(fn);
    return () => {
      wideListenersRef.current.delete(fn);
    };
  }, []);

  // A session left paused (a phone hid the tab, or a call came in, and the
  // listener never came back) would hold a volunteer's Kiwi channel until the
  // service's MAX_SESSION_MINUTES cap. Stop it after PAUSED_STOP_MS instead, and
  // say why on the status row (#141).
  const stopPaused = useCallback(() => {
    stop();
    pausedAtRef.current = null;
    setStatus({ state: "idle", message: PAUSED_STOP_TEXT });
  }, [stop]);

  const listeningNow = status.state === "listening";
  useEffect(() => {
    if (!audioSuspended || !listeningNow) return;
    const since = pausedAtRef.current ?? Date.now();
    // A hidden page's timers may be throttled or held back; the visibility
    // handler below catches a deadline that passed while this one waited.
    const id = setTimeout(stopPaused, Math.max(0, since + PAUSED_STOP_MS - Date.now()));
    return () => clearTimeout(id);
  }, [audioSuspended, listeningNow, stopPaused]);

  // A phone (iOS Safari especially) stops the audio when the listener switches
  // tabs, say to a station's page. Start it again on the way back while a
  // session is live; if the browser wants a tap, audioSuspended stays true (#137).
  // Back after the session was paused too long, it stops instead (#141).
  useEffect(() => {
    const onVisibility = () => {
      const ctx = ctxRef.current;
      if (document.visibilityState !== "visible" || !ctx || !wsRef.current) return;
      if (ctx.state === "running" || ctx.state === "closed") return;
      const pausedAt = pausedAtRef.current;
      if (pausedAt !== null && Date.now() - pausedAt >= PAUSED_STOP_MS) {
        stopPaused();
        return;
      }
      ctx.resume().catch(() => {});
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [stopPaused]);

  useEffect(() => {
    // Set here too: React's dev double mount runs this cleanup once before the
    // real mount.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // A tune still waiting on audio or the socket sees it was superseded.
      generationRef.current++;
      stoppingRef.current = true;
      latestRef.current = null;
      wsRef.current?.close();
      wsRef.current = null;
      ctxRef.current?.close().catch(() => {});
      // A closed context can't resume; a remount (dev double mount) builds a new one.
      ctxRef.current = null;
      // A build still under way closes its own context once it sees the unmount.
      audioPromiseRef.current = null;
      pausedAtRef.current = null;
      setAudioSuspended(false);
      nodeRef.current = null;
      gainRef.current = null;
      analyserRef.current = null;
    };
  }, []);

  /** Keep listening: ask the service for another full session on the same receiver, near the end. */
  const keepListening = useCallback(() => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN && listeningRef.current) ws.send(JSON.stringify({ type: "extend" }));
  }, []);

  return {
    status,
    refusal,
    sessionEndsAt,
    keepListening,
    settled,
    meter,
    tuning,
    heardAudio,
    audioSuspended,
    resumeAudio,
    canScan,
    scanOff,
    scan,
    canView,
    viewError,
    decodeModes,
    decodeState,
    decoded: decodedLog.text,
    /** For NAVTEX, where each message header in `decoded` came in, in order; null if unknown. */
    decodedOrigins: decodedLog.tags,
    setDecode,
    clearDecoded,
    clearDecodedOn,
    tune,
    retune,
    stop,
    startScan,
    setVolume,
    getAnalyser,
    onSpectrum,
    showView,
    onWideFrame,
  };
}
