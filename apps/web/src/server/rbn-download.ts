import { countBeaconSpots, RBN_DAY_URL, type RbnDay } from "../lib/rbn";
import { readCapped } from "./read-capped";
import { unzipFile } from "./unzip";

// RBN's daily zip is about 6 MB (41 MB of CSV); leave room to grow.
const RBN_MAX_ZIP_BYTES = 40_000_000;
const RBN_MAX_CSV_BYTES = 300_000_000;
const RBN_TIMEOUT_MS = 60_000;

/**
 * Downloads RBN's file for `day` and counts its beacon spots (#69 v2). Throws
 * on an HTTP error or a file that isn't RBN's (a 502 body, say), so nothing
 * wrong is ever saved as a day. No Next imports: scripts use it too.
 */
export async function downloadRbnDay(day: string, fetchImpl: typeof fetch = (...args) => fetch(...args)): Promise<RbnDay> {
  const res = await fetchImpl(RBN_DAY_URL(day), {
    redirect: "error",
    signal: AbortSignal.timeout(RBN_TIMEOUT_MS),
    headers: { "user-agent": "skywave (+https://github.com/thehashrocket/skywave)" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`RBN's file for ${day}: HTTP ${res.status}`);
  const zip = await readCapped(res, RBN_MAX_ZIP_BYTES, `RBN's file for ${day}`);
  return countBeaconSpots(unzipFile(zip, ".csv", RBN_MAX_CSV_BYTES).toString("utf8"), day);
}
