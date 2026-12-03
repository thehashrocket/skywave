import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { THEME_SCRIPT } from "@/lib/theme";

vi.mock("@/components/UpdateNotice", () => ({ UpdateNotice: () => <i data-bar="update" /> }));
vi.mock("@/components/AnalyticsConsent", () => ({ AnalyticsConsent: () => <i data-bar="consent" /> }));
vi.mock("@/components/SiteAnalytics", () => ({ SiteAnalytics: () => null }));
vi.mock("@/lib/trpc", () => ({ Providers: ({ children }: { children: ReactNode }) => <>{children}</> }));

const { default: RootLayout } = await import("./layout");

describe("RootLayout", () => {
  // Value: protects=the update bar and the cookie bar both sit in the one fixed .bottom-notices stack, update bar first, so they stack instead of overlapping (DR-D3, ER-D2); fails_when=either bar is moved out of the stack or the order flips; why_new=#225 eng re-review ER-D7; seam=both bars mocked to marker elements, static render; no_claim=the bars' real rendering or layout (checked locally with ?update-bar=, ER-D6)
  it("puts the update bar above the cookie bar in the bottom stack", () => {
    const html = renderToStaticMarkup(<RootLayout>page</RootLayout>);
    const stack = /<div class="bottom-notices">([\s\S]*?)<\/div>/.exec(html)?.[1];
    expect(stack).toBe('<i data-bar="update"></i><i data-bar="consent"></i>');
    expect(html.match(/data-bar=/g)).toHaveLength(2);
  });

  // Value: protects=every page's <head> carries the #227 theme script inline, verbatim and ahead of the stylesheet links, so a saved Light or Dark applies before first paint; fails_when=the <script> is dropped from the layout, moved into <body> or after the stylesheets, or loads its text from elsewhere; why_new=theme.test.ts runs THEME_SCRIPT as a string, nothing checked the layout ships it; seam=the bars, analytics and tRPC providers mocked (they render nothing in <head>); no_claim=first-paint timing in a real browser or Next's own stylesheet injection (static server markup only)
  it("puts the theme script inline in <head>, before the stylesheets", () => {
    const html = renderToStaticMarkup(<RootLayout>{null}</RootLayout>);
    const head = /<head>([\s\S]*?)<\/head>/.exec(html)?.[1];
    expect(head, "a <head>").toBeDefined();
    const script = head!.indexOf(`<script>${THEME_SCRIPT}</script>`);
    expect(script, "the theme script, verbatim").toBeGreaterThanOrEqual(0);
    expect(script).toBeLessThan(head!.indexOf('rel="stylesheet"'));
  });
});
