"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DecodeMode, DecodeState } from "@/lib/use-radio";
import {
  NAVTEX_CHANNELS,
  NAVTEX_GROUPS,
  groupOf,
  headerLine,
  loadHiddenGroups,
  saveHiddenGroups,
  splitMessages,
  type NavtexChannel,
  type NavtexGroup,
  type NavtexSegment,
} from "@/lib/navtex";
import type { LatLon } from "@/lib/great-circle";
import { stationNote } from "@/lib/navtex-stations";
import { formatKhz } from "@/lib/radio-types";

const LABELS: Record<DecodeMode, { name: string; signal: string }> = {
  rtty: { name: "RTTY", signal: "45.45 baud, 170 Hz shift" },
  navtex: { name: "NAVTEX", signal: "100 baud, 170 Hz shift" },
};

function statusLine(state: DecodeState, canDecode: boolean, playing: boolean): string {
  const { name, signal } = LABELS[state.mode];
  if (state.state === "error") return state.message ?? "The decoder stopped.";
  if (!playing) return `Decodes ${name} (${signal}) once a receiver plays.`;
  if (!canDecode) return `This radio service can't decode ${name} yet.`;
  if (state.state === "locked" && state.markHz !== undefined) {
    // The service gives the offset from the dial, negative below it (LSB);
    // the listener hears it as a pitch.
    return `Decoding. Mark tone at ${Math.round(Math.abs(state.markHz))} Hz.`;
  }
  return `Looking for ${name} tones (${signal})…`;
}

// NAVTEX's placeholder for a character no copy of which could be trusted, and
// its marker for a stretch a fade lost (navtex.py PLACEHOLDER, GAP_MARKER).
const GAPS = /(\[…\]|\*+)/;

/** Text with NAVTEX's gaps marked, so they read as gaps rather than as characters sent. */
function withGaps(text: string): ReactNode {
  return text.split(GAPS).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className="decode-gap" title="Couldn't be decoded">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/** A segment as shown: a message carries the station its letter names (#217), or null. */
type ShownSegment = Extract<NavtexSegment, { kind: "text" }> | (Extract<NavtexSegment, { kind: "message" }> & { note: string | null });

/**
 * NAVTEX text as shown: each message's header spelled out over its raw ZCZC
 * line, with the station its letter names (#217) when known, gaps marked.
 */
function navtexText(segments: readonly ShownSegment[]): ReactNode {
  return segments.map((s, i) =>
    s.kind === "text" ? (
      <Fragment key={i}>{withGaps(s.text)}</Fragment>
    ) : (
      <Fragment key={i}>
        <span className="navtex-header">{headerLine(s.header, s.note)}</span>
        <span className="navtex-raw">{withGaps(s.raw)}</span>
        {withGaps(s.body)}
      </Fragment>
    ),
  );
}

/**
 * Text decoded from the signal being played, under the waterfall. Shown only
 * while a decoder is on (or has just failed). Follows the newest text unless
 * the listener has scrolled up to read. NAVTEX (#216) adds one-click tuning
 * of its three frequencies, a readable line over each message's header and a
 * filter by message type.
 */
export function DecodePanel({
  state,
  text,
  canDecode,
  playing,
  tunedKhz,
  headerOrigins,
  onReverse,
  onClear,
  onOff,
  onTuneNavtex,
  onHiddenChange,
}: {
  state: DecodeState;
  text: string;
  /** Whether this service runs the decoder asked for. */
  canDecode: boolean;
  playing: boolean;
  /** Where the dial is, to show which NAVTEX frequency is tuned. */
  tunedKhz: number;
  /**
   * Where each message header in `text` came in, in order (#217): the NAVTEX
   * frequency (null off all three) and the receiver's position, to name the
   * station its letter is there, nearest that receiver.
   */
  headerOrigins?: readonly { khz: number | null; place?: LatLon }[];
  onReverse: () => void;
  onClear: () => void;
  onOff: () => void;
  onTuneNavtex: (channel: NavtexChannel) => void;
  /** Told the types the filter hides, on mount and on each change, so the map rings the message the panel ends on (#217 final review). */
  onHiddenChange?: (hidden: ReadonlySet<NavtexGroup>) => void;
}) {
  const logRef = useRef<HTMLPreElement>(null);
  const followRef = useRef(true);
  const navtex = state.mode === "navtex";
  const { name } = LABELS[state.mode];
  // The panel only mounts after a listener action, never in the server render.
  const [hidden, setHidden] = useState<ReadonlySet<NavtexGroup>>(loadHiddenGroups);
  useEffect(() => onHiddenChange?.(hidden), [hidden, onHiddenChange]);
  // Messages the filter keeps (a type it couldn't read always stays), and how many it hid.
  // Each names the station its letter is on the frequency it came in on, nearest
  // the receiver that heard it (#217); one that came in off the three frequencies, none.
  const { shown, hiddenCount } = useMemo(() => {
    if (!navtex) return { shown: [], hiddenCount: 0 };
    const all = splitMessages(text);
    let at = 0;
    const shown: ShownSegment[] = [];
    for (const s of all) {
      if (s.kind === "text") {
        shown.push(s);
        continue;
      }
      const from = headerOrigins?.[at++];
      const g = groupOf(s.header.type);
      if (g === null || !hidden.has(g)) {
        shown.push({ ...s, note: stationNote(s.header.station, from?.khz ?? undefined, from?.place) });
      }
    }
    return { shown, hiddenCount: all.length - shown.length };
  }, [navtex, text, hidden, headerOrigins]);
  // Memoized: the page re-renders on every S-meter update.
  const navtexLog = useMemo(() => (navtex ? navtexText(shown) : null), [navtex, shown]);

  // A new decoder's text, or a new channel's in an emptied panel (#216), starts at
  // the bottom, wherever the last text was scrolled to.
  const empty = text === "";
  useEffect(() => {
    followRef.current = true;
  }, [state.mode, empty]);
  useEffect(() => {
    const el = logRef.current;
    if (el && followRef.current) el.scrollTop = el.scrollHeight;
  }, [text, shown]);

  const toggle = (g: NavtexGroup, show: boolean) => {
    const next = new Set(hidden);
    if (show) next.delete(g);
    else next.add(g);
    setHidden(next);
    saveHiddenGroups(next);
  };

  return (
    <section className="decode-panel" aria-label={`Decoded ${name}`}>
      <div className="decode-head">
        <span className="decode-title">{name}</span>
        <span role="status">{statusLine(state, canDecode, playing)}</span>
        <span className="decode-actions">
          {state.state !== "error" && (
            <button
              type="button"
              className="decode-button"
              aria-pressed={state.reverse}
              title="Swap mark and space, for stations sending the other way round"
              onClick={onReverse}
            >
              Reverse
            </button>
          )}
          <button type="button" className="decode-button" onClick={onClear} disabled={text === ""}>
            Clear
          </button>
          <button type="button" className="decode-button" onClick={onOff}>
            {state.state === "error" ? "Close" : "Turn off"}
          </button>
        </span>
      </div>
      {navtex && (
        <NavtexTools tunedKhz={tunedKhz} onTune={onTuneNavtex} hidden={hidden} onToggle={toggle} hiddenCount={hiddenCount} />
      )}
      <pre
        ref={logRef}
        className="decode-text"
        tabIndex={0}
        aria-label="Decoded text"
        onScroll={(e) => {
          const el = e.currentTarget;
          followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
        }}
      >
        {navtex ? navtexLog : text}
      </pre>
    </section>
  );
}

/** NAVTEX's rows over its text: its three frequencies and a note, then the type filter. */
function NavtexTools({
  tunedKhz,
  onTune,
  hidden,
  onToggle,
  hiddenCount,
}: {
  tunedKhz: number;
  onTune: (channel: NavtexChannel) => void;
  hidden: ReadonlySet<NavtexGroup>;
  onToggle: (group: NavtexGroup, show: boolean) => void;
  hiddenCount: number;
}) {
  return (
    <>
      <div className="navtex-tools">
        <span className="navtex-tune" role="group" aria-label="Tune a NAVTEX frequency">
          {NAVTEX_CHANNELS.map((ch) => (
            <button
              key={ch.khz}
              type="button"
              className="decode-button"
              aria-pressed={tunedKhz === ch.dialKhz}
              title={`NAVTEX ${ch.what}: dial ${formatKhz(ch.dialKhz)} kHz USB`}
              onClick={() => onTune(ch)}
            >
              {ch.khz} kHz
            </button>
          ))}
        </span>
        <span className="navtex-note">
          NAVTEX stations send every 4 hours in fixed slots; you may hear nothing for a while. 518 kHz carries
          farther at night.
        </span>
      </div>
      <div className="navtex-filter" role="group" aria-label="Show message types">
        {NAVTEX_GROUPS.map((g) => (
          <label key={g.id} className="check">
            <input type="checkbox" checked={!hidden.has(g.id)} onChange={(e) => onToggle(g.id, e.target.checked)} />
            {g.label}
          </label>
        ))}
        {hiddenCount > 0 && (
          <span className="navtex-hidden">
            {hiddenCount === 1 ? "1 message" : `${hiddenCount} messages`} hidden by the filter.
          </span>
        )}
      </div>
    </>
  );
}
