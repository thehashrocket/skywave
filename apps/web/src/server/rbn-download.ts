import { beaconSpotCounter, RBN_DAY_URL, type RbnDay } from "../lib/rbn";
import { readCapped } from "./read-capped";
import { unzipFileChunks } from "./unzip";

// RBN's daily zip is about 6 MB (41 MB of CSV) on an ordinary day, but a
// contest weekend (CQ WW CW, 2026-11-28 and 29) ran past the old 40 MB cap
// and was never saved (#273). The zip is held in memory, the CSV only a
// megabyte at a time, so both ceilings are generous but still stop a mirror
// serving something absurd.
export const RBN_MAX_ZIP_BYTES = 400_000_000;
export const RBN_MAX_CSV_BYTES = 4_000_000_000;
// Room for a contest day's zip on a slow link.
const RBN_TIMEOUT_MS = 120_000;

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
  const counter = beaconSpotCounter(day);
  const decoder = new TextDecoder();
  for await (const chunk of unzipFileChunks(zip, ".csv", RBN_MAX_CSV_BYTES)) counter.push(decoder.decode(chunk, { stream: true }));
  counter.push(decoder.decode());
  return counter.finish();
}
