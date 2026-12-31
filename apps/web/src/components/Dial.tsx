"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { BROADCAST_BANDS, clampKhz, DIAL_MAX_KHZ, DIAL_MIN_KHZ, HAM_BANDS, type Band } from "@/lib/radio-types";
import { dialStepKhz, steppedKhz } from "@/lib/tuning-keys";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { markScrollEdges } from "@/lib/scroll-edges";

const W = 1000;
const PAD = 20;

/**
 * Where everything sits on the glass, in viewBox units. Full is the resting
 * dial; compact (about two thirds as tall) is the dial once the visit's first
 * audio opens the waterfall, so the waterfall gets the room. globals.css's
 * --dial-aspect and gutter label positions follow these (globals.test.ts checks).
 */
type Layout = {
  H: number;
  broadcast: { y: number; labelY: [number, number] };
  /** The MHz scale's baseline; numerals sit just above it. */
  scaleY: number;
  /** Tick lengths: every 250 kHz, every MHz, every 5 MHz. */
  tickLen: [number, number, number];
  ham: { y: number; labelY: [number, number] };
};

const FULL: Layout = {
  H: 160,
  broadcast: { y: 32, labelY: [27, 54] },
  scaleY: 92,
  tickLen: [6, 12, 18],
  ham: { y: 118, labelY: [141, 154] },
};
const COMPACT: Layout = {
  H: 106,
  broadcast: { y: 16, labelY: [12, 35] },
  scaleY: 57,
  tickLen: [4, 8, 12],
  ham: { y: 72, labelY: [92, 103] },
};

// How far a finger moves sideways, more than up or down, before a touch counts as tuning.
const TOUCH_SLOP_PX = 8;
// How close to the strip's edge a dragged needle gets before the strip re-centers on it.
// Also the width of the edge fade in globals.css, so a needle left in view is never in it.
const EDGE_PX = 40;

const x = (khz: number) => PAD + ((khz - DIAL_MIN_KHZ) / (DIAL_MAX_KHZ - DIAL_MIN_KHZ)) * (W - PAD * 2);

function tickPaths({ scaleY, tickLen: [small, mhz, five] }: Layout) {
  const minor: string[] = [];
  const major: string[] = [];
  for (let khz = DIAL_MIN_KHZ; khz <= DIAL_MAX_KHZ; khz += 250) {
    const px = x(khz).toFixed(2);
    if (khz % 1000 === 0) major.push(`M${px} ${scaleY}v${khz % 5000 === 0 ? five : mhz}`);
    else minor.push(`M${px} ${scaleY}v${small}`);
  }
  return { minor: minor.join(""), major: major.join("") };
}
const TICKS = new Map([FULL, COMPACT].map((l) => [l, tickPaths(l)]));

function BandRow({
  bands,
  y,
  labelY,
  className,
}: {
  bands: Band[];
  y: number;
  labelY: [number, number];
  className: string;
}) {
  return (
    <g className={className}>
      {bands.map((b, i) => {
        const x0 = x(b.startKhz);
        const width = Math.max(3, x(b.endKhz) - x0);
        // Stagger labels on alternate bands so neighbors don't collide.
        return (
          <g key={b.name}>
            <rect x={x0} y={y} width={width} height={8} rx={1.5} />
            <text x={x0 + width / 2} y={labelY[i % 2]} textAnchor="middle">
              {b.name}
            </text>
          </g>
        );
      })}
    </g>
  );
}

type Props = {
  freqKhz: number;
  onChange: (khz: number) => void;
  /** The shorter glass, once the waterfall has opened. */
  compact?: boolean;
};

export function Dial({ freqKhz, onChange, compact = false }: Props) {
  const layout = compact ? COMPACT : FULL;
  const { H } = layout;
  const ticks = TICKS.get(layout)!;
  const svgRef = useRef<SVGSVGElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const fromPointer = useCallback(
    (clientX: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const vx = ((clientX - rect.left) / rect.width) * W;
      const khz = ((vx - PAD) / (W - PAD * 2)) * (DIAL_MAX_KHZ - DIAL_MIN_KHZ) + DIAL_MIN_KHZ;
      // Coarse tuning snaps to 5 kHz, the broadcast channel spacing.
      const snapped = Math.round(khz / 5) * 5;
      onChange(clampKhz(snapped));
    },
    [onChange],
  );

  // Where a pointer went down, and whether it's tuning yet. A mouse or pen
  // tunes at once; a finger waits to see whether it's scrolling the page.
  // Only the first finger counts: a second one would pull the needle back and forth.
  const press = useRef<{ id: number; x: number; touch: boolean; tuning: boolean; y: number } | null>(null);

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    const touch = e.pointerType === "touch";
    // A second finger is ignored; a new primary touch means the last one ended unseen.
    if (touch && press.current?.touch && !e.isPrimary) return;
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, touch, tuning: !touch };
    if (touch) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    fromPointer(e.clientX);
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    // A mouse released where we never heard it (another window took the release):
    // hovering mustn't keep retuning.
    if (!p.touch && e.buttons === 0) {
      press.current = null;
      return;
    }
    if (!p.tuning) {
      const dx = Math.abs(e.clientX - p.x);
      if (dx < TOUCH_SLOP_PX || dx <= Math.abs(e.clientY - p.y)) return;
      p.tuning = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    fromPointer(e.clientX);
  };
  const onPointerUp = (e: PointerEvent<SVGSVGElement>) => {
    const p = press.current;
    if (p && p.id !== e.pointerId) return;
    press.current = null;
    if (!p?.touch) return;
    // A tap tunes where it lands; a drag that ends near the strip's edge brings
    // the rest of the dial into reach.
    if (!p.tuning) fromPointer(e.clientX);
    else if (svgRef.current) keepInView(e.clientX - svgRef.current.getBoundingClientRect().left, true);
  };
  // The browser took the touch for a page scroll: nothing tunes.
  const onPointerCancel = (e: PointerEvent<SVGSVGElement>) => {
    if (press.current?.id === e.pointerId) press.current = null;
  };

  /**
   * On narrow screens the strip scrolls sideways: center it on a needle at `px`
   * (across the dial) that sits within EDGE_PX of either visible edge or beyond.
   */
  const keepInView = useCallback((px: number, smooth: boolean) => {
    const box = scrollRef.current;
    if (!box || box.scrollWidth <= box.clientWidth) return;
    if (px > box.scrollLeft + EDGE_PX && px < box.scrollLeft + box.clientWidth - EDGE_PX) return;
    const still = !smooth || prefersReducedMotion();
    box.scrollTo({ left: px - box.clientWidth / 2, behavior: still ? "auto" : "smooth" });
  }, []);

  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const step = dialStepKhz(e.key, e.shiftKey);
    if (step === undefined) return;
    // Also tells the page's own ← → handler (page.tsx) the dial took this key.
    e.preventDefault();
    // At either end of the dial the key changes nothing, so it isn't a listener action either.
    const next = steppedKhz(freqKhz, step);
    if (next !== freqKhz) onChange(next);
  };

  const needle = x(freqKhz);

  // Keep the needle in view when the frequency changes from somewhere other
  // than a drag on the dial; a drag re-centers when it ends (touch) or not at all.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || press.current?.tuning) return;
    keepInView((needle / W) * svg.clientWidth, false);
  }, [needle, keepInView]);

  // Where the strip scrolls (a phone), data-more names the edge(s) with more dial, for
  // the fade that shows it (#292). Nothing scrolls, nothing marked, where the glass fits.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    const mark = () => markScrollEdges(box);
    mark();
    box.addEventListener("scroll", mark, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(mark);
    observer?.observe(box);
    return () => {
      box.removeEventListener("scroll", mark);
      observer?.disconnect();
    };
  }, []);

  return (
    <div className="dial" data-compact={compact || undefined}>
      <div className="dial-frame">
        {/* Outside the glass, so the needle never runs through them. A slider's contents
          aren't read out anyway; the band names are on the glass. */}
        <div className="dial-gutter" aria-hidden="true">
          <span className="dial-row-label dial-row-label-broadcast">Broadcast</span>
          <span className="dial-row-label dial-row-label-ham">Amateur</span>
        </div>
        <div className="dial-scroll" ref={scrollRef}>
          <svg
            ref={svgRef}
            className="dial-glass"
            viewBox={`0 0 ${W} ${H}`}
            role="slider"
            tabIndex={0}
            aria-label="Tuning dial"
            aria-valuemin={DIAL_MIN_KHZ}
            aria-valuemax={DIAL_MAX_KHZ}
            aria-valuenow={freqKhz}
            aria-valuetext={`${freqKhz.toLocaleString()} kilohertz`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onLostPointerCapture={onPointerCancel}
            onKeyDown={onKeyDown}
          >
            <BandRow bands={BROADCAST_BANDS} {...layout.broadcast} className="dial-band dial-band-broadcast" />
            <path className="dial-ticks-minor" d={ticks.minor} />
            <path className="dial-ticks-major" d={ticks.major} />
            <line className="dial-baseline" x1={PAD} x2={W - PAD} y1={layout.scaleY} y2={layout.scaleY} />
            {Array.from({ length: 31 }, (_, mhz) => (
              <text
                key={mhz}
                className={mhz % 5 === 0 ? "dial-num dial-num-major" : "dial-num"}
                x={x(mhz * 1000)}
                y={layout.scaleY - 6}
                textAnchor="middle"
              >
                {mhz}
              </text>
            ))}
            <BandRow bands={HAM_BANDS} {...layout.ham} className="dial-band dial-band-ham" />
            <g className="dial-needle" transform={`translate(${needle.toFixed(2)} 0)`}>
              <line x1={0} x2={0} y1={4} y2={H - 4} />
              <circle cx={0} cy={4} r={3.5} />
            </g>
          </svg>
        </div>
      </div>
      <p className="dial-hint">
        {/* Screen readers get the keyboard sentence; a touch screen shows the touch one instead. */}
        <span className="hint-fine">Drag to tune, or use ← → (not in text fields). Shift steps by 10 kHz.</span>
        <span className="hint-coarse" aria-hidden="true">
          Drag the dial or tap a band to tune.
        </span>
      </p>
    </div>
  );
}
