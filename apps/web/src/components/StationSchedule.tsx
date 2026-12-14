"use client";

import Link from "next/link";
import { languageNames, onAirAt } from "@/lib/eibi";
import {
  datesText,
  khzText,
  localWindow,
  rowKey,
  stationListenHref,
  utcWindow,
  type StationRow,
} from "@/lib/station-pages";
import { useServerTick } from "@/lib/use-server-tick";

const MINUTE = 60_000;

/**
 * A broadcaster page's schedule (#129): each frequency and UTC window with
 * its days, languages and target areas, and Listen, which opens skywave tuned
 * there offering Pick best. A DRM row has no Listen: a KiwiSDR can't decode
 * it. Once the page knows the server's time it adds which rows are scheduled
 * now (listed first, each frequency in the summary a Listen link) and each
 * window in the visitor's own time; until then (and in the server's HTML) it
 * shows UTC only in EiBi's order, so nothing stale or in the wrong zone is cached.
 */
export function StationSchedule({
  name,
  slug,
  rows,
  targetNames,
}: {
  name: string;
  /** The page's slug: Listen names the station with it. */
  slug: string;
  rows: readonly StationRow[];
  targetNames: Readonly<Record<string, string>>;
}) {
  const now = useServerTick(MINUTE);
  const on = now === null ? null : rows.map((r) => onAirAt({ ...r, station: name, target: r.targets[0] ?? "" }, now));
  // One entry per frequency scheduled now, with the first of its rows that can be
  // heard (not DRM) to link to: the summary is where a visitor looks first.
  const onNow: { khz: number; row: StationRow | null }[] = [];
  rows.forEach((r, i) => {
    if (!on?.[i]) return;
    const seen = onNow.find((o) => o.khz === r.khz);
    if (!seen) onNow.push({ khz: r.khz, row: r.drm ? null : r });
    else if (!seen.row && !r.drm) seen.row = r;
  });
  // What's scheduled now comes first in the table; the rest keep EiBi's order.
  // Only once the clock is known, so the server's HTML keeps the plain order.
  const order = rows.map((r, i) => ({ r, i }));
  if (on) order.sort((a, b) => Number(on[b.i]) - Number(on[a.i]));
  return (
    <>
      {on === null ? (
        <p className="signal-live" aria-busy="true" />
      ) : (
        <p className="signal-live">
          <span className="signal-status">
            {onNow.length ? (
              <>
                Scheduled now on{" "}
                {onNow.map((o, i) => (
                  <span key={o.khz}>
                    {i > 0 && ", "}
                    {o.row ? (
                      <Link
                        href={stationListenHref(o.row, slug)}
                        prefetch={false}
                        aria-label={`Listen to ${name} on ${khzText(o.khz)}`}>
                        {khzText(o.khz)}
                      </Link>
                    ) : (
                      khzText(o.khz)
                    )}
                  </span>
                ))}
                .
              </>
            ) : (
              "Nothing scheduled at this minute."
            )}
          </span>
        </p>
      )}
      <div className="station-schedule-wrap">
        <table className="station-schedule">
          <thead>
            <tr>
              <th scope="col">Frequency</th>
              <th scope="col">UTC</th>
              {on !== null && <th scope="col">Your time</th>}
              <th scope="col">Languages</th>
              <th scope="col">Aimed at</th>
              <th scope="col">
                <span className="visually-hidden">Listen</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {order.map(({ r, i }) => {
              const langs = languageNames(r.lang) || r.lang;
              const areas = r.targets.map((t) => targetNames[t] ?? t).join(", ");
              const when = [r.days, datesText(r)].filter(Boolean).join(", ");
              return (
                <tr key={rowKey(r)} className={on?.[i] ? "station-on" : undefined}>
                  <td className="signal-freq">
                    {khzText(r.khz)}
                    {r.drm && <span className="station-tag"> DRM</span>}
                    {on?.[i] && <span className="station-tag station-on-tag"> On now</span>}
                  </td>
                  <td>
                    {utcWindow(r)}
                    {when && <span className="station-days"> {when}</span>}
                  </td>
                  {now !== null && <td>{localWindow(r, now)}</td>}
                  <td>{langs}</td>
                  <td>{areas}</td>
                  <td>
                    {r.drm ? (
                      <span className="station-days">Digital (DRM): can&rsquo;t be heard here</span>
                    ) : (
                      <Link
                        href={stationListenHref(r, slug)}
                        // A big station lists hundreds of rows: no prefetch for each one scrolled past.
                        prefetch={false}
                        aria-label={`Listen to ${name} on ${khzText(r.khz)}, ${utcWindow(r)}`}>
                        Listen
                      </Link>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
