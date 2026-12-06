import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { HfccCredit, NextSeasonPlan } from "@/components/NextSeason";
import { SiteFooter } from "@/components/SiteFooter";
import { StationSchedule } from "@/components/StationSchedule";
import { changeDate, stationChangeLines } from "@/lib/eibi-changes";
import { offAirText, stationDescription, stationLede } from "@/lib/station-pages";
import { changesFor, changesWithin } from "@/server/eibi-changes";
import { getNextSeason } from "@/server/next-season";
import { stationPage } from "@/server/station-pages";

/** The most change lines a station's page lists; the rest are on /stations/changes. */
const MAX_LINES = 8;

// Rendered on request from the server's schedule (#129), which it keeps a day
// in memory (getSchedule), so a page costs no fetch; its fetch is no-store, so
// Next couldn't prerender it anyway. The live part fills in on the client.
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const slug = (await params).slug;
  const page = await stationPage(slug);
  if (page.kind === "offAir")
    return { title: `${page.name}: not on the air · skywave`, robots: { index: false } };
  if (page.kind !== "live") return {};
  const title = `${page.group.name}: shortwave frequencies and schedule · skywave`;
  const description = stationDescription(page.group, page.season);
  return {
    title,
    description,
    alternates: { canonical: `/stations/${slug}` },
    openGraph: { title, description, type: "website", siteName: "skywave", url: `/stations/${slug}` },
    twitter: { card: "summary_large_image", title, description },
  };
}

/**
 * A broadcaster's own page (#129), from EiBi's season schedule: each
 * frequency, its UTC window (and the visitor's time), languages and target
 * areas, which are on now, and Listen. A catalog station's page is at
 * /signals; a station EiBi listed before but not now says so instead of a
 * 404. In the /signals pages' frame (#103). Both kinds list the station's
 * changes in the last 30 days (#127), or nothing when there are none or the
 * log can't be read within a moment (changesWithin).
 */
export default async function StationPage({ params }: Params) {
  const slug = (await params).slug;
  // Next season's plans (#130) are read alongside the schedule, not after it: on a fresh
  // server each can wait on its own site (eibispace.de, then HFCC's 3 s once), and one after
  // the other they'd add up (final review, Codex).
  const [page, nextSeason] = await Promise.all([stationPage(slug), getNextSeason()]);
  if (page.kind === "catalog") permanentRedirect(`/signals/${page.slug}`);
  if (page.kind === "missing") notFound();
  const name = page.kind === "live" ? page.group.name : page.name;
  const plan = page.kind === "live" ? nextSeason?.byStation.get(slug) : undefined;
  const changes = await changesWithin();
  const lines = (changes ? changesFor(changes, slug) : [])
    .flatMap((c) => stationChangeLines(c).map((text, i) => ({ key: `${c.at}-${c.refreshHash}-${i}`, date: changeDate(c.at), text })))
    .slice(0, MAX_LINES);
  return (
    <main className="console">
      <header className="console-header">
        <Link href="/" className="wordmark owners-wordmark">
          skywave
        </Link>
      </header>

      <article className="owners-body signal-page">
        <p className="signal-crumbs">
          <Link href="/stations">Broadcasters</Link> · EiBi schedule
        </p>
        <h1 className="owners-title">{name}</h1>
        {page.kind === "offAir" ? (
          <p className="owners-lede">{offAirText(page.lastSeason, page)}</p>
        ) : (
          <>
            {page.group.names.length > 1 && (
              <p className="signal-aka">Listed as {page.group.names.join(", ")}</p>
            )}
            <p className="owners-lede">{stationLede(page.group, page.season)}</p>
            <section aria-labelledby="station-when">
              <h2 id="station-when">When and where to tune</h2>
              <StationSchedule name={page.group.name} slug={slug} rows={page.group.rows} targetNames={page.targetNames} />
              <p className="signal-note">
                Listen opens skywave on that frequency, ready to pick the receiver best placed for it. Days and
                dates are UTC. A schedule isn&rsquo;t a log: a station can be off the air or too weak to hear on
                the receiver it picks.
              </p>
            </section>
            {plan && <NextSeasonPlan plan={plan} />}
          </>
        )}
        {lines.length > 0 && (
          <section aria-labelledby="station-changes">
            <h2 id="station-changes">Recent changes</h2>
            <ul className="schedule-changes">
              {lines.map(({ key, date, text }) => (
                <li key={key}>
                  <span className="signal-note">{date}</span> {text}
                </li>
              ))}
            </ul>
            <p className="signal-note">
              What changed in EiBi&rsquo;s schedule for this station in the last 30 days.{" "}
              <Link href="/stations/changes">All schedule changes</Link>
            </p>
          </section>
        )}
        <section aria-labelledby="station-source">
          <h2 id="station-source">Where this comes from</h2>
          <p>
            The schedule is{" "}
            <a href="http://www.eibispace.de/" target="_blank" rel="noreferrer">
              EiBi&rsquo;s
            </a>
            , a free list of shortwave broadcasts updated every few days.{" "}
            <Link href="/stations">All broadcasters</Link>
          </p>
          {plan && (
            <p>
              <HfccCredit /> <Link href="/stations/next-season">Filings not tied to a station</Link>
            </p>
          )}
        </section>
      </article>
      <SiteFooter />
    </main>
  );
}
