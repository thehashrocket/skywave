import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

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
});
