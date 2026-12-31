import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { THEME_SCRIPT } from "@/lib/theme";

vi.mock("@/components/UpdateNotice", () => ({ UpdateNotice: () => <i data-bar="update" /> }));
vi.mock("@/components/SiteAnalytics", () => ({ SiteAnalytics: () => null }));
vi.mock("@/lib/trpc", () => ({ Providers: ({ children }: { children: ReactNode }) => <>{children}</> }));

const { default: RootLayout } = await import("./layout");

describe("RootLayout", () => {
  // Value: protects=the update bar is the only thing in the fixed .bottom-notices stack, so a first visit's screen has nothing over it (#294); fails_when=the bar is moved out of the stack, or another bar joins it; why_new=#225 eng re-review ER-D7, narrowed when the cookie bar went (#294); seam=the bar mocked to a marker element, static render; no_claim=the bar's real rendering or layout (checked locally with ?update-bar=, ER-D6)
  it("keeps the update bar alone in the bottom stack", () => {
    const html = renderToStaticMarkup(<RootLayout>page</RootLayout>);
    const stack = /<div class="bottom-notices">([\s\S]*?)<\/div>/.exec(html)?.[1];
    expect(stack).toBe('<i data-bar="update"></i>');
    expect(html.match(/data-bar=/g)).toHaveLength(1);
  });

  // Value: protects=every page's <head> carries the #227 theme script inline, verbatim and ahead of the stylesheet links, so a saved Light or Dark applies before first paint; fails_when=the <script> is dropped from the layout, moved into <body> or after the stylesheets, or loads its text from elsewhere; why_new=theme.test.ts runs THEME_SCRIPT as a string, nothing checked the layout ships it; seam=the update bar, analytics and tRPC providers mocked (they render nothing in <head>); no_claim=first-paint timing in a real browser or Next's own stylesheet injection (static server markup only)
  it("puts the theme script inline in <head>, before the stylesheets", () => {
    const html = renderToStaticMarkup(<RootLayout>{null}</RootLayout>);
    const head = /<head>([\s\S]*?)<\/head>/.exec(html)?.[1];
    expect(head, "a <head>").toBeDefined();
    const script = head!.indexOf(`<script>${THEME_SCRIPT}</script>`);
    expect(script, "the theme script, verbatim").toBeGreaterThanOrEqual(0);
    expect(script).toBeLessThan(head!.indexOf('rel="stylesheet"'));
  });
});
