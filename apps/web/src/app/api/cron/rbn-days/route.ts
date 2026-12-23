import { sameSecret } from "@/lib/same-secret";
import { saveRbnDays } from "@/server/routers/beacons";

/**
 * Saves RBN's beacon counts for yesterday and fills any missing day of the
 * 7 before (#273), so the beacon strip's daily check doesn't depend on a
 * visitor having the strip open. Vercel's cron calls it twice a day
 * (apps/web/vercel.json) with `Authorization: Bearer $CRON_SECRET`; every
 * other caller, or any call while CRON_SECRET is unset, gets 401 and fetches
 * nothing. 200 lists the days saved, failed and still left; 502 when days
 * were missing and none could be saved, so Vercel's cron log shows it.
 */
export const dynamic = "force-dynamic";
// Up to RBN_BACKFILL_PER_RUN files of about 6 MB, each allowed 120 s; saveRbnDays
// starts none past RBN_RUN_BUDGET_MS, so the last one finishes inside this.
export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization");
  if (!secret || !auth || !(await sameSecret(auth, `Bearer ${secret}`)))
    return new Response("Unauthorized", { status: 401 });
  try {
    const result = await saveRbnDays();
    if (result.failed.length) console.warn("cron.rbn-days: not saved:", result.failed);
    const ok = result.saved.length > 0 || result.failed.length === 0;
    return Response.json(result, { status: ok ? 200 : 502 });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn("cron.rbn-days: failed:", error);
    return Response.json({ status: "failed", reason }, { status: 502 });
  }
}
