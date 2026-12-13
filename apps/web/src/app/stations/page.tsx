import type { Metadata } from "next";
import Link from "next/link";
import { MostListened } from "@/components/MostListened";
import { switchDate } from "@/components/NextSeason";
import { SiteFooter } from "@/components/SiteFooter";
import { popularRows } from "@/lib/popular";
import { groupStations, indexLetter, seasonName } from "@/lib/station-pages";
import { fold } from "@/lib/station-search";
import { db } from "@/server/db";
import { getNextSeason } from "@/server/next-season";
import { getPopular } from "@/server/routers/listens";
import { countryNameOf, getSchedule } from "@/server/routers/stations";

// From the server's schedule on request, like the station pages.
export const dynamic = "force-dynamic";

const title = "Shortwave broadcasters: frequencies and schedules · skywave";
const description =
  "Every shortwave broadcaster in EiBi's season schedule, A to Z: each one's frequencies, times and languages, what's on now, and Listen through receivers around the world.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/stations" },
  openGraph: { title, description, type: "website", siteName: "skywave", url: "/stations" },
};

type Entry = { key: string; name: string; href: string };

/** A letter's section id: "letter-B", or "letter-other" for "#". */
const anchor = (letter: string) => `letter-${letter === "#" ? "other" : letter}`;

/**
 * Every broadcaster this season, A to Z (#129), after what Skywave's listeners
 * tuned to most over the last 7 days (#262). A catalog station links
 * straight to its /signals page. Stations off the air this season aren't
 * listed; their own pages say so.
 */
export default async function StationsIndex() {
  const [schedule, plans, popular] = await Promise.all([getSchedule(), getNextSeason(), getPopular(db)]);
  const mostListened = popularRows(popular, schedule.broadcasts, countryNameOf);
  // A catalog station EiBi lists under several names ("WWV Colorado (m.ann.)"...) is one entry, by its own name.
  const entries = new Map<string, Entry>();
  for (const g of groupStations(schedule.broadcasts).values()) {
    const entry = g.catalog
      ? { key: `signal:${g.catalog.slug}`, name: g.catalog.name, href: `/signals/${g.catalog.slug}` }
      : { key: g.slug, name: g.name, href: `/stations/${g.slug}` };
    entries.set(entry.key, entry);
  }
  const sections = new Map<string, Entry[]>();
  for (const entry of [...entries.values()].sort((a, b) => fold(a.name).localeCompare(fold(b.name)))) {
    const letter = indexLetter(entry.name);
    const section = sections.get(letter);
    if (section) section.push(entry);
    else sections.set(letter, [entry]);
  }
  // Letters in order, anything else last.
  const letters = [...sections.keys()].sort((a, b) => (a === "#" ? 1 : b === "#" ? -1 : a.localeCompare(b)));
  return (
    <main className="console">
      <header className="console-header">
        <Link href="/" className="wordmark owners-wordmark">
          skywave
        </Link>
      </header>

      <article className="owners-body signal-page">
        <h1 className="owners-title">Shortwave broadcasters</h1>
        <p className="owners-lede">
          {entries.size} stations in EiBi&rsquo;s {seasonName(schedule.season)} schedule. Each page has the
          station&rsquo;s frequencies and times, what&rsquo;s on now, and Listen.{" "}
          <Link href="/stations/changes">What changed lately</Link>
        </p>
        {plans && (
          <p className="signal-note">
            Next season ({seasonName(plans.planSeason)}) starts {switchDate(plans.switchMs)}. Where skywave could
            tie a station to its filings with HFCC, its page shows them. <Link href="/stations/next-season">Filings not tied to a station</Link>
          </p>
        )}
        <MostListened {...mostListened} />
        <nav aria-label="Jump to letter" className="station-letters">
          {letters.map((l) => (
            <a key={l} href={`#${anchor(l)}`}>
              {l}
            </a>
          ))}
        </nav>
        {letters.map((l) => (
          <section key={l} aria-labelledby={anchor(l)}>
            <h2 id={anchor(l)}>{l === "#" ? "Other" : l}</h2>
            <ul className="signal-index">
              {sections.get(l)!.map(({ key, name, href }) => (
                <li key={key}>
                  <Link href={href}>{name}</Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </article>
      <SiteFooter />
    </main>
  );
}
