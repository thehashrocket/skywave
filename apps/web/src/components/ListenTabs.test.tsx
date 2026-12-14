// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ListenTabId, TAB_IDS } from "@/lib/listen-tabs";
import { ListenTabs, TabPanel, useTabTail } from "./ListenTabs";

afterEach(cleanup);

/** A section with state of its own (a typed filter) and a tail, as the real ones have. */
function Section({ id, tail }: { id: ListenTabId; tail?: string }) {
  const [text, setText] = useState("");
  useTabTail(id, tail ?? null);
  return (
    <TabPanel id={id}>
      <label>
        Filter {id}
        <input value={text} onChange={(e) => setText(e.target.value)} />
      </label>
    </TabPanel>
  );
}

function Panel({ tails = {}, onSelect = () => {} }: { tails?: Partial<Record<ListenTabId, string>>; onSelect?: (id: ListenTabId) => void }) {
  const [tab, setTab] = useState<ListenTabId>("find");
  return (
    <ListenTabs
      tabs={TAB_IDS}
      selected={tab}
      onSelect={(id) => {
        setTab(id);
        onSelect(id);
      }}
      onReveal={setTab}
      after={<a href="#map-heading">World map ↓</a>}
    >
      {TAB_IDS.map((id) => (
        <Section key={id} id={id} tail={tails[id]} />
      ))}
    </ListenTabs>
  );
}

const tab = (name: string) => screen.getByRole("tab", { name });

describe("ListenTabs", () => {
  // Value: protects=one tablist whose tabs name and control their panels, only the selected one in the tab order, and the World map link outside the tablist; fails_when=aria-selected, aria-controls or the roving tabIndex go wrong, or the link lands inside the tablist; why_new=new component (#242); seam=ListenTabs render; no_claim=tab styling
  it("marks up a tablist with a roving tabIndex", () => {
    render(<Panel />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual([
      "On this receiver",
      "Find a station",
      "Signal stations",
      "Beacons and nets",
      "Saved",
      "History",
    ]);
    expect(tab("Find a station").getAttribute("aria-selected")).toBe("true");
    expect(tabs.map((t) => t.tabIndex)).toEqual([-1, 0, -1, -1, -1, -1]);
    const panel = screen.getByRole("tabpanel");
    expect(panel.id).toBe(tab("Find a station").getAttribute("aria-controls"));
    expect(panel.getAttribute("aria-labelledby")).toBe(tab("Find a station").id);
    const link = screen.getByRole("link", { name: "World map ↓" });
    expect(link.closest('[role="tablist"]')).toBeNull();
  });

  // Value: protects=← → move between tabs and wrap, Home and End jump to the ends, focus follows, and each move shows its tab, while an arrow held with Alt, Ctrl or Cmd is left to the browser (Alt+← is Back); fails_when=a key does nothing, stops at an end, or focus stays on the old tab, or the modifier guard goes and a browser shortcut on a tab is swallowed and switches tabs instead; why_new=new component (#242); modifier case added by the coverage audit; seam=ListenTabs render; no_claim=page-wide tuning (tuning-keys, page tests)
  it("moves between tabs with the arrow keys, Home and End", () => {
    const onSelect = vi.fn();
    render(<Panel onSelect={onSelect} />);
    tab("Find a station").focus();
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    press("ArrowRight");
    expect(document.activeElement).toBe(tab("Signal stations"));
    expect(tab("Signal stations").getAttribute("aria-selected")).toBe("true");
    press("End");
    expect(document.activeElement).toBe(tab("History"));
    press("ArrowRight");
    expect(document.activeElement).toBe(tab("On this receiver"));
    press("ArrowLeft");
    expect(document.activeElement).toBe(tab("History"));
    press("Home");
    expect(document.activeElement).toBe(tab("On this receiver"));
    expect(onSelect.mock.calls.map(([id]) => id)).toEqual(["signal-stations", "history", "signals", "history", "signals"]);
    for (const mod of ["altKey", "ctrlKey", "metaKey"]) {
      expect(fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft", [mod]: true })).toBe(true);
    }
    expect(document.activeElement).toBe(tab("On this receiver"));
    expect(onSelect).toHaveBeenCalledTimes(5);
  });

  // Value: protects=hidden tab panels stay mounted; fails_when=switching tabs resets filters or paging; why_new=tabs replace folds; seam=ListenTabs render; no_claim=performance
  it("keeps a hidden panel's state", () => {
    render(<Panel />);
    fireEvent.change(screen.getByLabelText("Filter find"), { target: { value: "BBC" } });
    fireEvent.click(tab("Saved"));
    const find = document.getElementById("listen-panel-find")!;
    expect(find.hidden).toBe(true);
    expect(document.getElementById("listen-panel-saved")!.hidden).toBe(false);
    fireEvent.click(tab("Find a station"));
    expect(find.hidden).toBe(false);
    expect((screen.getByLabelText("Filter find") as HTMLInputElement).value).toBe("BBC");
  });

  // Value: protects=a section's live tail shows on its tab only while another tab is shown, stays out of the tab's accessible name, and reaches screen readers as the tab's description; fails_when=the selected tab repeats its tail, the tail changes the name a screen reader hears, or a screen reader never hears it; why_new=owner, #242: tails on unselected tabs only; review: tails must be heard too; seam=ListenTabs render; no_claim=the tails' wording (each section's tests), what a real screen reader announces
  it("shows a tail on a tab only while another is selected, as its description", () => {
    render(<Panel tails={{ "signal-stations": "E11 on now", find: "412 on now" }} />);
    const description = (t: HTMLElement) => {
      const id = t.getAttribute("aria-describedby");
      return id === null ? null : document.getElementById(id)!.textContent;
    };
    expect(tab("Signal stations").textContent).toBe("Signal stations · E11 on now");
    expect(description(tab("Signal stations"))).toBe("E11 on now");
    expect(tab("Find a station").textContent).toBe("Find a station");
    expect(description(tab("Find a station"))).toBeNull();
    fireEvent.click(tab("Signal stations"));
    expect(tab("Signal stations").textContent).toBe("Signal stations");
    expect(description(tab("Signal stations"))).toBeNull();
    expect(tab("Find a station").textContent).toBe("Find a station · 412 on now");
    expect(description(tab("Find a station"))).toBe("412 on now");
  });

  // Value: protects=a section rendered outside the panel (its own tests, or a page without tabs) shows its body; fails_when=TabPanel hides itself with no ListenTabs around it; why_new=new component (#242); seam=TabPanel render; no_claim=none
  it("shows a TabPanel outside a ListenTabs", () => {
    render(<Section id="saved" tail="3 saved" />);
    const panel = document.getElementById("listen-panel-saved")!;
    expect(panel.hidden).toBe(false);
    expect(panel.getAttribute("role")).toBeNull();
  });

  // Value: protects=the tab row stays on one line by cutting tails (full, then short, then none) before it scrolls, and marks the side it can scroll to for the fade; fails_when=the row overflows while a narrower tail step would fit, keeps tails when only bare labels fit, or the edge mark is missing or wrong; why_new=the row wrapped onto two lines on desktop and four on a phone (Jason, 2026-12-13); seam=useRowFit's measuring of the tablist; no_claim=the real widths a browser lays out (checked by screenshot), or the CSS for each step
  it("picks the widest tails that fit, and marks the side with more", () => {
    // jsdom has no layout: the row's content width follows data-fit, against a 400 px row.
    const widths: Record<string, number> = { full: 700, short: 520, none: 380 };
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      return widths[this.dataset.fit ?? "full"] ?? 0;
    });
    const client = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    try {
      render(<Panel tails={{ saved: "12 saved" }} />);
      const row = screen.getByRole("tablist");
      expect(row.dataset.fit).toBe("none");
      expect(row.dataset.more).toBeUndefined();
      cleanup();

      widths.short = 400;
      render(<Panel tails={{ saved: "12 saved" }} />);
      expect(screen.getByRole("tablist").dataset.fit).toBe("short");
      cleanup();

      widths.short = 520;
      widths.none = 650; // even bare labels overflow: the row scrolls, faded on the right
      render(<Panel tails={{ saved: "12 saved" }} />);
      const narrow = screen.getByRole("tablist");
      expect(narrow.dataset.fit).toBe("none");
      expect(narrow.dataset.more).toBe("end");
      narrow.scrollLeft = 100;
      fireEvent.scroll(narrow);
      expect(narrow.dataset.more).toBe("both");
    } finally {
      scroll.mockRestore();
      client.mockRestore();
    }
  });
});

