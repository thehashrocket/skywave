"use client";

import { TabPanel, useTabTail } from "@/components/ListenTabs";
import { useState } from "react";
import type { StationLine } from "@/lib/eibi";
import { bandLabel } from "@/lib/radio-types";
import type { ScanState } from "@/lib/use-radio";

type Props = {
  scan: ScanState | null;
  /** The radio service said it can't scan (an older one): the section goes, and the page drops its tab. Not knowing yet isn't that (#237). */
  scanOff: boolean;
  /** A receiver is playing, so a scan can start. */
  listening: boolean;
  freqKhz: number;
  /** How long until the scan starts, from when the receiver started playing, for the note shown until then. */
  scanDelayMs: number;
  /** Pick best is still checking the receiver it chose, which the delay includes. */
  checking: boolean;
  /** No scan starts until this tab (or Find a station) is shown (#243, #242). */
  waitsForShown?: boolean;
  onTune: (freqKhz: number) => void;
  onScanAgain: () => void;
  /** Who the schedule has on a frequency now, if anyone. */
  stationAt?: (freqKhz: number) => StationLine | null;
};

const khz = (f: number) => f.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Rows a phone shows first in Find a station (StationSearch). */
export const PHONE_ROWS = 8;

/** The most a scan lists: MAX_SIGNALS in apps/radio/skywave_radio/scan.py. */
export const MAX_ROWS = 20;

type Signal = Extract<ScanState, { state: "done" }>["signals"][number];

const receiver = (s: { host: string; port: number }) => `${s.host}:${s.port}`;

/**
 * Strong broadcast signals on the receiver being listened to, from the radio
 * service's band scan. Ranked by how far each stands above the noise, which
 * says nothing about what's on: talk, music or a carrier with dead air.
 *
 * It sits above the page's Listens (#237), so nothing in it may change its height
 * (owner, 2026-12-03: a fixed-height box). The note keeps its longest wording's
 * height, Scan again always has its box, and the list is a box 4 rows and a cut 5th tall at every
 * width, reading across and scrolling inside when longer (CSS).
 */
export function SignalList({
  scan,
  scanOff,
  listening,
  freqKhz,
  scanDelayMs,
  checking,
  waitsForShown = false,
  onTune,
  onScanAgain,
  stationAt,
}: Props) {
  // The last finished list and its receiver: Scan again there keeps its rows up while it runs.
  const [last, setLast] = useState<{ from: ScanState; at: string; signals: Signal[] } | null>(null);
  if (scan && (scan.state === "done" || scan.state === "error") && scan !== last?.from) {
    // A failure replaced the list: its rows don't come back (owner, 2026-12-03).
    setLast({ from: scan, at: receiver(scan), signals: scan.state === "done" ? scan.signals : [] });
  }
  // For its tab while another is shown (#242): where the scan stands. Before the
  // scanOff return below, so the hook runs on every render.
  let tabTail: string | null = null;
  if (scan?.state === "scanning") tabTail = "scanning…";
  else if (scan?.state === "error") tabTail = "scan failed";
  // A receiver behind a converter can sit outside every broadcast band: nothing was scanned.
  else if (scan?.state === "done") tabTail = scan.bandsTotal === 0 ? "no broadcast bands" : `${scan.signals.length} found`;
  // Not scanned, and nothing shown that needs it (#243): showing this tab starts it.
  else if (!scan && waitsForShown) tabTail = "scans when opened";
  useTabTail("signals", tabTail);
  // There from page load, through switches, reconnects, dropped connections and Stop: its
  // coming and going would move the Listens below (#237, owner 2026-12-03). Only the service
  // saying it can't scan takes it away.
  if (scanOff) return null;
  // aria-disabled, not disabled: a disabled button drops keyboard focus, and
  // this one is pressed, then waits while its own scan runs.
  const busy = scan?.state === "scanning" || !listening;
  const signals =
    scan?.state === "done"
      ? scan.signals
      : scan?.state === "scanning" && last !== null && last.at === receiver(scan)
        ? last.signals
        : [];
  const seconds = Math.round(scanDelayMs / 1000);
  const waitNote = `The broadcast bands get scanned about ${seconds} seconds after a receiver starts playing.`;
  // Pick best's watch for a late refusal comes first, then the usual wait.
  const checkNote = `The broadcast bands get scanned once Pick best has finished checking this receiver, about ${seconds} seconds in.`;

  return (
    <div className="presets signals">
      <TabPanel id="signals">
        {/* One grid cell: the note shown, over invisible copies of the longest ones, so the note
            is always the tallest one's height at this width (as the intro line, #177). */}
        <div className="signals-note">
          {/* Only the text is announced; the button sits outside the live region. */}
          <div role="status">
            {!scan && <p className="presets-note">{checking ? checkNote : waitNote}</p>}
            {scan?.state === "scanning" && <p className="presets-note">Scanning this receiver's broadcast bands…</p>}
            {scan?.state === "error" && (
              // Its text is the receiver's and can run long: cut at the note's height (CSS), whole here.
              <p className="presets-note" title={scan.message}>
                {scan.message}
              </p>
            )}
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
          <p className="presets-note signals-sizer" aria-hidden="true">
            {checkNote}
          </p>
          <p className="presets-note signals-sizer" aria-hidden="true">
            No strong broadcast signals right now. Scanned 14 of 15 bands. 20 digital or noise signals aren't listed.
          </p>
        </div>
        {/* A box before the first scan too, so the button arriving doesn't move the list. */}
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

        {/* The box is always there and always its height (CSS), rows or none. */}
        <ul className="presets-list signals-list" aria-hidden={signals.length === 0 || undefined}>
          {signals.map((s) => {
            const station = stationAt?.(s.freqKhz);
            const others = station?.all.split("\n");
            const current = Math.abs(s.freqKhz - freqKhz) < 0.005;
            return (
              <li key={s.freqKhz} data-current={current || undefined}>
                <button
                  type="button"
                  className="preset-tune"
                  aria-current={current || undefined}
                  onClick={() => onTune(s.freqKhz)}
                >
                  {/* As in Find a station. No icon for the kind: a scan only covers broadcast bands. */}
                  <span className="station-freq">
                    <span className="preset-freq">{khz(s.freqKhz)}</span>
                    <span className="station-band">{bandLabel(s.freqKhz)}</span>
                  </span>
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
        </ul>
      </TabPanel>
    </div>
  );
}
