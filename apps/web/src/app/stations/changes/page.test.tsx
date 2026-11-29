// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChangeSet } from "@/server/eibi-changes";

// The log as the page reads it; the read and its cache have their own tests (server/eibi-changes.test.ts).
const log: { set: ChangeSet | null } = { set: null };
vi.mock("@/server/eibi-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/eibi-changes")>()),
  recentChanges: async () => log.set,
}));

const { default: ScheduleChanges } = await import("./page");

const T0 = Date.parse("2026-12-01T12:00:00Z");

afterEach(() => {
  cleanup();
  log.set = null;
  vi.useRealTimers();
});

describe("/stations/changes (#127)", () => {
  // Value: protects=#127 an empty log says whether tracking has begun (and since when) rather than showing a blank page or the outage text, and once tracking is older than the 30 days kept it says "in the last 30 days", never a quiet history it no longer has; fails_when=the trackedSince branches swap, an empty log reads as an outage, or pruned changes read as none since tracking began; why_new=#127 red-team finding on the pruned empty state; seam=recentChanges mocked, clock faked; no_claim=the database read
  it("says when nothing has changed, and since when", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0 + 5 * 24 * 60 * 60_000);
    log.set = { trackedSince: null, entries: [] };
    render(await ScheduleChanges());
    expect(screen.getByText("No changes recorded yet.")).toBeTruthy();
    cleanup();
    log.set = { trackedSince: T0, entries: [] };
    render(await ScheduleChanges());
    expect(screen.getByText("No changes since skywave began tracking them on 1 Dec 2026.")).toBeTruthy();
    expect(screen.queryByText(/can.t be loaded/)).toBeNull();
    cleanup();
    vi.setSystemTime(T0 + 31 * 24 * 60 * 60_000);
    render(await ScheduleChanges());
    expect(screen.getByText("No changes in the last 30 days.")).toBeTruthy();
  });

  // Value: protects=#127 a season switch shows as its one line, and a station with more than five changes in one refresh lists five and counts the rest; fails_when=a season entry crashes or is dropped, or a long station floods the list; why_new=no page test renders a season entry or over five lines; seam=recentChanges mocked; no_claim=layout
  it("shows a season switch as one line and caps a station's lines", async () => {
    const base = { at: T0, refreshHash: "h1", season: "b26" };
    const added = (khz: number) => ({ kind: "added" as const, slot: { khz, start: 360, end: "420", days: "", lang: "E", target: "Eu", mode: "AM" } });
    log.set = {
      trackedSince: T0,
      entries: [
        { ...base, kind: "season", switch: { from: "a26", to: "b26", stationsBefore: 2, stationsAfter: 1204, stationsNew: 31, stationsDropped: 20 } },
        { ...base, kind: "changed", slug: "bbc", name: "BBC", changes: [6000, 7000, 8000, 9000, 10000, 11000, 12000].map(added) },
      ],
    };
    render(await ScheduleChanges());
    const section = screen.getByRole("region", { name: "1 Dec 2026, 12:00 UTC" });
    expect(section.textContent).toContain(
      "EiBi's winter 2026–27 schedule replaced its summer 2026 one: 1,204 stations, 31 new, 20 no longer listed.",
    );
    expect(screen.getByText("Added 10000 kHz, 0600–0700 UTC")).toBeTruthy();
    expect(screen.queryByText("Added 11000 kHz, 0600–0700 UTC")).toBeNull();
    expect(screen.getByText("and 2 more")).toBeTruthy();
    expect(screen.getByRole("link", { name: "BBC" }).getAttribute("href")).toBe("/stations/bbc");
  });
});
