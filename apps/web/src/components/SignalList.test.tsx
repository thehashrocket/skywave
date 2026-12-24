// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StationLine } from "@/lib/eibi";
import { TAB_IDS } from "@/lib/listen-tabs";
import { ListenTabs } from "./ListenTabs";
import type { ScanState } from "@/lib/use-radio";
import { MAX_ROWS, SignalList } from "./SignalList";

afterEach(cleanup);

const at = { host: "kiwi.example", port: 8073 };

/** The list inside the tab row, with another tab shown, as the page renders it (#242). */
function inTabs(scan: ScanState | null, over: Partial<Parameters<typeof SignalList>[0]> = {}) {
  render(
    <ListenTabs tabs={TAB_IDS} selected="find" onSelect={() => {}} onReveal={() => {}}>
      <SignalList
        scan={scan}
        scanOff={false}
        listening
        freqKhz={9_420}
        scanDelayMs={10_000}
        checking={false}
        onTune={() => {}}
        onScanAgain={() => {}}
        {...over}
      />
    </ListenTabs>,
  );
}

function show(scan: ScanState | null, over: Partial<Parameters<typeof SignalList>[0]> = {}) {
  const onScanAgain = vi.fn();
  render(
    <SignalList
      scan={scan}
      scanOff={false}
      listening
      freqKhz={9_420}
      scanDelayMs={10_000}
      checking={false}
      onTune={() => {}}
      onScanAgain={onScanAgain}
      {...over}
    />,
  );
  return { onScanAgain };
}

describe("SignalList", () => {
  // Value: protects=the list is absent once the service says it can't scan, and before anything plays it is already there with its list box and no live Scan again, so its arrival never moves the Listens below (D13, #237 owner 2026-12-03); fails_when=it renders for an older service, or waits for a receiver to appear; why_new=new component (D13), page-load room (#237); seam=none; no_claim=none beyond protects
  it("is there from page load, and only an older service hides it", () => {
    show(null, { scanOff: true });
    expect(document.querySelector(".signals-note")).toBeNull();
    show(null, { listening: false });
    expect(document.querySelector(".signals-note")).not.toBeNull();
    expect(document.querySelector(".signals-list")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Scan again" })).toBeNull();
  });

  // Value: protects=each scan state says what's happening in the live region, Scan again stays outside it, works after a scan and is inert during one (D5, review D5); fails_when=a state renders nothing or the error has no way to retry; why_new=new component; seam=none; no_claim=screen reader timing
  it.each<[string, ScanState | null, string]>([
    ["before the first scan", null, "scanned about 10 seconds after"],
    ["scanning", { state: "scanning", ...at }, "Scanning this receiver's broadcast bands"],
    [
      "failed",
      { state: "error", ...at, message: "Couldn't scan this receiver: full." },
      "Couldn't scan this receiver: full.",
    ],
    [
      "empty",
      { state: "done", ...at, signals: [], hidden: 0, bandsDone: 15, bandsTotal: 15, partial: false },
      "No strong broadcast signals right now.",
    ],
    // Value: protects=a receiver outside every broadcast band says so instead of reporting quiet bands (eng review D15); fails_when=bandsTotal 0 falls through to the empty-list text; why_new=plan audit found it missing; seam=none; no_claim=which listed receivers are shifted
    [
      "outside the broadcast bands",
      { state: "done", ...at, signals: [], hidden: 0, bandsDone: 0, bandsTotal: 0, partial: false },
      "This receiver doesn't cover the broadcast bands.",
    ],
  ])("says so %s", (_, scan, text) => {
    const { onScanAgain } = show(scan);
    expect(screen.getByRole("status").textContent).toContain(text);
    const again = screen.queryByRole("button", { name: "Scan again" });
    // Only the text is announced: the button sits outside the live region.
    expect(screen.getByRole("status").contains(again)).toBe(false);
    if (scan?.state === "error" || scan?.state === "done") {
      fireEvent.click(again!);
      expect(onScanAgain).toHaveBeenCalledTimes(1);
    } else if (scan?.state === "scanning") {
      // Stays in place (and focusable) while its scan runs, but does nothing.
      expect(again!.getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(again!);
      expect(onScanAgain).not.toHaveBeenCalled();
    } else {
      expect(again).toBeNull();
    }
  });

  // Value: protects=Scan again does nothing once the receiver stops playing, while still showing the last list; fails_when=the busy guard ignores listening, so a click sends a scan with no receiver; why_new=review (disabled state); seam=none; no_claim=styling of the dimmed button
  it("keeps Scan again inert when nothing is playing", () => {
    const { onScanAgain } = show(
      { state: "done", ...at, signals: [], hidden: 0, bandsDone: 15, bandsTotal: 15, partial: false },
      { listening: false },
    );
    const again = screen.getByRole("button", { name: "Scan again" });
    expect(again.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(again);
    expect(onScanAgain).not.toHaveBeenCalled();
  });

  // Value: protects=the waiting note states the page's real auto-scan delay; fails_when=the note hardcodes 10 seconds again; why_new=cycle-2 testing review (only 10_000 was tested); seam=none; no_claim=page wiring of AUTO_SCAN_MS (page.test)
  it("says how long until the scan from the delay it's given", () => {
    show(null, { scanDelayMs: 5_000 });
    expect(screen.getByRole("status").textContent).toContain("about 5 seconds");
  });

  // Value: protects=the signal being listened to is marked like a current preset, for screen readers too (aria-current on its button); fails_when=data-current or aria-current is dropped or lands on another row; why_new=new component; aria-current from station search design review (owner: build now); seam=none; no_claim=styling
  it("marks the signal that's tuned", () => {
    show({
      state: "done",
      ...at,
      signals: [
        { freqKhz: 9_420, snrDb: 30, band: "31m" },
        { freqKhz: 11_650, snrDb: 25, band: "25m" },
      ],
      hidden: 0,
      bandsDone: 15,
      bandsTotal: 15,
      partial: false,
    });
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((r) => r.hasAttribute("data-current"))).toEqual([true, false]);
    expect(rows.map((r) => r.querySelector("button")!.getAttribute("aria-current"))).toEqual(["true", null]);
  });

  // Value: protects=each signal's band reads as Find a station's label does ("SW 31 m", "MW"), under its frequency, so the two tabs match; fails_when=the scan's own short name ("31m") shows, or the label leaves the frequency's column and narrows the names again; why_new=the owner asked for the labels here too (2026-12-23); seam=none; no_claim=the label's edges (radio-types tests), or that the fixed row height holds it (CSS)
  it("labels each signal's band as Find a station does", () => {
    show({
      state: "done",
      ...at,
      signals: [
        { freqKhz: 9_420, snrDb: 30, band: "31m" },
        { freqKhz: 1_010, snrDb: 25, band: "MW" },
      ],
      hidden: 0,
      bandsDone: 15,
      bandsTotal: 15,
      partial: false,
    });
    const labels = [...document.querySelectorAll(".station-freq")];
    expect(labels.map((f) => [...f.children].map((c) => c.textContent))).toEqual([
      ["9,420", "SW 31 m"],
      ["1,010", "MW"],
    ]);
    expect(document.querySelector(".kind-icon")).toBeNull();
  });

  // Value: protects=the waiting text names the real wait after Pick best (its 15 s check, then 10 s) (eng review R11); fails_when=checking isn't read or the texts swap; why_new=only the 10 s text existed; seam=none; no_claim=the scan timing itself (page.test.tsx)
  it("says the scan waits for Pick best's check while it runs", () => {
    show(null, { checking: true, scanDelayMs: 25_000 });
    expect(screen.getByRole("status").textContent).toMatch(
      /once Pick best has finished checking this receiver, about 25 seconds in/,
    );
  });

  // Value: protects=each row names who the schedule has on its frequency, a shared one keeps its "+N more" outside the part that is cut short, and a row with nobody listed keeps just its strength; fails_when=names are missing, land on the wrong row, an empty name line shows, or a long name hides the count (browser check); why_new=plan: "9,580 · Radio Australia · English"; seam=none; no_claim=the schedule lookup (eibi tests)
  it("names the scheduled station on each row", () => {
    show(
      {
        state: "done",
        ...at,
        signals: [
          { freqKhz: 9_580, snrDb: 40, band: "31m" },
          { freqKhz: 9_600, snrDb: 30, band: "31m" },
          { freqKhz: 6_070, snrDb: 20, band: "49m" },
        ],
        hidden: 0,
        bandsDone: 1,
        bandsTotal: 1,
        partial: false,
      },
      {
        stationAt: (khz) =>
          khz === 9_580
            ? { text: "KBS World Radio · English", all: "KBS World Radio · English", station: "KBS World Radio" }
            : khz === 6_070
              ? {
                  text: "CFRX · English +2 more",
                  all: "CFRX · English\nChina Radio Int. · Russian\nChannel 292 · German",
                  station: "CFRX",
                }
              : null,
      },
    );
    const [first, second, shared] = screen.getAllByRole("button", { name: /dB above noise/ });
    expect(first!.textContent).toContain("KBS World Radio · English");
    expect(first!.querySelector(".signal-station-more")).toBeNull();
    expect(second!.querySelector(".signal-station")).toBeNull();
    // The count sits apart from the name, so cutting a long name short never hides it.
    expect(shared!.querySelector(".signal-station-name")!.textContent).toBe("CFRX · English");
    expect(shared!.querySelector(".signal-station-more")!.textContent).toBe(" +2 more");
    expect(shared!.querySelector<HTMLElement>(".signal-station")!.title).toContain("Channel 292 · German");
  });

  // Value: protects=the list is one box at every moment (#237, owner 2026-12-03: a fixed-height box): rendered before any scan, while scanning, with results and after a failure, with the note's sizers beside the live region, so nothing in the section can change its height above the page's Listens; fails_when=the list box goes missing in some state, the sizers go, or a sizer is announced; why_new=the fixed-height box replaced held rows; seam=none; no_claim=heights (CSS, measured in Chrome: 281px box)
  it("keeps the list box and the note's sizers in every state", () => {
    const props = { scanOff: false, listening: true, freqKhz: 9_420, scanDelayMs: 10_000, checking: false };
    const done = (n: number): ScanState => ({
      state: "done",
      ...at,
      signals: Array.from({ length: n }, (_, i) => ({ freqKhz: 5_900 + i * 5, snrDb: 40 - i, band: "49m" })),
      hidden: 0,
      bandsDone: 15,
      bandsTotal: 15,
      partial: false,
    });
    const states: (ScanState | null)[] = [
      null,
      { state: "scanning", ...at },
      done(0),
      done(MAX_ROWS),
      { state: "error", ...at, message: "Couldn't scan this receiver: full." },
    ];
    const view = render(<SignalList scan={null} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    for (const scan of states) {
      view.rerender(<SignalList scan={scan} {...props} onTune={() => {}} onScanAgain={() => {}} />);
      expect(view.container.querySelector(".signals-list")).not.toBeNull();
      const sizers = [...view.container.querySelectorAll(".signals-sizer")];
      expect(sizers).toHaveLength(2);
      for (const s of sizers) expect(s.getAttribute("aria-hidden")).toBe("true");
      expect(sizers[0]!.textContent).toMatch(/once Pick best has finished checking/);
      // The sizers sit outside the live region, so only the shown note is announced.
      expect(screen.getByRole("status").querySelector(".signals-sizer")).toBeNull();
    }
    // An empty box is out of the accessibility tree; a full one lists every row.
    view.rerender(<SignalList scan={done(0)} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(view.container.querySelector(".signals-list")!.getAttribute("aria-hidden")).toBe("true");
    view.rerender(<SignalList scan={done(MAX_ROWS)} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(MAX_ROWS);
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
  });

  // Value: protects=the section stays through a receiver switch, a reconnect, a dropped connection or Stop (no scan, not playing), so the page's Listens below don't jump up and back (#237, owner 2026-12-03); fails_when=SignalList returns null with no scan and nothing playing; why_new=round-2 review found the section unmounting on every switch; seam=none; no_claim=page wiring (page.test), the hook's scanOff (use-radio.test)
  it("stays up while another receiver connects", () => {
    const props = { scanOff: false, freqKhz: 9_420, scanDelayMs: 10_000, checking: false };
    const view = render(<SignalList scan={null} listening={false} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(view.container.querySelector(".signals-list")).not.toBeNull();
    view.rerender(<SignalList scan={null} listening={false} {...props} scanOff onTune={() => {}} onScanAgain={() => {}} />);
    expect(view.container.querySelector(".signals")).toBeNull();
  });

  // Value: protects=Scan again on the same receiver keeps its rows up while it runs, another receiver's scan shows none of them, and a failure's rows don't come back on the retry (#237, owner 2026-12-03); fails_when=a rescan blanks the list, another receiver shows this one's rows, the replaced rows return, or a failure's text loses its title (its note can be cut, owner 2026-12-04); why_new=continuity rulings kept with the box; seam=none; no_claim=none beyond protects
  it("keeps a receiver's rows up while it's scanned again, until a failure replaces them", () => {
    const onScanAgain = vi.fn();
    const props = { scanOff: false, listening: true, freqKhz: 9_420, scanDelayMs: 10_000, checking: false };
    const first: ScanState = {
      state: "done",
      ...at,
      signals: [
        { freqKhz: 9_580, snrDb: 40, band: "31m" },
        { freqKhz: 6_070, snrDb: 30, band: "49m" },
      ],
      hidden: 0,
      bandsDone: 15,
      bandsTotal: 15,
      partial: false,
    };
    const rows = () => screen.queryAllByRole("button", { name: /dB above noise/ });
    const view = render(<SignalList scan={first} {...props} onTune={() => {}} onScanAgain={onScanAgain} />);
    view.rerender(<SignalList scan={{ state: "scanning", ...at }} {...props} onTune={() => {}} onScanAgain={onScanAgain} />);
    expect(rows()).toHaveLength(2);
    view.rerender(
      <SignalList scan={{ state: "scanning", host: "other.example", port: 8073 }} {...props} onTune={() => {}} onScanAgain={onScanAgain} />,
    );
    expect(rows()).toHaveLength(0);
    view.rerender(<SignalList scan={first} {...props} onTune={() => {}} onScanAgain={onScanAgain} />);
    view.rerender(
      <SignalList
        scan={{ state: "error", ...at, message: "Couldn't scan this receiver: full." }}
        {...props}
        onTune={() => {}}
        onScanAgain={onScanAgain}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("Couldn't scan this receiver: full.");
    // The receiver's text can outrun the note's height and be cut there (CSS): it's whole in the title.
    expect(screen.getByRole("status").querySelector("p")!.title).toBe("Couldn't scan this receiver: full.");
    expect(rows()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Scan again" }));
    expect(onScanAgain).toHaveBeenCalledTimes(1);
    view.rerender(<SignalList scan={{ state: "scanning", ...at }} {...props} onTune={() => {}} onScanAgain={onScanAgain} />);
    expect(rows()).toHaveLength(0);
  });

  // Value: protects=while another tab is shown, this tab says where the scan stands: scanning, how many were found, that the receiver covers no broadcast bands (not a misleading "0 found"), or that the scan failed (not a blank that looks idle); fails_when=a converter receiver reads "0 found" or a failed scan shows nothing; why_new=collapsible sections review (PR #126), now on the tab (#242); seam=ListenTabs render; no_claim=none
  it.each<[ScanState, string]>([
    [{ state: "scanning", ...at }, "scanning…"],
    [{ state: "done", ...at, signals: [], hidden: 0, bandsDone: 15, bandsTotal: 15, partial: false }, "0 found"],
    [{ state: "done", ...at, signals: [], hidden: 0, bandsDone: 0, bandsTotal: 0, partial: false }, "no broadcast bands"],
    [{ state: "error", ...at, message: "Couldn't scan this receiver: full." }, "scan failed"],
  ])("summarises the scan on its tab while another is shown (%#)", (scan, tail) => {
    inTabs(scan);
    expect(screen.getByRole("tab", { name: "On this receiver" }).textContent).toBe(`On this receiver · ${tail}`);
    expect(document.getElementById("listen-panel-signals")!.hidden).toBe(true);
  });

  // Value: protects=an unscanned tab says showing it starts the scan, only when nothing shown will start it; fails_when=the tail stays blank while the scan waits, or claims a wait while Find a station's shown tab still scans; why_new=the scan waits for a shown section (#243), now a tab (#242); seam=ListenTabs render; no_claim=the page's scan trigger (page tests)
  it.each<[boolean, string]>([
    [true, "On this receiver · scans when opened"],
    [false, "On this receiver"],
  ])("says an unscanned tab scans when opened (waits: %s)", (waitsForShown, label) => {
    inTabs(null, { waitsForShown });
    expect(screen.getByRole("tab", { name: "On this receiver" }).textContent).toBe(label);
  });
});
