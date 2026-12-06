// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mutate = vi.fn();
vi.mock("@tanstack/react-query", () => ({ useMutation: () => ({ mutate }) }));
vi.mock("./trpc", () => ({ useTRPC: () => ({ listens: { count: { mutationOptions: () => ({}) } } }) }));
vi.mock("./listener-id", () => ({ listenerId: () => "listener-1" }));
vi.mock("./server-clock", () => ({ serverNow: () => Date.now() }));

import { LISTEN_MIN_MS } from "./listen-count";
import { useListenCount } from "./use-listen-count";
import type { RadioStatus } from "./use-radio";

const NOW = Date.UTC(2026, 11, 6, 12, 0);
const playing = (over: Partial<RadioStatus> = {}): RadioStatus => ({
  state: "listening",
  host: "kiwi.example.org",
  port: 8073,
  freqKhz: 9_580,
  mode: "am",
  ...over,
});

type Props = { status: RadioStatus; heard: boolean; station: string | null };
const mount = (initial: Props) =>
  renderHook(({ status, heard, station }: Props) => useListenCount(status, heard, station), { initialProps: initial });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mutate.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("useListenCount", () => {
  // Value: protects=a listen is counted once after LISTEN_MIN_MS of audio on one receiver and frequency, with its start time and no receiver; fails_when=it counts early, twice, or sends the host or port; why_new=new call from the page (#261); seam=useListenCount with a fake clock and status sequence; no_claim=what the station really was
  it("sends one count after 30 s of audio, without the receiver", () => {
    const { rerender } = mount({ status: playing(), heard: true, station: "eibi:KBS World Radio@KOR-k" });
    vi.advanceTimersByTime(LISTEN_MIN_MS - 1);
    expect(mutate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(mutate).toHaveBeenCalledTimes(1);
    const sent = mutate.mock.calls[0]![0];
    expect(sent).toEqual({ listenerId: "listener-1", freqKhz: 9_580, mode: "am", slotMs: NOW, station: "eibi:KBS World Radio@KOR-k" });
    expect(JSON.stringify(sent)).not.toMatch(/kiwi\.example|8073/);
    // A new status object for the same listen (a level update) doesn't count again.
    rerender({ status: playing(), heard: true, station: "eibi:KBS World Radio@KOR-k" });
    vi.advanceTimersByTime(5 * LISTEN_MIN_MS);
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  // Value: protects=a dial sweep, a Pick best hunt or silence counts nothing; fails_when=a frequency or receiver held under LISTEN_MIN_MS, or a connection with no audio, sends a count; why_new=new call; seam=useListenCount with a fake clock; no_claim=none
  it("counts nothing for a sweep, a receiver hunt or a silent connection", () => {
    const { rerender } = mount({ status: playing(), heard: false, station: null });
    vi.advanceTimersByTime(2 * LISTEN_MIN_MS);
    for (const freqKhz of [9_590, 9_600, 9_610]) {
      rerender({ status: playing({ freqKhz }), heard: true, station: null });
      vi.advanceTimersByTime(LISTEN_MIN_MS / 2);
    }
    for (const host of ["a.example", "b.example"]) {
      rerender({ status: playing({ host }), heard: true, station: null });
      vi.advanceTimersByTime(LISTEN_MIN_MS / 2);
    }
    rerender({ status: playing({ state: "idle" }), heard: true, station: null });
    vi.advanceTimersByTime(2 * LISTEN_MIN_MS);
    expect(mutate).not.toHaveBeenCalled();
  });

  // Value: protects=a database failure never reaches the listener; fails_when=the hook surfaces an error or retries; why_new=new call from the page; seam=useListenCount with listens.count rejecting; no_claim=none
  it("swallows a failed count and never retries", () => {
    mutate.mockImplementation((_input: unknown, opts: { onError: (e: Error) => void }) => opts.onError(new Error("db down")));
    mount({ status: playing(), heard: true, station: null });
    expect(() => vi.advanceTimersByTime(LISTEN_MIN_MS)).not.toThrow();
    vi.advanceTimersByTime(10 * LISTEN_MIN_MS);
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0]![0]).not.toHaveProperty("station");
  });
});
