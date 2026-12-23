"use client";

import { TabPanel, useTabTail } from "@/components/ListenTabs";
import { useEffect, useRef, useState } from "react";
import { findReceiver, type Receiver } from "@/lib/kiwi-list";
import { durationText, historyStationText, type HistoryEntry } from "@/lib/listen-history";
import { MODE_LABELS, type Mode } from "@/lib/radio-types";
import { useServerTick } from "@/lib/use-server-tick";
import { stampLabel, stampTitle } from "@/lib/utc-time";

type Props = {
  entries: readonly HistoryEntry[];
  /** False when this browser won't keep the history (storage blocked or full). */
  kept: boolean;
  /** The receiver list, to offer a receiver that's still listed. */
  receivers: readonly Receiver[] | undefined;
  freqKhz: number;
  mode: Mode;
  onSelect: (p: { freqKhz: number; mode: Mode }) => void;
  onReceiver: (r: Receiver) => void;
  onClear: () => void;
};

/** Rows shown before "Show all". */
export const HISTORY_SHOWN = 25;

const fmtKhz = (khz: number) => khz.toLocaleString("en-US", { maximumFractionDigits: 2 });
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * Listening history (#258): the listens this browser logged, newest first, as
 * a tab of the panel under the waterfall. A row tunes its frequency and mode; a
 * receiver still on the list can be chosen from its own link. Clear asks once.
 * Stations are what the schedule listed (or what the listener picked), never
 * what was heard.
 */
export function ListenHistory({ entries, kept, receivers, freqKhz, mode, onSelect, onReceiver, onClear }: Props) {
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState(false);
  // The stamps' "now": ticks once a minute, so a stamp moves from weekday to date by itself.
  const now = useServerTick(60_000);
  const shown = all ? entries : entries.slice(0, HISTORY_SHOWN);
  // Show all goes away once pressed: focus moves to the first row it revealed, not to the page.
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (all) list.current?.children[HISTORY_SHOWN]?.querySelector<HTMLElement>("button")?.focus();
  }, [all]);

  useTabTail("history", entries.length > 0 ? plural(entries.length, "listen", "listens") : "none yet");

  const clear = () => {
    onClear();
    setAsking(false);
    setAll(false);
  };

  return (
    <div className="presets">
      <TabPanel id="history">
        {!kept && (
          <p className="presets-note" role="status">
            This browser won’t keep a listening history (its storage is blocked or full). Listens show here until you
            close the page.
          </p>
        )}
        {entries.length === 0 ? (
          <p className="presets-note">
            Listen to something for 30 seconds and it shows up here. Your history stays in this browser: Skywave never
            sends it anywhere.
          </p>
        ) : (
          <>
            <ul className="presets-list history-list" aria-label="Listening history" ref={list}>
              {shown.map((e) => {
                const current = Math.abs(e.freqKhz - freqKhz) < 0.005 && e.mode === mode;
                const station = historyStationText(e);
                const listed = findReceiver(receivers, e.host, e.port);
                const where = e.name ?? e.host;
                return (
                  <li key={e.id} data-current={current || undefined}>
                    <button
                      type="button"
                      className="preset-tune"
                      aria-current={current || undefined}
                      onClick={() => onSelect({ freqKhz: e.freqKhz, mode: e.mode })}
                    >
                      <span className="preset-freq">{fmtKhz(e.freqKhz)}</span>
                      <span className="preset-mode">{MODE_LABELS[e.mode]}</span>
                      <span className="preset-what">
                        <span className="preset-name">{station ?? "Nothing scheduled"}</span>
                        {now !== null && (
                          <span className="preset-saved" title={stampTitle(e.at)}>
                            {stampLabel(e.at, now)} · {durationText(e.seconds)}
                          </span>
                        )}
                      </span>
                    </button>
                    <span className="history-receiver">
                      {listed ? (
                        <button
                          type="button"
                          className="history-receiver-pick"
                          aria-label={`Listen on ${where}`}
                          onClick={() => onReceiver(listed)}
                        >
                          {where}
                        </button>
                      ) : (
                        <span>{where}</span>
                      )}
                      {e.location && <span> · {e.location}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className="presets-tools">
              {entries.length > HISTORY_SHOWN && !all && (
                <button type="button" onClick={() => setAll(true)}>
                  Show all {entries.length.toLocaleString("en-US")}
                </button>
              )}
              {asking ? (
                <>
                  <span className="presets-note history-ask">Clear {plural(entries.length, "listen", "listens")}?</span>
                  <button type="button" onClick={clear}>
                    Clear
                  </button>
                  <button type="button" onClick={() => setAsking(false)}>
                    Keep
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setAsking(true)}>
                  Clear history
                </button>
              )}
            </div>
            <p className="presets-note">
              Kept in this browser only: Skywave never sends it anywhere. Stations are what the schedule listed, or
              what you picked, not what was heard.
            </p>
          </>
        )}
      </TabPanel>
    </div>
  );
}
