/**
 * Saves RBN's beacon counts for days the server never saved (#273), by hand:
 * for gaps older than the cron's 7-day reach, such as CQ WW CW weekend
 * (2026-11-28 and 29). Days already saved are skipped, never overwritten.
 *
 *   DATABASE_URL='…' pnpm --filter web rbn:backfill 2026-11-28 2026-11-29
 *
 * Downloads about 6 MB from RBN per missing day, one at a time.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { dayBefore } from "../src/lib/rbn.ts";
import { downloadRbnDay } from "../src/server/rbn-download.ts";
import { pinSslMode } from "../src/server/pg-url.ts";

const [from, to] = process.argv.slice(2);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
if (!from || !to || !DAY.test(from) || !DAY.test(to) || from > to) {
  console.error("Usage: rbn-backfill FROM TO (UTC days, YYYY-MM-DD, FROM first)");
  process.exit(1);
}

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: pinSslMode(process.env.DATABASE_URL!) }) });

async function main() {
  const days: string[] = [];
  for (let d = to!; d >= from!; d = dayBefore(d)) days.unshift(d);
  if (days.length > 31) throw new Error("At most 31 days at a time.");
  const have = new Set((await db.rbnBeaconDay.findMany({ where: { day: { in: days } }, select: { day: true } })).map((r) => r.day));
  for (const day of days) {
    if (have.has(day)) {
      console.log(`${day}  already saved`);
      continue;
    }
    try {
      const d = await downloadRbnDay(day);
      await db.rbnBeaconDay.upsert({ where: { day }, create: { day, total: d.total, beacons: d.beacons }, update: {} });
      console.log(`${day}  saved, ${d.total} beacon spots`);
    } catch (error) {
      console.log(`${day}  failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

main().finally(() => db.$disconnect());
