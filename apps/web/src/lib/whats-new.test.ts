import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compareVersions } from "./release-watch";
import { entryDate, LATEST_LISTENER_RELEASE, WHATS_NEW } from "./whats-new";

// Repo-relative: VERSION and CHANGELOG.md live at the root, four levels above this file.
const REPO = new URL("../../../../", import.meta.url);
const version = readFileSync(new URL("VERSION", REPO), "utf8").trim();
const changelog = readFileSync(new URL("CHANGELOG.md", REPO), "utf8");
const released = new Map(
  [...changelog.matchAll(/^## \[([^\]]+)\] - (\d{4}-\d{2}-\d{2})/gm)].map(([, v, date]) => [v!, date!]),
);

describe("whats-new", () => {
  // Value: protects=every what's-new entry is a real release, dated as its CHANGELOG heading, so a /ship re-bump that renumbers the heading but not the entry fails CI instead of showing a release that never shipped; fails_when=an entry's version has no CHANGELOG heading, its date differs, or it is above VERSION; why_new=#225 (D5, D15); seam=reads the files; no_claim=the entry's wording matches the release
  it("matches each entry to a CHANGELOG heading with the same date, none above VERSION", () => {
    expect(WHATS_NEW.length).toBeGreaterThan(0);
    for (const entry of WHATS_NEW) {
      expect(released.get(entry.version), `${entry.version} in CHANGELOG.md`).toBe(entry.date);
      expect(compareVersions(entry.version, version), `${entry.version} not above VERSION ${version}`).toBeLessThanOrEqual(0);
    }
  });

  // Value: protects=the list reads newest first and its first entry is the release the update bar compares (LATEST_LISTENER_RELEASE), so "new features" never goes by an older entry; fails_when=an entry is inserted out of order, a version repeats, or LATEST_LISTENER_RELEASE stops being the first; why_new=#225; seam=none; no_claim=none beyond protects
  it("lists entries newest first and names the newest as the latest release", () => {
    expect(LATEST_LISTENER_RELEASE).toBe(WHATS_NEW[0]!.version);
    for (let i = 1; i < WHATS_NEW.length; i++) {
      expect(compareVersions(WHATS_NEW[i - 1]!.version, WHATS_NEW[i]!.version), `${WHATS_NEW[i]!.version} below the one before`).toBe(1);
    }
  });

  // Value: protects=a Details link always points at a real issue number, and an entry may have none (DR-D9); fails_when=an issue is 0, negative, fractional or a string; why_new=#225 design review; seam=none; no_claim=the issue exists on GitHub
  it("gives any issue as a positive whole number", () => {
    for (const entry of WHATS_NEW) {
      expect(entry.title.trim() && entry.body.trim(), `${entry.version} title and body`).toBeTruthy();
      if (entry.issue === undefined) continue;
      expect(Number.isInteger(entry.issue) && entry.issue > 0, `${entry.version} issue ${entry.issue}`).toBe(true);
    }
  });

  // Value: protects=dates read "2 Dec 2026" in every time zone; fails_when=the date is parsed as UTC midnight and shown a day early west of Greenwich; why_new=#225 (DR-D5); seam=none; no_claim=locale-specific formats
  it("shows a date as day, short month and year", () => {
    expect(entryDate("2026-12-02")).toBe("2 Dec 2026");
    expect(entryDate("2026-01-30")).toBe("30 Jan 2026");
  });
});
