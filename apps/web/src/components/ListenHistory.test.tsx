// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Receiver } from "@/lib/kiwi-list";
import type { HistoryEntry } from "@/lib/listen-history";

const NOW = Date.UTC(2026, 11, 12, 8, 30);
vi.mock("@/lib/server-clock", () => ({ serverNow: () => NOW, onServerOffset: () => () => {} }));

const { ListenHistory, HISTORY_SHOWN } = await import("./ListenHistory");

const entry = (i: number, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id: `l${i}`,
  at: NOW - (i + 1) * 60_000,
  host: "kiwi.example.org",
  port: 8073,
  name: "Tremolat KiwiSDR",
  location: "Tremolat, France",
  freqKhz: 9_535,
  mode: "am",
  station: { name: "Radio Japan" },
  country: { code: "J", name: "Japan" },
  seconds: 240,
  ...over,
});
const listed = { host: "kiwi.example.org", port: 8073, name: "Tremolat KiwiSDR" } as Receiver;

afterEach(cleanup);

function show(entries: HistoryEntry[], over: Partial<Parameters<typeof ListenHistory>[0]> = {}) {
  const props = {
    entries,
    kept: true,
    receivers: [listed],
    freqKhz: 7_000,
    mode: "am" as const,
    onSelect: vi.fn(),
    onReceiver: vi.fn(),
    onClear: vi.fn(),
    ...over,
  };
  render(<ListenHistory {...props} />);
  return props;
}

describe("ListenHistory", () => {
  // Value: protects=a row reads frequency, mode, listed or picked station, receiver, place, when and how long, and tunes or picks its receiver; fails_when=a row loses a field, says heard, or its buttons do the wrong thing; why_new=new list (#258); seam=ListenHistory render; no_claim=page wiring of changeFreq and chooseReceiver
  it("shows each listen and tunes it or picks its receiver", () => {
    const p = show([
      entry(0, { station: { name: "BBC", held: true }, country: { code: "G", name: "United Kingdom" }, siteCountry: "Cyprus" }),
      entry(1, { host: "gone.example", name: "Gone Kiwi", station: null, country: null }),
    ]);
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]!.textContent).toContain("9,535");
    expect(rows[0]!.textContent).toContain("You picked: BBC (United Kingdom) · from Cyprus");
    expect(rows[0]!.textContent).toContain("Sat 0829 UTC · 4 min");
    expect(rows[0]!.textContent).toContain("Tremolat, France");
    expect(rows[1]!.textContent).toContain("Nothing scheduled");
    for (const name of document.querySelectorAll(".preset-name")) expect(name.textContent).not.toMatch(/heard|on the air/i);

    fireEvent.click(within(rows[0]!).getAllByRole("button")[0]!);
    expect(p.onSelect).toHaveBeenCalledWith({ freqKhz: 9_535, mode: "am" });
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Listen on Tremolat KiwiSDR" }));
    expect(p.onReceiver).toHaveBeenCalledWith(listed);
    // A receiver no longer on the list is named, not offered.
    expect(within(rows[1]!).queryByRole("button", { name: /Listen on/ })).toBeNull();
    expect(rows[1]!.textContent).toContain("Gone Kiwi");
  });

  // Value: protects=the list shows 25 until Show all, and Clear asks once before emptying; fails_when=all 500 render at once, or one click clears; why_new=new list; seam=ListenHistory render; no_claim=other tabs (the hook's storage test)
  it("pages at 25 and asks once before clearing", () => {
    const entries = Array.from({ length: 30 }, (_, i) => entry(i));
    const p = show(entries);
    expect(screen.getAllByRole("listitem")).toHaveLength(HISTORY_SHOWN);
    fireEvent.click(screen.getByRole("button", { name: "Show all 30" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(30);
    // Value: protects=Show all hands keyboard focus to the first row it revealed; fails_when=the pressed button unmounts and focus falls to the page top; why_new=whole-repo review 2026-12-22; seam=jsdom focus; no_claim=screen readers' announcement
    expect(document.activeElement).toBe(within(screen.getAllByRole("listitem")[HISTORY_SHOWN]!).getAllByRole("button")[0]);

    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    expect(p.onClear).not.toHaveBeenCalled();
    expect(screen.getByText("Clear 30 listens?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(p.onClear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(p.onClear).toHaveBeenCalledTimes(1);
  });

  // Value: protects=an empty or unkept history says so plainly; fails_when=blocked storage shows nothing or a blank tab; why_new=new list; seam=ListenHistory render; no_claim=none
  it("says when history can't be kept, and what an empty one will hold", () => {
    show([], { kept: false });
    expect(screen.getByRole("status").textContent).toMatch(/won’t keep a listening history/);
    expect(document.body.textContent).toMatch(/Listen to something for 30 seconds/);
  });
});
