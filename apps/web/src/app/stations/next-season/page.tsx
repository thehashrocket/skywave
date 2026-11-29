import type { Metadata } from "next";
import Link from "next/link";
import { FiledTable, HfccCredit, switchDate } from "@/components/NextSeason";
import { SiteFooter } from "@/components/SiteFooter";
import { PREVIEW_DAYS } from "@/lib/eibi";
import { seasonName } from "@/lib/station-pages";
import { getNextSeason } from "@/server/next-season";

// From the server's copy of HFCC's file on request, like the station pages. (A
// static segment, so it wins over /stations/[slug]: a station slugged
// "next-season" would be hidden, which no EiBi name comes close to.)
export const dynamic = "force-dynamic";

// It lists something only a few weeks a season: not one for search engines.
export const metadata: Metadata = {
  title: "Next season: filed plans not tied to a station · skywave",
  robots: { index: false },
};

/**
 * Next season's filings skywave couldn't tie to a station this season (#130),
 * by frequency, as HFCC lists them. Filled only in the weeks before a season
 * change, once HFCC's file is in; otherwise it says so.
 */
export default async function NextSeasonIndex() {
  const plans = await getNextSeason();
  return (
    <main className="console">
      <header className="console-header">
        <Link href="/" className="wordmark owners-wordmark">
          skywave
        </Link>
      </header>

      <article className="owners-body signal-page">
        <p className="signal-crumbs">
          <Link href="/stations">Broadcasters</Link> · HFCC filed plans
        </p>
        <h1 className="owners-title">Next season: filings not tied to a station</h1>
        {plans ? (
          <>
            <p className="owners-lede">
              {plans.unmatched.length} filed slot{plans.unmatched.length === 1 ? "" : "s"} for{" "}
              {seasonName(plans.planSeason)}, which starts {switchDate(plans.switchMs)}, that skywave couldn&rsquo;t tie
              to a station in this season&rsquo;s schedule: new broadcasters, relays and slots that move entirely. A
              station&rsquo;s own page shows the plans tied to it.
            </p>
            <p className="signal-note">
              Filed plans, not the live schedule. Plans can change before the season starts, and a filing can ask for
              more hours than go on the air. Times and days are UTC.
            </p>
            <FiledTable entries={plans.unmatched} broadcaster />
          </>
        ) : (
          <p className="owners-lede">
            Nothing to show now. Skywave shows next season&rsquo;s filed plans in the {PREVIEW_DAYS / 7} weeks before
            each season change (the last Sundays of March and October), once HFCC has published them.
          </p>
        )}
        <section aria-labelledby="next-season-source">
          <h2 id="next-season-source">Where this comes from</h2>
          <p>
            <HfccCredit /> <Link href="/stations">All broadcasters</Link>
          </p>
        </section>
      </article>
      <SiteFooter />
    </main>
  );
}
