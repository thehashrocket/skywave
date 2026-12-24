import type { ReactNode } from "react";
import type { SignalKind } from "@/lib/signal-kind";

/** Each kind as a row's spoken label says it. */
export const KIND_WORDS: Readonly<Record<SignalKind, string>> = {
  broadcast: "broadcaster",
  ham: "ham station",
  utility: "utility station",
};

/** Each kind as the page writes it beside its icon. */
export const KIND_LABELS: Readonly<Record<SignalKind, string>> = {
  broadcast: "Broadcaster",
  ham: "Ham",
  utility: "Utility",
};

// 16 px line drawings told apart by shape, not color: a mast sending waves, a
// Morse key, a run of pulses.
const SHAPES: Readonly<Record<SignalKind, ReactNode>> = {
  broadcast: (
    <>
      <path d="M8 7.5 5 14.25M8 7.5l3 6.75M6.2 11.5h3.6" />
      <path d="M5.4 8.1a3.4 3.4 0 0 1 0-4.7M10.6 8.1a3.4 3.4 0 0 0 0-4.7M3.1 10a6.4 6.4 0 0 1 0-8.5M12.9 10a6.4 6.4 0 0 0 0-8.5" />
      <circle cx="8" cy="5.75" r="1" fill="currentColor" />
    </>
  ),
  ham: (
    <>
      <path d="M1.5 13.5h13M8.5 13.5V8M3.5 6.25 14 9.25M13 9v4.5" />
      <path d="M1.75 4.75h3.5" strokeWidth="2.5" />
    </>
  ),
  utility: <path d="M1 12h2.5V4h4v8h4V4H15" />,
};

/**
 * What sort of station a row (or the readout's station) is, as a small icon under its name. Decoration
 * to a screen reader, whose words for it are in the row's spoken label; the
 * key above the list names it for everyone else. By Copy link its word follows it.
 */
export function KindIcon({ kind }: { kind: SignalKind }) {
  return (
    <span className="kind-icon" data-kind={kind} title={KIND_WORDS[kind]} aria-hidden="true">
      <svg
        viewBox="0 0 16 16"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {SHAPES[kind]}
      </svg>
    </span>
  );
}

/** What the icons mean, in words, above the rows that use them. */
export function KindKey() {
  return (
    <ul className="kind-key" aria-label="What the station icons mean">
      <li>
        <KindIcon kind="broadcast" /> {KIND_LABELS.broadcast}
      </li>
      <li>
        <KindIcon kind="ham" /> {KIND_LABELS.ham}
      </li>
      <li>
        <KindIcon kind="utility" /> {KIND_LABELS.utility} (ships, aircraft, weather, time signals, numbers stations)
      </li>
      <li>No icon: the schedule doesn’t say</li>
    </ul>
  );
}
