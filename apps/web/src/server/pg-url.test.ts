import { Client } from "pg";
import { describe, expect, it, vi } from "vitest";
import { pinSslMode } from "./pg-url";

const NEON = "postgresql://u:p@ep-x-pooler.us-east-2.aws.neon.tech/neondb?channel_binding=require&sslmode=require";

describe("pinSslMode", () => {
  // Value: protects=Neon's sslmode=require URL is pinned to verify-full, which silences pg's SECURITY WARNING (~900 log lines a week) and keeps certificate checks when pg 9 makes require mean libpq's weaker mode; fails_when=the rewrite is dropped, misses one of the aliased modes, or loses other query params; why_new=the Neon-managed DATABASE_URL can't be edited in Vercel, so code is the only place to set the mode; seam=none; no_claim=a real TLS handshake with Neon
  it.each(["prefer", "require", "verify-ca"])("pins sslmode=%s to verify-full and keeps the rest", (mode) => {
    const out = new URL(pinSslMode(NEON.replace("sslmode=require", `sslmode=${mode}`)));
    expect(out.searchParams.get("sslmode")).toBe("verify-full");
    expect(out.searchParams.get("channel_binding")).toBe("require");
    expect(out.username).toBe("u");
    expect(out.password).toBe("p");
    expect(out.host).toBe("ep-x-pooler.us-east-2.aws.neon.tech");
  });

  // Value: protects=local dev and any URL that already chose its mode keep working unchanged; fails_when=the helper adds sslmode to a URL without one (local Postgres has no TLS) or overrides disable, verify-full or uselibpqcompat; why_new=new helper; seam=none; no_claim=none beyond protects
  it.each([
    "postgresql://skywave:skywave@localhost:5432/skywave",
    "postgresql://u:p@db.example.com/x?sslmode=disable",
    "postgresql://u:p@db.example.com/x?sslmode=verify-full",
    "postgresql://u:p@db.example.com/x?uselibpqcompat=true&sslmode=require",
    "not a url",
  ])("leaves %s alone", (url) => {
    expect(pinSslMode(url)).toBe(url);
  });

  // Value: protects=the pinned URL really stops node-postgres's warning; fails_when=pg-connection-string starts warning about verify-full or the helper's output stops parsing as verify-full; why_new=the helper's whole point is this warning, which the other tests only infer; seam=pg's Client parses the URL in its constructor without connecting; no_claim=other pg warnings
  it("parses without pg's SECURITY WARNING, which the raw URL still triggers", () => {
    const emit = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    const pinned = new Client({ connectionString: pinSslMode(NEON) });
    expect(emit).not.toHaveBeenCalled();
    expect(pinned.ssl).toBeTruthy();
    // pg warns once per process, so this runs second: it shows the warning
    // wasn't already spent and the check above could really have failed.
    new Client({ connectionString: NEON });
    expect(emit).toHaveBeenCalledWith(expect.stringContaining("SECURITY WARNING"));
    emit.mockRestore();
  });
});
