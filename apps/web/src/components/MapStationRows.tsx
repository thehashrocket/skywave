"use client";

import { useState } from "react";
import { rowOnDial, type StationRow, type StationSite } from "@/lib/station-map-model";

/** Rows shown per site before "Show all N" (D21). */
export const SITE_ROWS = 8;

/** What a site's precision note says under its heading (DD21, D25); nothing for a known site. */
export function siteNote(site: Pick<StationSite, "confidence">): string | null {
  if (site.confidence === "approx") return "Approximate location";
  if (site.confidence === "country") return "Country only: exact site unknown";
  return null;
}

const khzLabel = (khz: number) => khz.toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * One site's broadcasts, as a map card or the on-air list shows them (DD18,
 * DD21): the site's heading and precision note, then each row's station
 * (linked to its page in a new tab, D22), frequency, language and time left,
 * with Tune; DRM rows can't be tuned here (X5). A row that has ended keeps its
 * place, reads "Ended" and can't be tuned (DD10).
 */
export function MapStationRows({
  site,
  rows,
  khz,
  onTune,
  heading: Heading = "h3",
}: {
  site: Pick<StationSite, "key" | "label" | "confidence">;
  rows: readonly StationRow[];
  /** The dial's frequency: its rows are marked. */
  khz: number;
  onTune: (row: StationRow) => void;
  heading?: "h3" | "h4";
}) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, SITE_ROWS);
  const note = siteNote(site);
  return (
    <div className="map-site" data-site={site.key}>
      <Heading className="map-site-heading">{site.label}</Heading>
      {note && <p className="map-site-note">{note}</p>}
      <ul className="map-rows">
        {shown.map((r) => (
          <li key={r.key} className="map-row" data-row={r.key} data-dial={rowOnDial(r, khz) || undefined}>
            <span className="map-row-name">
              <a href={r.href} target="_blank" rel="noopener noreferrer">
                {r.station}
                <span className="visually-hidden"> (opens in a new tab)</span>
              </a>
            </span>
            <span className="map-row-meta">
              <span className="map-row-khz">{khzLabel(r.khz)} kHz</span>
              {r.language && ` · ${r.language}`}
              {r.ended ? " · Ended" : r.minutesLeft !== null && ` · ${r.minutesLeft} min left`}
            </span>
            {r.drm ? (
              <span className="map-row-drm">Digital (DRM): can&apos;t be heard here</span>
            ) : (
              <button
                type="button"
                className="map-tune"
                disabled={!!r.ended}
                aria-label={`Tune to ${r.station}, ${khzLabel(r.khz)} kHz`}
                onClick={() => onTune(r)}
              >
                Tune
              </button>
            )}
          </li>
        ))}
      </ul>
      {!all && rows.length > SITE_ROWS && (
        <button type="button" className="link-button inline" onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}
    </div>
  );
}
