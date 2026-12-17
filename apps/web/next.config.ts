import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { NextConfig } from "next";

/**
 * Fails a Vercel build that would put NEXT_PUBLIC_RADIO_TOKEN in a public
 * bundle: with APP_PASSWORD empty, src/proxy.ts lets every request through.
 * Local builds pass, so dev keeps working without a password.
 *
 * NEXT_PUBLIC_SITE_PUBLIC=1 says the site is meant for everyone: the token is
 * then public on purpose, and the radio service's own limits (MAX_SESSIONS and
 * its per-receiver and per-address caps) are what protect it. Shared presets
 * go read-only in that mode (src/server/site.ts).
 */
export function assertRadioTokenGuarded(env: Record<string, string | undefined>): void {
  if (env.VERCEL && env.NEXT_PUBLIC_RADIO_TOKEN && !env.APP_PASSWORD && env.NEXT_PUBLIC_SITE_PUBLIC !== "1") {
    throw new Error(
      "NEXT_PUBLIC_RADIO_TOKEN is set but APP_PASSWORD is empty, so the token would ship " +
        "in public JavaScript. Set APP_PASSWORD for this environment, remove the token, or " +
        "set NEXT_PUBLIC_SITE_PUBLIC=1 if the site is meant to be public.",
    );
  }
}

/**
 * Fails a Production Vercel build without CRON_SECRET: Vercel's cron would
 * then call /api/cron/rbn-skimmers without a secret, every run would be
 * refused, and each day's RBN skimmer list would be lost for good (RBN keeps
 * no history). Previews and local builds pass.
 */
export function assertCronSecretSet(env: Record<string, string | undefined>): void {
  if (env.VERCEL_ENV === "production" && !env.CRON_SECRET) {
    throw new Error(
      "CRON_SECRET is not set for Production, so every daily RBN skimmer snapshot " +
        "(/api/cron/rbn-skimmers) would be refused and lost. Add it under the project's " +
        "Production environment variables in Vercel, then redeploy.",
    );
  }
}

/** What a listener's browser runs, relative to apps/web: a change anywhere here is a new web build. */
export const WEB_BUILD_INPUTS = ["src", "public", "package.json", "next.config.ts", "tsconfig.json"];
const NOT_SHIPPED = /\.test\.tsx?$/;

/**
 * The update bar's build id (#225): a hash of the web app's own source, not
 * the commit, so a merge that only touches the radio service, the docs or
 * the root lockfile deploys the same id and open tabs aren't asked to reload
 * for nothing. Tests are left out; a dependency bump that leaves package.json
 * alone, or a changed environment variable, keeps the id too (no prompt).
 * Empty off Vercel, and when the build runs from a folder without the app's
 * src (a moved Root Directory would otherwise hash the same few files on every
 * deploy and never prompt): no build id, no update bar.
 */
export function webBuildId(env: Record<string, string | undefined>, root: string = process.cwd()): string {
  if (!env.VERCEL || !existsSync(join(root, "src"))) return "";
  const files: string[] = [];
  for (const input of WEB_BUILD_INPUTS) {
    const at = join(root, input);
    if (!existsSync(at)) continue;
    if (statSync(at).isFile()) files.push(at);
    else
      for (const name of readdirSync(at, { recursive: true, encoding: "utf8" })) {
        const file = join(at, name);
        if (!NOT_SHIPPED.test(name) && statSync(file).isFile()) files.push(file);
      }
  }
  const hash = createHash("sha256");
  for (const file of files.map((f) => relative(root, f).split("\\").join("/")).sort()) {
    hash.update(file).update("\0").update(readFileSync(join(root, file))).update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

/** Any *.vercel.app address: preview deployments and the production alias (skywave-woad.vercel.app). */
export const VERCEL_APP_HOST = "(?:.+\\.)?vercel\\.app";

/**
 * Keeps every *.vercel.app copy of the site out of search results. Vercel
 * marks preview deployment URLs noindex itself, but not the project's
 * production alias, which serves the same pages as www.skywavehf.com and
 * could be indexed as a duplicate. skywavehf.com is untouched.
 */
export function noindexHeaders(): NonNullable<Awaited<ReturnType<NonNullable<NextConfig["headers"]>>>> {
  return [
    {
      source: "/:path*",
      has: [{ type: "host", value: VERCEL_APP_HOST }],
      headers: [{ key: "X-Robots-Tag", value: "noindex" }],
    },
  ];
}

assertRadioTokenGuarded(process.env);
assertCronSecretSet(process.env);

const config: NextConfig = {
  reactStrictMode: true,
  // The web build's id, inlined so the page and the server agree on it
  // (lib/release-watch.ts, #225; webBuildId above).
  env: { NEXT_PUBLIC_SKYWAVE_BUILD: webBuildId(process.env) },
  // Next only serves dev resources to localhost by default; without this,
  // opening the app at 127.0.0.1 loads a page whose buttons do nothing.
  allowedDevOrigins: ["127.0.0.1"],
  headers: async () => noindexHeaders(),
  // The map's worker route reads these from the installed package.
  outputFileTracingIncludes: {
    "/vendor/maplibre/**": [
      "./node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs",
      "./node_modules/maplibre-gl/dist/maplibre-gl-shared.mjs",
      "./node_modules/maplibre-gl/package.json",
    ],
  },
};

export default config;
