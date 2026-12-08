/**
 * Whether the listener has folded the World map (D32), the one main-page section
 * still foldable: the others became tabs of one panel (#242, lib/listen-tabs).
 * A fold is remembered in this browser; absent or unreadable storage means open.
 */

// The ids a save may hold. Older saves listed the sections that are tabs now; loadFolded
// drops them, and the map's next toggle writes the key without them (owner, #242: for good).
export const SECTION_IDS = ["map"] as const;
export type SectionId = (typeof SECTION_IDS)[number];

const KEY = "skywave.folded";

const isSectionId = (v: unknown): v is SectionId => (SECTION_IDS as readonly unknown[]).includes(v);

/** The folded sections saved in this browser; empty when none or unreadable. */
export function loadFolded(): ReadonlySet<SectionId> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter(isSectionId) : []);
  } catch {
    return new Set();
  }
}

/** Saves the folded sections; none folded removes the key, so absent means all open. */
export function saveFolded(folded: ReadonlySet<SectionId>): void {
  try {
    if (folded.size === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(SECTION_IDS.filter((id) => folded.has(id))));
  } catch {
    /* storage full or blocked: the fold lasts this visit only */
  }
}

/** A section's fold, as the page hands it to the section: folded or not, and how to flip it. */
export type Fold = { folded: boolean; onToggle: () => void };
