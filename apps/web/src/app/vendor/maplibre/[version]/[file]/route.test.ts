import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

// The real fs, with access() replaceable per test: HEAD's presence check.
const fsAccess = vi.hoisted(() => ({ fail: false }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    access: async (...args: Parameters<typeof real.access>) => {
      if (fsAccess.fail) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return real.access(...args);
    },
  };
});
import config from "../../../../../../next.config";
import { GET, HEAD } from "./route";

const repoRoot = path.resolve(__dirname, "../../../../../../../..");
// The pin in package.json, so an upgrade needs no edit here: what fails is what broke.
const manifest = JSON.parse(readFileSync(path.join(repoRoot, "apps/web/package.json"), "utf8"));
const VERSION: string = manifest.dependencies["maplibre-gl"];
const call = (file: string, version = VERSION) =>
  GET(new Request(`http://x/vendor/maplibre/${version}/${file}`), { params: Promise.resolve({ version, file }) });

describe("GET /vendor/maplibre/[version]/[file]", () => {
  // Value: protects=the map's worker loads from our own origin; fails_when=the route stops serving it or serves it with a type browsers refuse for a module worker; why_new=maplibre-gl 6 worker (PR 2b); seam=reads the installed package; no_claim=browser worker startup (checked by hand in Chrome)
  it("serves the worker as JavaScript", async () => {
    const res = await call("maplibre-gl-worker.mjs");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect((await res.text()).length).toBeGreaterThan(1000);
  });

  // Value: protects=the worker needs no file this route doesn't serve; fails_when=a maplibre-gl release splits the worker again (6.12.0 imported ./maplibre-gl-shared.mjs, 6.23.1 doesn't), so the map would fail to start with every other check green; why_new=maplibre-gl 6.23.1 upgrade; seam=reads the installed package; no_claim=an import built at run time
  it("serves a worker that imports no other file", async () => {
    const code = await (await call("maplibre-gl-worker.mjs")).text();
    expect(code.match(/\b(?:from|import)\s*\(?\s*["'`]\.{0,2}\/[^"'`]+\.m?js["'`]/g)).toBeNull();
  });

  // Value: protects=a worker cached for one maplibre-gl version is never served (or kept) for another, and another version's worker answers 410 Gone (uncached), which the map reads as "reload the page"; fails_when=the route ignores the version segment, or answers 404 or a cacheable status, so a tab open across an upgrade loops on Retry; why_new=red team (PR 2b ship); TODOS "offer Reload when the map's worker is gone"; seam=none; no_claim=CDN behaviour
  it("answers only for the installed version, and 410 for another", async () => {
    const res = await call("maplibre-gl-worker.mjs", "6.11.0");
    expect(res.status).toBe(410);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  // Value: protects=the map's check after a failed start gets GET's status (410 for another version, 404 for another file) without the file being read; fails_when=HEAD's status differs from GET's, or HEAD answers 200 for a file GET refuses or a file the deploy left out (Step 11, Codex); why_new=TODOS "offer Reload when the map's worker is gone"; review round 1 (HEAD read the whole file); seam=none; no_claim=Next's routing of HEAD to this export, or that readFile isn't called (not spied)
  it("answers HEAD with GET's status and no body", async () => {
    const head = (version: string) =>
      HEAD(new Request(`http://x/vendor/maplibre/${version}/maplibre-gl-worker.mjs`, { method: "HEAD" }), {
        params: Promise.resolve({ version, file: "maplibre-gl-worker.mjs" }),
      });
    const old = await head("6.11.0");
    expect(old.status).toBe(410);
    const current = await head(VERSION);
    expect(current.status).toBe(200);
    expect(await current.text()).toBe("");
    const other = await HEAD(new Request(`http://x/vendor/maplibre/${VERSION}/maplibre-gl.mjs`, { method: "HEAD" }), {
      params: Promise.resolve({ version: VERSION, file: "maplibre-gl.mjs" }),
    });
    expect(other.status).toBe(404);
    // A deploy that left the worker out: GET would 404, so HEAD does too, not 200.
    fsAccess.fail = true;
    try {
      expect((await head(VERSION)).status).toBe(404);
    } finally {
      fsAccess.fail = false;
    }
  });

  // Value: protects=the route can't be used to read other files from the server; fails_when=the allowlist is replaced by a path join on the request; why_new=new file-reading route (PR 2b); seam=none; no_claim=URL decoding by Next (the param arrives decoded)
  it.each([
    "maplibre-gl.mjs",
    "maplibre-gl-shared.mjs",
    "../package.json",
    "..%2Fpackage.json",
    "maplibre-gl-worker.mjs/../../x",
  ])("refuses %s", async (file) => {
    expect((await call(file)).status).toBe(404);
  });

  // Value: protects=production builds ship the files this route reads; fails_when=outputFileTracingIncludes drops a file or the route key, so a deploy serves 500s and the map says "unavailable"; why_new=prod-build check (PR 2b); seam=reads next.config.ts; no_claim=a specific host's packaging
  it("is traced into production builds", () => {
    const includes = config.outputFileTracingIncludes?.["/vendor/maplibre/**"] ?? [];
    expect(includes).toEqual([
      "./node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs",
      "./node_modules/maplibre-gl/package.json",
    ]);
  });

  // Value: protects=the worker served here is from the exact maplibre-gl the page bundles (an exact pin, chosen in planning); fails_when=a range or a lockfile drift lets the page and the worker come from different releases; why_new=PR 2b dependency; seam=reads apps/web/package.json and pnpm-lock.yaml; no_claim=npm registry contents
  it("pins maplibre-gl exactly, in the manifest and the lockfile", async () => {
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    const lock = await readFile(path.join(repoRoot, "pnpm-lock.yaml"), "utf8");
    const locked = lock.match(/maplibre-gl:\n\s+specifier: (\S+)\n\s+version: ([\d.]+)/);
    expect(locked?.slice(1)).toEqual([VERSION, VERSION]);
  });
});
