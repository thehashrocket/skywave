// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StationRow } from "@/lib/station-pages";

const state = { now: null as number | null };
vi.mock("@/lib/use-server-tick", () => ({ useServerTick: () => state.now }));

const { StationSchedule } = await import("./StationSchedule");

const row = (over: Partial<StationRow>): StationRow => ({
  khz: 9410,
  start: 360,
  end: 420,
  days: "",
  lang: "E",
  targets: ["Eu"],
  drm: false,
  mode: "am",
  ...over,
});

const rows = [
  row({ khz: 5875, start: 720, end: 780, days: "Mo-Fr", targets: ["Eu", "ME"] }),
  row({ khz: 9410, start: 360, end: 420, from: "2510" }),
  row({ khz: 3955, drm: true, from: "0111", to: "3103" }),
];

afterEach(() => {
  cleanup();
  state.now = null;
});

describe("StationSchedule (#129)", () => {
  // Value: protects=#129 until the page knows the server's time (and in the server's HTML) the table shows UTC only: no "on now", no local column, so a cached page never carries a stale status or another visitor's zone; every row still shows its frequency, window, days, languages and target names; fails_when=the server HTML says what's on, or a hydration mismatch from the local zone; why_new=#129 page; seam=useServerTick mocked; no_claim=layout
  it("shows UTC only until the clock is known", () => {
    render(<StationSchedule name="BBC" slug="bbc" rows={rows} targetNames={{ Eu: "Europe", ME: "Middle East" }} />);
    expect(screen.queryByText(/Scheduled now|Nothing scheduled/)).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Your time" })).toBeNull();
    const first = screen.getAllByRole("row")[1]!;
    expect(first.textContent).toContain("5,875 kHz");
    expect(first.textContent).toContain("1200–1300 UTC Mo-Fr");
    expect(first.textContent).toContain("English");
    expect(first.textContent).toContain("Europe, Middle East");
  });

  // Value: protects=#129 each row's Listen opens skywave tuned there with pick=1, while a DRM row says it can't be heard here and has no Listen (a KiwiSDR can't decode DRM); its date window reads in words, a start-only one (EiBi persistence 6) as "from"; fails_when=a DRM row offers a Listen that plays noise, Listen drops pick=1, or a start-only date is dropped (Codex structured review); why_new=#129 owner: DRM rows shown without Listen; seam=useServerTick mocked; no_claim=none
  it("offers Listen on each row but DRM ones", () => {
    render(<StationSchedule name="BBC" slug="bbc" rows={rows} targetNames={{}} />);
    const listen = screen.getAllByRole("link", { name: /^Listen to BBC/ });
    expect(listen.map((a) => a.getAttribute("href"))).toEqual(["/?f=5875&m=am&pick=1&st=bbc", "/?f=9410&m=am&pick=1&st=bbc"]);
    const drm = screen.getAllByRole("row")[3]!;
    expect(within(drm).queryByRole("link")).toBeNull();
    expect(drm.textContent).toContain("DRM");
    expect(drm.textContent).toContain("can’t be heard here");
    expect(drm.textContent).toContain("1 Nov to 31 Mar");
    expect(screen.getAllByRole("row")[2]!.textContent).toContain("from 25 Oct");
  });

  // Value: protects=#129 once the clock is known, the rows scheduled now are marked and summed up above the table, and each window gets the visitor's time; fails_when=the on-now check ignores days or the window, or no local time shows; why_new=#129 page; seam=useServerTick mocked; no_claim=the device's zone (jsdom's)
  it("marks what's on now and adds the visitor's time", () => {
    // A Wednesday, 06:30 UTC: the 0600–0700 daily rows are on, the weekday 1200 one isn't.
    state.now = Date.parse("2026-11-25T06:30:00Z");
    render(<StationSchedule name="BBC" slug="bbc" rows={rows} targetNames={{}} />);
    expect(document.querySelector(".signal-status")!.textContent).toBe("Scheduled now on 9,410 kHz, 3,955 kHz.");
    expect(screen.getByRole("columnheader", { name: "Your time" })).toBeTruthy();
    const body = screen.getAllByRole("row").slice(1);
    const daily = body.find((r) => r.textContent!.includes("9,410 kHz"));
    const weekday = body.find((r) => r.textContent!.includes("5,875 kHz"));
    expect(daily!.textContent).toContain("On now");
    expect(weekday!.textContent).not.toContain("On now");
    cleanup();
    state.now = Date.parse("2026-11-25T08:00:00Z");
    render(<StationSchedule name="BBC" slug="bbc" rows={rows} targetNames={{}} />);
    expect(screen.getByText("Nothing scheduled at this minute.")).toBeTruthy();
  });

  // Value: protects=a visitor who lands on a station page can play what's scheduled now in one tap from the summary, and finds those rows at the top of a long table (engagement review #5); a DRM-only frequency stays plain text; before the clock is known the order is EiBi's, so server HTML and first render agree; fails_when=the summary's kHz aren't links, link to the wrong row or to a DRM one, on-now rows stay where EiBi put them, or the order changes before the clock is known; why_new=the summary named frequencies with no way to play them, and on-now rows could be hundreds of rows down; seam=useServerTick mocked; no_claim=that the station is really on the air (EiBi is a schedule)
  it("links what's scheduled now and lists it first", () => {
    render(<StationSchedule name="BBC" slug="bbc" rows={rows} targetNames={{}} />);
    const khzOrder = () => screen.getAllByRole("row").slice(1).map((r) => r.querySelector(".signal-freq")!.textContent!.slice(0, 9));
    expect(khzOrder()).toEqual(["5,875 kHz", "9,410 kHz", "3,955 kHz"]);
    cleanup();
    state.now = Date.parse("2026-11-25T06:30:00Z");
    render(<StationSchedule name="BBC" slug="bbc" rows={rows} targetNames={{}} />);
    expect(khzOrder()).toEqual(["9,410 kHz", "3,955 kHz", "5,875 kHz"]);
    const status = document.querySelector(".signal-status") as HTMLElement;
    const links = within(status).getAllByRole("link");
    expect(links.map((a) => [a.getAttribute("aria-label"), a.getAttribute("href")])).toEqual([
      ["Listen to BBC on 9,410 kHz", "/?f=9410&m=am&pick=1&st=bbc"],
    ]);
    expect(status.textContent).toContain("3,955 kHz");
  });
});
