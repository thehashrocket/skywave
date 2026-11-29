import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/SiteFooter";
import { changeDate, changeTime, seasonSwitchText, stationChangeLines } from "@/lib/eibi-changes";
import { stationPageHref } from "@/lib/station-pages";
import { byRefresh, CHANGE_RETENTION_MS, recentChanges } from "@/server/eibi-changes";

// Read from the database on request (held an hour per server), like the station pages.
export const dynamic = "force-dynamic";

const title = "Shortwave schedule changes · skywave";
const description =
  "What changed in EiBi's shortwave schedule in the last 30 days: stations new and gone, frequencies moved, times changed.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/stations/changes" },
  openGraph: { title, description, type: "website", siteName: "skywave", url: "/stations/changes" },
};

/** Lines past this for one station in one refresh are counted, not listed. */
const STATION_LINES = 5;

/**
 * EiBi's schedule changes (#127), newest refresh first: each station's new,
 * dropped, moved and retimed broadcasts, linked to its page. A new season is
 * one line. Kept 30 days.
 */
export default async function ScheduleChanges() {
  const set = await recentChanges();
  const refreshes = set ? byRefresh(set) : [];
  return (
    <main className="console">
      <header className="console-header">
        <Link href="/" className="wordmark owners-wordmark">
          skywave
        </Link>
      </header>

      <article className="owners-body signal-page">
        <p className="signal-crumbs">
          <Link href="/stations">Broadcasters</Link> · Changes
        </p>
        <h1 className="owners-title">Schedule changes</h1>
        <p className="owners-lede">
          What changed in{" "}
          <a href="http://www.eibispace.de/" target="_blank" rel="noreferrer">
            EiBi&rsquo;s
          </a>{" "}
          shortwave schedule in the last 30 days, as skywave saw it when it fetched the file: stations new and gone,
          frequencies moved, times changed. Dates are UTC.
        </p>
        {!set ? (
          <p>The changes can&rsquo;t be loaded right now. Try again in a minute.</p>
        ) : !refreshes.length ? (
          <p>
            {set.trackedSince === null
              ? "No changes recorded yet."
              : // Older changes are pruned, so "since" can only reach back 30 days.
                set.trackedSince < Date.now() - CHANGE_RETENTION_MS
                ? "No changes in the last 30 days."
                : `No changes since skywave began tracking them on ${changeDate(set.trackedSince)}.`}
          </p>
        ) : (
          refreshes.map((r) => (
            <section key={`${r.at}-${r.refreshHash}`} aria-label={changeTime(r.at)}>
              <h2>{changeTime(r.at)}</h2>
              <ul className="schedule-changes">
                {r.entries.map((e) => {
                  if (e.kind === "season") return <li key="season">{seasonSwitchText(e.switch)}</li>;
                  const lines = stationChangeLines(e);
                  const more = lines.length - STATION_LINES;
                  return (
                    <li key={e.slug}>
                      <Link href={stationPageHref(e.name)}>{e.name}</Link>
                      <ul>
                        {lines.slice(0, STATION_LINES).map((text, i) => (
                          <li key={i}>{text}</li>
                        ))}
                        {more > 0 && <li className="signal-note">and {more} more</li>}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </article>
      <SiteFooter />
    </main>
  );
}
