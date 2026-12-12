/**
 * The tabbed panel under the waterfall (#242): one listening tool shown at a time.
 * The ids are public: a share link's `&tab=` spells them, so keep them stable.
 * A first visit opens Find a station (owner, #242); a return visit opens the
 * tab last chosen in this browser; a link (`&sig=`, `&tab=`, a Saved list link)
 * opens its tab for that visit only, never saved.
 */

// In page order: the tab row and the panels below it both follow it.
export const TAB_IDS = ["signals", "find", "signal-stations", "beacons", "saved", "history"] as const;
export type ListenTabId = (typeof TAB_IDS)[number];

export const TAB_LABELS: Record<ListenTabId, string> = {
  signals: "On this receiver",
  find: "Find a station",
  "signal-stations": "Signal stations",
  beacons: "Beacons and nets",
  saved: "Saved",
  history: "History",
};

/** What a first visit opens (owner, #242): what's on now, in the listener's language. */
export const DEFAULT_TAB: ListenTabId = "find";

const KEY = "skywave.tab";

export const isTabId = (v: unknown): v is ListenTabId => (TAB_IDS as readonly unknown[]).includes(v);

/** The tab last chosen in this browser; null when none, unknown or unreadable. */
export function loadTab(): ListenTabId | null {
  try {
    const v = localStorage.getItem(KEY);
    return isTabId(v) ? v : null;
  } catch {
    return null;
  }
}

/** Remembers the tab the listener chose. Only a click or key on a tab calls this, never a link. */
export function saveTab(id: ListenTabId): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* storage full or blocked: the choice lasts this visit only */
  }
}

/**
 * The tab a visit opens: a link naming a signal station opens Signal stations, where
 * it scrolls (it wins over `&tab=`, owner); else a link's `&tab=`; else the saved tab;
 * else Find a station.
 */
export function initialTab(link: { signal?: string; tab?: ListenTabId } | null, saved: ListenTabId | null): ListenTabId {
  if (link?.signal) return "signal-stations";
  return link?.tab ?? saved ?? DEFAULT_TAB;
}

/** The tab shown: the chosen one while it's in the row, else Find a station, which always is. */
export function shownTab(tab: ListenTabId, available: readonly ListenTabId[]): ListenTabId {
  return available.includes(tab) ? tab : DEFAULT_TAB;
}
