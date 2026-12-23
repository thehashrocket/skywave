"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  addListen,
  HISTORY_KEY,
  HISTORY_MIN_MS,
  readHistory,
  roundSeconds,
  setSeconds,
  writeHistory,
  type HistoryEntry,
  type ListenDetails,
} from "./listen-history";
import { serverNow } from "./server-clock";
import type { RadioStatus } from "./use-radio";

/** How often a listen's length is written while it plays, so a closed tab loses at most this much. */
const SECONDS_EVERY_MS = 60_000;

/** What the page tells the hook about a listen as it's logged: its receiver and frequency, and when it started. */
export type ListenAt = { host: string; port: number; freqKhz: number; atMs: number };

export type ListenHistory = {
  /** Newest first. */
  entries: readonly HistoryEntry[];
  /** False when this browser won't keep it (storage blocked or full): the list lasts this visit only. */
  kept: boolean;
  clear: () => void;
};

const newId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * The listening history kept in this browser (#258). A listen is logged once
 * audio has played HISTORY_MIN_MS on the same receiver and frequency (a mode
 * change on the same frequency is the same listen), stamped with its start on
 * the server's clock, with what `details` says about it then: the receiver's
 * listed name and place, and the station listed (or held) at the start. Its
 * length is updated each minute, when it ends and when the page is hidden.
 *
 * Local only: it never sends anything. Other tabs' listens and a Clear in any
 * tab show here through the `storage` event, as Saved frequencies' do.
 */
export function useListenHistory(
  status: RadioStatus,
  heardAudio: boolean,
  details: (l: ListenAt) => ListenDetails,
): ListenHistory {
  const [entries, setEntries] = useState<readonly HistoryEntry[]>([]);
  const [kept, setKept] = useState(true);
  // Storage reads but a write failed (full): it no longer holds this tab's list.
  const unkept = useRef(false);
  // This tab's list: what storage held at the last read or write, and the whole list where storage can't be read.
  const listRef = useRef<readonly HistoryEntry[]>([]);
  const detailsRef = useRef(details);
  detailsRef.current = details;

  useEffect(() => {
    const stored = readHistory();
    listRef.current = stored ?? [];
    setEntries(listRef.current);
    if (stored === null) setKept(false);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== HISTORY_KEY) return;
      const now = readHistory();
      // Once a write has failed, storage is behind this tab's list: keep ours.
      if (!now || unkept.current) return;
      listRef.current = now;
      setEntries(now);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  /** Applies a change to the list as stored now (another tab may have added to it), and keeps it. */
  const change = useCallback((f: (list: readonly HistoryEntry[]) => readonly HistoryEntry[]) => {
    // After a failed write, storage holds an older list than this tab's: a change
    // made to that one would drop this visit's entries and freeze a listen's length.
    const before = (unkept.current ? null : readHistory()) ?? listRef.current;
    const next = f(before);
    if (next === before) return;
    listRef.current = next;
    setEntries(next);
    if (writeHistory(next)) {
      unkept.current = false;
    } else {
      unkept.current = true;
      setKept(false);
    }
  }, []);

  const clear = useCallback(() => change(() => []), [change]);

  const { state, host, port, freqKhz, mode } = status;
  const playing = heardAudio && state === "listening" && host && freqKhz !== undefined && mode;
  const key = playing ? `${host.toLowerCase()}:${port ?? ""}|${freqKhz}` : null;
  const tune = playing ? { host, port: port ?? 0, freqKhz, mode } : null;
  const tuneRef = useRef(tune);
  tuneRef.current = tune;

  useEffect(() => {
    const t = tuneRef.current;
    if (key === null || !t) return;
    const atMs = Math.round(serverNow());
    const startedMs = Date.now();
    let id: string | null = null;
    let every: ReturnType<typeof setInterval> | undefined;
    const update = () => {
      const logged = id;
      if (logged !== null) change((list) => setSeconds(list, logged, roundSeconds(Date.now() - startedMs)));
    };
    const timer = setTimeout(() => {
      id = newId();
      const listen = { host: t.host, port: t.port, freqKhz: t.freqKhz, atMs };
      const entry: HistoryEntry = {
        id,
        at: atMs,
        host: t.host,
        port: t.port,
        freqKhz: t.freqKhz,
        mode: t.mode,
        ...detailsRef.current(listen),
        seconds: roundSeconds(Date.now() - startedMs),
      };
      change((list) => addListen(list, entry));
      every = setInterval(update, SECONDS_EVERY_MS);
    }, HISTORY_MIN_MS);
    const onHide = () => update();
    window.addEventListener("pagehide", onHide);
    return () => {
      clearTimeout(timer);
      clearInterval(every);
      window.removeEventListener("pagehide", onHide);
      update();
    };
  }, [key, change]);

  return { entries, kept, clear };
}
