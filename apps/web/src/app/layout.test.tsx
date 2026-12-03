import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { THEME_SCRIPT } from "@/lib/theme";
import RootLayout from "./layout";

describe("RootLayout", () => {
  // Value: protects=every page's <head> carries the #227 theme script inline, verbatim and ahead of the stylesheet links, so a saved Light or Dark applies before first paint; fails_when=the <script> is dropped from the layout, moved into <body> or after the stylesheets, or loads its text from elsewhere; why_new=theme.test.ts runs THEME_SCRIPT as a string, nothing checked the layout ships it; seam=none; no_claim=first-paint timing in a real browser or Next's own stylesheet injection (static server markup only)
  it("puts the theme script inline in <head>, before the stylesheets", () => {
    const html = renderToStaticMarkup(<RootLayout>{null}</RootLayout>);
    const head = /<head>([\s\S]*?)<\/head>/.exec(html)?.[1];
    expect(head, "a <head>").toBeDefined();
    const script = head!.indexOf(`<script>${THEME_SCRIPT}</script>`);
    expect(script, "the theme script, verbatim").toBeGreaterThanOrEqual(0);
    expect(script).toBeLessThan(head!.indexOf('rel="stylesheet"'));
  });
});
