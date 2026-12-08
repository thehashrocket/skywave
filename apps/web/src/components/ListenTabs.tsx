"use client";

import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type ListenTabId, TAB_LABELS } from "@/lib/listen-tabs";

/** The panel's root: where a shared link naming a signal station scrolls the page (#100). */
export const LISTEN_TABS_ID = "listen-tabs";

type Tabs = {
  /** The tab shown; null outside a ListenTabs (a section rendered alone shows its body). */
  selected: ListenTabId | null;
  /** A section's one-line summary for its tab ("12 saved"); null clears it. */
  report: (id: ListenTabId, tail: string | null) => void;
  /** Opens a tab for this visit without remembering it: a section's own link (a Saved list link). */
  reveal: (id: ListenTabId) => void;
};

const noop = () => {};
const TabsContext = createContext<Tabs>({ selected: null, report: noop, reveal: noop });

/** Opens a tab for this visit only; a no-op outside a ListenTabs. */
export function useRevealTab(): (id: ListenTabId) => void {
  return useContext(TabsContext).reveal;
}

/** The tab shown; null outside a ListenTabs, where every section shows. */
export function useShownTab(): ListenTabId | null {
  return useContext(TabsContext).selected;
}

/**
 * Reports a section's summary line, shown after its tab's label while another tab is
 * selected (owner, #242), as a folded section's heading showed it. Kept out of the tab's
 * accessible name, so the name stays put while a count changes; screen readers get it as
 * the tab's description.
 */
export function useTabTail(id: ListenTabId, tail: string | null): void {
  const { report } = useContext(TabsContext);
  useEffect(() => {
    report(id, tail);
    return () => report(id, null);
  }, [report, id, tail]);
}

/**
 * The part of a section its tab shows (#242): hidden while another tab is selected
 * (out of the tab order and the accessibility tree, so its live regions go quiet, as a
 * folded section's did), but still mounted, so filters, paging and clocks keep running.
 * A section's regions that must speak while it's hidden sit outside its TabPanel.
 */
export function TabPanel({ id, children }: { id: ListenTabId; children: ReactNode }) {
  const { selected } = useContext(TabsContext);
  return (
    <div
      role={selected === null ? undefined : "tabpanel"}
      id={`listen-panel-${id}`}
      aria-labelledby={selected === null ? undefined : `listen-tab-${id}`}
      hidden={selected !== null && selected !== id}
    >
      {children}
    </div>
  );
}

type Props = {
  /** The tabs in the row, in order. */
  tabs: readonly ListenTabId[];
  selected: ListenTabId;
  /** The listener chose a tab: a click, or ← → Home End on the row. */
  onSelect: (id: ListenTabId) => void;
  /** A section opened its tab for this visit (useRevealTab). Keep it stable: sections' effects use it. */
  onReveal: (id: ListenTabId) => void;
  /** In the row after the tabs, outside the tablist (only tabs belong in one): the World map link. */
  after?: ReactNode;
  /** The sections, in tab order, each with its body in a TabPanel. */
  children: ReactNode;
};

/**
 * One tabbed panel for what to listen to (#242), under the waterfall: an ARIA tablist
 * with a roving tabIndex. ← → move between tabs (wrapping), Home and End jump to the
 * ends, and the tab focused is the tab shown, since every panel is already mounted.
 * The page's ← → tuning leaves a focused tab alone (tuning-keys: [role="tablist"]).
 */
export function ListenTabs({ tabs, selected, onSelect, onReveal, after, children }: Props) {
  const [tails, setTails] = useState<Partial<Record<ListenTabId, string>>>({});
  const report = useCallback((id: ListenTabId, tail: string | null) => {
    setTails((prev) => {
      if ((prev[id] ?? null) === tail) return prev;
      const next = { ...prev };
      if (tail === null) delete next[id];
      else next[id] = tail;
      return next;
    });
  }, []);
  const value = useMemo(() => ({ selected, report, reveal: onReveal }), [selected, report, onReveal]);
  const buttons = useRef(new Map<ListenTabId, HTMLButtonElement>());

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const at = tabs.indexOf(selected);
    let next: number;
    switch (e.key) {
      case "ArrowRight":
        next = (at + 1) % tabs.length;
        break;
      case "ArrowLeft":
        next = (at - 1 + tabs.length) % tabs.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    const id = tabs[next]!;
    onSelect(id);
    buttons.current.get(id)?.focus();
  };

  return (
    <div id={LISTEN_TABS_ID}>
      <h2 id="listen-tabs-heading" className="visually-hidden">
        What to listen to
      </h2>
      <div className="listen-tabs-row">
        <div role="tablist" aria-labelledby="listen-tabs-heading" className="listen-tablist" onKeyDown={onKeyDown}>
          {tabs.map((id) => {
            const on = id === selected;
            const tail = on ? undefined : tails[id];
            return (
              <button
                key={id}
                ref={(el) => {
                  if (el) buttons.current.set(id, el);
                  else buttons.current.delete(id);
                }}
                type="button"
                role="tab"
                id={`listen-tab-${id}`}
                className="listen-tab"
                aria-selected={on}
                aria-controls={`listen-panel-${id}`}
                aria-describedby={tail ? `listen-tab-${id}-tail` : undefined}
                tabIndex={on ? 0 : -1}
                onClick={() => onSelect(id)}
              >
                {TAB_LABELS[id]}
                {tail && (
                  // aria-hidden keeps it out of the name; aria-describedby still reads the tail itself.
                  <span className="listen-tab-tail" aria-hidden="true">
                    {" "}
                    · <span id={`listen-tab-${id}-tail`}>{tail}</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {after}
      </div>
      <TabsContext.Provider value={value}>{children}</TabsContext.Provider>
    </div>
  );
}
