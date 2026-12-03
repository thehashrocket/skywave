// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Receiver } from "./kiwi-list";
import { REST_MS, useBetterReceiver } from "./use-better-receiver";

function rx(host: string, over: Partial<Receiver> = {}): Receiver {
  return {
    id: host,
    name: host.toUpperCase(),
    location: "",
    antenna: "",
    host,
    port: 8073,
    users: 0,
    usersMax: 8,
    snr: 20,
    minKhz: 0,
    maxKhz: 30_000,
    ...over,
  };
}

// "here" tunes up to 10 MHz, so anything above gets an offer of "other".
const receivers = [rx("here", { maxKhz: 10_000 }), rx("other"), rx("third", { snr: 5 })];
const here = { host: "here", port: 8073 };

type Props = { enabled: boolean; freqKhz: number; playing: { host: string; port: number } | null };

function setup(initial: Partial<Props> = {}) {
  return renderHook((p: Props) => useBetterReceiver({ ...p, receivers, isRefused: () => false }), {
    initialProps: { enabled: true, freqKhz: 9_000, playing: here, ...initial },
  });
}

describe("useBetterReceiver", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  // Value: protects=no offer appears while the dial keeps moving (a drag sends a change every few ms), only once it rests, and a move hides one at once so a button never shifts under the pointer; fails_when=the rest timer isn't reset on each move or the offer isn't cleared on a move; why_new=switch prompt; seam=fake timers; no_claim=real pointer timing
  it("waits for the dial to rest, and hides the offer when it moves", () => {
    const hook = setup();
    for (let f = 11_000; f < 11_010; f++) {
      hook.rerender({ enabled: true, freqKhz: f, playing: here });
      act(() => vi.advanceTimersByTime(REST_MS - 1));
    }
    expect(hook.result.current.offer).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(hook.result.current.offer?.target.host).toBe("other");
    hook.rerender({ enabled: true, freqKhz: 12_000, playing: here });
    expect(hook.result.current.offer).toBeNull();
  });

  // Value: protects=Not now keeps that receiver from being offered again from this one, even after leaving and coming back (a failed switch returns here), while another target can still be offered; fails_when=dismissals are forgotten on a receiver change or keyed by target alone; why_new=switch prompt; seam=fake timers; no_claim=none beyond protects
  it("doesn't offer a dismissed receiver again from the same one", () => {
    const hook = setup({ freqKhz: 11_000 });
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer?.target.host).toBe("other");
    act(() => hook.result.current.dismiss());
    expect(hook.result.current.offer).toBeNull();
    // Away (a switch connecting) and back.
    hook.rerender({ enabled: false, freqKhz: 11_000, playing: null });
    hook.rerender({ enabled: true, freqKhz: 11_500, playing: here });
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer?.target.host).toBe("third");
  });

  // Value: protects=nothing is offered while a tune is under way or Pick best is still at work (the page's enabled), nor with nothing playing; fails_when=the hook ignores enabled or playing; why_new=switch prompt; seam=fake timers; no_claim=the page's choice of enabled (page tests)
  it("offers nothing while disabled or with nothing playing", () => {
    const hook = setup({ enabled: false, freqKhz: 11_000 });
    act(() => vi.advanceTimersByTime(REST_MS * 2));
    expect(hook.result.current.offer).toBeNull();
    hook.rerender({ enabled: true, freqKhz: 11_000, playing: null });
    act(() => vi.advanceTimersByTime(REST_MS * 2));
    expect(hook.result.current.offer).toBeNull();
  });

  // Value: protects=picking a broadcast (notePick) offers a much stronger receiver with no 1 MHz move, also when the dial was already there, and only while the dial stays on it; fails_when=notePick doesn't drop the jump rule, doesn't re-check an unchanged frequency, or keeps dropping it after the dial moves on; why_new=stronger receiver offer missing after a Find a station pick; seam=fake timers; no_claim=the page's wiring to Find a station (page tests)
  it("offers a stronger receiver for a picked broadcast without a big move", () => {
    const list = [rx("here", { snr: 5 }), rx("strong", { snr: 30 })];
    const hook = renderHook((p: Props) => useBetterReceiver({ ...p, receivers: list, isRefused: () => false }), {
      initialProps: { enabled: true, freqKhz: 9_000, playing: here },
    });
    // A plain 100 kHz move: no offer.
    hook.rerender({ enabled: true, freqKhz: 9_100, playing: here });
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer).toBeNull();
    // A broadcast picked on the frequency already tuned.
    act(() => hook.result.current.notePick(9_100));
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer?.reason).toBe("stronger");
    // One picked elsewhere, nearby.
    act(() => hook.result.current.notePick(9_200));
    hook.rerender({ enabled: true, freqKhz: 9_200, playing: here });
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer?.target.host).toBe("strong");
    // Turning the dial off it brings the 1 MHz rule back.
    hook.rerender({ enabled: true, freqKhz: 9_250, playing: here });
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer).toBeNull();
  });

  // Value: protects=Not now on an offer for a picked broadcast ends the pick's no-move rule, so the next check there (here after a tune) offers no other stronger receiver until a 1 MHz move; fails_when=dismiss leaves `picked` set and the next rest offers the runner-up at once; why_new=ship coverage audit: dismiss clearing the pick was untested; seam=fake timers; no_claim=the page's Not now button (page tests)
  it("stops waiving the move for a picked broadcast after Not now", () => {
    const list = [rx("here", { snr: 5 }), rx("strong", { snr: 30 }), rx("runner", { snr: 29 })];
    const hook = renderHook((p: Props) => useBetterReceiver({ ...p, receivers: list, isRefused: () => false }), {
      initialProps: { enabled: true, freqKhz: 9_100, playing: here },
    });
    act(() => hook.result.current.notePick(9_100));
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer?.target.host).toBe("strong");
    act(() => hook.result.current.dismiss());
    // A tune (or Pick best watching) turns the offer off and on again, on the same frequency.
    hook.rerender({ enabled: false, freqKhz: 9_100, playing: here });
    hook.rerender({ enabled: true, freqKhz: 9_100, playing: here });
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer).toBeNull();
  });

  // Value: protects=with a signal station on the dial, a receiver badly placed for its transmitter gets a path offer without any move, judged at the time `now` gives, and the station arriving re-checks; fails_when=the hook drops `station`, ignores `now`, or doesn't re-run when the station changes; why_new=owner asked for transmitter-path offers; seam=fake timers; no_claim=which station the page names (page's offerStation)
  it("offers a better-placed receiver for a signal station on the dial", () => {
    const list = [rx("sydney", { snr: 40, lat: -33.9, lon: 151.2 }), rx("london", { snr: 5, lat: 51.5, lon: -0.12 })];
    const tx = { lat: 55.38, lon: 36.73, label: "Naro-Fominsk", confidence: "known" as const };
    // Noon over Japan at the equinox (2026-03-20 03:00 UTC): the path to London is dark.
    const now = () => Date.UTC(2026, 2, 20, 3);
    type P = Props & { station: { slug: string; name: string; tx: typeof tx } | null };
    const sydney = { host: "sydney", port: 8073 };
    const hook = renderHook(
      (p: P) => useBetterReceiver({ ...p, receivers: list, isRefused: () => false, now }),
      { initialProps: { enabled: true, freqKhz: 4_625, playing: sydney, station: null } as P },
    );
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer).toBeNull();
    hook.rerender({ enabled: true, freqKhz: 4_625, playing: sydney, station: { slug: "uvb-76", name: "The Buzzer", tx } });
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer?.reason).toBe("path");
    expect(hook.result.current.offer?.target.host).toBe("london");
  });

  // Value: protects=Not now on a path offer quiets that station on that receiver: a nudge on the same station offers no runner-up, and only after the station leaves the dial and comes back is the next one offered; fails_when=dismiss doesn't record the station, the quiet ignores the receiver or station, or never lifts; why_new=owner chose (2026-12-03) that Not now quiets a path offer's station (review finding: each rest offered the runner-up); seam=fake timers; no_claim=the page's Not now button (page tests)
  it("quiets a station's path offers after Not now, until the station changes", () => {
    const list = [
      rx("sydney", { snr: 40, lat: -33.9, lon: 151.2 }),
      rx("london", { snr: 5, lat: 51.5, lon: -0.12 }),
      rx("kyiv", { snr: 4, lat: 50.45, lon: 30.52 }),
    ];
    const tx = { lat: 55.38, lon: 36.73, label: "Naro-Fominsk", confidence: "known" as const };
    const now = () => Date.UTC(2026, 2, 20, 3);
    const buzzer = { slug: "uvb-76", name: "The Buzzer", tx };
    type P = Props & { station: typeof buzzer | null };
    const sydney = { host: "sydney", port: 8073 };
    const hook = renderHook(
      (p: P) => useBetterReceiver({ ...p, receivers: list, isRefused: () => false, now }),
      { initialProps: { enabled: true, freqKhz: 4_625, playing: sydney, station: buzzer } as P },
    );
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer?.target.host).toBe("london");
    act(() => hook.result.current.dismiss());
    // A nudge on the same station: Kyiv is as well placed, but the station is quiet.
    hook.rerender({ enabled: true, freqKhz: 4_625.5, playing: sydney, station: buzzer });
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer).toBeNull();
    // The station leaves the dial and comes back: the next well-placed receiver is offered.
    hook.rerender({ enabled: true, freqKhz: 4_625.5, playing: sydney, station: null });
    hook.rerender({ enabled: true, freqKhz: 4_625, playing: sydney, station: buzzer });
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer?.target.host).toBe("kyiv");
  });

  // Value: protects=a broadcast's rules (skipZone false) reach the offer: a nearby receiver on a sunlit 15 MHz path isn't told to leave; without them it is; fails_when=the hook drops station.rules from suggestBetter's path, restoring the skip zone for broadcasts; why_new=owner chose (2026-12-03) to drop the skip zone for broadcasts; seam=fake timers; no_claim=which rules the page gives a station (stationOnDial tests)
  it("passes a broadcast's path rules to the offer", () => {
    const list = [rx("moscow", { snr: 40, lat: 55.75, lon: 37.62 }), rx("london", { snr: 5, lat: 51.5, lon: -0.12 })];
    const tx = { lat: 55.38, lon: 36.73, label: "Naro-Fominsk", confidence: "known" as const };
    // Late morning over Europe at the equinox: both paths are sunlit.
    const now = () => Date.UTC(2026, 2, 20, 11);
    const moscow = { host: "moscow", port: 8073 };
    const offerFor = (station: { slug: string; name: string; tx: typeof tx; rules?: { skipZone?: boolean } }) => {
      const hook = renderHook(() =>
        useBetterReceiver({ enabled: true, freqKhz: 15_000, playing: moscow, receivers: list, isRefused: () => false, station, now }),
      );
      act(() => vi.advanceTimersByTime(REST_MS));
      const offer = hook.result.current.offer;
      hook.unmount();
      return offer;
    };
    expect(offerFor({ slug: "eibi:Test@X", name: "Test", tx, rules: { skipZone: false } })).toBeNull();
    const signal = offerFor({ slug: "uvb-76", name: "The Buzzer", tx });
    expect(signal?.reason === "path" && signal.fault.kind).toBe("near");
  });

  // Value: protects=a receiver another Skywave listener holds is never offered (the switch would be refused, skywave_cap), but stays out of `excluded`, so the switch an offer starts can still try it last; fails_when=isHeld is ignored by the offer, or folded into excluded (which drops it from the switch's fallback list); why_new=#155 held receivers; seam=none; no_claim=how fresh the held set is (use-held)
  it("never offers a held receiver, but leaves it to the switch", () => {
    const held = (r: Receiver) => r.host === "other";
    const hook = renderHook(
      (p: Props) => useBetterReceiver({ ...p, receivers, isRefused: () => false, isHeld: held }),
      { initialProps: { enabled: true, freqKhz: 11_000, playing: here } },
    );
    act(() => vi.advanceTimersByTime(REST_MS));
    expect(hook.result.current.offer?.target.host).toBe("third");
    expect(hook.result.current.excluded(rx("other"))).toBe(false);
  });
});
