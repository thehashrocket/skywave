import { getNextSeason } from "../next-season";
import { hintsOf } from "../next-season-match";
import { publicProcedure, router } from "../trpc";

/**
 * The listening page's next-season hints (#130): which stations have filed
 * plans, and how much changes. Slugs and counts only, never sites (#72 D7).
 * Its own router: next-season.ts reads stations.ts's schedule, so a procedure
 * there would import in a circle.
 */
export const nextSeasonRouter = router({
  hints: publicProcedure.query(async () => {
    const plans = await getNextSeason();
    return plans ? hintsOf(plans) : null;
  }),
});
