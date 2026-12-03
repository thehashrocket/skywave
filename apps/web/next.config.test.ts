import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assertCronSecretSet, assertRadioTokenGuarded, webBuildId } from "./next.config";

describe("assertRadioTokenGuarded", () => {
  it("fails a Vercel build with the token and no password", () => {
    expect(() =>
      assertRadioTokenGuarded({ VERCEL: "1", NEXT_PUBLIC_RADIO_TOKEN: "t", APP_PASSWORD: "" }),
    ).toThrow(/APP_PASSWORD/);
  });

  it("passes a Vercel build with the token and a password", () => {
    expect(() =>
      assertRadioTokenGuarded({ VERCEL: "1", NEXT_PUBLIC_RADIO_TOKEN: "t", APP_PASSWORD: "p" }),
    ).not.toThrow();
  });

  it("passes a local build with the token and no password", () => {
    expect(() => assertRadioTokenGuarded({ NEXT_PUBLIC_RADIO_TOKEN: "t" })).not.toThrow();
  });

  it("passes a public site's Vercel build with the token and no password", () => {
    expect(() =>
      assertRadioTokenGuarded({ VERCEL: "1", NEXT_PUBLIC_RADIO_TOKEN: "t", NEXT_PUBLIC_SITE_PUBLIC: "1" }),
    ).not.toThrow();
  });

  it("passes a Vercel build with no token", () => {
    expect(() => assertRadioTokenGuarded({ VERCEL: "1" })).not.toThrow();
  });
});

describe("assertCronSecretSet", () => {
  // Value: protects=a Production Vercel build without CRON_SECRET fails loudly instead of deploying a cron route that refuses every run (each lost skimmer day is unrecoverable), while previews and local builds still pass; fails_when=the guard is removed, checks the wrong environment, or accepts an empty value; why_new=/ship Step 11, both Codex passes (owner D5); seam=none; no_claim=Vercel exposing the variable at build time
  it("fails only a Production build without the secret", () => {
    expect(() => assertCronSecretSet({ VERCEL_ENV: "production", CRON_SECRET: "" })).toThrow(/CRON_SECRET/);
    expect(() => assertCronSecretSet({ VERCEL_ENV: "production" })).toThrow(/CRON_SECRET/);
    expect(() => assertCronSecretSet({ VERCEL_ENV: "production", CRON_SECRET: "s" })).not.toThrow();
    expect(() => assertCronSecretSet({ VERCEL_ENV: "preview" })).not.toThrow();
    expect(() => assertCronSecretSet({})).not.toThrow();
  });
});

describe("webBuildId (#225)", () => {
  const app = () => {
    const root = mkdtempSync(join(tmpdir(), "webbuild-"));
    mkdirSync(join(root, "src/lib"), { recursive: true });
    writeFileSync(join(root, "package.json"), "{}");
    writeFileSync(join(root, "src/lib/a.ts"), "export const a = 1;");
    return root;
  };

  // Value: protects=a merge that only touches the radio service, docs or tests keeps the web build id, so open tabs aren't asked to reload for a change they can't see, while any shipped web file changes it; fails_when=the id goes back to the commit SHA, test files count, or a source edit keeps the same id; why_new=#225 owner ruling after 5 of 8 production deploys were non-web; seam=a temp app folder; no_claim=Vercel's build working directory (process.cwd() is apps/web there)
  it("changes with the web app's shipped files, never with tests or files outside it", () => {
    const root = app();
    const first = webBuildId({ VERCEL: "1", VERCEL_GIT_COMMIT_SHA: "aaa" }, root);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(webBuildId({ VERCEL: "1", VERCEL_GIT_COMMIT_SHA: "bbb" }, root)).toBe(first);
    writeFileSync(join(root, "src/lib/a.test.ts"), "test");
    writeFileSync(join(root, "README.md"), "docs");
    expect(webBuildId({ VERCEL: "1" }, root)).toBe(first);
    writeFileSync(join(root, "src/lib/a.ts"), "export const a = 2;");
    expect(webBuildId({ VERCEL: "1" }, root)).not.toBe(first);
  });

  // Value: protects=local and test builds have no build id, so dev never stamps headers or shows the bar; fails_when=the id is computed off Vercel; why_new=#225; seam=env object; no_claim=none beyond protects
  it("is empty off Vercel", () => {
    expect(webBuildId({}, app())).toBe("");
  });
});
