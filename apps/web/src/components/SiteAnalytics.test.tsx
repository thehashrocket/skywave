// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BeforeSendEvent } from "@vercel/analytics/next";

// The beforeSend the page hands Vercel Web Analytics, captured from its props.
let beforeSend: ((e: BeforeSendEvent) => BeforeSendEvent | null) | undefined;
vi.mock("@vercel/analytics/next", () => ({
  Analytics: (props: { beforeSend?: typeof beforeSend }) => {
    beforeSend = props.beforeSend;
    return null;
  },
}));

const { SiteAnalytics } = await import("./SiteAnalytics");

afterEach(cleanup);

describe("SiteAnalytics", () => {
  // Value: protects=Vercel Web Analytics is given a beforeSend that drops a share link's preset list from each page address, pageviews and custom events alike (#97 review: analytics, owner chose the filter); fails_when=layout mounts Analytics without it, or the filter keeps the #presets fragment; why_new=/gstack-ship run 2 owner review; seam=@vercel/analytics/next mocked to capture props; no_claim=what Vercel's remote collector does with the address
  it("strips a presets link from the addresses analytics report", () => {
    render(<SiteAnalytics />);
    expect(beforeSend).toBeTypeOf("function");
    expect(beforeSend!({ type: "pageview", url: "https://skywavehf.com/?f=9580#presets=1.abc" })).toEqual({
      type: "pageview",
      url: "https://skywavehf.com/?f=9580",
    });
    expect(beforeSend!({ type: "event", url: "https://skywavehf.com/#presets=1.x" })?.url).toBe("https://skywavehf.com/");
  });
});
