import type { Broadcast } from "./eibi";
import { withCountry } from "./eibi";
import { findStation } from "./signal-stations";
import { groupStations, stationPageHref, stationSlug } from "./station-pages";

/** A "most listened" station as the list shows it (#262). */
export type PopularStationRow = { key: string; label: string; href: string; n: number };
/** A "most listened" country as the list shows it. */
export type PopularCountryRow = { key: string; label: string; n: number };

type Tallied = { txKind: "eibi" | "signal"; txName: string; country: string; n: number };

/**
 * The "most listened" answer (listens.popular) as rows with names and links
 * (#262): an EiBi station under the name its station page shows ("Radio
 * Romania International (Romania)"), linked to that page; a catalog station
 * (WWV, E07...) under its own name, linked to its /signals page. A country
 * with no name the page knows is left out rather than shown as a code; a
 * catalog slug the catalog no longer has is left out.
 */
export function popularRows(
  popular: { stations: readonly Tallied[]; countries: readonly { country: string; n: number }[] },
  broadcasts: readonly Broadcast[],
  countryName: (code: string) => string | undefined,
): { stations: PopularStationRow[]; countries: PopularCountryRow[] } {
  const groups = groupStations(broadcasts);
  const named = (code: string) => (code ? countryName(code) : undefined);
  const stations = popular.stations.flatMap((s): PopularStationRow[] => {
    const key = `${s.txKind}:${s.txName}`;
    if (s.txKind === "signal") {
      const st = findStation(s.txName);
      return st ? [{ key, label: withCountry(st.name, named(s.country)), href: `/signals/${st.slug}`, n: s.n }] : [];
    }
    const group = groups.get(stationSlug(s.txName));
    const name = group?.catalog?.name ?? group?.name ?? s.txName;
    return [{ key, label: withCountry(name, named(s.country)), href: stationPageHref(s.txName), n: s.n }];
  });
  const countries = popular.countries.flatMap((c): PopularCountryRow[] => {
    const label = named(c.country);
    return label ? [{ key: c.country, label, n: c.n }] : [];
  });
  return { stations, countries };
}

/** "84 listens", "1 listen". */
export const listensText = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "listen" : "listens"}`;
