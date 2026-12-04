"use client";

import { SectionBody, SectionHeading } from "@/components/SectionHeading";
import type { Fold } from "@/lib/section-folds";
import { useEffect, useRef, useState } from "react";
import type { StationLine } from "@/lib/eibi";
import type { ScanState } from "@/lib/use-radio";

type Props = {
  /** Folding this section (collapsible sections); without it the heading is a plain h2. */
  fold?: Fold;
  scan: ScanState | null;
  /** The radio service said it can't scan (an older one): the section goes. Not knowing yet isn't that (#237). */
  scanOff: boolean;
  /** A receiver is playing, so a scan can start. */
  listening: boolean;
  freqKhz: number;
  /** How long until the scan starts, from when the receiver started playing, for the note shown until then. */
  scanDelayMs: number;
  /** Pick best is still checking the receiver it chose, which the delay includes. */
  checking: boolean;
  onTune: (freqKhz: number) => void;
  onScanAgain: () => void;
  /** Who the schedule has on a frequency now, if anyone. */
  stationAt?: (freqKhz: number) => StationLine | null;
};

const khz = (f: number) => f.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Rows a phone shows before "Show all"; wider screens show every row (CSS). */
export const PHONE_ROWS = 8;

/** The most a scan lists: MAX_SIGNALS in apps/radio/skywave_radio/scan.py. */
export const MAX_ROWS = 20;

type Signal = Extract<ScanState, { state: "done" }>["signals"][number];

/** The last scan that ended, for the room the next wait holds (#237). */
type Last = {
  /** The scan it came from, so each ending is taken once. */
  from: ScanState;
  host: string;
  port: number;
  /** Its rows, kept up while the same receiver is scanned again; none after a failure. */
  signals: Signal[];
  /** How many rows the last list had: a failure forgets the rows but not their room. */
  size: number;
};

const receiver = (s: { host: string; port: number }) => `${s.host}:${s.port}`;

/**
 * Strong broadcast signals on the receiver being listened to, from the radio
 * service's band scan. Ranked by how far each stands above the noise, which
 * says nothing about what's on: talk, music or a carrier with dead air.
 */
export function SignalList({
  fold,
  scan,
  scanOff,
  listening,
  freqKhz,
  scanDelayMs,
  checking,
  onTune,
  onScanAgain,
  stationAt,
}: Props) {
  // The receiver whose whole list a phone asked for: it stays open through that receiver's
  // rescans and their results, and another receiver starts short again (owner, 2026-12-03).
  const [allFor, setAllFor] = useState<string | null>(null);
  if (allFor !== null && scan && receiver(scan) !== allFor) setAllFor(null);
  // The last scan that ended, whichever receiver it was on: its list keeps its room (#237).
  const [last, setLast] = useState<Last | null>(null);
  if (scan && (scan.state === "done" || scan.state === "error") && scan !== last?.from) {
    setLast(
      scan.state === "done"
        ? { from: scan, host: scan.host, port: scan.port, signals: scan.signals, size: scan.signals.length }
        : // A failure replaced the list: its rows go, their room stays for the next wait (owner, 2026-12-03).
          { from: scan, host: scan.host, port: scan.port, signals: [], size: last?.size ?? 0 },
    );
  }
  // "Show all" goes away when pressed; focus moves to the first row it revealed.
  const listRef = useRef<HTMLUListElement>(null);
  const revealing = useRef(false);
  useEffect(() => {
    if (!revealing.current) return;
    revealing.current = false;
    listRef.current?.querySelectorAll<HTMLButtonElement>(".preset-tune")[PHONE_ROWS]?.focus();
  }, [allFor]);
  // There from page load, through switches, reconnects, dropped connections and Stop, holding its
  // room: it sits above the page's Listens, so its coming and going would move them (#237, owner
  // 2026-12-03). Only the service saying it can't scan takes it away.
  if (scanOff) return null;
  // aria-disabled, not disabled: a disabled button drops keyboard focus, and
  // this one is pressed, then waits while its own scan runs.
  const busy = scan?.state === "scanning" || !listening;
  // Rows arriving above the page's other sections would move a Listen under a finger (#237), so
  // while a scan is awaited the list keeps the room of the last one shown (a full scan's at
  // first); Scan again keeps that receiver's old rows up meanwhile. A finished scan, results or
  // a failure (owner, 2026-12-03), takes its own size.
  const waiting = !scan || scan.state === "scanning";
  const sameReceiver = last !== null && scan !== null && receiver(scan) === receiver(last);
  const signals =
    scan?.state === "done" ? scan.signals : scan?.state === "scanning" && sameReceiver ? last.signals : [];
  // After an empty list the next wait, on any receiver, holds a full scan's room: an empty list
  // says nothing about the next one (owner, 2026-12-03).
  const held = !waiting || signals.length > 0 ? 0 : last?.size || MAX_ROWS;
  const showAll = allFor !== null && scan !== null && receiver(scan) === allFor;

  // While folded: where the scan stands (collapsible sections).
  let foldTail: string | null = null;
  if (scan?.state === "scanning") foldTail = "scanning…";
  else if (scan?.state === "error") foldTail = "scan failed";
  // A receiver behind a converter can sit outside every broadcast band: nothing was scanned.
  else if (scan?.state === "done") foldTail = scan.bandsTotal === 0 ? "no broadcast bands" : `${scan.signals.length} found`;

  return (
    <section className="presets signals" aria-labelledby="signals-heading">
      <SectionHeading section="signals" fold={fold} tail={foldTail}>
        Strong signals now
      </SectionHeading>
      <SectionBody section="signals" fold={fold}>
        {/* Only the text is announced; the button sits outside the live region. */}
        <div role="status" className="signals-status" data-waiting={waiting || undefined}>
          {!scan && (
            <p className="presets-note">
              {checking
                ? // Pick best's watch for a late refusal comes first, then the usual wait.
                  `The broadcast bands get scanned once Pick best has finished checking this receiver, about ${Math.round(scanDelayMs / 1000)} seconds in.`
                : `The broadcast bands get scanned about ${Math.round(scanDelayMs / 1000)} seconds after a receiver starts playing.`}
            </p>
          )}
          {scan?.state === "scanning" && <p className="presets-note">Scanning this receiver's broadcast bands…</p>}
          {scan?.state === "error" && <p className="presets-note">{scan.message}</p>}
          {scan?.state === "done" && (
            <p className="presets-note">
              {scan.bandsTotal === 0
                ? // A receiver behind a converter can sit outside every broadcast band.
                  "This receiver doesn't cover the broadcast bands."
                : scan.signals.length === 0
                  ? "No strong broadcast signals right now."
                  : "Strongest first, in AM."}
              {scan.partial && ` Scanned ${scan.bandsDone} of ${scan.bandsTotal} bands.`}
              {scan.hidden > 0 &&
                ` ${scan.hidden} digital or noise ${scan.hidden === 1 ? "signal isn't" : "signals aren't"} listed.`}
            </p>
          )}
        </div>
        {/* Held before the first scan too, so the button arriving doesn't move the rows (#237). */}
        {scan ? (
          <button
            type="button"
            className="link-button signals-again"
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) onScanAgain();
            }}
          >
            Scan again
          </button>
        ) : (
          <span className="link-button signals-again" data-held aria-hidden="true">
            Scan again
          </span>
        )}

        {(signals.length > 0 || held > 0) && (
          <ul
            ref={listRef}
            className={showAll ? "presets-list signals-list signals-list-all" : "presets-list signals-list"}
            aria-hidden={signals.length === 0 || undefined}
          >
            {signals.map((s, i) => {
              const station = stationAt?.(s.freqKhz);
              const others = station?.all.split("\n");
              const current = Math.abs(s.freqKhz - freqKhz) < 0.005;
              return (
                <li key={s.freqKhz} data-current={current || undefined} data-beyond={i >= PHONE_ROWS || undefined}>
                  <button
                    type="button"
                    className="preset-tune"
                    aria-current={current || undefined}
                    onClick={() => onTune(s.freqKhz)}
                  >
                    <span className="preset-freq">{khz(s.freqKhz)}</span>
                    <span className="preset-mode">{s.band}</span>
                    <span className="signal-what">
                      {others && (
                        // The name is cut short; how many share the frequency always shows.
                        <span className="signal-station" title={station!.all}>
                          <span className="signal-station-name">{others[0]}</span>
                          {others.length > 1 && <span className="signal-station-more"> +{others.length - 1} more</span>}
                        </span>
                      )}
                      <span className="signal-strength">{s.snrDb} dB above noise</span>
                    </span>
                  </button>
                </li>
              );
            })}
            {/* Invisible rows built like a real one with a station line, the taller kind, so they are
                exactly as tall in any browser and results can only shorten the list (owner,
                2026-12-03); hidden past PHONE_ROWS on a phone like real ones. */}
            {Array.from({ length: held }, (_, i) => (
              <li key={`held-${i}`} className="signal-held" aria-hidden="true" data-beyond={i >= PHONE_ROWS || undefined}>
                <span className="preset-tune">
                  <span className="preset-freq">0</span>
                  <span className="preset-mode">0m</span>
                  <span className="signal-what">
                    <span className="signal-station">
                      <span className="signal-station-name">0</span>
                    </span>
                    <span className="signal-strength">0</span>
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {scan?.state === "done" && signals.length > PHONE_ROWS && !showAll && (
          // Shown on phones only, where the list is one long column.
          <button
            type="button"
            className="link-button signals-more"
            onClick={() => {
              revealing.current = true;
              setAllFor(receiver(scan));
            }}
          >
            Show all {signals.length}
          </button>
        )}
        {/* While waiting, the room of the Show all a list that long would bring. */}
        {waiting && ((signals.length > PHONE_ROWS && !showAll) || held > PHONE_ROWS) && (
          <span className="link-button signals-more" data-held aria-hidden="true">
            Show all
          </span>
        )}
      </SectionBody>
    </section>
  );
}
