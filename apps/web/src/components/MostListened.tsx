import Link from "next/link";
import { listensText, type PopularCountryRow, type PopularStationRow } from "@/lib/popular";

/**
 * "Most listened on Skywave, last 7 days" (#262), from the anonymous listen
 * tallies (#261). A count is what the schedule listed on the frequency people
 * tuned, never what was heard (hard rule: schedules are hints), and no
 * receiver is ever named.
 */
export function MostListened({ stations, countries }: { stations: PopularStationRow[]; countries: PopularCountryRow[] }) {
  return (
    <section aria-labelledby="most-listened" className="most-listened">
      <h2 id="most-listened">Most listened on Skywave, last 7 days</h2>
      {stations.length === 0 && countries.length === 0 ? (
        <p className="signal-note">Not enough listens yet to make a list. Check back in a few days.</p>
      ) : (
        <div className="most-listened-lists">
          {stations.length > 0 && (
            <div>
              <h3>Stations</h3>
              <ol>
                {stations.map((s) => (
                  <li key={s.key}>
                    <Link href={s.href}>{s.label}</Link> · {listensText(s.n)}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {countries.length > 0 && (
            <div>
              <h3>Countries</h3>
              <ol>
                {countries.map((c) => (
                  <li key={c.key}>
                    {c.label} · {listensText(c.n)}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
      <p className="signal-note">
        Counted from the published schedule for the frequency people tuned, so a few listens may be to something
        else. A listen is 30 seconds or more on one frequency. Nothing about who listened, or on which receiver, is
        kept.
      </p>
    </section>
  );
}
