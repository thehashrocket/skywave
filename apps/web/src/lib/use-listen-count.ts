"use client";

import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { LISTEN_MIN_MS } from "./listen-count";
import { listenerId } from "./listener-id";
import { serverNow } from "./server-clock";
import { useTRPC } from "./trpc";
import type { RadioStatus } from "./use-radio";

/**
 * Adds one anonymous listen to the site-wide tally (`listens.count`, #261) once
 * audio has played LISTEN_MIN_MS on the same receiver, frequency and mode. The
 * receiver is never sent: the server counts the station its own schedule lists
 * there at the listen's start (`slotMs`, the server-corrected clock), or the
 * station the dial names (`station`: a held Find a station, station page or
 * signal pick) when the server's schedule agrees. Retuning, switching
 * receivers or stopping before the bar sends nothing; a new frequency starts a
 * new listen. Fire and forget: no retry, and a failure never shows.
 */
export function useListenCount(status: RadioStatus, heardAudio: boolean, station: string | null): void {
  const trpc = useTRPC();
  const { mutate } = useMutation(trpc.listens.count.mutationOptions());
  const stationRef = useRef(station);
  stationRef.current = station;

  const { state, host, port, freqKhz, mode } = status;
  const playing = heardAudio && state === "listening" && host && freqKhz !== undefined && mode;
  const tune = playing ? { freqKhz, mode } : null;
  const key = playing ? `${host.toLowerCase()}:${port ?? ""}|${freqKhz}|${mode}` : null;
  const tuneRef = useRef(tune);
  tuneRef.current = tune;

  useEffect(() => {
    if (key === null || !tuneRef.current) return;
    const { freqKhz, mode } = tuneRef.current;
    const slotMs = Math.round(serverNow());
    const timer = setTimeout(() => {
      const held = stationRef.current;
      mutate({ listenerId: listenerId(), freqKhz, mode, slotMs, ...(held !== null && { station: held }) }, { onError: () => {} });
    }, LISTEN_MIN_MS);
    return () => clearTimeout(timer);
  }, [key, mutate]);
}
