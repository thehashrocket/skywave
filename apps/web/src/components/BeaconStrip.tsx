"use client";

import { Fragment, useEffect, useRef, type ReactNode } from "react";
import { beaconOnBand, IBP_BANDS_KHZ, msLeftInSlot } from "@/lib/ibp";
import { utcDay } from "@/lib/rbn";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import type { RbnQuiet } from "@/lib/use-beacon-status";
import { beaconWatch, formatCountdown, noQuestionReason, type BeaconPick, type BeaconWatch } from "@/lib/reception";
import { useServerTick } from "@/lib/use-server-tick";

type Props = {
  /** Beacon mode: the strip is open, and the map shows the beacons. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The band the dial is on, into IBP_BANDS_KHZ; -1 for none. */
  tunedBand: number;
  /** The beacon picked with Listen, if any, and when (server time). */
  pick: (BeaconPick & { atMs?: number }) | null;
  /** When audio started on the picked beacon's channel (server time), or null for none yet. */
  audioStartMs?: number | null;
  /**
   * Beacons NCDXF lists as off the air (issue #69), callsign to its note:
   * shown greyed with the note. Listen still works, so a listener can hear
   * (and report) one back on the air before the list catches up.
   */
  off?: ReadonlyMap<string, string | null>;
  /**
   * Beacons the Reverse Beacon Network didn't spot all day on `day` (issue #69
   * v2): marked like `off`, with Listen still working.
   */
  rbn?: RbnQuiet;
  /** The picked beacon's turn the reception prompt plans to ask about (server time), null for none. */
  askSlotMs?: number | null;
  /** The listener closed enough questions that none are asked in this tab. */
  questionsOff?: boolean;
  /** A receiver is being tuned or connected, with no audio from it yet. */
  connecting?: boolean;
  onListen: (bandIndex: number) => void;
  /**
   * The reception prompt (or its thanks) about a beacon, shown in a row of its
   * own directly under band `promptBand`'s row instead of under the status line.
   */
  prompt?: ReactNode;
  promptBand?: number;
};

const SECOND = 1_000;
const NONE_OFF: ReadonlyMap<string, string | null> = new Map();
const NONE_QUIET: RbnQuiet = { day: null, quiet: new Map() };

/** "yesterday" for the UTC day before `nowMs`, else the day as "17 Nov". */
function whenText(day: string, nowMs: number): string {
  if (day === utcDay(nowMs - 24 * 60 * 60_000)) return "yesterday";
  const date = new Date(`${day}T00:00:00Z`);
  return `on ${date.getUTCDate()} ${date.toLocaleString("en-GB", { month: "short", timeZone: "UTC" })}`;
}

const COUNT = new Intl.NumberFormat("en-US");
// A usual day to two significant figures: "about 1,900", not "about 1,918".
const ABOUT = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 2 });

/** RBN's line for a quiet beacon: none at all, or how few (and its usual, when known). */
function rbnText(spots: number, usual: number | null, when: string): string {
  if (spots === 0) return `Not spotted by RBN ${when}.`;
  const times = spots === 1 ? "once" : `${COUNT.format(spots)} times`;
  return `Spotted only ${times} by RBN ${when}${usual ? ` (usually about ${ABOUT.format(usual)})` : ""}.`;
}

/**
 * The line under a beacon that NCDXF lists as off the air or RBN didn't (or
 * barely) spot all day, or null for neither: what's known, then an invitation to report
 * it anyway (a working Listen on a greyed row).
 */
export function markText(call: string, off: ReadonlyMap<string, string | null>, rbn: RbnQuiet, nowMs: number) {
  const isOff = off.has(call);
  const quiet = rbn.day !== null ? rbn.quiet.get(call) : undefined;
  if (!isOff && !quiet) return null;
  const note = off.get(call);
  const parts = [
    isOff && (note ? `Listed off the air. ${note}` : "Listed off the air by NCDXF."),
    quiet && rbnText(quiet.spots, quiet.usual, whenText(rbn.day!, nowMs)),
    `Heard it anyway? Answer the question after its turn${isOff ? "; NCDXF wants to know." : "."}`,
  ];
  return parts.filter(Boolean).join(" ");
}

/** The strip's summary: where focus goes when the strip is opened from elsewhere, or its prompt goes away. */
export function focusBeaconStrip() {
  const summary = document.querySelector<HTMLElement>(".beacons > summary");
  summary?.scrollIntoView?.({ block: "nearest" });
  summary?.focus();
}

/** The line about the picked beacon: when it's next on, that it's on now, or that its first turn was missed. */
export function watchText(w: BeaconWatch): { text: string; countdown?: string; after?: string } {
  if (w.state === "on-air") return { text: `${w.call} on air now. Listen for the callsign, then four dashes.` };
  const countdown = formatCountdown(w.inMs);
  return w.state === "missed"
    ? { text: `Missed the start; ${w.call} is back in `, countdown, after: "." }
    : { text: `Listening for ${w.call}: next on ${(w.bandKhz / 1000).toFixed(3)} in `, countdown };
}

// A mouse button, finger or pen is down somewhere on the page, and when the listener last
// pressed, released, typed or moved a control (tracked from the first strip render, so a
// press already under way when a question appears is known). A release the page never
// sees (a context menu that takes it, leaving the window mid-press) also ends the press.
let pointerPressed = false;
let lastInputAt = -Infinity;
let trackingPointer = false;
function trackPointer() {
  if (trackingPointer || typeof document === "undefined") return;
  trackingPointer = true;
  const touched = () => {
    lastInputAt = Date.now();
  };
  const up = () => {
    pointerPressed = false;
    touched();
  };
  document.addEventListener(
    "pointerdown",
    () => {
      pointerPressed = true;
      touched();
    },
    true,
  );
  for (const type of ["pointerup", "pointercancel", "contextmenu", "dragstart"]) document.addEventListener(type, up, true);
  for (const type of ["keydown", "input"]) document.addEventListener(type, touched, true);
  window.addEventListener("blur", () => (pointerPressed = false));
}

/** How long a slider counts as in use after the listener last pressed, dragged or keyed it. */
const SLIDER_QUIET_MS = 1_500;

/**
 * The listener is busy, so a scroll now would move the page away from their typing, or
 * under a pressed pointer (a click would be lost, a Stop included; a drag on the volume or
 * the dial would change what they hear): a pointer is down, focus is on a text field, a
 * dropdown or anything editable, or they used a slider (the volume's range input, the
 * dial's SVG) within the last 1.5 s. A slider keeps focus after a drag, so its focus alone
 * doesn't count: a listener who set the volume and sat back is free (owner, #236).
 */
function listenerBusy(): boolean {
  if (pointerPressed) return true;
  const el = document.activeElement;
  if (!el) return false;
  if (el.getAttribute("role") === "slider" || (el instanceof HTMLInputElement && el.type === "range"))
    return Date.now() - lastInputAt < SLIDER_QUIET_MS;
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  return (
    el instanceof HTMLInputElement &&
    !["button", "checkbox", "radio", "submit", "reset", "color", "file", "image"].includes(el.type)
  );
}
/** How often a question waiting for the listener to be free checks again. */
const IDLE_CHECK_MS = 500;

/**
 * The row under a band's row: the reception prompt about that band (or its
 * thanks), else the line about the picked beacon. The prompt's region is
 * always rendered, empty when there's none, so a screen reader hears it when
 * it appears (as on the status line). The picked-beacon line sits outside it:
 * its countdown changes every second. A hidden live line says only when the
 * state changes (waiting, on air, missed).
 */
function PromptRow({
  prompt,
  watch,
  why,
}: {
  prompt: ReactNode;
  watch: BeaconWatch | null;
  /** Why no question will follow the turn the line is about, if none will. */
  why: NoQuestion;
}) {
  const line = !prompt && watch ? watchText(watch) : null;
  const note = why && NO_QUESTION[why];
  // The strip sits below the World map (#236), often scrolled away by the time the
  // question comes: bring it into view when it appears, only as far as needed (owner).
  // Not while the listener is busy (typing, a dropdown, a slider in use, a pointer pressed):
  // then at the first check that finds them free, if the question is still up, so never
  // mid-click or mid-drag (owner, review rounds 3-5; a slider left focused is free, #236).
  const promptRef = useRef<HTMLDivElement>(null);
  const asking = Boolean(prompt);
  useEffect(trackPointer, []);
  useEffect(() => {
    if (!asking) return;
    const tryScroll = () => {
      if (listenerBusy()) return false;
      promptRef.current?.scrollIntoView?.({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
      return true;
    };
    if (tryScroll()) return;
    const timer = setInterval(() => {
      if (tryScroll()) clearInterval(timer);
    }, IDLE_CHECK_MS);
    return () => clearInterval(timer);
  }, [asking]);
  // For the hidden live line, as a sentence.
  const spoken = note && `${note[0]!.toUpperCase()}${note.slice(1)}${note.endsWith("…") ? "" : "."}`;
  return (
    <tr className="beacons-prompt">
      <td colSpan={3} data-filled={prompt || line ? true : undefined}>
        {line && (
          <p className="beacons-watch" data-state={watch!.state}>
            {line.text}
            {line.countdown && <span className="beacons-countdown">{line.countdown}</span>}
            {note && <span className="beacons-no-question"> · {note}</span>}
            {line.after}
          </p>
        )}
        <div className="beacons-prompt-line" role="status" ref={promptRef}>
          {prompt}
          {line && (
            <span className="visually-hidden">
              {stateWords(watch!)}
              {spoken && ` ${spoken}`}
            </span>
          )}
        </div>
      </td>
    </tr>
  );
}

type NoQuestion = ReturnType<typeof noQuestionReason>;

/**
 * What the line adds when no question will follow the turn it's about, or,
 * while the receiver is still connecting, that it is: whether a question will
 * come isn't known until audio starts.
 */
const NO_QUESTION: Record<NonNullable<NoQuestion>, string> = {
  none: "no question this time",
  off: "questions are off in this tab",
  connecting: "Connecting…",
};

/** What the hidden live line says: the state, without the countdown. */
function stateWords(w: BeaconWatch): string {
  if (w.state === "on-air") return `${w.call} on air now.`;
  return w.state === "missed" ? `Missed the start of ${w.call}.` : `Listening for ${w.call}.`;
}

/**
 * The IBP band strip (issue #59): the five beacon frequencies, the beacon on
 * each now by the server-corrected clock, and when they next change. Listen
 * on a row tunes that frequency in CW and picks a receiver placed to hear
 * that beacon. Open is beacon mode: the map shows the beacons too.
 */
export function BeaconStrip({
  open,
  onOpenChange,
  tunedBand,
  pick,
  off = NONE_OFF,
  rbn = NONE_QUIET,
  audioStartMs = null,
  askSlotMs = null,
  questionsOff = false,
  connecting = false,
  onListen,
  prompt,
  promptBand = -1,
}: Props) {
  // Every second while open, for the countdowns; the rows change with it on each 10 s boundary.
  const now = useServerTick(SECOND, open);
  const watch =
    pick?.atMs !== undefined && now !== null
      ? beaconWatch({ pick, pickedAtMs: pick.atMs, audioStartMs, nowMs: now })
      : null;
  const why =
    watch && now !== null
      ? noQuestionReason({ turnStartMs: watch.turnStartMs, askSlotMs, questionsOff, connecting, nowMs: now })
      : null;

  return (
    <details className="beacons" open={open} onToggle={(e) => onOpenChange(e.currentTarget.open)}>
      <summary>IBP beacons</summary>
      {now !== null && (
        <>
          <p className="sched-head">
            On air now <span className="sched-next">· next change in {Math.ceil(msLeftInSlot(now) / SECOND)} s</span>
          </p>
          <table className="sched-strip beacons-strip">
            <caption className="visually-hidden">The beacon on each IBP frequency now</caption>
            <tbody>
              {IBP_BANDS_KHZ.map((khz, b) => {
                const beacon = beaconOnBand(now, b);
                // The picked beacon stays marked as it moves up the bands; Listen is pressed only on its own band.
                const picked = pick?.call === beacon.call;
                const mark = markText(beacon.call, off, rbn, now);
                const isOff = off.has(beacon.call);
                return (
                  <Fragment key={khz}>
                    <tr
                      data-current={tunedBand === b || undefined}
                      data-picked={picked || undefined}
                      data-off={isOff || undefined}
                      data-quiet={rbn.quiet.has(beacon.call) || undefined}
                    >
                      <th scope="row" className="sched-freq">
                        {(khz / 1000).toFixed(3)}
                      </th>
                      <td className="beacons-call">
                        {beacon.call} <span className="sched-place">{beacon.location}</span>
                        {picked && <span className="beacons-picked"> · picked</span>}
                        {mark && (
                          <span className="beacons-off" id={`beacons-off-${b}`}>
                            {mark}
                          </span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="link-button inline"
                          aria-label={`Listen to ${beacon.call} on ${(khz / 1000).toFixed(3)} MHz`}
                          aria-pressed={picked && pick?.bandIndex === b}
                          aria-describedby={mark ? `beacons-off-${b}` : undefined}
                          onClick={(e) => {
                            if (e.detail <= 1) onListen(b);
                          }}
                        >
                          Listen
                        </button>
                      </td>
                    </tr>
                    <PromptRow
                      prompt={promptBand === b ? prompt : null}
                      watch={watch && pick?.bandIndex === b ? watch : null}
                      why={why}
                    />
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <p className="sched-note">
            Each beacon sends its callsign, then four 1-second dashes at 100 W, 10 W, 1 W and 100 mW: hear the last dash
            and the path is wide open.
          </p>
          <p className="sched-note">
            By the UTC clock; the receiver&apos;s audio runs a second or two behind, and a beacon may be off the air.
            Each moves up a band every 10 seconds. &ldquo;Listed off the air&rdquo; is NCDXF&apos;s list, which can lag
            by days and misses beacons off for a contest; &ldquo;not spotted by RBN&rdquo; means the Reverse Beacon
            Network&apos;s skimmers heard it nowhere all that UTC day. Hearing one back on is worth reporting.
          </p>
        </>
      )}
    </details>
  );
}
