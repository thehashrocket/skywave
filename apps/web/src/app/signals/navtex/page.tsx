import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/SiteFooter";
import { NAVTEX_CHANNELS } from "@/lib/navtex";
import {
  NAVTEX_SOURCE,
  NAVTEX_STATIONS,
  navareaName,
  slotHint,
  type NavtexFrequency,
  type NavtexStation,
} from "@/lib/navtex-stations";

const description =
  "Where the NAVTEX maritime safety broadcasts on 518, 490 and 4209.5 kHz come from: each station's letter, NAVAREA and scheduled times.";

export const metadata: Metadata = {
  title: "NAVTEX stations: maritime safety broadcasts by letter and NAVAREA · skywave",
  description,
  alternates: { canonical: "/signals/navtex" },
  openGraph: {
    title: "NAVTEX stations · skywave",
    description,
    type: "website",
    siteName: "skywave",
    url: "/signals/navtex",
  },
};

type Row = { station: NavtexStation; freq: NavtexFrequency };
type Quiet = NonNullable<NavtexFrequency["quiet"]>;

const place = (s: NavtexStation) => `${s.name}, ${s.country}`;
const byPlace = (a: Row, b: Row) => place(a.station).localeCompare(place(b.station));
const byLetter = (a: Row, b: Row) => a.freq.b1.localeCompare(b.freq.b1) || byPlace(a, b);
const byKhz = (a: Row, b: Row) => a.freq.khz - b.freq.khz || byPlace(a, b);
const ROWS: readonly Row[] = NAVTEX_STATIONS.flatMap((station) => station.freqs.map((freq) => ({ station, freq })));
const LIVE = ROWS.filter((r) => !r.freq.quiet);
const QUIET = ROWS.flatMap((r) => (r.freq.quiet ? [{ ...r, quiet: r.freq.quiet }] : [])).sort(byKhz);
const QUIET_TEXT: Record<Quiet, string> = { suspended: "temporarily suspended", planned: "planned" };

/** One frequency's stations in an area, by letter. */
function Rows({ rows }: { rows: readonly Row[] }) {
  return (
    <ul className="signal-index">
      {rows.map(({ station, freq }) => (
        <li key={`${freq.b1}-${place(station)}`}>
          <strong>{freq.b1}</strong> · {place(station)}
          <span className="signal-index-blurb">{slotHint(freq.b1)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The NAVTEX stations (#217), by NAVAREA and then frequency, each with its
 * letter and its slot times. The times are the plan's: a hint, never a claim
 * that a station is sending. What GISIS lists as suspended or planned is
 * listed last. Static: the list changes only when it's exported again.
 */
export default function NavtexStationsPage() {
  const areas = [...new Set(LIVE.flatMap((r) => r.station.areas))].sort((a, b) => a - b);
  return (
    <main className="console">
      <header className="console-header">
        <Link href="/" className="wordmark owners-wordmark">
          skywave
        </Link>
      </header>
      <article className="owners-body signal-page">
        <p className="signal-crumbs">
          <Link href="/signals">Signal stations</Link> · Maritime safety
        </p>
        <h1 className="owners-title">NAVTEX stations</h1>
        <p className="owners-lede">
          NAVTEX is the text broadcast ships read for navigational warnings, weather and search and rescue. Each message
          starts with a station letter, and each letter has a 10-minute slot every 4 hours. The times below are when a
          station is scheduled to send; skywave can&apos;t tell whether it is. Letters repeat around the world, so when
          skywave decodes one it names the station nearest the receiver playing: a best guess.
        </p>
        <p>
          Turn on the NAVTEX decoder from the <Link href="/">main page</Link> to read them.
        </p>
        {areas.map((area) => (
          <section key={area} aria-labelledby={`navarea-${area}`}>
            <h2 id={`navarea-${area}`}>{navareaName(area)}</h2>
            {NAVTEX_CHANNELS.map((ch) => {
              const rows = LIVE.filter((r) => r.freq.khz === ch.khz && r.station.areas.includes(area)).sort(byLetter);
              if (rows.length === 0) return null;
              const id = `navarea-${area}-${ch.khz}`;
              return (
                <section key={ch.khz} aria-labelledby={id}>
                  <h3 id={id}>
                    {ch.khz} kHz, {ch.what}
                  </h3>
                  <Rows rows={rows} />
                </section>
              );
            })}
          </section>
        ))}
        {QUIET.length > 0 && (
          <section aria-labelledby="navtex-quiet">
            <h2 id="navtex-quiet">Not on the air</h2>
            <p>Listed as temporarily suspended or planned. skywave never names these for a decoded letter.</p>
            <ul className="signal-index">
              {QUIET.map(({ station, freq, quiet }) => (
                <li key={`${freq.khz}-${freq.b1}-${place(station)}`}>
                  <strong>{freq.b1}</strong> · {place(station)} · {freq.khz} kHz, {QUIET_TEXT[quiet]}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section aria-labelledby="navtex-sources">
          <h2 id="navtex-sources">Source</h2>
          <p>
            <a href={NAVTEX_SOURCE.url}>{NAVTEX_SOURCE.name}</a>, read {NAVTEX_SOURCE.read}. Stations it lists on 486
            and 424 kHz are left out: skywave doesn&apos;t tune them.
          </p>
        </section>
      </article>
      <SiteFooter />
    </main>
  );
}
