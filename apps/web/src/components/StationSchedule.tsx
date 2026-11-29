"use client";

import Link from "next/link";
import { languageNames, onAirAt } from "@/lib/eibi";
import { localWindow, rowKey, stationListenHref, utcWindow, type StationRow } from "@/lib/station-pages";
import { useServerTick } from "@/lib/use-server-tick";

const MINUTE = 60_000;

const khzText = (khz: number) => `${khz.toLocaleString("en-US", { maximumFractionDigits: 2 })} kHz`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** EiBi's "DDMM" as "1 Nov"; as given if it isn't one. */
const dayMonth = (ddmm: string) => {
  const month = MONTHS[Number(ddmm.slice(2)) - 1];
  return month ? `${Number(ddmm.slice(0, 2))} ${month}` : ddmm;
};

/** A row's date window, as "1 Nov to 31 Mar", "from 15 Dec" or "until 31 Mar"; blank for none. */
function datesText(row: StationRow): string {
  if (row.from && row.to) return `${dayMonth(row.from)} to ${dayMonth(row.to)}`;
  if (row.from) return `from ${dayMonth(row.from)}`;
  if (row.to) return `until ${dayMonth(row.to)}`;
  return "";
}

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
  rows,
  targetNames,
}: {
  name: string;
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
                        href={stationListenHref(r)}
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
