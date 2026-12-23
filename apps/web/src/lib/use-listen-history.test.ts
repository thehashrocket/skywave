// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const track = vi.fn();
vi.mock("@vercel/analytics", () => ({ track }));
vi.mock("./server-clock", () => ({ serverNow: () => Date.now() }));

import { HISTORY_KEY, HISTORY_MIN_MS, readHistory, type ListenDetails } from "./listen-history";
import { useListenHistory, type ListenAt } from "./use-listen-history";
import type { RadioStatus } from "./use-radio";

const NOW = Date.UTC(2026, 11, 12, 8, 0);
const playing = (over: Partial<RadioStatus> = {}): RadioStatus => ({
  state: "listening",
  host: "kiwi.example.org",
  port: 8073,
  freqKhz: 9_535,
  mode: "am",
  ...over,
});
const details = vi.fn(
  (l: ListenAt): ListenDetails => ({
    name: `Receiver ${l.host}`,
    location: "Tremolat, France",
    station: { name: "Radio Japan" },
    country: { code: "J", name: "Japan" },
  }),
);

type Props = { status: RadioStatus; heard: boolean };
const mount = (initial: Props) =>
  renderHook(({ status, heard }: Props) => useListenHistory(status, heard, details), { initialProps: initial });

const fetchSpy = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  details.mockClear();
  track.mockClear();
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useListenHistory", () => {
  // Value: protects=a listen is logged once after HISTORY_MIN_MS of audio on one receiver and frequency; fails_when=a dial sweep or a Pick best hunt writes entries, or one listen logs twice; why_new=new log (#258); seam=useListenHistory with a fake clock and status sequence; no_claim=what the station really was
  it("logs one listen after 30 s, stamped with its start and the page's details", () => {
    const { result, rerender } = mount({ status: playing(), heard: true });
    act(() => vi.advanceTimersByTime(HISTORY_MIN_MS - 1));
    expect(result.current.entries).toEqual([]);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.entries).toHaveLength(1);
    expect(result.current.entries[0]).toMatchObject({
      at: NOW,
      host: "kiwi.example.org",
      port: 8073,
      freqKhz: 9_535,
      mode: "am",
      name: "Receiver kiwi.example.org",
      station: { name: "Radio Japan" },
      seconds: 30,
    });
    expect(details).toHaveBeenCalledWith({ host: "kiwi.example.org", port: 8073, freqKhz: 9_535, atMs: NOW });
    expect(readHistory()).toEqual(result.current.entries);
    // A new status object, or a mode change, on the same receiver and frequency is the same listen.
    rerender({ status: playing({ mode: "usb" }), heard: true });
    act(() => vi.advanceTimersByTime(5 * HISTORY_MIN_MS));
    expect(result.current.entries).toHaveLength(1);
    // Its length is updated each minute as it plays (at 90 s and 150 s here) and when it ends.
    expect(result.current.entries[0]!.seconds).toBe(150);
    act(() => vi.advanceTimersByTime(20_000));
    rerender({ status: playing({ state: "idle" }), heard: true });
    expect(result.current.entries[0]!.seconds).toBe(200);
    expect(readHistory()![0]!.seconds).toBe(200);
  });

  // Value: protects=a dial sweep, a Pick best hunt or silence logs nothing, and only the receiver that played 30 s is logged; fails_when=a frequency or receiver held under HISTORY_MIN_MS, or a connection with no audio, writes an entry; why_new=new log; seam=useListenHistory with a fake clock; no_claim=none
  it("logs nothing for a sweep or a silent connection, and only the receiver a hunt settles on", () => {
    const { result, rerender } = mount({ status: playing(), heard: false });
    act(() => vi.advanceTimersByTime(2 * HISTORY_MIN_MS));
    for (let i = 0; i < 10; i++) {
      rerender({ status: playing({ freqKhz: 9_500 + 5 * i }), heard: true });
      act(() => vi.advanceTimersByTime(HISTORY_MIN_MS / 2));
    }
    expect(result.current.entries).toEqual([]);
    for (const host of ["a.example", "b.example", "c.example"]) {
      rerender({ status: playing({ state: "connecting", host }), heard: false });
      act(() => vi.advanceTimersByTime(3_000));
    }
    rerender({ status: playing({ host: "c.example" }), heard: true });
    act(() => vi.advanceTimersByTime(HISTORY_MIN_MS));
    expect(result.current.entries.map((e) => e.host)).toEqual(["c.example"]);
    // Retuning on the same receiver starts a new listen once the new frequency passes the bar.
    rerender({ status: playing({ host: "c.example", freqKhz: 6_000 }), heard: true });
    act(() => vi.advanceTimersByTime(HISTORY_MIN_MS));
    expect(result.current.entries.map((e) => e.freqKhz)).toEqual([6_000, 9_535]);
  });

  // Value: protects=history code never sends anything; fails_when=fetch, tRPC or track is called from the history path; why_new=privacy promise in README; seam=the hook with fetch and @vercel/analytics mocked; no_claim=GTM container contents
  it("never calls fetch or analytics", () => {
    const { rerender, result } = mount({ status: playing(), heard: true });
    act(() => vi.advanceTimersByTime(3 * HISTORY_MIN_MS));
    rerender({ status: playing({ state: "idle" }), heard: true });
    act(() => result.current.clear());
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });

  // Value: protects=two tabs stay in step and Clear empties every tab; fails_when=another tab's listen or clear needs a reload to show, or an older tab writes its stale list over it; why_new=new key; seam=a storage event fired by hand (jsdom doesn't fire it across tabs); no_claim=real cross-tab timing
  it("follows other tabs' listens and clears", () => {
    const { result } = mount({ status: playing({ state: "idle" }), heard: false });
    const other = {
      id: "other",
      at: NOW - 60_000,
      host: "far.example",
      port: 8073,
      freqKhz: 7_200,
      mode: "am",
      station: null,
      country: null,
      seconds: 40,
    };
    localStorage.setItem(HISTORY_KEY, JSON.stringify([other]));
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: HISTORY_KEY })));
    expect(result.current.entries.map((e) => e.id)).toEqual(["other"]);
    localStorage.removeItem(HISTORY_KEY);
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: HISTORY_KEY })));
    expect(result.current.entries).toEqual([]);
  });

  // Value: protects=where storage reads but won't write (full), this visit's listens stay in the list and a listen's length keeps counting; fails_when=each change starts again from the older stored list, so a new listen replaces the last one and seconds stay at 30; why_new=whole-repo review 2026-12-22: only fully blocked storage was covered; seam=Storage.prototype.setItem stubbed to throw; no_claim=which browsers fill up, or other tabs' changes after the failed write (ignored until a write succeeds)
  it("keeps this visit's listens when storage reads but won't write", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    const { result, rerender } = mount({ status: playing(), heard: true });
    act(() => vi.advanceTimersByTime(HISTORY_MIN_MS));
    expect(result.current.kept).toBe(false);
    expect(result.current.entries).toHaveLength(1);
    act(() => vi.advanceTimersByTime(150_000));
    expect(result.current.entries[0]!.seconds).toBe(150); // the minute updates at 90 s and 150 s
    rerender({ status: playing({ freqKhz: 6_000 }), heard: true });
    act(() => vi.advanceTimersByTime(HISTORY_MIN_MS));
    expect(result.current.entries.map((e) => e.freqKhz)).toEqual([6_000, 9_535]);
  });

  // Value: protects=the page works where storage is blocked and says history isn't kept; fails_when=blocked storage throws from the hook or the list stays empty this visit; why_new=new key; seam=Storage.prototype stubbed to throw; no_claim=which browsers block
  it("keeps this visit's listens in memory where storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    const { result } = mount({ status: playing(), heard: true });
    expect(result.current.kept).toBe(false);
    act(() => vi.advanceTimersByTime(HISTORY_MIN_MS));
    expect(result.current.entries).toHaveLength(1);
  });
});
