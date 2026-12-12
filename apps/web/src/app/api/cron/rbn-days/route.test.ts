import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const saveRbnDays = vi.fn();
vi.mock("@/server/routers/beacons", () => ({ saveRbnDays }));
const { GET } = await import("./route");

const call = (auth?: string) =>
  GET(new Request("https://skywave.test/api/cron/rbn-days", { headers: auth ? { authorization: auth } : {} }));

describe("RBN days cron", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    saveRbnDays.mockReset();
    vi.restoreAllMocks();
  });

  // Value: protects=only Vercel's cron (Authorization: Bearer $CRON_SECRET) can make the server download RBN's 6 MB files: a missing or wrong bearer, or any call while CRON_SECRET is unset, gets 401 and downloads nothing; fails_when=an unset secret lets every caller through, or the check is skipped; why_new=#273 (cron-saved RBN days); seam=saveRbnDays mocked; no_claim=Vercel sending the header
  it("refuses any caller without the cron secret", async () => {
    vi.stubEnv("CRON_SECRET", undefined);
    expect((await call("Bearer undefined")).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "s3cret");
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
    expect(saveRbnDays).not.toHaveBeenCalled();
  });

  // Value: protects=an authorized run returns what was saved, failed and left as JSON; a run where days were missing and none saved answers 502 with the reasons, so Vercel's cron log shows it; nothing missing is a 200; fails_when=a run that saved nothing reports success, or an error escapes without its reason; why_new=#273; seam=saveRbnDays mocked; no_claim=what Vercel does with a 502
  it("reports what it saved, and 502 when nothing could be", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const some = { saved: ["2026-12-11"], failed: [{ day: "2026-12-10", reason: "HTTP 502" }], kept: 6, left: [] };
    saveRbnDays.mockResolvedValueOnce(some);
    let res = await call("Bearer s3cret");
    expect([res.status, await res.json()]).toEqual([200, some]);
    const none = { saved: [], failed: [], kept: 8, left: [] };
    saveRbnDays.mockResolvedValueOnce(none);
    expect((await call("Bearer s3cret")).status).toBe(200);
    const down = { saved: [], failed: [{ day: "2026-12-11", reason: "RBN's file for 2026-12-11: HTTP 503" }], kept: 7, left: [] };
    saveRbnDays.mockResolvedValueOnce(down);
    res = await call("Bearer s3cret");
    expect([res.status, await res.json()]).toEqual([502, down]);
    saveRbnDays.mockRejectedValueOnce(new Error("db down"));
    res = await call("Bearer s3cret");
    expect([res.status, await res.json()]).toEqual([502, { status: "failed", reason: "db down" }]);
  });

  // Value: protects=Vercel calls this route twice a day (01:45 and 13:45 UTC, after RBN posts and after the skimmer cron), so a day is saved without visitors and a failed morning run is retried; fails_when=vercel.json drops an entry, points at another path, or both runs share one time; why_new=#273; seam=reads apps/web/vercel.json as text; no_claim=Vercel running it
  it("is scheduled twice a day", () => {
    const config = JSON.parse(readFileSync(new URL("../../../../../vercel.json", import.meta.url), "utf8"));
    expect(config.crons.filter((c: { path: string }) => c.path === "/api/cron/rbn-days")).toEqual([
      { path: "/api/cron/rbn-days", schedule: "45 1 * * *" },
      { path: "/api/cron/rbn-days", schedule: "45 13 * * *" },
    ]);
  });
});
