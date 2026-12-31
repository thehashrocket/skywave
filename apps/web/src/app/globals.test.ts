import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FALLBACK_TOKENS, TOKEN_VARS } from "@/lib/receiver-map-style";
import { THEMES, THEME_SCRIPT, THEME_STORAGE_KEY } from "@/lib/theme";

// Repo-relative, so the pre-gate links this test to the stylesheet.
const REPO = new URL("../../../../", import.meta.url);
const css = readFileSync(new URL("apps/web/src/app/globals.css", REPO), "utf8");
const sources = [
  new URL("./page.tsx", import.meta.url),
  new URL("./owners/page.tsx", import.meta.url),
  new URL("./whats-new/page.tsx", import.meta.url),
  ...readdirSync(new URL("../components/", import.meta.url))
    .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"))
    .map((f) => new URL(`../components/${f}`, import.meta.url)),
];

/** Every class name written as a string literal in className=… or className={c ? "a" : "b"}. */
function classesIn(source: string): string[] {
  const names = new Set<string>();
  for (const m of source.matchAll(/className=(?:"([^"]+)"|\{([^}]*)\})/g)) {
    const text = m[1] ?? [...m[2]!.matchAll(/"([^"]+)"/g)].map((s) => s[1]).join(" ");
    for (const name of text.split(/\s+/)) if (/^[a-z][\w-]*$/.test(name)) names.add(name);
  }
  return [...names];
}

/** The declarations of the first rule whose selector list is exactly `selector`, comments stripped. */
function ruleBody(selector: string): string {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`).exec(text);
  if (!m) throw new Error(`no rule for ${selector}`);
  return m[1]!;
}

/** The body of the `@media <query>` block (to its closing brace at the start of a line), comments stripped. */
function mediaBlock(query: string): string {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const esc = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`@media ${esc}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(text);
  if (!m) throw new Error(`no @media ${query} block`);
  return m[1]!;
}

/** Whether any rule in `text` lists `selector` in its selector list and declares `declaration`. */
function declares(text: string, selector: string, declaration: RegExp): boolean {
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].some(
    ([, selectors, body]) => selectors!.split(",").some((s) => s.trim() === selector) && declaration.test(body!),
  );
}

const PALETTES = ["dark", "light"] as const;
type Palette = (typeof PALETTES)[number];
const LIGHT = ':root[data-theme="light"]';

/** The dark palette rule (#227): `:root` and the dark screens' containers, as its selector list. */
function darkRule(): { selectors: string[]; body: string } {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const m = /(?:^|\})\s*(:root,[^{]*)\{([^}]*)\}/.exec(text);
  if (!m) throw new Error("no dark palette rule");
  return { selectors: m[1]!.split(",").map((s) => s.trim()), body: m[2]! };
}

/** A palette's raw value for a token (rgba tints included): light falls back to dark for what it doesn't set. */
function rawToken(name: string, palette: Palette): string {
  const bodies = palette === "light" ? [ruleBody(LIGHT), darkRule().body] : [darkRule().body];
  for (const body of bodies) {
    const value = new RegExp(`(?:^|[\\s;])${name}\\s*:\\s*([^;]+);`).exec(body)?.[1]?.trim();
    if (value) return value;
  }
  throw new Error(`no token ${name}`);
}

/** A palette's color token as #rrggbb, var() aliases followed. */
function token(name: string, palette: Palette = "dark"): string {
  const value = rawToken(name, palette);
  const alias = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  if (alias) return token(alias, palette);
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value;
  throw new Error(`${name} is not a hex color: ${value}`);
}

/** #rrggbb under an rgba() tint of `alpha`, blended by hand. */
function blend(ground: string, rgba: string): string {
  const m = /rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(rgba);
  if (!m) throw new Error(`not rgba: ${rgba}`);
  const [r, g, b, a] = m.slice(1).map(Number) as [number, number, number, number];
  return `#${[1, 3, 5]
    .map((i, k) => parseInt(ground.slice(i, i + 2), 16) * (1 - a) + [r, g, b][k]! * a)
    .map((v) => Math.round(v).toString(16).padStart(2, "0"))
    .join("")}`;
}

/** WCAG 2.x contrast ratio of two #rrggbb colors. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe("globals.css", () => {
  // Value: protects=band labels on the dial glass (12px text) stay >= 4.5:1 against both ends of the glass gradient; fails_when=.dial-band-ham text goes back to --ham (3.65:1) or an ink token or the glass is retuned below AA (#227: in the dark and the light palette); why_new=no test read token values; seam=none; no_claim=the gold radial overlay or real rendering (computed from :root hex values; source text only)
  it.each(PALETTES)("keeps the dial's band label text at WCAG AA contrast on the glass (%s)", (palette) => {
    const glass = [token("--glass", palette), token("--glass-shade", palette)];
    for (const row of ["broadcast", "ham"]) {
      const fill = /fill:\s*var\((--[\w-]+)\)/.exec(ruleBody(`.dial-band-${row} text`))?.[1];
      expect(fill, `.dial-band-${row} text fill`).toBeDefined();
      for (const bg of glass) expect(contrast(token(fill!, palette), bg), `${fill} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    // The bar bites: --ham, the bar color, is too light for text on the glass's darker foot.
    expect(contrast(token("--ham"), token("--glass-shade"))).toBeLessThan(4.5);
  });

  // Value: protects=brass outline buttons (Pick best, Stop, Save, and the presets' Export/Import/Copy link and dialog buttons, #97) keep their text at WCAG AA (4.5:1) on the page and a raised panel, at rest and over their 12% brass hover tint; fails_when=an outline button's color goes back to --brass, a hover tint gets stronger, or --enamel-raised or a brass token is retuned so either case drops below 4.5:1 (hover on a panel is 4.51:1 today) (#227: in the dark and the light palette); why_new=design critique 2026-11-27 measured --brass on --enamel-raised at 4.3:1, and no test read the hover tints; seam=the filled Listen button uses --ink on --brass and is not covered here; no_claim=reads token values and rules (alpha-blended by hand), not rendered pixels or the disabled state
  it.each(PALETTES)("keeps outline-button text at WCAG AA contrast on the page and on panels, hovered too (%s)", (palette) => {
    const hex = (rgb: number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
    const channels = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    for (const [selector, hover] of [
      [".pick-best", ".pick-best:hover:not(:disabled)"],
      [".power-on", ".power-on:hover"],
      // One rule for Save and the presets' export, import and share-link buttons (#97, also in the dialog on --enamel-raised).
      [
        ".presets-save button,\n.presets-tools button",
        ".presets-save button:hover:not(:disabled),\n.presets-tools button:hover:not(:disabled)",
      ],
    ] as const) {
      const color = /(?:^|[\s;])color:\s*var\((--[\w-]+)\)/.exec(ruleBody(selector))?.[1];
      expect(color, `${selector} color`).toBeDefined();
      const tint = /background:\s*rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(ruleBody(hover));
      expect(tint, `${hover} tint`).not.toBeNull();
      const [r, g, b, a] = tint!.slice(1).map(Number) as [number, number, number, number];
      for (const bg of ["--enamel", "--enamel-raised"]) {
        expect(contrast(token(color!, palette), token(bg, palette)), `${selector} ${color} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        const hovered = hex(channels(token(bg, palette)).map((v, i) => v * (1 - a) + [r, g, b][i]! * a));
        expect(contrast(token(color!, palette), hovered), `${hover} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // The bar bites: plain --brass, the buttons' border, is under AA on a raised panel.
    expect(contrast(token("--brass", palette), token("--enamel-raised", palette))).toBeLessThan(4.5);
  });

  // Value: protects=text fields, selects and idle mode segments have a boundary of at least 3:1 (WCAG 1.4.11) against the page, a raised panel and their own deep fill, and no deep-fill field is left on --rule; fails_when=a listed rule goes back to --rule or a later rule overrides it with --rule, a new deep-fill well ships with a --rule border, or --rule-strong drops under 3:1 on any enamel tone (#227: in the dark and the light palette); why_new=design critique 2026-11-27 measured --rule at 1.38:1 to 2.10:1, and review found .reception-comment missed by a selector list; seam=none; no_claim=does not cover focus rings (--lamp) or wells with no deep fill
  it.each(PALETTES)("gives fields, selects and idle mode segments a 3:1 boundary (%s)", (palette) => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ sels: sel!.split(",").map((s) => s.trim()), body: body! }));
    const controls = [".field input", ".field select", ".select-button", ".presets-save input", ".reception-comment", ".mode span", ".span-step", ".tuning-bar-mode"];
    for (const selector of controls) {
      expect(declares(text, selector, /border:\s*1px solid var\(--rule-strong\)\s*;/), `${selector} border`).toBe(true);
      const undone = rules.some((r) => r.sels.includes(selector) && /border(?:-color)?:[^;]*var\(--rule\)/.test(r.body));
      expect(undone, `${selector} set back to --rule by another rule`).toBe(false);
    }
    // Any deep-fill well with a 1px --rule border is a missed field, except these non-field surfaces (owner scope, #174).
    const notFields = new Set([".receiver-switch", ".chip", ".analytics-consent", ".update-notice"]);
    const missed = rules
      .filter((r) => /background:\s*var\(--enamel-deep\)/.test(r.body) && /border:\s*1px solid var\(--rule\)/.test(r.body))
      .flatMap((r) => r.sels)
      .filter((s) => !notFields.has(s));
    expect(missed, "deep-fill wells still on --rule").toEqual([]);
    for (const bg of ["--enamel", "--enamel-raised", "--enamel-deep"]) {
      expect(contrast(token("--rule-strong", palette), token(bg, palette)), `--rule-strong on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });

  // Value: protects=a pressed mode, tuning-bar or span segment keeps its whole glass edge over the next segment's --rule-strong border (they overlap by 1px), and a mode's hidden radio stays the click target above its lifted span; fails_when=a pressed rule loses its position or z-index, or the radio's z-index drops to or below the span's; why_new=#174 brightened the idle border into a visible seam and owner D5 (2026-11-28) chose to lift the pressed segment; seam=none; no_claim=painting order in a real browser (source text only)
  it("lifts a pressed segment over its neighbour's border, under the mode radio", () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const z = (body: string) => Number(/z-index:\s*(\d+)\s*;/.exec(body)?.[1] ?? NaN);
    for (const selector of [".mode input:checked + span", '.tuning-bar-mode[aria-pressed="true"]', '.span-step[aria-pressed="true"]']) {
      expect(declares(text, selector, /position:\s*relative\s*;[\s\S]*z-index:\s*1\s*;/), `${selector} lifted`).toBe(true);
    }
    expect(z(ruleBody(".mode input")), ".mode input above the lifted span").toBeGreaterThan(1);
  });

  // Value: protects=a keyboard-focused tuning-bar or span segment shows its whole lamp focus ring beside the lifted pressed one (seen covered on one side in a browser, 2026-11-28); fails_when=the :focus-visible lift is dropped or its z-index falls to or below the pressed segment's; why_new=owner D6 after the read-only review found the D5 lift hid one side of the ring; seam=none; no_claim=painting order in a real browser (source text only; checked by hand once)
  it("lifts a focused segment above the pressed one so its focus ring shows whole", () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const selector of [".tuning-bar-mode:focus-visible", ".span-step:focus-visible"]) {
      expect(declares(text, selector, /position:\s*relative\s*;[\s\S]*z-index:\s*([2-9]|\d{2,})\s*;/), `${selector} above the pressed segment`).toBe(true);
    }
  });

  // Value: protects=an invalid call sign marks its field with a 2px lamp edge (border plus inset ring), clearly heavier than the 1px --rule-strong at rest; fails_when=the inset ring is dropped or recoloured, leaving a 1px lamp border only 2.2:1 from the resting border; why_new=#174 brightened the resting border and owner D1 (2026-11-28) chose the ring; seam=none; no_claim=IdentField's error line and aria-invalid wiring (IdentField tests); not rendered pixels
  it("gives an invalid call-sign field a 2px lamp edge", () => {
    const body = ruleBody('.ident-field input[aria-invalid="true"]');
    expect(body).toMatch(/border-color:\s*var\(--lamp\)\s*;/);
    expect(body).toMatch(/box-shadow:\s*inset 0 0 0 1px var\(--lamp\)\s*;/);
  });

  // Value: protects=the gutter is as tall as the glass and its row labels sit on their band rows, for the full dial and the compact one; fails_when=a Dial.tsx layout's H or band rows change, or .dial-glass min-width stops reading --glass-min, and the gutter's --dial-aspect or label positions are not updated; why_new=nothing tied the CSS to Dial.tsx geometry (the compact layout added a second one); seam=none; no_claim=real layout (jsdom has no container queries; source text only)
  it("sizes the dial gutter and places its labels from Dial.tsx's geometry", () => {
    const dial = readFileSync(new URL("../components/Dial.tsx", import.meta.url), "utf8").replace(/\s+/g, "");
    const W = Number(/constW=(\d+);/.exec(dial)?.[1]);
    expect(W).toBeGreaterThan(0);
    const layout = (name: string) => {
      const m = new RegExp(
        `const${name}:Layout=\\{H:(\\d+),broadcast:\\{y:(\\d+),labelY:\\[(\\d+),(\\d+)\\]\\},.*?ham:\\{y:(\\d+),labelY:\\[(\\d+),(\\d+)\\]\\}`,
      ).exec(dial);
      expect(m, `${name} layout`).not.toBeNull();
      const [H, by, b0, b1, hy, h0, h1] = m!.slice(1).map(Number) as [number, ...number[]];
      return { H, broadcast: [by!, b0!, b1!], ham: [hy!, h0!, h1!] };
    };
    // Both band rows draw from the active layout.
    expect(dial).toContain("<BandRowbands={BROADCAST_BANDS}{...layout.broadcast}");
    expect(dial).toContain("<BandRowbands={HAM_BANDS}{...layout.ham}");

    // Height = glass width × --dial-aspect, with the glass never narrower than its min-width.
    expect(ruleBody(".dial-gutter")).toMatch(
      /height:\s*calc\(max\(var\(--glass-min\),.*\)\s*\*\s*var\(--dial-aspect\)\)\s*;/,
    );
    expect(ruleBody(".dial-glass")).toMatch(/min-width:\s*var\(--glass-min\)\s*;/);

    const cases = [
      { name: "FULL", frame: ".dial-frame", label: (row: string) => `.dial-row-label-${row}` },
      {
        name: "COMPACT",
        frame: ".dial[data-compact] .dial-frame",
        label: (row: string) => `.dial[data-compact] .dial-row-label-${row}`,
      },
    ];
    for (const c of cases) {
      const g = layout(c.name);
      const aspect = Number(/--dial-aspect:\s*([\d.]+)\s*;/.exec(ruleBody(c.frame))?.[1]);
      expect(aspect, `${c.name} --dial-aspect`).toBeCloseTo(g.H / W, 3);
      // Each label's center falls inside its band row: from the higher of bar top and first label, to the second label.
      for (const row of ["broadcast", "ham"] as const) {
        const [y, l0, l1] = g[row];
        let body: string;
        try {
          body = ruleBody(c.label(row));
        } catch {
          body = ruleBody(`.dial-row-label-${row}`); // the compact dial keeps the full one's position
        }
        const top = Number(/top:\s*([\d.]+)%/.exec(body)?.[1]);
        const center = (top / 100) * g.H;
        expect(center, `${c.name} ${row} label center`).toBeGreaterThanOrEqual(Math.min(y!, l0!));
        expect(center, `${c.name} ${row} label center`).toBeLessThanOrEqual(l1!);
      }
    }
  });

  // Value: protects=the dial's edge fade shows at each edge Dial.tsx can mark, and is no wider than the margin it keeps a needle clear of, so a needle left in view is never faded (#292); fails_when=a data-more value has no rule for the dial, or the fade is widened past EDGE_PX; why_new=#292 reuses the listen tabs' fade; seam=none; no_claim=how the fade looks (source text only)
  it("fades the dial's edges no wider than the needle's margin", () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const dial = readFileSync(new URL("../components/Dial.tsx", import.meta.url), "utf8");
    const edge = Number(/const EDGE_PX = (\d+);/.exec(dial)?.[1]);
    for (const more of ["start", "end", "both"]) {
      const body = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, sel]) =>
        sel!.split(",").some((s) => s.trim() === `.dial-scroll[data-more="${more}"]`),
      )?.[2];
      const widths = [...(body ?? "").matchAll(/(\d+)px/g)].map(([, px]) => Number(px));
      expect(widths.length, `the ${more} fade`).toBeGreaterThan(0);
      expect(Math.max(...widths), `the ${more} fade`).toBeLessThanOrEqual(edge);
    }
  });

  // Value: protects=a long station name under the readout is cut at the column's edge instead of running under the letter-keys switch, and Copy link's line (band, kind) stays one line that can't widen the column; fails_when=.readout-below goes back to an auto column (it grows to the whole name, so the ellipsis never starts), the name can't shrink, or the foot wraps or sets the column's width; why_new=owner's screenshot of "WWCR 3 Nashville, TN (United States) · English" over the switch (2026-12-23); seam=none; no_claim=real widths (source text only)
  it("cuts a long station name inside the readout's column", () => {
    expect(ruleBody(".readout-below")).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\)/);
    expect(ruleBody(".readout-station-name")).toMatch(/min-width:\s*0/);
    expect(ruleBody(".readout-station-name")).toMatch(/text-overflow:\s*ellipsis/);
    expect(ruleBody(".readout-foot")).toMatch(/contain:\s*inline-size/);
    expect(ruleBody(".readout-foot")).not.toMatch(/flex-wrap/);
    expect(ruleBody(".readout-kind-word")).toMatch(/white-space:\s*nowrap/);
  });

  // Value: protects=Strong signals now's list is a box of one height whatever it holds (#237, owner 2026-12-03: 4 rows, reading across, scrolling inside; plus 1.5rem that cuts through a 5th row's first line, owner 2026-12-04): every row one fixed height, its dB line kept to one line, the box 4 of them with their rule lines and 1.5rem more, overflow scrolling inside, and the presets' across-filling grid kept; fails_when=a row's height follows its content again, the box loses its height or scroll, or the list goes back to columns that can't scroll; why_new=the fixed-height box replaced held rows; seam=none; no_claim=real heights (measured in Chrome)
  it("makes Strong signals now's list a fixed box of 4 rows and a cut 5th", () => {
    const signalList = readFileSync(new URL("../components/SignalList.tsx", import.meta.url), "utf8");
    expect(signalList).toMatch(/"presets-list signals-list"/);
    expect(ruleBody(".presets-list")).toMatch(/display:\s*grid/);
    expect(ruleBody(".signals-list")).not.toMatch(/display:\s*block|columns:/);
    expect(ruleBody(".signals .preset-tune")).toMatch(/box-sizing:\s*border-box/);
    expect(ruleBody(".signals .preset-tune")).toMatch(/height:\s*var\(--signal-row\)/);
    expect(ruleBody(".signals")).toMatch(/--signal-li:\s*calc\(var\(--signal-row\) \+ 1px\)/);
    expect(ruleBody(".signals-list")).toMatch(/grid-auto-rows:\s*var\(--signal-li\)/);
    expect(ruleBody(".signals-list")).toMatch(/height:\s*calc\(4 \* var\(--signal-li\) \+ 1\.5rem\)/);
    expect(ruleBody(".signal-strength")).toMatch(/white-space:\s*nowrap/);
    expect(ruleBody(".signal-strength")).toMatch(/overflow:\s*hidden/);
    expect(ruleBody(".signals-list")).toMatch(/overflow-y:\s*auto/);
  });

  // Value: protects=the rest of the section can't change height either (#237): the note shares one grid cell with invisible copies of its longest wordings and takes no height of its own (contain: size), so a longer one is cut rather than growing the section (owner 2026-12-04), and the stand-in for Scan again before the first scan is invisible with the button's box; fails_when=the note's grid cell or the sizers' hiding goes, or the Scan again stand-in shows or loses its box; why_new=the fixed-height box; seam=none; no_claim=real heights (source text only)
  it("keeps Strong signals now's note and Scan again at one height", () => {
    expect(ruleBody(".signals-note")).toMatch(/display:\s*grid/);
    expect(ruleBody(".signals-note > *")).toMatch(/grid-area:\s*1 \/ 1/);
    expect(ruleBody(".signals-sizer")).toMatch(/visibility:\s*hidden/);
    expect(ruleBody('.signals-note > [role="status"]')).toMatch(/contain:\s*size/);
    expect(ruleBody('.signals-note > [role="status"]')).toMatch(/overflow:\s*hidden/);
    expect(ruleBody(".signals-again[data-held]")).toMatch(/visibility:\s*hidden/);
    expect(ruleBody(".signals-again")).toMatch(/display:\s*inline-block/);
    // The held rows, Show all and waiting-note holds they replace are gone.
    expect(css).not.toMatch(/signal-held|signals-more|data-waiting/);
  });

  // Value: protects=on phones a browser without field-sizing keeps the readout's 9.4ch box instead of the input's default width (wider than the screen); fails_when=width:auto on .readout-input moves outside @supports (field-sizing: content); why_new=review found this exact bug; seam=none; no_claim=how any browser renders it (source text only)
  it("only lets the readout shrink to its digits where field-sizing is supported", () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const shrinks = [...text.matchAll(/\.readout-input\s*\{[^}]*width:\s*auto/g)].map((m) => m.index!);
    // The scan really finds the phone rule.
    expect(shrinks.length).toBeGreaterThan(0);
    for (const at of shrinks) {
      const open = text.lastIndexOf("@supports (field-sizing: content)", at);
      expect(open, "width:auto outside @supports (field-sizing: content)").toBeGreaterThan(-1);
      // Still inside that block: more braces opened than closed between it and the rule.
      const between = text.slice(open, at);
      expect(between.split("{").length - between.split("}").length).toBeGreaterThan(0);
    }
  });

  // Value: protects=#102 owner decision D5: every live signal row's "heard" line holds one line's height from the first render (1.5em kept before 1lh for browsers without the lh unit) and never wraps, and on phones the cell may shrink so the line ends in an ellipsis instead of widening the row; fails_when=a duplicate-property cleanup drops the 1.5em fallback or puts it after 1lh, nowrap/ellipsis go, or the phone min-width:0 leaves the media block, so a badge arriving moves another station's Listen under a press; why_new=SignalStations.test checks the empty span exists but jsdom has no layout and nothing read these rules; seam=none; no_claim=how any browser renders it (source text only)
  it("reserves one unwrapped line for a signal row's heard badge", () => {
    const heard = ruleBody(".signals-heard");
    const fallback = heard.search(/min-height:\s*1\.5em\s*;/);
    const lh = heard.search(/min-height:\s*1lh\s*;/);
    expect(fallback, "min-height: 1.5em").toBeGreaterThan(-1);
    expect(lh, "min-height: 1lh after the 1.5em fallback").toBeGreaterThan(fallback);
    expect(heard).toMatch(/display:\s*block\s*;/);
    expect(heard).toMatch(/white-space:\s*nowrap\s*;/);
    expect(heard).toMatch(/overflow:\s*hidden\s*;/);
    expect(heard).toMatch(/text-overflow:\s*ellipsis\s*;/);
    expect(ruleBody(".signals .sched-strip tr > td")).toMatch(/min-width:\s*0\s*;/);
    // That shrink rule is the phone grid's: inside the max-width media block.
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const at = text.search(/(^|[}\s])\.signals \.sched-strip tr > td\s*\{/);
    const open = text.lastIndexOf("@media (max-width:", at);
    expect(open).toBeGreaterThan(-1);
    const between = text.slice(open, at);
    expect(between.split("{").length - between.split("}").length).toBeGreaterThan(0);
  });

  // Value: protects=the Signal stations table isn't capped at 34rem while the beacon and GhostNet strips keep it (#240); fails_when=the shared .sched-strip cap applies to Signal stations again, or the lift spreads to the shared rule; why_new=layout gap from the 2026-12-03 critique; seam=CSS text; no_claim=rendered width (browser check)
  it("lets Signal stations' tables span the column but keeps the shared strip cap", () => {
    expect(ruleBody(".sched-strip")).toMatch(/max-width:\s*34rem\s*;/);
    expect(ruleBody(".signals .sched-strip")).toMatch(/max-width:\s*none\s*;/);
  });

  // Value: protects=every Signal stations group table gets one frequency column width, so names line up down the section, and the phone grid drops it (#240 review); fails_when=the 9rem width goes or the ≤520px reset goes, fixing the grid's auto column; why_new=owner-approved review fix; seam=CSS text; no_claim=rendered alignment (browser check)
  it("gives Signal stations' frequency column one width on desktop and none on phones", () => {
    expect(ruleBody(".signals .sched-strip tr > th")).toMatch(/(^|[\s;])width:\s*9rem\s*;/);
    expect(declares(mediaBlock("(max-width: 520px)"), ".signals .sched-strip tr > th", /(^|[\s;])width:\s*auto\s*;/)).toBe(true);
  });

  // Value: protects=a renamed or deleted selector can't silently unstyle a component; fails_when=a component uses a class globals.css never defines; why_new=pre-gate had no lane for globals.css; seam=source text; no_claim=how anything looks
  it("defines every class the page and its components use", () => {
    const used = sources.flatMap((url) => classesIn(readFileSync(url, "utf8")));
    // The scan really reads the components, including the ternary form.
    expect(used).toEqual(expect.arrayContaining(["col-night", "status-back", "power-on", "dial-num-major"]));
    const missing = used.filter((name) => !new RegExp(`\\.${name}(?![\\w-])`).test(css));
    expect(missing).toEqual([]);
  });

  // Value: protects=every custom property read without a fallback (e.g. --glass-min, --ham-ink, --gutter) is declared, so no rule silently drops; fails_when=a token is renamed or removed on one side only; why_new=only class names were checked; seam=none; no_claim=that the declaration reaches the element through the cascade (source text only)
  it("declares every custom property it reads without a fallback", () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const declared = new Set([...text.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const read = new Set([...text.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].map((m) => m[1]!));
    // The scan really finds the dial's tokens.
    expect([...read]).toEqual(expect.arrayContaining(["--glass-min", "--ham-ink", "--gutter"]));
    expect([...read].filter((name) => !declared.has(name))).toEqual([]);
  });

  // Value: protects=phone-width rules that hide the host or clamp the name touch only table rows, not the map card that shares those classes; fails_when=a media rule names .receiver-host or .receiver-name without .receivers-table; why_new=no test read the media blocks; review found the map card losing its host; seam=none; no_claim=how a phone renders it (jsdom applies no media queries; source text only)
  it("scopes media rules for receiver names and hosts to the table", () => {
    const selectors: string[] = [];
    for (const m of css.matchAll(/@media[^{]*\{/g)) {
      // The block runs to its matching brace.
      let depth = 1;
      let i = m.index! + m[0].length;
      const start = i;
      for (; depth > 0; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
      const block = css.slice(start, i - 1).replace(/\/\*[\s\S]*?\*\//g, "");
      for (const rule of block.matchAll(/([^{}]+)\{/g)) selectors.push(...rule[1]!.split(",").map((s) => s.trim()));
    }
    const named = selectors.filter((s) => /\.receiver-(name|host)(?![\w-])/.test(s));
    // The scan really finds the phone rules.
    expect(named).toEqual(expect.arrayContaining([".receivers-table .receiver-host"]));
    expect(named.filter((s) => !s.includes(".receivers-table"))).toEqual([]);
  });

  // Value: protects=Listen/Stop holds its place in the header's first row whatever the strip says, so the button just pressed doesn't move while a receiver connects; fails_when=.console-header goes back to a wrapping flex row or the strip's column loses minmax(0, 1fr); why_new=design critique 2026-11-27 saw Stop wrap under the wordmark on a long "Listening via" line; seam=the strip's text is page.tsx's, tested there; no_claim=jsdom has no layout, so this reads the CSS and does not prove the rendered position
  it("keeps Listen/Stop in its own header column beside a strip that can shrink", () => {
    const header = ruleBody(".console-header");
    expect(header).toMatch(/display:\s*grid\s*;/);
    expect(header).toMatch(/grid-template-columns:\s*auto\s+minmax\(0,\s*1fr\)\s+auto\s*;/);
    // A strip that wraps its links to a second line grows the row; the button holds the top.
    expect(header).toMatch(/align-items:\s*start\s*;/);
  });

  // Value: protects=on a small tablet or narrow window the strip gets a row of its own instead of a ~100px column four lines deep, while Listen/Stop keeps the first row's right end; fails_when=the mid-width media block stops giving the button its own auto column or stops putting the strip on a full-width second row, or its breakpoint goes back to px so large text squeezes the strip's links under the button, or the ≤520px block stops returning .console-header to the wrapping flex row so phones get the grid instead of #106's stacked header; why_new=headless measure at 521px showed the three-column strip squeezed to ~100px, and nothing else asserts the phone override the owner chose; seam=none; no_claim=jsdom has no layout, so this reads the CSS and does not prove the rendered position or the 720px width is the best cut
  it("gives the header strip its own row between phone and desktop widths", () => {
    // In em, so with a larger default font the switch moves out with the wordmark and button.
    const block = /@media \(max-width: 45em\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1];
    expect(block, "the 45em (720px at 16px) media block").toBeDefined();
    expect(block).toMatch(/\.console-header\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto\s*;/);
    // The strip is placed on row 2, not given a two-row template, so a header without one gets no empty row.
    expect(block).not.toMatch(/grid-template-(areas|rows)/);
    const strip = /\.tuned-to\s*\{([^}]*)\}/.exec(block!)?.[1];
    expect(strip).toMatch(/grid-column:\s*1\s*\/\s*-1\s*;/);
    expect(strip).toMatch(/grid-row:\s*2\s*;/);
    // A phone keeps #106's stacked header: the 520px block puts the wrapping flex row back.
    const phone = /@media \(max-width: 520px\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1]?.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(phone, "the 520px media block").toBeDefined();
    const phoneHeader = /(?:^|\s)\.console-header\s*\{([^}]*)\}/.exec(phone!)?.[1];
    expect(phoneHeader, "the phone .console-header rule").toBeDefined();
    expect(phoneHeader).toMatch(/display:\s*flex\s*;/);
    expect(phoneHeader).toMatch(/flex-wrap:\s*wrap\s*;/);
  });

  // Value: protects=the page gets room at the bottom only for the bars that are up: none with no bar, 8rem for one, 14rem for both, and never because of the stack or its always-present status line, so no visitor gets a blank gap and the footer's Cookie settings never hides under a bar (ER-D5); fails_when=a padding rule keys on .bottom-notices or its children, the one-bar or two-bar rule goes, or the cookie bar keeps its own position: fixed inside the stack; why_new=#225 eng re-review ER-D5; seam=none; no_claim=jsdom has no layout, so real bar heights are checked locally (ER-D6)
  it("pads the page for the bars shown, never for the stack", () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const root of ["html", "body"]) {
      const prop = root === "html" ? "scroll-padding-bottom" : "padding-bottom";
      for (const one of [".update-notice", ".analytics-consent"]) {
        expect(declares(text, `${root}:has(${one})`, new RegExp(`${prop}:\\s*8rem`)), `${root} ${one} alone`).toBe(true);
      }
      expect(declares(text, `${root}:has(.update-notice):has(.analytics-consent)`, new RegExp(`${prop}:\\s*14rem`)), `${root} both bars`).toBe(true);
    }
    const padded = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => /padding-bottom/.test(body!)).map(([, sel]) => sel!);
    expect(padded.filter((sel) => /bottom-notices|visually-hidden|> \.analytics-consent/.test(sel))).toEqual([]);
    expect(ruleBody(".bottom-notices")).toMatch(/position:\s*fixed/);
    expect(ruleBody(".analytics-consent,\n.update-notice")).not.toMatch(/position/);
  });

  // Value: protects=on /owners and /signals the header's lone "skywave" link keeps its text width in the grid, so blank header space doesn't link home; fails_when=.owners-wordmark loses justify-self: start and the link stretches across the ≤720px grid's wide column; why_new=the Step 9 review found the stretch at 521-720px, which no test covered; seam=none; no_claim=jsdom has no layout, so this reads the CSS and does not prove the rendered click area
  it("keeps the secondary pages' wordmark link to its text width in the header grid", () => {
    expect(ruleBody(".owners-wordmark")).toMatch(/justify-self:\s*start\s*;/);
  });

  // Value: protects=between phone and desktop widths the readout's column (readout plus Copy link, #179) spans both control columns, and on phones drops back to the single column; fails_when=the 860px span-2 list or the 520px reset names the inner .readout form (as before #179) or drops .readout-col, so the readout and its station line squeeze into half the panel; why_new=#179 moved the grid item from .readout to .readout-col and no test read either media list; seam=none; no_claim=jsdom has no layout, so this reads the CSS and does not prove the rendered widths
  it("lets the readout's column span the controls' two columns at tablet width, one on phones", () => {
    const tablet = mediaBlock("(max-width: 860px)");
    expect(declares(tablet, ".controls", /grid-template-columns:\s*1fr 1fr\s*;/)).toBe(true);
    expect(declares(tablet, ".readout-col", /grid-column:\s*span 2\s*;/), ".readout-col spans both").toBe(true);
    expect(declares(mediaBlock("(max-width: 520px)"), ".readout-col", /grid-column:\s*auto\s*;/), "reset on phones").toBe(true);
  });

  // Value: protects=the Decode RTTY line keeps its height while the switch is hidden (AM, CW, #179), on touch too, so changing mode doesn't move the S-meter row and everything under it; fails_when=.decode-slot loses its one-line min-height, or leaves the coarse-pointer 44px list while .letter-keys (the switch inside it) stays, so the panel jumps ~20px on a tablet when USB is picked, or Copy link (.readout-copy) leaves that list and is a ~20px tap target on a touch tablet; why_new=#179 added the held slot and nothing read its rules; seam=none; no_claim=jsdom has no layout, so this reads the CSS and does not measure the panel
  it("holds the Decode RTTY line's height while the switch is hidden, at touch size too", () => {
    expect(ruleBody(".decode-slot")).toMatch(/min-height:\s*1lh\s*;/);
    const touch = mediaBlock("(max-width: 520px), (pointer: coarse)");
    // Copy link (#179, owner D3) is small text on its own line; on touch it gets the same 44px.
    for (const selector of [".letter-keys", ".decode-slot", ".readout-copy"]) {
      expect(declares(touch, selector, /min-height:\s*44px\s*;/), `${selector} at 44px on touch`).toBe(true);
    }
  });

  // Value: protects=the intro line (#177) keeps its taller version's height and shows one version, so the dial doesn't move 24px on a phone when the sentence switches (tuning off 10,000 kHz, saved tuning loading); fails_when=.console-intro stops being a grid, its spans leave the shared cell, or the aria-hidden version stops being hidden; why_new=the fix added the held height and nothing read its rules; seam=none; no_claim=jsdom has no layout, so this reads the CSS and does not measure the line
  it("holds the intro line at its taller version's height, showing one version", () => {
    expect(ruleBody(".console-intro")).toMatch(/display:\s*grid\s*;/);
    expect(ruleBody(".console-intro > span")).toMatch(/grid-area:\s*1\s*\/\s*1\s*;/);
    expect(ruleBody(".console-intro > span[aria-hidden]")).toMatch(/visibility:\s*hidden\s*;/);
  });

  // Value: protects=the idle waterfall strip grows to fit its line when it wraps on a narrow phone, not cutting it off (#238); fails_when=the shut screen stops being a grid, the picture or line leaves the shared cell, or the line goes back to absolute; why_new=nothing read these rules and jsdom applies no CSS; seam=none; no_claim=reads the CSS, does not measure the strip (jsdom has no layout, and 80px at 288px was a browser check)
  it("lets the idle waterfall strip grow to fit its wrapped line", () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const shut = ".waterfall:not([data-open])";
    expect(declares(text, `${shut} .waterfall-screen`, /display:\s*grid\s*;/), "shut screen is a grid").toBe(true);
    for (const child of [".waterfall-picture", ".waterfall-empty"]) {
      const selector = `${shut} .waterfall-screen > ${child}`;
      expect(declares(text, selector, /grid-area:\s*1\s*\/\s*1\s*;/), `${child} in the shared cell`).toBe(true);
    }
    expect(declares(text, `${shut} .waterfall-empty`, /position:\s*static\s*;/), "line in the flow").toBe(true);
  });

  // Value: protects=the open audio waterfall's "Nothing is playing" / "Tuning in…" line (#178) sits on the same dark chip as the wide view's notes, over the picture left after Stop; fails_when=the data-open selector leaves the chip rule, or the chip loses its --enamel-deep ground; why_new=Waterfall.test checks the span exists but jsdom applies no CSS and nothing read this rule; seam=none; no_claim=jsdom has no layout, so this reads the CSS and does not prove the chip's contrast over every picture
  it("puts the open waterfall's empty line on the wide view's chip", () => {
    for (const selector of [".waterfall[data-wide] .waterfall-empty > span", ".waterfall[data-open] .waterfall-empty > span"]) {
      const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(declares(text, selector, /background:\s*var\(--enamel-deep\)\s*;/), `${selector} on the chip`).toBe(true);
    }
  });

  // Value: protects=the decode panel's title and decoded text, and NAVTEX's header lines (#216), stay >= 4.5:1 on the page's --enamel ground (#178); fails_when=.decode-title, .decode-text, .navtex-header or .navtex-raw goes back to --ink (dark ink meant for the dial glass, ~1.1:1 here) or a token is retuned below AA (#227: in the dark and the light palette); why_new=no test read the decode panel's colours; seam=none; no_claim=computed from :root hex values on the body's --enamel only; source text, not rendering
  it.each(PALETTES)("keeps the decode panel's title and text at WCAG AA contrast on the page (%s)", (palette) => {
    for (const selector of [".decode-title", ".decode-text", ".navtex-header", ".navtex-raw"]) {
      const color = /(?:^|[\s;])color:\s*var\((--[\w-]+)\)/.exec(ruleBody(selector))?.[1];
      expect(color, `${selector} color`).toBeDefined();
      expect(contrast(token(color!, palette), token("--enamel", palette)), `${selector} ${color} on --enamel`).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Value: protects=decoded text in the panel's corners stays readable: a tall NAVTEX log isn't clipped into a stadium whose round ends hide the first and last characters of its top and bottom lines; fails_when=.decode-text goes back to --radius-knob (999px) or any radius past a few px; why_new=the pill radius shipped with #216 and cut off NAVTEX text on production; seam=none; no_claim=source text, not rendering; resolves the token from :root only
  it("keeps the decoded text box's corners square enough not to clip its text", () => {
    const radius = /border-radius:\s*([^;]+);/.exec(ruleBody(".decode-text"))?.[1]?.trim();
    expect(radius, ".decode-text border-radius").toBeDefined();
    const name = /var\((--[\w-]+)\)/.exec(radius!)?.[1];
    const value = name ? new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(ruleBody(":root"))?.[1]?.trim() ?? "" : radius!;
    expect(parseFloat(value), `.decode-text radius ${radius} = ${value}`).toBeLessThanOrEqual(8);
  });

  // Value: protects=Auto on a light device and an explicit Light choice show the same palette; fails_when=a token is added to or changed in one light block only; why_new=#227 needs the palette in two selectors (a media query can't share a rule with an attribute selector); seam=none; no_claim=which block a browser applies (source text only)
  it("keeps the two light palette blocks identical", () => {
    const decls = (body: string) => body.split(";").map((d) => d.trim()).filter(Boolean);
    const media = /:root:not\(\[data-theme="dark"\]\)\s*\{([^}]*)\}/.exec(mediaBlock("(prefers-color-scheme: light)"))?.[1];
    expect(media, "the Auto light block").toBeDefined();
    expect(decls(media!)).toEqual(decls(ruleBody(LIGHT)));
    expect(ruleBody(LIGHT)).toMatch(/color-scheme:\s*light\s*;/);
  });

  // Value: protects=the waterfall, spectrum, map, S-meter and map legend dots stay dark in light mode (#227 D1, D10, D17), and the canvases that read --wf-* from <html> get dark literals; fails_when=a screen container leaves the dark rule, a light block sets a --wf-* or --map-* token, a --wf-* stop becomes a var() alias (resolved on <html> to a light value), or a size token moves into the dark rule (a container would re-declare it and the media queries on :root would stop reaching it); why_new=#227 split :root into sizes and a dark palette shared with the screens; seam=Waterfall.tsx and AudioSpectrum.tsx read --wf-* from document.documentElement; no_claim=how a browser paints the screens
  it("keeps the instrument screens on the dark palette in every mode", () => {
    const { selectors, body } = darkRule();
    expect(selectors).toEqual(
      expect.arrayContaining([":root", ".waterfall-screen", ".audio-spectrum-screen", ".map-frame", ".smeter-track", ".key-night", ".key-beacon"]),
    );
    expect(body).toMatch(/color-scheme:\s*dark\s*;/);
    for (let i = 0; i <= 4; i++) expect(body, `--wf-${i} literal`).toMatch(new RegExp(`--wf-${i}:\\s*#[0-9a-fA-F]{6}\\s*;`));
    expect(ruleBody(LIGHT)).not.toMatch(/--(wf|map)-/);
    expect(body).not.toMatch(/--(map-height|tuning-bar-h|radius-[\w-]+|font-[\w-]+)\s*:/);
    // Every container in the list is a class the components really use.
    const used = new Set(sources.flatMap((url) => classesIn(readFileSync(url, "utf8"))));
    for (const s of selectors.filter((s) => s !== ":root")) expect(used.has(s.slice(1)), `${s} in a component`).toBe(true);
  });

  // Value: protects=the map's colors before the stylesheet is read (FALLBACK_TOKENS) match the dark palette the map really draws with, token by token, var() aliases followed; fails_when=a --map-* value or an aliased token (--glass, --lamp, --brass…) is retuned in globals.css but not in receiver-map-style.ts, or a new map token is added on one side only; why_new=eng re-review D26/E2: FALLBACK_TOKENS was kept equal by hand; seam=TOKEN_VARS names the CSS variable each token reads; no_claim=the light palette (the map stays dark) or rendered colors
  it("keeps the map's fallback colors equal to the dark palette", () => {
    const resolve = (name: string): string => {
      const value = rawToken(name, "dark");
      const alias = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
      return alias ? resolve(alias) : value;
    };
    const norm = (v: string) => v.toLowerCase().replace(/\s+/g, "");
    for (const [key, name] of Object.entries(TOKEN_VARS) as [keyof typeof TOKEN_VARS, string][]) {
      expect(norm(resolve(name)), `${key} (${name})`).toBe(norm(FALLBACK_TOKENS[key]));
    }
  });

  // Value: protects=DD3 the map toolbar holds one 44px row on wide screens and two (plus the row gap) at ≤520px, so the Center button appearing never pushes the map down on a phone where it wraps; fails_when=the phone rule is dropped or holds one row, or the row gap changes without the held height; why_new=TODOS "World map: hold the toolbar's second row on phones" (DD3 was shipped with one row); seam=globals.css text; no_claim=where the toolbar really wraps (a browser check)
  it("holds two map toolbar rows on phones", () => {
    expect(ruleBody(".map-tools")).toMatch(/min-height:\s*44px\s*;/);
    const gap = /gap:\s*(\d+)px/.exec(ruleBody(".map-tools"))?.[1];
    expect(gap, "row gap").toBe("8");
    expect(
      declares(mediaBlock("(max-width: 520px)"), ".map-tools", /min-height:\s*calc\(2 \* 44px \+ 8px\)\s*;/),
      "two rows and the gap held at ≤520px",
    ).toBe(true);
  });

  // Value: protects=the stylesheet's data-theme values and the head script's storage key come from lib/theme.ts; fails_when=either side renames a value or the key; why_new=#227 split the choice between CSS and a script; seam=THEME_SCRIPT is the only writer of data-theme before hydration; no_claim=the script running in a browser (lib/theme tests)
  it("reads the data-theme values lib/theme.ts writes", () => {
    const named = new Set([...css.matchAll(/data-theme="(\w+)"/g)].map((m) => m[1]!));
    expect([...named].sort()).toEqual(["dark", "light"]);
    for (const value of named) expect(THEMES).toContain(value);
    expect(THEME_SCRIPT).toContain(JSON.stringify(THEME_STORAGE_KEY));
  });

  // Value: protects=body, muted, bright, link, error and strong-signal text stays >= 4.5:1 on the page and panels in both palettes (#227 D3, D14, D16); fails_when=a light value is retuned below AA or a dark one drifts; why_new=only the decode panel's colors were checked on the page; seam=none; no_claim=text over a tint or an image (computed from token values)
  it.each(PALETTES)("keeps page text tokens at WCAG AA contrast on the page and panels (%s)", (palette) => {
    for (const fg of ["--text", "--muted", "--text-strong", "--lamp", "--danger", "--meter-mid"]) {
      for (const bg of ["--enamel", "--enamel-raised"]) {
        expect(contrast(token(fg, palette), token(bg, palette)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  // Value: protects=the #227 design decisions' new tokens: a pressed segment's text and its edge against the page and panels (D7), Listen's hover label (D6), a hovered table row's text (D11), checkbox and slider marks (D12) and, in light mode, the scrollbar thumb (D13); fails_when=a token is retuned below its bar or a rule stops using its token; why_new=new tokens in #227; seam=the dark scrollbar thumb is today's --rule, unchanged by D13; no_claim=rendered pixels or browser-drawn control parts
  it.each(PALETTES)("keeps the new state tokens readable (%s)", (palette) => {
    const t = (name: string) => token(name, palette);
    expect(contrast(t("--selected-fg"), t("--selected-bg")), "pressed segment text").toBeGreaterThanOrEqual(4.5);
    for (const bg of ["--enamel", "--enamel-raised"]) expect(contrast(t("--selected-bg"), t(bg)), `pressed segment on ${bg}`).toBeGreaterThanOrEqual(3);
    expect(contrast(t("--ink"), t("--brass-hover")), "Listen hovered").toBeGreaterThanOrEqual(4.5);
    expect(contrast(t("--text"), blend(t("--enamel"), rawToken("--row-hover", palette))), "hovered row").toBeGreaterThanOrEqual(4.5);
    expect(contrast(t("--accent"), t("--enamel")), "checkbox and slider").toBeGreaterThanOrEqual(3);
    if (palette === "light") expect(contrast(t("--scroll-thumb"), t("--enamel-deep")), "scrollbar thumb").toBeGreaterThanOrEqual(3);
    // The rules really use them.
    expect(ruleBody('.mode input:checked + span,\n.tuning-bar-mode[aria-pressed="true"]')).toMatch(/background:\s*var\(--selected-bg\)/);
    expect(ruleBody(".receivers-table tbody tr:hover td")).toMatch(/background:\s*var\(--row-hover\)/);
    expect([...css.matchAll(/accent-color:\s*var\((--[\w-]+)\)/g)].map((m) => m[1])).toEqual(["--accent", "--accent"]);
  });

  // Value: protects=the first and last segments of the mode buttons and the Theme switch get their rounded ends (and the first loses the -1px overlap); fails_when=the end rules go back to :first-child/:last-child, which the fieldset's hidden legend (its first child) keeps from ever matching the first segment; why_new=#227 review found the AM segment square-ended on the live site, and the Theme switch copied it; seam=page.tsx and ThemeControl.tsx put a legend first; no_claim=rendered corners (source text only)
  it("rounds a segmented fieldset's ends past its hidden legend", () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(declares(text, ".mode:first-of-type span", /border-radius:\s*var\(--radius-knob\) 0 0 var\(--radius-knob\)\s*;[\s\S]*margin-left:\s*0\s*;/)).toBe(true);
    expect(declares(text, ".mode:last-of-type span", /border-radius:\s*0 var\(--radius-knob\) var\(--radius-knob\) 0\s*;/)).toBe(true);
    expect(text).not.toMatch(/\.mode:(first|last)-child/);
    for (const file of ["./page.tsx", "../components/ThemeControl.tsx"]) {
      expect(readFileSync(new URL(file, import.meta.url), "utf8"), file).toMatch(/<fieldset className="modes[^"]*">\s*<legend/);
    }
  });

  // Value: protects=every font-size in globals.css uses a scale token or a listed exception; fails_when=a raw rem size is added, or a px/em size lands outside the listed exceptions; why_new=the scale drifted to 17 sizes (#241); seam=CSS text scan; no_claim=how it looks (browser check)
  it("sizes rem text only from the type scale tokens in :root", () => {
    const scale = ruleBody(":root");
    const steps = [...scale.matchAll(/(--fs-[\w-]+):\s*([\d.]+rem);/g)].map((m) => m[1]!);
    expect(steps).toEqual(expect.arrayContaining(["--fs-xs", "--fs-sm", "--fs-base", "--fs-md", "--fs-lg", "--fs-xl", "--fs-2xl"]));
    expect(steps).toEqual(expect.arrayContaining(["--fs-readout", "--fs-readout-narrow", "--fs-wordmark"]));
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(scale, "");
    const raw = [...text.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1]!.trim()).filter((v) => /rem/.test(v) && !/^var\(--fs-[\w-]+\)$/.test(v));
    expect(raw).toEqual([]);
    for (const [, name] of text.matchAll(/font-size:\s*var\((--fs-[\w-]+)\)/g)) expect(steps, name).toContain(name);
    // px and em sizes stay on DESIGN.md's "outside the scale on purpose" list: the 16px base, the dial's SVG text, inline code.
    const exceptions = ["html, body", ".dial-row-label", ".dial[data-compact] .dial-num-major", ".dial-num", ".dial-num-major", ".dial-band text", ".owners-body code"];
    const outside = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, , body]) => /font-size:\s*[\d.]+(?:px|em)\s*;/.test(body!))
      .map(([, selectors]) => selectors!.trim().replace(/\s+/g, " "))
      .filter((selectors) => !exceptions.includes(selectors));
    expect(outside).toEqual([]);
  });

  // Value: protects=page text never uses the dial's glass color, which is 1.1:1 on the light page (#227 D16); fails_when=a new heading or hover rule writes color: var(--glass) instead of --text-strong; why_new=#227 found 21 such rules; seam=the map legend's night dot keeps --glass on its dark chip (D17); no_claim=fills and strokes on the dial
  it("keeps page text off the dial's glass color", () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const glassText = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, , body]) => /(?:^|[\s;])color:\s*var\(--glass\)/.test(body!))
      .flatMap(([, sels]) => sels!.split(",").map((s) => s.trim()));
    expect(glassText).toEqual([".key-night"]);
  });
});
