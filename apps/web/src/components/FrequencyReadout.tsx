"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { StationLine } from "@/lib/eibi";
import { DIAL_MAX_KHZ, formatKhz, inTuneRange, stepKhz, TUNE_MIN_KHZ } from "@/lib/radio-types";
import { stationPageHref } from "@/lib/station-pages";

const RANGE_HINT = `Enter ${TUNE_MIN_KHZ.toLocaleString("en-US")} to ${DIAL_MAX_KHZ.toLocaleString("en-US")} kHz`;

/**
 * How a station's filed plans compare with this season, counting slots that
 * change and slots with nothing filed alike (#130, owner): "3 slots differ in the filed plans".
 */
const differ = (n: number) =>
  n ? `${n} slot${n === 1 ? "" : "s"} differ${n === 1 ? "s" : ""} in the filed plans` : "filed as this season";

/** The longest entry the readout takes ("29,999.99 kHz" with room to spare). */
const MAX_INPUT = 32;

/**
 * What the user typed, as kHz rounded to 10 Hz, or null if it isn't a tunable
 * frequency. Digits with thousands separators and one decimal point, then an
 * optional unit: kHz (or k) or MHz (or M, with a decimal point: "20m" is a
 * band name). Anything else, a minus sign included, is rejected rather than stripped.
 */
export function parseFrequencyKhz(text: string): number | null {
  // Longer text is never a frequency; the cap also keeps the parse cheap.
  if (text.length > MAX_INPUT) return null;
  const trimmed = text.trim();
  // An anchored suffix and plain trims: no regex here can backtrack on long runs of spaces.
  const unit = /(khz|k|mhz|m)$/i.exec(trimmed)?.[1]?.toLowerCase();
  const digits = (unit ? trimmed.slice(0, -unit.length) : trimmed).trimEnd();
  // Commas and spaces only as thousands separators: "1,5" is a decimal comma, not 15.
  if (!/^(\d{1,3}(,\d{3})+|\d{1,3}( \d{3})+|\d+)(\.\d+)?$/.test(digits)) return null;
  // A bare "m" after a whole number reads like a band name ("20m"), which the dial labels that way.
  if (unit === "m" && !digits.includes(".")) return null;
  const value = Number(digits.replace(/[,\s]/g, "")) * (unit?.startsWith("m") ? 1000 : 1);
  if (!Number.isFinite(value) || !inTuneRange(value)) return null;
  return Math.round(value * 100) / 100;
}

/**
 * Wheel movement that makes one notch. A mouse wheel's notch (or any line- or
 * page-based delta) is one notch on its own; a trackpad's small pixel deltas
 * add up to one.
 */
const NOTCH_PX = 50;

/**
 * How long the pointer must rest on the number, with no wheel movement, before
 * the wheel tunes. A page scroll that passes over the readout keeps scrolling
 * instead of changing the station; focus (a click, Tab) arms it at once.
 */
export const WHEEL_REST_MS = 500;

export function FrequencyReadout({
  freqKhz,
  onChange,
  step,
  station,
  nextSeason,
}: {
  freqKhz: number;
  onChange: (khz: number) => void;
  /** One wheel notch or arrow key press in kHz (Shift: ten); none turns both off. */
  step?: number;
  /** Who the schedule has on this frequency now, if anyone. */
  station?: StationLine | null;
  /**
   * In the weeks before a season change, where that station's filed plans for
   * next season are and how much changes (#130); none outside them.
   */
  nextSeason?: { href: string; changes: number } | null;
}) {
  const [draft, setDraft] = useState(formatKhz(freqKhz));
  const [editing, setEditing] = useState(false);
  // A typed value that isn't a tunable frequency: it stays in the box, flagged, until fixed or Escape.
  const [invalid, setInvalid] = useState(false);
  const cancelling = useRef(false);
  // Whether anything was typed since focus: leaving the box untouched (say, for
  // the dial) must not re-tune it to the frequency it showed on focus.
  const edited = useRef(false);
  // The frequency the box last showed, so a rejected entry survives until a tune from elsewhere.
  const shown = useRef(freqKhz);
  const inputRef = useRef<HTMLInputElement>(null);
  // What stepping reads. `step` and `onChange` are the latest props; `freqKhz`
  // runs ahead of them, set to each step as it's sent, so several steps before
  // the page re-renders count on from one another. `total` is a trackpad's
  // running wheel delta.
  const tuner = useRef({ freqKhz, step, onChange, total: 0 });
  tuner.current.step = step;
  tuner.current.onChange = onChange;
  useEffect(() => {
    tuner.current.freqKhz = freqKhz;
  }, [freqKhz]);

  /**
   * One step up or down (ten with `coarse`). False when stepping is off: no
   * step given, or typed text in the box (being typed, or rejected and still
   * showing), which a step would throw away.
   */
  const nudge = useCallback((dir: 1 | -1, coarse: boolean): boolean => {
    const t = tuner.current;
    if (!t.step || edited.current) return false;
    const next = stepKhz(t.freqKhz, t.step * (coarse ? 10 : 1), dir);
    if (next !== t.freqKhz) {
      t.freqKhz = next;
      t.onChange(next);
    }
    return true;
  }, []);

  // A wheel over the number tunes in steps instead of scrolling the page, once
  // the pointer has rested there or the box has focus. It needs a listener that
  // isn't passive, which React's onWheel is.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    // Armed once the pointer has rested on the number for WHEEL_REST_MS.
    let rested = false;
    let rest: ReturnType<typeof setTimeout> | undefined;
    const restart = () => {
      clearTimeout(rest);
      rested = false;
      rest = setTimeout(() => (rested = true), WHEEL_REST_MS);
    };
    const leave = () => {
      clearTimeout(rest);
      rested = false;
    };
    const onWheel = (e: WheelEvent) => {
      const t = tuner.current;
      // Shift turns a mouse wheel sideways on some systems.
      const delta = e.deltaY || (e.shiftKey ? e.deltaX : 0);
      if (!delta || !t.step || edited.current) return; // the page scrolls as usual
      if (!rested && document.activeElement !== input) {
        // Passing over the number mid-scroll: keep scrolling, and wait for a rest.
        restart();
        return;
      }
      e.preventDefault();
      let sum = delta;
      if (e.deltaMode === WheelEvent.DOM_DELTA_PIXEL && Math.abs(delta) < NOTCH_PX) {
        // A change of direction starts the count again.
        t.total = Math.sign(t.total) === Math.sign(delta) ? t.total + delta : delta;
        if (Math.abs(t.total) < NOTCH_PX) return;
        sum = t.total;
      }
      t.total = 0;
      // Wheel up (a negative delta) tunes up.
      nudge(sum < 0 ? 1 : -1, e.shiftKey);
    };
    input.addEventListener("wheel", onWheel, { passive: false });
    input.addEventListener("pointerenter", restart);
    input.addEventListener("pointerleave", leave);
    return () => {
      clearTimeout(rest);
      input.removeEventListener("wheel", onWheel);
      input.removeEventListener("pointerenter", restart);
      input.removeEventListener("pointerleave", leave);
    };
  }, [nudge]);

  useEffect(() => {
    // A tune from elsewhere mid-edit still counts, so a rejected entry left afterwards keeps its flag.
    if (editing) {
      shown.current = freqKhz;
      // Focused but nothing typed (the wheel or arrows tuning it): show the new frequency.
      if (!edited.current) setDraft(formatKhz(freqKhz));
      return;
    }
    if (invalid && shown.current === freqKhz) return;
    shown.current = freqKhz;
    setDraft(formatKhz(freqKhz));
    setInvalid(false);
    // The typed text is gone with the draft: left set, the wheel would never tune again.
    edited.current = false;
  }, [freqKhz, editing, invalid]);

  // Who's scheduled on the tuned frequency: not while an entry is refused, or
  // while another frequency is being typed over it.
  const stationShown = station != null && !invalid && !(editing && edited.current);
  const listings = station?.all.split("\n") ?? [];
  // The rest of a shared frequency's listings, opened for this set of them.
  const [othersFor, setOthersFor] = useState<string | null>(null);
  const othersOpen = station != null && othersFor === station.all;

  const commit = (e?: FormEvent) => {
    e?.preventDefault();
    const khz = parseFrequencyKhz(draft);
    if (khz === null) {
      setInvalid(true);
      // Enter keeps the box in hand to fix it; leaving it keeps the text, flagged.
      if (!e) setEditing(false);
      return;
    }
    onChange(khz);
    edited.current = false; // committed: a later blur has nothing new to send
    setInvalid(false);
    setEditing(false);
  };

  return (
    <form className="readout" onSubmit={commit}>
      <label htmlFor="freq" className="visually-hidden">
        Frequency in kilohertz
      </label>
      <input
        ref={inputRef}
        id="freq"
        className="readout-input"
        title={step ? "Rest the pointer here and scroll, or use the up and down arrow keys, to fine-tune" : undefined}
        inputMode="decimal"
        maxLength={MAX_INPUT}
        autoComplete="off"
        spellCheck={false}
        value={draft}
        onFocus={(e) => {
          edited.current = false;
          setEditing(true);
          e.currentTarget.select();
        }}
        onChange={(e) => {
          edited.current = true;
          setDraft(e.target.value);
        }}
        onBlur={() => {
          if (cancelling.current) {
            cancelling.current = false;
            edited.current = false; // what was typed is gone, so stepping works again
            setDraft(formatKhz(freqKhz));
            setInvalid(false);
            setEditing(false);
          } else if (edited.current) {
            commit();
          } else {
            setEditing(false);
          }
        }}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? "freq-error" : stationShown ? "freq-station" : undefined}
        onKeyDown={(e) => {
          // Arrow keys step like the wheel, unless there's typed text to move the caret in.
          if ((e.key === "ArrowUp" || e.key === "ArrowDown") && nudge(e.key === "ArrowUp" ? 1 : -1, e.shiftKey)) {
            e.preventDefault();
            return;
          }
          if (e.key === "Escape") {
            // blur() runs onBlur right away, while `draft` still holds the
            // typed text, so tell it to discard rather than commit.
            cancelling.current = true;
            e.currentTarget.blur();
          }
        }}
      />
      <span className="readout-unit">kHz</span>
      {/* One line under the number: who's scheduled there, or why an entry was refused. */}
      <div className="readout-below">
        {/* Always present, so the alert is announced when its text appears. */}
        <p id="freq-error" className="readout-error" role="alert">
          {invalid && RANGE_HINT}
        </p>
        {stationShown && (
          <p id="freq-station" className="readout-station">
            <span className="readout-station-name">
              {/* The listing links to its station's page (#129), in a new tab so listening goes on. */}
              <a
                className="readout-station-link"
                href={stationPageHref(station.station)}
                target="_blank"
                rel="noopener noreferrer"
                // The whole listing, for when the line cuts it short.
                title={`${listings[0]}: station page (opens in a new tab)`}
              >
                {listings[0]}
              </a>
            </span>
            {listings.length > 1 && (
              <>
                {" "}
                <button
                  type="button"
                  className="link-button inline"
                  aria-expanded={othersOpen}
                  onClick={() => setOthersFor(othersOpen ? null : listings.join("\n"))}
                >
                  +{listings.length - 1} more
                </button>
              </>
            )}
            {nextSeason && (
              // Same line, never a new one: the readout keeps its height (DESIGN.md).
              <a
                className="readout-next"
                href={nextSeason.href}
                target="_blank"
                rel="noopener noreferrer"
                // Named whole for screen readers, which often skip a title.
                aria-label={`Next season for ${station.station}: ${differ(nextSeason.changes)} (opens in a new tab)`}
                title={`Next season, as filed with HFCC: ${differ(nextSeason.changes)}. Filed plans, not the live schedule (opens in a new tab)`}
              >
                Next season
              </a>
            )}
          </p>
        )}
        {stationShown && othersOpen && (
          <ul className="readout-others" aria-label="Also scheduled now">
            {listings.slice(1).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        )}
      </div>
    </form>
  );
}
