"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { suggestBetter, type OfferStation, type Suggestion } from "./better-receiver";
import { receiverKey, type Receiver } from "./kiwi-list";
import { sunPosition } from "./solar";

/**
 * How long the dial must rest before an offer is worked out. Well above the
 * page's 120 ms retune coalescing, so a drag never shows one mid-move.
 */
export const REST_MS = 1_500;

type Where = { host: string; port: number };

const pair = (playing: Where, target: Where) => `${receiverKey(playing)}>${receiverKey(target)}`;

/**
 * "Switch to a better receiver?": once the dial rests, works out whether to
 * offer one (see suggestBetter). It only reports; switching is the page's
 * button. Any dial move hides the offer at once, so a button never moves under
 * a pointer that's still dragging.
 *
 * The anchor for "a real move" is the frequency when the receiver started
 * playing, or where the listener last said Not now. A broadcast the listener
 * picked (notePick) needs no move: while the dial stays on it, a much stronger
 * receiver is offered whatever the distance. With a signal station on the dial
 * (`station`), receivers are judged by the path from its transmitter instead,
 * also with no move needed. A dismissed target isn't
 * offered again from the same playing receiver this visit, even after a switch
 * that failed and came back.
 */
export function useBetterReceiver(a: {
  /** Off while nothing plays, a tune is under way, or Pick best is still running or watching. */
  enabled: boolean;
  receivers: readonly Receiver[] | undefined;
  playing: Where | null;
  freqKhz: number;
  isRefused: (r: Receiver) => boolean;
  /**
   * Another Skywave listener holds it (use-held): never offered, since the
   * service would refuse the switch (skywave_cap). Unlike isRefused it stays in
   * `excluded`'s list, so the switch an offer starts can still try it last.
   */
  isHeld?: (r: Receiver) => boolean;
  /**
   * The signal station on the dial, when its transmitter is known: receivers
   * are judged by the path from it (suggestBetter's `path`), with no move needed,
   * under its rules (a schedule broadcast drops the skip zone). The slug keys it.
   */
  station?: OfferStation | null;
  /** The time the sun's position is worked out for; the page passes the server's clock. */
  now?: () => number;
}) {
  const [offer, setOffer] = useState<Suggestion | null>(null);
  const playingKey = a.playing ? receiverKey(a.playing) : null;
  const stationKey = a.station?.slug ?? null;
  const station = useRef(a.station);
  station.current = a.station;
  const now = useRef(a.now ?? Date.now);
  now.current = a.now ?? Date.now;

  // Read when the timer fires, so a list refetch or a new object for the same
  // receiver doesn't restart the wait (and hide an offer that's showing).
  const playing = useRef(a.playing);
  playing.current = a.playing;
  const receivers = useRef(a.receivers);
  receivers.current = a.receivers;
  const isRefused = useRef(a.isRefused);
  isRefused.current = a.isRefused;
  const isHeld = useRef(a.isHeld);
  isHeld.current = a.isHeld;
  const freq = useRef(a.freqKhz);
  freq.current = a.freqKhz;

  const anchor = useRef<{ key: string | null; khz: number }>({ key: null, khz: a.freqKhz });
  // The broadcast last picked from this receiver, and a count so picking the frequency already tuned still asks again.
  const picked = useRef<{ key: string; khz: number } | null>(null);
  const [pickSeq, setPickSeq] = useState(0);
  // "playing>target" pairs the listener said Not now to (or took).
  const dismissed = useRef(new Set<string>());
  // Not now on a path offer quiets that station on that receiver ("receiver|slug"):
  // path offers need no move, so otherwise each rest would offer the next one.
  const quiet = useRef<string | null>(null);

  /** Left out of offers, and of the switch an offer starts: refused just now, or declined from this receiver. */
  const excluded = useCallback((r: Receiver) => {
    const p = playing.current;
    return isRefused.current(r) || (p !== null && dismissed.current.has(pair(p, r)));
  }, []);

  useEffect(() => {
    if (anchor.current.key === playingKey) return;
    anchor.current = { key: playingKey, khz: freq.current };
    picked.current = null;
  }, [playingKey]);

  // A quieted station speaks again once the receiver or the station on the dial changes.
  useEffect(() => {
    if (quiet.current !== null && quiet.current !== `${playingKey}|${stationKey}`) quiet.current = null;
  }, [playingKey, stationKey]);

  const { enabled, freqKhz } = a;
  useEffect(() => {
    setOffer(null);
    const p = playing.current;
    if (!enabled || !p) return;
    const timer = setTimeout(() => {
      const list = receivers.current;
      if (!list) return;
      const pick = picked.current;
      const onPick = pick !== null && pick.key === receiverKey(p) && pick.khz === freqKhz;
      const s = station.current;
      const found = suggestBetter({
        receivers: list,
        playing: p,
        freqKhz,
        anchorKhz: onPick ? null : anchor.current.khz,
        exclude: (r) => excluded(r) || (isHeld.current?.(r) ?? false),
        path: s ? { station: s.name, tx: s.tx, sun: sunPosition(now.current()), rules: s.rules } : null,
      });
      const hushed = found?.reason === "path" && s && quiet.current === `${receiverKey(p)}|${s.slug}`;
      setOffer(hushed ? null : found);
    }, REST_MS);
    return () => clearTimeout(timer);
  }, [enabled, playingKey, freqKhz, excluded, pickSeq, stationKey]);

  /**
   * The listener picked a broadcast at `khz` to hear (Find a station): judge
   * the receiver playing against the rest without waiting for a big move.
   */
  const notePick = useCallback((khz: number) => {
    const p = playing.current;
    picked.current = p ? { key: receiverKey(p), khz } : null;
    setPickSeq((n) => n + 1);
  }, []);

  /**
   * Not now: never this target again from this receiver, and measure the next
   * move from here. On a path offer, no more path offers for that station from
   * this receiver until the station on the dial or the receiver changes (owner,
   * 2026-12-03); a receiver that can't tune the dial is still offered a way out.
   */
  const dismiss = useCallback(() => {
    // Keyed by the status's host, as `excluded` reads it; the list may spell it in another case.
    const p = playing.current;
    if (offer && p) dismissed.current.add(pair(p, offer.target));
    const s = station.current;
    if (offer?.reason === "path" && p && s) quiet.current = `${receiverKey(p)}|${s.slug}`;
    anchor.current = { ...anchor.current, khz: freq.current };
    picked.current = null;
    setOffer(null);
  }, [offer]);

  return { offer, dismiss, excluded, notePick };
}
