import { describe, expect, it, vi } from "vitest";
import { BUILD_HEADER, RELEASE_HEADER } from "@/lib/release-watch";
import { REMEASURE_PATH, SERVER_MS_HEADER, measureFromResponse } from "@/lib/server-clock";
import { LATEST_LISTENER_RELEASE } from "@/lib/whats-new";

vi.mock("@/server/db", () => ({ db: {} }));

const { GET, POST } = await import("./route");

describe("the tRPC route's server time", () => {
  // Value: protects=every tRPC reply, the clock's HEAD and an error alike, carries the server's time in ms, fresh, so the page measures to half the round trip instead of the Date header's whole seconds; fails_when=the route stops stamping, stamps only successes, or the HEAD path stops reaching tRPC; why_new=ms precision (owner, scheduled-clock round); seam=db mocked, route handler called directly; no_claim=what Vercel's edge adds (HEAD on production gave 204 with age 0, x-vercel-cache MISS)
  it("stamps the clock's HEAD and an error reply with the time", async () => {
    const before = Date.now();
    // Next answers HEAD with the GET export.
    const head = await GET(new Request(`http://skywave.test${REMEASURE_PATH}`, { method: "HEAD" }));
    const missing = await POST(new Request("http://skywave.test/api/trpc/nope", { method: "POST", body: "{}" }));
    const after = Date.now();
    expect(head.status).toBe(204);
    expect(missing.ok).toBe(false);
    for (const res of [head, missing]) {
      const stamped = Number(res.headers.get(SERVER_MS_HEADER));
      expect(stamped).toBeGreaterThanOrEqual(before);
      expect(stamped).toBeLessThanOrEqual(after);
      expect(measureFromResponse(res.headers, before, after)!.error).toBe((after - before) / 2);
    }
  });

  // Value: protects=the clock's HEAD and an error reply both carry the deployment's build and newest what's-new release beside an unchanged x-server-ms, so a tab on any page learns of a new deploy; and local dev (no build id) sends neither; fails_when=the headers ride only successes, replace the time stamp, or go out with an empty build; why_new=#225 (D12, D13); seam=db mocked, env stub, route handler called directly; no_claim=what Vercel's edge does to custom headers (the TODOS.md live check)
  it("stamps the build and release beside the time, only with a build id", async () => {
    vi.stubEnv("NEXT_PUBLIC_SKYWAVE_BUILD", "abc123");
    const head = await GET(new Request(`http://skywave.test${REMEASURE_PATH}`, { method: "HEAD" }));
    const missing = await POST(new Request("http://skywave.test/api/trpc/nope", { method: "POST", body: "{}" }));
    for (const res of [head, missing]) {
      expect(res.headers.get(BUILD_HEADER)).toBe("abc123");
      expect(res.headers.get(RELEASE_HEADER)).toBe(LATEST_LISTENER_RELEASE);
      expect(Number(res.headers.get(SERVER_MS_HEADER))).toBeGreaterThan(0);
    }
    vi.stubEnv("NEXT_PUBLIC_SKYWAVE_BUILD", "");
    const local = await GET(new Request(`http://skywave.test${REMEASURE_PATH}`, { method: "HEAD" }));
    expect(local.headers.get(BUILD_HEADER)).toBeNull();
    expect(local.headers.get(RELEASE_HEADER)).toBeNull();
    vi.unstubAllEnvs();
  });
});
