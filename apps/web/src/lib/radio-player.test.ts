import { beforeAll, describe, expect, it } from "vitest";

// Drives public/worklets/radio-player.js the way the browser does: messages in
// through its port, 128-frame render calls out. The globals below are the
// AudioWorkletGlobalScope pieces it uses. Input and output both run at 1 kHz,
// so a 0.3 s target is 300 samples and the 4 s ring holds 4000.

type Player = {
  port: { onmessage: (event: { data: unknown }) => void };
  process(inputs: unknown[], outputs: Float32Array[][]): boolean;
};

let RadioPlayer: new () => Player;

beforeAll(async () => {
  const scope = globalThis as Record<string, unknown>;
  scope.AudioWorkletProcessor = class {
    port = { postMessage() {}, onmessage: null };
  };
  scope.registerProcessor = (_name: string, cls: typeof RadioPlayer) => {
    RadioPlayer = cls;
  };
  scope.sampleRate = 1000;
  scope.currentTime = 0;
  // @ts-expect-error: plain worklet script, no type declarations
  await import("../../public/worklets/radio-player.js");
});

function player() {
  const p = new RadioPlayer();
  p.port.onmessage({ data: { type: "rate", rate: 1000 } });
  return p;
}

const send = (p: Player, samples: ArrayLike<number>) =>
  p.port.onmessage({ data: { type: "samples", data: Float32Array.from(samples) } });

const ramp = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

function render(p: Player) {
  const out = new Float32Array(128);
  p.process([], [[out]]);
  return out;
}

describe("radio-player worklet", () => {
  it("stays silent until 0.3 s is buffered, then plays in order", () => {
    const p = player();
    send(p, ramp(299));
    expect(render(p).every((s) => s === 0)).toBe(true);
    send(p, [300]);
    const out = render(p);
    expect(out[0]).toBe(1);
    expect(out[1]).toBeCloseTo(2, 1);
  });

  // Value: protects=a burst bigger than the ring (a thawed phone tab's backlog) plays from its newest 0.3 s, not seconds late; fails_when=overflow keeps old samples or the skip-ahead is removed; why_new=#137 D9: replaces the overflow-only check, which a skip now hides; seam=none; no_claim=real iOS backlog sizes
  it("plays a burst past the ring from its newest 0.3 s", () => {
    const p = player();
    send(p, ramp(5000)); // the 4000-slot ring keeps the newest 3998; the skip keeps the newest 300
    expect(render(p)[0]).toBe(5000 - 300 + 1);
  });

  // Value: protects=more than 1 s behind, playback jumps to the newest 0.3 s; up to 1 s it keeps every sample; fails_when=the skip is removed, fires at or under 1 s, or lands on the wrong sample; why_new=#137 D9 skip-ahead; seam=none; no_claim=how a listener hears the jump
  it("jumps to the newest audio only when more than 1 s behind", () => {
    const atLimit = player();
    send(atLimit, ramp(1000));
    expect(render(atLimit)[0]).toBe(1);

    const behind = player();
    send(behind, ramp(1200));
    expect(render(behind)[0]).toBe(1200 - 300 + 1);
  });

  it("fades out on underrun instead of clicking, then waits to re-prime", () => {
    const p = player();
    send(p, new Array(300).fill(0.5));
    render(p);
    render(p);
    const out = render(p); // runs dry partway through
    const firstFade = out.findIndex((s) => s < 0.5 - 1e-6);
    expect(firstFade).toBeGreaterThan(0);
    const tail = Array.from(out.slice(firstFade));
    expect(tail.every((s, i) => s > 0 && (i === 0 || s < tail[i - 1]!))).toBe(true);

    render(p); // the fade runs on into the next blocks (see the test below)
    render(p);
    expect(render(p).every((s) => s === 0)).toBe(true); // silent, and not re-primed yet
    send(p, new Array(300).fill(0.5));
    expect(render(p)[0]).toBeCloseTo(0.5, 5);
  });

  // Value: protects=an underrun that lands late in a 128-frame block keeps fading through the next blocks down to exact silence, so no step is heard; fails_when=the block after the underrun is written as zeros while the fade is still loud (a click of up to 0.95 of the last sample), or the fade never reaches 0; why_new=whole-repo review 2026-12-22: the fade stopped at the block's end; seam=none; no_claim=how the step sounds on real hardware, or the jump when audio resumes
  it("carries an underrun's fade across render blocks instead of cutting to silence", () => {
    const p = player();
    // Enough to run dry about 120 frames into the third 128-frame block, so the fade has only a few frames of it.
    send(p, new Array(378).fill(0.5));
    render(p);
    render(p);
    const dry = render(p);
    const last = dry[127]!;
    expect(last).toBeGreaterThan(0.2); // the fade had only a few frames of this block
    const next = render(p);
    expect(next[0]!).toBeCloseTo(last * 0.95, 6);
    const all = [...dry, ...next, ...render(p), ...render(p)];
    const from = all.findIndex((s) => s < 0.5 - 1e-6);
    for (let i = from + 1; i < all.length; i++) expect(Math.abs(all[i]! - all[i - 1]!)).toBeLessThan(0.03);
    expect(all.at(-1)).toBe(0);
    // Still waiting to re-prime, as before.
    send(p, new Array(300).fill(0.5));
    expect(render(p)[0]).toBeCloseTo(0.5, 5);
  });

  it("speeds up by at most 2% when the buffer runs deep", () => {
    const p = player();
    send(p, ramp(900)); // 3x the target depth, under the 1 s skip
    const out = render(p);
    // Ramp values equal read position + 1, so the slope is the playback step.
    expect((out[127]! - out[0]!) / 127).toBeCloseTo(1.02, 6);
  });
});
