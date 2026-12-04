"use client";

import { useEffect, useRef, type MouseEvent } from "react";
import { PASSBANDS, type Mode } from "@/lib/radio-types";

export const ROWS = 220;
/** The spectrum trace's canvas height, in canvas pixels (CSS sets how tall it shows). */
export const TRACE_ROWS = 64;
// How much of the last trace each new row keeps: enough to steady the line
// without it lagging a signal that comes and goes.
const TRACE_HOLD = 0.6;
// The waterfall shows FLOOR_OFFSET_DB below the noise floor up to RANGE_DB above
// that. The radio service's uint8 rows (SPECTRUM_FLOOR_MARGIN_DB in
// apps/radio/skywave_radio/dsp.py) must cover this window, so change both together.
const RANGE_DB = 55;
const FLOOR_OFFSET_DB = 3;
// Must match SPECTRUM_FLOOR_PERCENTILE in apps/radio/skywave_radio/dsp.py.
const FLOOR_PERCENTILE = 0.2;

type Rgb = [number, number, number];

// Deep enamel to dial-glass celadon to lamp amber: same family as the panel.
// The colors come from the --wf-* tokens in globals.css; these are their
// values, for a stylesheet that can't be read (tests, or a missing token).
const STOP_AT = [0, 0.35, 0.6, 0.82, 1] as const;
export const FALLBACK_STOPS: Rgb[] = [
  [11, 30, 36],
  [27, 84, 92],
  [112, 178, 158],
  [232, 210, 122],
  [255, 248, 222],
];

/** "#rrggbb" or "rgb(r, g, b)" as numbers, or null. */
export function parseColor(value: string): Rgb | null {
  const v = value.trim();
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(v);
  if (hex) return [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16), parseInt(hex[3]!, 16)];
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(v);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

/** The colormap stops, read through `read` (getComputedStyle in the browser); unreadable ones fall back. */
export function resolveStops(read: (name: string) => string): Rgb[] {
  return FALLBACK_STOPS.map((fallback, i) => parseColor(read(`--wf-${i}`)) ?? fallback);
}

function buildLut(colors: Rgb[]) {
  const stops = STOP_AT.map((t, i) => [t, colors[i]!] as const);
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < stops.length - 2 && t > stops[k + 1]![0]) k++;
    const [t0, c0] = stops[k]!;
    const [t1, c1] = stops[k + 1]!;
    const f = (t - t0) / (t1 - t0);
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = c0[c]! + (c1[c]! - c0[c]!) * f;
  }
  return lut;
}

/**
 * Where the spectrum trace sits for each bin, in canvas pixels from the top: the
 * waterfall's own window (the floor at the bottom, RANGE_DB above it at the top),
 * so a bright line on the waterfall is a tall spike on the trace.
 */
export function traceYs(row: Float32Array, floor: number, height: number): Float32Array {
  const ys = new Float32Array(row.length);
  // A pixel of room top and bottom, so a line at either end isn't cut in half.
  const span = height - 2;
  for (let i = 0; i < row.length; i++) {
    const t = Math.max(0, Math.min(1, (row[i]! - floor) / RANGE_DB));
    ys[i] = 1 + (1 - t) * span;
  }
  return ys;
}

/** A canvas to draw the spectrum trace on, with its context. */
export type TraceTarget = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };

export type Painter = {
  /** Scrolls the picture down a row and draws this one at the top. */
  paint: (row: Float32Array) => void;
  /** Blanks the picture (and the trace) and starts the levels over (a new view). */
  clear: () => void;
};

/**
 * Draws rows of dB onto a canvas, newest at the top, auto-levelled to the
 * noise floor. The canvas takes each row's width. With a `trace`, each row is
 * also drawn there as a line (the spectrum now), on the same levels. Call once
 * the stylesheet has applied: the colors come from its tokens.
 */
export function createPainter(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  trace?: TraceTarget,
): Painter {
  const style = getComputedStyle(document.documentElement);
  const colors = resolveStops((name) => style.getPropertyValue(name));
  const lut = buildLut(colors);
  const fill = `rgb(${colors[0]!.join(",")})`;
  // The trace: a cream line over a celadon wash, the waterfall's own upper stops.
  const traceLine = `rgba(${colors[4]!.join(",")},0.9)`;
  const traceWash = `rgba(${colors[2]!.join(",")},0.22)`;
  // The trace, steadied row to row; null until a row comes, and after a clear.
  let held: Float32Array | null = null;
  // The running noise floor, tracked slowly so the picture doesn't pump.
  let level: number | null = null;
  const clear = () => {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    level = null;
    held = null;
    trace?.ctx.clearRect(0, 0, trace.canvas.width, trace.canvas.height);
  };
  const drawTrace = (row: Float32Array, floor: number) => {
    if (!trace) return;
    const { canvas: tc, ctx: tx } = trace;
    if (tc.width !== row.length) tc.width = row.length;
    if (!held || held.length !== row.length) held = Float32Array.from(row);
    else for (let i = 0; i < row.length; i++) held[i] = held[i]! * TRACE_HOLD + row[i]! * (1 - TRACE_HOLD);
    const ys = traceYs(held, floor, tc.height);
    tx.clearRect(0, 0, tc.width, tc.height);
    tx.beginPath();
    tx.moveTo(0, ys[0]!);
    for (let i = 1; i < ys.length; i++) tx.lineTo(i, ys[i]!);
    tx.strokeStyle = traceLine;
    tx.lineWidth = 1.25;
    tx.stroke();
    // Close it along the bottom for the wash under the line.
    tx.lineTo(ys.length - 1, tc.height);
    tx.lineTo(0, tc.height);
    tx.closePath();
    tx.fillStyle = traceWash;
    tx.fill();
  };
  clear();
  const paint = (row: Float32Array) => {
    if (canvas.width !== row.length) {
      canvas.width = row.length;
      clear();
    }
    // Auto-level: track the noise floor (FLOOR_PERCENTILE of the row) slowly.
    const sorted = Float32Array.from(row).sort();
    const rowFloor = sorted[Math.floor(sorted.length * FLOOR_PERCENTILE)]!;
    level = level === null ? rowFloor : level * 0.95 + rowFloor * 0.05;
    const floor = level - FLOOR_OFFSET_DB;

    ctx.drawImage(canvas, 0, 0, canvas.width, canvas.height - 1, 0, 1, canvas.width, canvas.height - 1);
    const img = ctx.createImageData(row.length, 1);
    for (let i = 0; i < row.length; i++) {
      const v = Math.max(0, Math.min(255, ((row[i]! - floor) / RANGE_DB) * 255)) | 0;
      img.data[i * 4] = lut[v * 3]!;
      img.data[i * 4 + 1] = lut[v * 3 + 1]!;
      img.data[i * 4 + 2] = lut[v * 3 + 2]!;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    drawTrace(row, floor);
  };
  return { paint, clear };
}

/** The trace canvas with its context, if it has one. */
export function traceTarget(canvas: HTMLCanvasElement | null): TraceTarget | undefined {
  const ctx = canvas?.getContext("2d");
  return canvas && ctx ? { canvas, ctx } : undefined;
}

type Props = {
  mode: Mode;
  sampleRate: number;
  active: boolean;
  /** Full height once the visit's first audio has played; a short strip until then. */
  expanded: boolean;
  /** A tune is under way, so the strip says so instead of asking for Listen. */
  connecting: boolean;
  subscribe: (fn: (row: Float32Array, sampleRate: number) => void) => () => void;
  /** Called with a frequency offset in Hz when the waterfall is clicked. */
  onClickOffset: (hz: number) => void;
};

export function Waterfall({ mode, sampleRate, active, expanded, connecting, subscribe, onClickOffset }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const traceRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d", { alpha: false });
    if (!canvas || !ctx) return;
    // Made on mount: the tokens only exist once the stylesheet applies.
    const painter = createPainter(canvas, ctx, traceTarget(traceRef.current));
    return subscribe((row) => painter.paint(row));
  }, [subscribe]);

  const span = sampleRate;
  const [lo, hi] = PASSBANDS[mode];
  const pct = (hz: number) => ((hz + span / 2) / span) * 100;

  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    // Nothing on screen to aim at: an idle or still-collapsed strip, or a stopped radio, doesn't tune.
    if (!active || !expanded) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const hz = ((e.clientX - rect.left) / rect.width - 0.5) * span;
    onClickOffset(Math.round(hz / 10) * 10);
  };

  const axis = [-6, -4, -2, 0, 2, 4, 6].filter((k) => Math.abs(k * 1000) <= span / 2);

  return (
    <figure className="waterfall" data-open={expanded || undefined}>
      <div
        className="waterfall-screen"
        onClick={handleClick}
        title={active && expanded ? "Click a signal to tune to it" : undefined}
        data-active={(active && expanded) || undefined}
      >
        <canvas ref={traceRef} className="waterfall-trace" width={512} height={TRACE_ROWS} aria-hidden="true" />
        <canvas ref={canvasRef} className="waterfall-picture" width={512} height={ROWS} aria-hidden="true" />
        <div className="waterfall-passband" style={{ left: `${pct(lo)}%`, width: `${pct(hi) - pct(lo)}%` }} />
        <div className="waterfall-center" />
        {!(active && expanded) && (
          <p className="waterfall-empty">
            {expanded ? (
              // Over the picture already drawn, so on a chip like the wide view's notes. "Nothing is
              // playing" is true after Stop and after an error alike, so the line needn't know which (#178).
              <span>{connecting ? "Tuning in…" : "Nothing is playing. Press Listen to resume."}</span>
            ) : connecting || active
                ? "Tuning in…"
                : "Signals show up here as they're heard, often with station names on them."}
          </p>
        )}
      </div>
      <figcaption className="waterfall-axis">
        {axis.map((k) => (
          <span key={k} style={{ left: `${pct(k * 1000)}%` }}>
            {k > 0 ? `+${k}` : k}
          </span>
        ))}
        <span className="waterfall-unit">
          kHz from tuned frequency ·{" "}
          {/* Screen readers get the click sentence; a touch screen shows the tap one instead. */}
          <span className="hint-fine">Click a signal to tune to it.</span>
          <span className="hint-coarse" aria-hidden="true">
            Tap a signal to tune to it.
          </span>
        </span>
      </figcaption>
    </figure>
  );
}
