/**
 * The world map's icons (DD12, D10): a receiver cabinet and a transmitter mast,
 * plus the world-zoom diamonds (DD15), as single-colour SDF images. MapLibre
 * tints an SDF image with `icon-color`, which, unlike the image itself, may follow
 * feature-state, so one image serves every state (R4). Drawn from signed
 * distance functions in plain TypeScript: no canvas, no font, no extra
 * dependency, and the same pixels on every machine and in tests.
 *
 * Encoding is MapLibre's (as @mapbox/tiny-sdf writes it): the alpha channel holds
 * 255 - 255 * (d / RADIUS + CUTOFF), d being the distance in image pixels from
 * the shape's edge (negative inside), so the edge sits at alpha 191.
 */

/** Image pixels per CSS pixel: icons stay sharp on a 2x screen. */
export const ICON_PIXEL_RATIO = 2;
/** The largest an icon is drawn, in CSS pixels (DD12: 18px from zoom 5, 14px below; diamonds 7px). */
export const ICON_CSS_PX = 18;
/** The SDF's reach beyond the edge, in image pixels; also the image's padding, so halos have room. */
const RADIUS = 6;
const CUTOFF = 0.25;

/** Icon ids, as the style names them (receiver-map-style.ts). */
export const ICONS = {
  radio: "icon-radio",
  mastSolid: "icon-mast-solid",
  mastOutline: "icon-mast-outline",
  mastDashed: "icon-mast-dashed",
  diamondSolid: "icon-diamond-solid",
  diamondHollow: "icon-diamond-hollow",
} as const;
export type IconId = (typeof ICONS)[keyof typeof ICONS];

/** What MapLibre's addImage takes, with `sdf: true` and ICON_PIXEL_RATIO. */
export type SdfImage = { width: number; height: number; data: Uint8Array };

/** A signed distance in a unit square: x and y from 0 to 1, distance in the same units, negative inside. */
type Sdf = (x: number, y: number) => number;

const union =
  (...shapes: Sdf[]): Sdf =>
  (x, y) =>
    Math.min(...shapes.map((s) => s(x, y)));
const subtract =
  (shape: Sdf, ...holes: Sdf[]): Sdf =>
  (x, y) =>
    Math.max(shape(x, y), ...holes.map((h) => -h(x, y)));
const intersect =
  (...shapes: Sdf[]): Sdf =>
  (x, y) =>
    Math.max(...shapes.map((s) => s(x, y)));
/** A band of half-width `w` along a shape's edge: how outlines are drawn. */
const stroke =
  (shape: Sdf, w: number): Sdf =>
  (x, y) =>
    Math.abs(shape(x, y)) - w;

function segment(ax: number, ay: number, bx: number, by: number, w: number): Sdf {
  return (x, y) => {
    const [px, py, dx, dy] = [x - ax, y - ay, bx - ax, by - ay];
    const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy)));
    return Math.hypot(px - dx * t, py - dy * t) - w;
  };
}

const circle =
  (cx: number, cy: number, r: number): Sdf =>
  (x, y) =>
    Math.hypot(x - cx, y - cy) - r;

function roundedBox(cx: number, cy: number, hw: number, hh: number, r: number): Sdf {
  return (x, y) => {
    const qx = Math.abs(x - cx) - hw + r;
    const qy = Math.abs(y - cy) - hh + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
}

/** A convex polygon, its points given counter-clockwise or clockwise. */
function polygon(points: readonly [number, number][]): Sdf {
  return (x, y) => {
    let d = Infinity;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [ax, ay] = points[j]!;
      const [bx, by] = points[i]!;
      d = Math.min(d, segment(ax, ay, bx, by, 0)(x, y));
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    return inside ? -d : d;
  };
}

/** Horizontal bands, every other one solid: cuts an outline into dashes (DD15's country-only mast). */
const stripes =
  (period: number): Sdf =>
  (_x, y) => {
    const phase = (((y % period) + period) % period) / period;
    return (Math.abs(phase - 0.25) - 0.25) * period;
  };

const LINE = 0.045;

/** DD12: a rounded-rect cabinet with a round dial and a short grille line. */
const radio = subtract(
  roundedBox(0.5, 0.56, 0.4, 0.27, 0.07),
  circle(0.34, 0.56, 0.12),
  segment(0.6, 0.48, 0.8, 0.48, LINE * 0.6),
  segment(0.6, 0.64, 0.8, 0.64, LINE * 0.6),
);

// DD12: a tapered lattice mast (a tall triangle with cross-bracing) on a short base, no radiating arcs.
const MAST: [number, number][] = [
  [0.5, 0.04],
  [0.76, 0.84],
  [0.24, 0.84],
];
const BASE = segment(0.18, 0.9, 0.82, 0.9, LINE);
const BRACE_LINES: [number, number, number, number][] = [
  [0.42, 0.3, 0.6, 0.5],
  [0.6, 0.5, 0.35, 0.74],
  [0.35, 0.74, 0.67, 0.74],
];
const braces = (w: number) => BRACE_LINES.map(([ax, ay, bx, by]) => segment(ax, ay, bx, by, w));
/** Approximate site (DD15): the lattice outline. */
const mastOutline = union(stroke(polygon(MAST), LINE), ...braces(LINE * 0.7), BASE);
/** Known site: the mast filled, its bracing cut in thin lines so it still reads as a lattice. */
const mastSolid = union(subtract(polygon(MAST), ...braces(LINE * 0.4)), BASE);
/** Country only: the outline in dashes. */
const mastDashed = intersect(mastOutline, stripes(0.12));

const DIAMOND: [number, number][] = [
  [0.5, 0.14],
  [0.86, 0.5],
  [0.5, 0.86],
  [0.14, 0.5],
];
const diamondSolid = polygon(DIAMOND);
/** DD15: approximate (and, fainter, country-only) sites at world zoom: a 1.5px outline on a 7px diamond. */
const diamondHollow = stroke(polygon(DIAMOND), 0.07);

const SHAPES: Record<IconId, { sdf: Sdf; cssPx: number }> = {
  [ICONS.radio]: { sdf: radio, cssPx: ICON_CSS_PX },
  [ICONS.mastSolid]: { sdf: mastSolid, cssPx: ICON_CSS_PX },
  [ICONS.mastOutline]: { sdf: mastOutline, cssPx: ICON_CSS_PX },
  [ICONS.mastDashed]: { sdf: mastDashed, cssPx: ICON_CSS_PX },
  [ICONS.diamondSolid]: { sdf: diamondSolid, cssPx: 7 },
  [ICONS.diamondHollow]: { sdf: diamondHollow, cssPx: 7 },
};

/** One icon rasterised as an SDF image, RADIUS pixels of padding on each side. */
export function iconImage(id: IconId): SdfImage {
  const { sdf, cssPx } = SHAPES[id];
  const inner = cssPx * ICON_PIXEL_RATIO;
  const size = inner + 2 * RADIUS;
  const data = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      // Pixel centres, in the shape's unit square (the padding falls outside 0..1).
      const d = sdf((col + 0.5 - RADIUS) / inner, (row + 0.5 - RADIUS) / inner) * inner;
      const alpha = Math.round(255 - 255 * (d / RADIUS + CUTOFF));
      const i = (row * size + col) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.max(0, Math.min(255, alpha));
    }
  }
  return { width: size, height: size, data };
}

/** Every icon, for the adapter to add once the style has loaded. */
export function allIcons(): [IconId, SdfImage][] {
  return (Object.values(ICONS) as IconId[]).map((id) => [id, iconImage(id)]);
}

/** Alpha at or above this is inside the shape (the edge value). */
export const SDF_EDGE = Math.round(255 - 255 * CUTOFF);
