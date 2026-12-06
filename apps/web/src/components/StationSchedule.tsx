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
 * it. Once the page knows the server's time it adds which rows are on now
 * and each window in the visitor's own time; until then (and in the server's
 * HTML) it shows UTC only, so nothing stale or in the wrong zone is cached.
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
  const onKhz = on ? [...new Set(rows.filter((_, i) => on[i]).map((r) => r.khz))] : [];
  return (
    <>
      {on === null ? (
        <p className="signal-live" aria-busy="true" />
      ) : (
        <p className="signal-live">
          <span className="signal-status">
            {onKhz.length
              ? `On the air now on ${onKhz.map(khzText).join(", ")}.`
              : "Not on the air at this minute."}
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
            {rows.map((r, i) => {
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
