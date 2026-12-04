// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StationLine } from "@/lib/eibi";
import type { ScanState } from "@/lib/use-radio";
import { MAX_ROWS, PHONE_ROWS, SignalList } from "./SignalList";

afterEach(cleanup);

const at = { host: "kiwi.example", port: 8073 };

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
  // Value: protects=the list is absent once the service says it can't scan, and before anything plays it is already there holding a full scan's room with no live Scan again, so its arrival never moves the Listens below (D13, #237 owner 2026-12-03); fails_when=it renders for an older service, or waits for a receiver to appear; why_new=new component (D13), page-load room (#237); seam=none; no_claim=none beyond protects
  it("is there from page load, and only an older service hides it", () => {
    show(null, { scanOff: true });
    expect(screen.queryByRole("heading")).toBeNull();
    show(null, { listening: false });
    expect(screen.getByRole("heading", { name: "Strong signals now" })).toBeTruthy();
    expect(document.querySelectorAll(".signal-held")).toHaveLength(MAX_ROWS);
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

  // Value: protects=the waiting text names the real wait after Pick best (its 15 s check, then 10 s) (eng review R11); fails_when=checking isn't read or the texts swap; why_new=only the 10 s text existed; seam=none; no_claim=the scan timing itself (page.test.tsx)
  it("says the scan waits for Pick best's check while it runs", () => {
    show(null, { checking: true, scanDelayMs: 25_000 });
    expect(screen.getByRole("status").textContent).toMatch(
      /once Pick best has finished checking this receiver, about 25 seconds in/,
    );
  });

  // Value: protects=a long scan offers "Show all" for phones; it stays open through the same receiver's next scan and another receiver's starts short again (eng review R9, owner 2026-12-03 #237); fails_when=the button shows for a short list, doesn't expand, folds on the same receiver's rescan, or sticks to another receiver; why_new=the list had no length behavior; seam=none; no_claim=which rows a phone hides (CSS, browser check)
  it("offers the whole of a long scan, once per scan", () => {
    const signals = Array.from({ length: PHONE_ROWS + 4 }, (_, i) => ({
      freqKhz: 5_900 + i * 5,
      snrDb: 40 - i,
      band: "49m",
    }));
    const done = (): ScanState => ({
      state: "done",
      ...at,
      signals,
      hidden: 0,
      bandsDone: 15,
      bandsTotal: 15,
      partial: false,
    });
    const first = done();
    const view = render(
      <SignalList
        scan={first}
        scanOff={false}
        listening
        freqKhz={9_420}
        scanDelayMs={10_000}
        checking={false}
        onTune={() => {}}
        onScanAgain={() => {}}
      />,
    );
    const list = () => view.container.querySelector(".signals-list")!;
    expect(list().classList.contains("signals-list-all")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: `Show all ${signals.length}` }));
    expect(list().classList.contains("signals-list-all")).toBe(true);
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
    // The button went away; focus lands on the first row it revealed.
    expect(document.activeElement).toBe(list().querySelectorAll(".preset-tune")[8]);
    view.rerender(
      <SignalList
        scan={done()}
        scanOff={false}
        listening
        freqKhz={9_420}
        scanDelayMs={10_000}
        checking={false}
        onTune={() => {}}
        onScanAgain={() => {}}
      />,
    );
    // The same receiver's next scan stays open (owner, 2026-12-03, #237: folding moves the page).
    expect(list().classList.contains("signals-list-all")).toBe(true);
    // Another receiver's scan starts short again.
    view.rerender(
      <SignalList
        scan={{ ...done(), host: "other.example", port: 8073 }}
        scanOff={false}
        listening
        freqKhz={9_420}
        scanDelayMs={10_000}
        checking={false}
        onTune={() => {}}
        onScanAgain={() => {}}
      />,
    );
    expect(list().classList.contains("signals-list-all")).toBe(false);
    cleanup();
    show({
      state: "done",
      ...at,
      signals: signals.slice(0, PHONE_ROWS),
      hidden: 0,
      bandsDone: 15,
      bandsTotal: 15,
      partial: false,
    });
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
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

  // Value: protects=until a scan has results the list keeps its room (a full scan's first, then the last list's), Scan again keeps that receiver's rows up, and a finished list takes its own size (#237); fails_when=held rows go, are announced, outlive results, or a rescan clears the rows; why_new=#237 put the section above the page's Listens; seam=none; no_claim=real browser heights (globals.test)
  it("holds the list's room until a scan has results", () => {
    const signals = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ freqKhz: 5_900 + i * 5, snrDb: 40 - i, band: "49m" }));
    const done = (n: number, where = at): ScanState => ({
      state: "done",
      ...where,
      signals: signals(n),
      hidden: 0,
      bandsDone: 15,
      bandsTotal: 15,
      partial: false,
    });
    const props = { scanOff: false, listening: true, freqKhz: 9_420, scanDelayMs: 10_000, checking: false };
    const view = render(<SignalList scan={null} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    const held = () => view.container.querySelectorAll(".signal-held").length;
    const status = () => screen.getByRole("status");
    // Waiting: a full scan's room, out of the accessibility tree, the button's slot held too.
    expect(held()).toBe(MAX_ROWS);
    expect(view.container.querySelector(".signals-list")!.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(view.container.querySelector(".signals-again[data-held]")).not.toBeNull();
    expect(status().hasAttribute("data-waiting")).toBe(true);
    // Scanning: still held.
    view.rerender(<SignalList scan={{ state: "scanning", ...at }} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(held()).toBe(MAX_ROWS);
    // Results: the list's own size, nothing held.
    view.rerender(<SignalList scan={done(3)} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(held()).toBe(0);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(status().hasAttribute("data-waiting")).toBe(false);
    // Scan again on the same receiver: the old rows stay up while it runs.
    view.rerender(<SignalList scan={{ state: "scanning", ...at }} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(screen.getAllByRole("button", { name: /dB above noise/ })).toHaveLength(3);
    expect(held()).toBe(0);
    // Another receiver: its rows aren't this one's, but their room is kept until results.
    view.rerender(<SignalList scan={null} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(held()).toBe(3);
    view.rerender(
      <SignalList scan={{ state: "scanning", host: "other.example", port: 8073 }} {...props} onTune={() => {}} onScanAgain={() => {}} />,
    );
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(held()).toBe(3);
    view.rerender(<SignalList scan={done(0, { host: "other.example", port: 8073 })} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(view.container.querySelector(".signals-list")).toBeNull();
  });

  // Value: protects=a held row is built like a real row with a station line (the taller kind), so it is exactly that tall in any browser and results can only shorten the list (#237, owner 2026-12-03; measured in Chrome: both 67.9px, where a guessed min-height came out 63.4px); fails_when=the real row's markup changes without the held one, or held rows go back to an empty box; why_new=browser check; seam=none; no_claim=heights (jsdom has no layout)
  it("builds held rows like a real row with a station line", () => {
    const shape = (el: Element): string =>
      `${[...el.classList].filter((c) => c !== "signal-held").join(".")}(${[...el.children].map(shape).join(",")})`;
    const one: ScanState = {
      state: "done",
      ...at,
      signals: [{ freqKhz: 9_580, snrDb: 31, band: "31m" }],
      hidden: 0,
      bandsDone: 15,
      bandsTotal: 15,
      partial: false,
    };
    const station: StationLine = { text: "Radio Australia", all: "Radio Australia", station: "Radio Australia" };
    const props = { scanOff: false, listening: true, freqKhz: 9_420, scanDelayMs: 10_000, checking: false };
    const view = render(<SignalList scan={one} {...props} stationAt={() => station} onTune={() => {}} onScanAgain={() => {}} />);
    const real = shape(view.container.querySelector(".signals-list li .preset-tune")!);
    view.rerender(<SignalList scan={null} {...props} stationAt={() => station} onTune={() => {}} onScanAgain={() => {}} />);
    const held = view.container.querySelector(".signal-held .preset-tune")!;
    expect(shape(held)).toBe(real);
    expect(held.tagName).toBe("SPAN"); // never focusable
  });

  // Value: protects=a same-receiver rescan keeps a phone's opened list open (owner, 2026-12-03), a rescan or another receiver's wait keeps Show all's room with an inert hidden stand-in, and the real button returns with results; held rows past PHONE_ROWS hide on phones like real ones (#237); fails_when=the open list folds mid-rescan, the held Show all goes or is missing while a long list's room is held, is announced, a live Show all shows mid-scan, or held rows lose data-beyond; why_new=the held-room test only used 3 rows; seam=none; no_claim=real phone heights (CSS in globals.test)
  it("keeps a long list's Show all room through a rescan", () => {
    const long = (): ScanState => ({
      state: "done",
      ...at,
      signals: Array.from({ length: PHONE_ROWS + 4 }, (_, i) => ({ freqKhz: 5_900 + i * 5, snrDb: 40 - i, band: "49m" })),
      hidden: 0,
      bandsDone: 15,
      bandsTotal: 15,
      partial: false,
    });
    const props = { scanOff: false, listening: true, freqKhz: 9_420, scanDelayMs: 10_000, checking: false };
    const view = render(<SignalList scan={null} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    const heldRows = () => [...view.container.querySelectorAll(".signal-held")];
    // Before any scan, a phone holds only the rows it would show.
    expect(heldRows().filter((r) => !r.hasAttribute("data-beyond"))).toHaveLength(PHONE_ROWS);
    expect(heldRows().filter((r) => r.hasAttribute("data-beyond"))).toHaveLength(MAX_ROWS - PHONE_ROWS);
    view.rerender(<SignalList scan={long()} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: `Show all ${PHONE_ROWS + 4}` }));
    expect(view.container.querySelector(".signals-more[data-held]")).toBeNull();
    // Scan again on the same receiver: the whole list stays open (owner, 2026-12-03).
    view.rerender(<SignalList scan={{ state: "scanning", ...at }} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(view.container.querySelector(".signals-list")!.classList.contains("signals-list-all")).toBe(true);
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
    expect(view.container.querySelector(".signals-more[data-held]")).toBeNull();
    expect(heldRows()).toHaveLength(0);
    // Results: still open (owner, 2026-12-03).
    view.rerender(<SignalList scan={long()} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(view.container.querySelector(".signals-list")!.classList.contains("signals-list-all")).toBe(true);
    // Another receiver's list starts short, with the real button.
    const other = { host: "other.example", port: 8073 };
    view.rerender(<SignalList scan={{ ...long(), ...other }} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(view.container.querySelector(".signals-list")!.classList.contains("signals-list-all")).toBe(false);
    // Scan again without Show all pressed: the old rows stay short; Show all's slot is held but not offered.
    view.rerender(<SignalList scan={{ state: "scanning", ...other }} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
    const slot = view.container.querySelector(".signals-more[data-held]");
    expect(slot!.getAttribute("aria-hidden")).toBe("true");
    // Another receiver: no rows yet, but a list that long holds its Show all slot too.
    view.rerender(<SignalList scan={null} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(heldRows()).toHaveLength(PHONE_ROWS + 4);
    expect(view.container.querySelector(".signals-more[data-held]")).not.toBeNull();
    // Results: the real button again, and no stand-in beside it.
    view.rerender(<SignalList scan={long()} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(screen.getByRole("button", { name: `Show all ${PHONE_ROWS + 4}` })).toBeTruthy();
    expect(view.container.querySelector(".signals-more[data-held]")).toBeNull();
  });

  // Value: protects=the section stays through a receiver switch, a reconnect, a dropped connection or Stop (no scan, not playing) holding the last list's room, so the page's Listens below don't jump up and back (#237, owner 2026-12-03); fails_when=SignalList returns null with no scan and nothing playing; why_new=round-2 review found the section unmounting on every switch; seam=none; no_claim=page wiring (page.test), the hook's scanOff (use-radio.test)
  it("stays up holding its room while another receiver connects", () => {
    const props = { scanOff: false, freqKhz: 9_420, scanDelayMs: 10_000, checking: false };
    const three: ScanState = {
      state: "done",
      ...at,
      signals: [5_900, 5_905, 5_910].map((f, i) => ({ freqKhz: f, snrDb: 40 - i, band: "49m" })),
      hidden: 0,
      bandsDone: 15,
      bandsTotal: 15,
      partial: false,
    };
    const view = render(<SignalList scan={null} listening={false} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    view.rerender(<SignalList scan={three} listening {...props} onTune={() => {}} onScanAgain={() => {}} />);
    // A switch clears the scan and the new receiver is connecting: the room stays.
    view.rerender(<SignalList scan={null} listening={false} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(view.container.querySelector(".signals")).not.toBeNull();
    expect(view.container.querySelectorAll(".signal-held")).toHaveLength(3);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    // A service that says it can't scan has no section.
    view.rerender(<SignalList {...props} scan={null} listening={false} scanOff onTune={() => {}} onScanAgain={() => {}} />);
    expect(view.container.querySelector(".signals")).toBeNull();
  });

  // Value: protects=after a scan that found nothing, the next wait (same receiver or another) holds a full scan's room, so a list that does arrive doesn't push the page's Listens down (#237, owner 2026-12-03); fails_when=held uses the empty list's size (`??` for `||`) or skips the same receiver; why_new=rating found no test waited after an empty scan; seam=none; no_claim=real browser heights
  it("holds a full scan's room while waiting after a scan that found nothing", () => {
    const props = { scanOff: false, listening: true, freqKhz: 9_420, scanDelayMs: 10_000, checking: false };
    const empty: ScanState = { state: "done", ...at, signals: [], hidden: 0, bandsDone: 15, bandsTotal: 15, partial: false };
    const view = render(<SignalList scan={empty} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    // Done and empty: its own size, nothing held.
    expect(view.container.querySelector(".signals-list")).toBeNull();
    // Scan again on the same receiver: a full scan's room.
    view.rerender(<SignalList scan={{ state: "scanning", ...at }} {...props} onTune={() => {}} onScanAgain={() => {}} />);
    expect(view.container.querySelectorAll(".signal-held")).toHaveLength(MAX_ROWS);
    // Another receiver: the same.
    view.rerender(
      <SignalList scan={{ state: "scanning", host: "other.example", port: 8073 }} {...props} onTune={() => {}} onScanAgain={() => {}} />,
    );
    expect(view.container.querySelectorAll(".signal-held")).toHaveLength(MAX_ROWS);
  });

  // Value: protects=a rescan that fails says why in the live region, drops the old rows (no tuning from a list the error replaced) and their room (owner, 2026-12-03: a failure takes its own size), leaves Scan again live to retry, and the retry holds the old list's room without bringing its rows back (#237, owner 2026-12-03); fails_when=the error keeps stale tunable rows, holds blank room under itself, Scan again stays inert, or the retry shows the replaced rows; why_new=the held-room test never failed a scan; seam=none; no_claim=real browser heights
  it("drops the old rows and their room when a rescan fails", () => {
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
    const view = render(<SignalList scan={first} {...props} onTune={() => {}} onScanAgain={onScanAgain} />);
    view.rerender(<SignalList scan={{ state: "scanning", ...at }} {...props} onTune={() => {}} onScanAgain={onScanAgain} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    view.rerender(
      <SignalList
        scan={{ state: "error", ...at, message: "Couldn't scan this receiver: full." }}
        {...props}
        onTune={() => {}}
        onScanAgain={onScanAgain}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("Couldn't scan this receiver: full.");
    // A failure is the scan's outcome, like results: nothing is held under it.
    expect(screen.getByRole("status").hasAttribute("data-waiting")).toBe(false);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /dB above noise/ })).toBeNull();
    expect(view.container.querySelector(".signals-list")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Scan again" }));
    expect(onScanAgain).toHaveBeenCalledTimes(1);
    // The retry: the rows the failure replaced don't come back, but their room is held (owner, 2026-12-03).
    view.rerender(<SignalList scan={{ state: "scanning", ...at }} {...props} onTune={() => {}} onScanAgain={onScanAgain} />);
    expect(screen.queryByRole("button", { name: /dB above noise/ })).toBeNull();
    expect(view.container.querySelectorAll(".signal-held")).toHaveLength(2);
  });

  // Value: protects=while folded the heading says where the scan stands: scanning, how many were found, that the receiver covers no broadcast bands (not a misleading "0 found"), or that the scan failed (not a blank that looks idle); fails_when=a converter receiver reads "0 found" or a failed scan shows nothing; why_new=collapsible sections review (PR #126); seam=none; no_claim=none
  it.each<[ScanState, string]>([
    [{ state: "scanning", ...at }, "scanning…"],
    [{ state: "done", ...at, signals: [], hidden: 0, bandsDone: 15, bandsTotal: 15, partial: false }, "0 found"],
    [{ state: "done", ...at, signals: [], hidden: 0, bandsDone: 0, bandsTotal: 0, partial: false }, "no broadcast bands"],
    [{ state: "error", ...at, message: "Couldn't scan this receiver: full." }, "scan failed"],
  ])("summarises the scan while folded (%#)", (scan, tail) => {
    show(scan, { fold: { folded: true, onToggle: () => {} } });
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(`Strong signals now · ${tail}`);
    expect(document.getElementById("signals-body")!.hidden).toBe(true);
  });
});
