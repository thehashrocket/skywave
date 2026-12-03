// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DecodePanel } from "./DecodePanel";
import { NAVTEX_CHANNELS } from "@/lib/navtex";

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const noop = () => {};
const panelProps = { text: "", tunedKhz: 0, onReverse: noop, onClear: noop, onOff: noop, onTuneNavtex: noop };

describe("DecodePanel", () => {
  // Value: protects=the status line tells searching from locked (with the mark tone), and says when the service can't decode or nothing plays; fails_when=a locked decoder reads as searching, an LSB lock shows a negative pitch, or an older service silently shows nothing; why_new=RTTY decoding (#92); seam=none; no_claim=the hook's state handling (use-radio tests)
  it("says what the decoder is doing", () => {
    const props = panelProps;
    const { rerender } = render(
      <DecodePanel {...props} state={{ mode: "rtty", state: "searching", reverse: false }} canDecode playing />,
    );
    expect(screen.getByRole("status").textContent).toMatch(/Looking for RTTY tones/);
    rerender(<DecodePanel {...props} state={{ mode: "rtty", state: "locked", markHz: 2124.6, reverse: false }} canDecode playing />);
    expect(screen.getByRole("status").textContent).toBe("Decoding. Mark tone at 2125 Hz.");
    // In LSB the tone sits below the dial; it still reads as the pitch heard.
    rerender(<DecodePanel {...props} state={{ mode: "rtty", state: "locked", markHz: -2125, reverse: false }} canDecode playing />);
    expect(screen.getByRole("status").textContent).toBe("Decoding. Mark tone at 2125 Hz.");
    rerender(<DecodePanel {...props} state={{ mode: "rtty", state: "searching", reverse: false }} canDecode={false} playing />);
    expect(screen.getByRole("status").textContent).toMatch(/can't decode RTTY yet/);
    rerender(<DecodePanel {...props} state={{ mode: "rtty", state: "searching", reverse: false }} canDecode playing={false} />);
    expect(screen.getByRole("status").textContent).toMatch(/once a receiver plays/);
    rerender(
      <DecodePanel {...props} state={{ mode: "rtty", state: "error", reverse: false, message: "It broke." }} canDecode playing />,
    );
    expect(screen.getByRole("status").textContent).toBe("It broke.");
    expect(screen.queryByRole("button", { name: "Reverse" })).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  // Value: protects=NAVTEX's panel is titled and worded for NAVTEX (its baud, and that this service can't decode it) rather than RTTY's; fails_when=a NAVTEX panel says RTTY, or the can't-decode line names the wrong mode; why_new=second decode mode (#216); seam=none; no_claim=which modes a service runs (use-radio tests)
  it("words its lines for NAVTEX", () => {
    const state = { mode: "navtex", state: "searching", reverse: false } as const;
    const { rerender } = render(<DecodePanel {...panelProps} state={state} canDecode playing />);
    expect(screen.getByRole("region", { name: "Decoded NAVTEX" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Looking for NAVTEX tones (100 baud, 170 Hz shift)…");
    rerender(<DecodePanel {...panelProps} state={state} canDecode={false} playing />);
    expect(screen.getByRole("status").textContent).toBe("This radio service can't decode NAVTEX yet.");
    rerender(<DecodePanel {...panelProps} state={state} canDecode playing={false} />);
    expect(screen.getByRole("status").textContent).toBe("Decodes NAVTEX (100 baud, 170 Hz shift) once a receiver plays.");
    // Never promises a station is on the air.
    expect(screen.getByText(/send every 4 hours in fixed slots; you may hear nothing for a while/)).toBeTruthy();
  });

  // Value: protects=the text shows and the Reverse, Clear and Turn off buttons call back, Reverse showing its state; fails_when=a button is wired to the wrong callback or Reverse loses aria-pressed; why_new=RTTY decoding (#92); seam=none; no_claim=auto-scroll (jsdom has no layout)
  it("shows the text and wires its buttons", () => {
    const onReverse = vi.fn();
    const onClear = vi.fn();
    const onOff = vi.fn();
    render(
      <DecodePanel
        {...panelProps}
        state={{ mode: "rtty", state: "locked", markHz: 1585, reverse: true }}
        text={"CQ CQ DE W1AW\nRYRY"}
        canDecode
        playing
        onReverse={onReverse}
        onClear={onClear}
        onOff={onOff}
      />,
    );
    expect(screen.getByLabelText("Decoded text").textContent).toBe("CQ CQ DE W1AW\nRYRY");
    // RTTY's panel has no NAVTEX frequencies.
    expect(screen.queryByRole("group", { name: "Tune a NAVTEX frequency" })).toBeNull();
    const reverse = screen.getByRole("button", { name: "Reverse" });
    expect(reverse.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(reverse);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect([onReverse, onClear, onOff].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
  });

  // Value: protects=a switch of decoder, or a new channel's emptied panel, follows the new text even if the last text was scrolled up; fails_when=the follow flag survives a mode switch or an emptied panel and the new text stays off-screen until the listener scrolls down by hand; why_new=#216 review (two decoders share the panel); seam=scroll sizes stubbed (jsdom has no layout); no_claim=real scrolling
  it("follows the new decoder's text after a switch", () => {
    const props = { ...panelProps, canDecode: true, playing: true };
    const { rerender } = render(<DecodePanel {...props} state={{ mode: "rtty", state: "locked", reverse: false }} text="RYRY" />);
    const log = screen.getByLabelText("Decoded text");
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 500 });
    Object.defineProperty(log, "clientHeight", { configurable: true, value: 100 });
    log.scrollTop = 0;
    fireEvent.scroll(log); // scrolled up to read
    rerender(<DecodePanel {...props} state={{ mode: "rtty", state: "locked", reverse: false }} text="RYRY MORE" />);
    expect(log.scrollTop).toBe(0); // RTTY's text stays where the listener is reading
    rerender(<DecodePanel {...props} state={{ mode: "navtex", state: "searching", reverse: false }} text="" />);
    rerender(<DecodePanel {...props} state={{ mode: "navtex", state: "locked", reverse: false }} text="ZCZC KE01" />);
    expect(screen.getByLabelText("Decoded text")).toBe(log);
    expect(log.scrollTop).toBe(500);
    // Scrolled up again, then another NAVTEX channel empties the panel (#216).
    log.scrollTop = 0;
    fireEvent.scroll(log);
    const locked = { mode: "navtex", state: "locked", reverse: false } as const;
    rerender(<DecodePanel {...props} state={locked} text="ZCZC KE01 MORE" />);
    expect(log.scrollTop).toBe(0);
    rerender(<DecodePanel {...props} state={locked} text="" />);
    rerender(<DecodePanel {...props} state={locked} text="ZCZC LA02" />);
    expect(log.scrollTop).toBe(500);
  });

  // Value: protects=each NAVTEX frequency button hands its channel back and shows which one the dial is on; fails_when=a button tunes another channel, or the tuned one isn't marked; why_new=new presets (#216); seam=none; no_claim=what the page does with the channel (page tests)
  it("offers the three NAVTEX frequencies", () => {
    const onTuneNavtex = vi.fn();
    render(
      <DecodePanel
        {...panelProps}
        state={{ mode: "navtex", state: "searching", reverse: false }}
        canDecode
        playing
        tunedKhz={488.3}
        onTuneNavtex={onTuneNavtex}
      />,
    );
    const group = screen.getByRole("group", { name: "Tune a NAVTEX frequency" });
    const buttons = within(group).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["518 kHz", "490 kHz", "4209.5 kHz"]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
    fireEvent.click(buttons[2]!);
    expect(onTuneNavtex).toHaveBeenCalledWith(NAVTEX_CHANNELS[2]);
  });

  // Value: protects=a NAVTEX message shows a readable header line above its text, and an uncorrectable character or lost stretch is marked as a gap; fails_when=the header line is missing or wrong, the raw text is changed, or the placeholder reads as a character sent; why_new=no header parsing before (#216); seam=none; no_claim=which station a letter names (navtex-stations tests, #217)
  it("spells out NAVTEX headers and marks gaps", () => {
    const text = "HER OUT\nZCZC KE01\nGALE W*RNING […] END\nNNNN\n";
    render(<DecodePanel {...panelProps} state={{ mode: "navtex", state: "locked", reverse: false }} text={text} canDecode playing />);
    const log = screen.getByLabelText("Decoded text");
    const header = log.querySelector(".navtex-header")!;
    expect(header.textContent).toBe("Station K · Weather forecast · No. 01");
    expect(log.querySelector(".navtex-raw")!.textContent).toBe("ZCZC KE01");
    expect([...log.querySelectorAll(".decode-gap")].map((e) => e.textContent)).toEqual(["*", "[…]"]);
    // Everything decoded is still there, the header line added.
    expect(log.textContent).toBe("HER OUT\nStation K · Weather forecast · No. 01ZCZC KE01\nGALE W*RNING […] END\nNNNN\n");
  });

  // Value: protects=#217 each header names the station its letter is on the frequency that message came in on, nearest the receiver that heard it, or the candidates with no position, and one that came in off NAVTEX reads as before; fails_when=a repeated letter names a station across the world, a message is named for another message's frequency (review D4) or another receiver's position (review D7), the note shows for one off the three frequencies, the raw line changes, or a message the type filter hides stops consuming its origin so later messages take the wrong one (ship coverage audit); why_new=station lookup (#217); seam=per-message origin (headerOrigins prop), real station table; no_claim=that the station is actually transmitting
  it("names the station a NAVTEX letter is", () => {
    const text = "ZCZC KE01\nFAIR\nNNNN\nZCZC KE02\nRAIN\nNNNN\nZCZC KE03\nSNOW\nNNNN\n";
    const props = { ...panelProps, state: { mode: "navtex", state: "locked", reverse: false } as const, text, canDecode: true, playing: true };
    const headers = () => [...screen.getByLabelText("Decoded text").querySelectorAll(".navtex-header")].map((e) => e.textContent);
    const london = { lat: 51.5, lon: -0.1 };
    const kodiak = { lat: 57.8, lon: -152.5 };
    // 518 near London; 490 after the dial moved; 518 again from a receiver in Alaska.
    // The dial now is beside the point.
    const origins = [
      { khz: 518, place: london },
      { khz: 490, place: london },
      { khz: 518, place: kodiak },
    ];
    const { rerender } = render(<DecodePanel {...props} tunedKhz={7000} headerOrigins={origins} />);
    expect(headers()).toEqual([
      "Station K (Niton, UK) · Weather forecast · No. 01",
      "Station K (Ain Taya Radio, Algeria) · Weather forecast · No. 02",
      "Station K (Kushiro, Japan) · Weather forecast · No. 03",
    ]);
    rerender(<DecodePanel {...props} tunedKhz={516.3} headerOrigins={[{ khz: 518 }]} />);
    // No position: the candidates, three named and the rest counted, none picked.
    expect(headers()[0]).toMatch(/^Station K \([^;]+; [^;]+; [^;]+ \+\d+ more\) · Weather forecast · No. 01$/);
    // Off the three frequencies, or with no origin at all: no name.
    rerender(<DecodePanel {...props} tunedKhz={516.3} headerOrigins={[{ khz: null, place: london }]} />);
    expect(headers()[0]).toBe("Station K · Weather forecast · No. 01");
    expect(headers()[1]).toBe("Station K · Weather forecast · No. 02");
    expect(screen.getByLabelText("Decoded text").querySelector(".navtex-raw")!.textContent).toBe("ZCZC KE01");
    // A message the type filter hides still owns its origin: the one after it keeps its own.
    const mixed = "ZCZC KA01\nWRECK\nNNNN\nZCZC KE02\nFAIR\nNNNN\nZCZC KA03\nBUOY\nNNNN\n";
    rerender(<DecodePanel {...props} text={mixed} tunedKhz={7000} headerOrigins={origins} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Weather forecasts" }));
    expect(headers()).toEqual([
      "Station K (Niton, UK) · Navigational warning · No. 01",
      "Station K (Kushiro, Japan) · Navigational warning · No. 03",
    ]);
  });

  // Value: protects=the type filter hides only messages of an unticked type, says how many, keeps text it can't place, and is remembered; fails_when=an unread type (*) or text picked up mid-message is hidden, the count is wrong, or the choice is lost on the next visit; why_new=owner #216: filter by message type; seam=localStorage; no_claim=which B2 letters the IMO assigns (navtex.test.ts)
  it("filters NAVTEX messages by type", () => {
    const text = "TAIL\nZCZC KA12\nWRECK\nNNNN\nZCZC KE01\nFAIR\nNNNN\nZCZC K*02\nGARBLED\nNNNN\n";
    const props = { ...panelProps, state: { mode: "navtex", state: "locked", reverse: false } as const, text, canDecode: true, playing: true };
    const { unmount } = render(<DecodePanel {...props} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Weather forecasts" }));
    const log = screen.getByLabelText("Decoded text");
    expect(log.textContent).not.toMatch(/FAIR/);
    expect(log.textContent).toMatch(/TAIL/);
    expect(log.textContent).toMatch(/WRECK/);
    expect(log.textContent).toMatch(/GARBLED/); // its type wasn't read
    expect(screen.getByText("1 message hidden by the filter.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Navigational warnings" }));
    expect(screen.getByText("2 messages hidden by the filter.")).toBeTruthy();
    unmount();
    render(<DecodePanel {...props} />);
    expect((screen.getByRole("checkbox", { name: "Weather forecasts" }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("checkbox", { name: "Search and rescue" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Weather forecasts" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Navigational warnings" }));
    expect(screen.queryByText(/hidden by the filter/)).toBeNull();
    expect(localStorage.getItem("skywave.navtexHidden")).toBeNull();
  });
});
