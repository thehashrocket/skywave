"use client";

import Link from "next/link";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { hasNewSince, markSeen, readSeen, subscribeSeen } from "@/lib/release-watch";

/** What this browser had seen when it opened /whats-new: a version, "" on a first visit, null before reading or when storage fails. */
const SeenOnArrival = createContext<string | null>(null);

/**
 * Wraps the /whats-new list (#225): reads what this browser had seen before,
 * then records the newest entry as seen, which clears the footer's "New" in
 * this tab and others. The first read is kept, so neither React's dev double
 * effect nor that write takes the labels away. Nothing is read on the server,
 * so the server render has no labels.
 */
export function WhatsNewLabels({ children }: { children: ReactNode }) {
  const [seen, setSeen] = useState<string | null>(null);
  const read = useRef(false);
  useEffect(() => {
    if (!read.current) {
      read.current = true;
      setSeen(readSeen());
    }
    markSeen();
  }, []);
  return <SeenOnArrival.Provider value={seen}>{children}</SeenOnArrival.Provider>;
}

/** "New" after an entry's date when it is newer than what was seen; none on a first visit or when storage fails. */
export function NewLabel({ version }: { version: string }) {
  const seen = useContext(SeenOnArrival);
  if (!seen || !hasNewSince(seen, version)) return null;
  return <span className="whats-new-label">New</span>;
}

/**
 * The footer's What's new link, with "New" while an entry is newer than the
 * newest this browser has seen: on a first visit too, never when storage
 * fails (it could never clear), never in the server render. A read in this
 * tab or another clears it at once. `onPlayer` opens a new tab, as every
 * footer link does there.
 */
export function WhatsNewLink({ onPlayer = false }: { onPlayer?: boolean }) {
  const seen = useSyncExternalStore(subscribeSeen, readSeen, () => null);
  const fresh = hasNewSince(seen);
  return (
    <Link
      href="/whats-new"
      target={onPlayer ? "_blank" : undefined}
      rel={onPlayer ? "noopener" : undefined}
      aria-label={fresh ? "What’s new, new entries" : undefined}
    >
      What&rsquo;s new
      {fresh && <span className="whats-new-mark">New</span>}
    </Link>
  );
}
