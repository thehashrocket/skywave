// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StationRow } from "@/lib/station-map-model";
import { MapStationRows, SITE_ROWS, siteNote } from "./MapStationRows";

afterEach(cleanup);

const row = (i: number, khz = 6_000 + i * 5): StationRow => ({
  key: `s|${i}`,
  khz,
  station: `Station ${i}`,
  listed: `Station ${i}`,
  lang: "E",
  language: "English",
  minutesLeft: null,
  drm: false,
  href: `/stations/s${i}`,
});

describe("MapStationRows", () => {
  // Value: protects=D21 a busy site shows 8 rows then "Show all N", which expands in place; the dial's rows are marked (DD5 lamp); a never-ending catalog row shows no countdown; fails_when=a site floods the card, Show all is missing or miscounted, or "null min left" appears; why_new=D21, DD5, DD18; seam=none; no_claim=row order (siteRows tests)
  it("shows eight rows, then all on request, marking the dial's", () => {
    const rows = Array.from({ length: 11 }, (_, i) => row(i));
    const { container } = render(
      <MapStationRows
        site={{ key: "eibi:x", label: "Nauen, Germany", confidence: "known" }}
        rows={rows}
        khz={6_000}
        onTune={vi.fn()}
      />,
    );
    expect(screen.getByRole("heading", { name: "Nauen, Germany" })).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(SITE_ROWS);
    expect(container.querySelectorAll("[data-dial]")).toHaveLength(1);
    expect(container.textContent).not.toContain("min left");
    fireEvent.click(screen.getByRole("button", { name: "Show all 11" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(11);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });

  // Value: protects=a double-click on Tune starts one run, not two (a second run would report the first as left in #61); fails_when=every click of a double-click calls onTune; why_new=/review cycle 2 (adversarial: no double-click guard); seam=none; no_claim=the run itself (page tests)
  it("tunes once on a double-click", () => {
    const onTune = vi.fn();
    render(
      <MapStationRows
        site={{ key: "eibi:x", label: "Nauen, Germany", confidence: "known" }}
        rows={[row(1)]}
        khz={6_000}
        onTune={onTune}
      />,
    );
    const tune = screen.getByRole("button", { name: /^Tune to Station 1/ });
    fireEvent.click(tune, { detail: 1 });
    fireEvent.click(tune, { detail: 2 });
    expect(onTune).toHaveBeenCalledTimes(1);
  });

  // Value: protects=a keyboard user who presses Show all lands on the first row it revealed, not the page top (the button goes away); fails_when=focus is left on the removed button and falls to body; why_new=feature-dev review (focus lost on Show all); seam=none; no_claim=screen reader announcement of the new rows
  it("moves focus to the first revealed row on Show all", () => {
    const rows = Array.from({ length: 11 }, (_, i) => row(i));
    render(
      <MapStationRows
        site={{ key: "eibi:x", label: "Nauen, Germany", confidence: "known" }}
        rows={rows}
        khz={6_000}
        onTune={vi.fn()}
      />,
    );
    const more = screen.getByRole("button", { name: "Show all 11" });
    more.focus();
    fireEvent.click(more);
    expect(document.activeElement).toBe(screen.getByRole("link", { name: /^Station 8/ }));
  });

  // Value: protects=DD21/D25 the precision note under a site's heading; fails_when=an approximate or country-only site reads as exact; why_new=DD21, D25; seam=none; no_claim=none
  it("notes approximate and country-only sites", () => {
    expect(siteNote({ confidence: "known" })).toBeNull();
    expect(siteNote({ confidence: "approx" })).toBe("Approximate location");
    expect(siteNote({ confidence: "country" })).toBe("Country only: exact site unknown");
  });
});
