/**
 * Which beacons the strip would mark quiet, day by day, from the saved RBN
 * counts (#218): a read-only check of quietBeacons and usualSpots against
 * real `RbnBeaconDay` rows. Prints each day's quiet beacons with their spots
 * and usual, so the rule can be compared with VE3SUN's daily report.
 *
 *   pnpm --filter web rbn:quiet 2026-11-21 2026-11-30
 *
 * Needs DATABASE_URL (read from apps/web/.env). Writes nothing.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { dayBefore, quietBeacons, RBN_MIN_DAY_SPOTS, RBN_USUAL_DAYS, usualSpots, type RbnDay } from "../src/lib/rbn.ts";
import { pinSslMode } from "../src/server/pg-url.ts";

const [from, to] = process.argv.slice(2);
if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
  console.error("Usage: rbn-quiet FROM TO (UTC days, YYYY-MM-DD)");
  process.exit(1);
}

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: pinSslMode(process.env.DATABASE_URL!) }) });

async function main() {
  let first = from!;
  for (let i = 0; i < RBN_USUAL_DAYS; i++) first = dayBefore(first);
  const rows = await db.rbnBeaconDay.findMany({ where: { day: { gte: first, lte: to } }, orderBy: { day: "asc" } });
  const saved = new Map<string, RbnDay>(
    rows.map((r) => [r.day, { day: r.day, total: r.total, beacons: r.beacons as RbnDay["beacons"] }]),
  );
  for (const [day, d] of saved) {
    if (day < from!) continue;
    const prior: RbnDay[] = [];
    for (let p = dayBefore(day), n = 0; n < RBN_USUAL_DAYS; p = dayBefore(p), n++) {
      const found = saved.get(p);
      if (found) prior.push(found);
    }
    const usual = usualSpots(prior);
    const quiet = quietBeacons(d, usual);
    const note = d.total < RBN_MIN_DAY_SPOTS ? " (RBN outage: nothing marked)" : usual ? "" : " (no usual: under 5 prior days)";
    const list = [...quiet].map(([call, q]) => `${call} ${q.spots}${q.usual === null ? "" : `/${q.usual}`}`);
    console.log(`${day}  total ${d.total}${note}: ${list.join(", ") || "none"}`);
  }
}

main().finally(() => db.$disconnect());
