import { describe, expect, it } from "vitest";
import type { Broadcast } from "./eibi";
import { listensText, popularRows } from "./popular";

const on = (station: string, country: string): Broadcast =>
  ({ khz: 9_610, start: 0, end: 1440, days: "", station, lang: "E", target: "Eu", country }) as Broadcast;

const names: Record<string, string> = { ROU: "Romania", G: "United Kingdom", USA: "United States" };
const countryName = (code: string) => names[code];

describe("popularRows", () => {
  // Value: protects=rows read as "Station (Country)" and link to the station's page, a catalog station to /signals; fails_when=a row links nowhere or shows a code; why_new=new list (#262); seam=popularRows with a small schedule; no_claim=the page's layout
  it("names and links each row", () => {
    const { stations, countries } = popularRows(
      {
        stations: [
          { txKind: "eibi", txName: "R Romania Int", country: "ROU", n: 84 },
          { txKind: "signal", txName: "wwv", country: "USA", n: 12 },
          { txKind: "eibi", txName: "Nowhere Radio", country: "ZZZ", n: 6 },
        ],
        countries: [
          { country: "ROU", n: 84 },
          { country: "ZZZ", n: 6 },
        ],
      },
      [on("R Romania Int", "ROU")],
      countryName,
    );
    expect(stations).toEqual([
      { key: "eibi:R Romania Int", label: "R Romania Int (Romania)", href: "/stations/r-romania-int", n: 84 },
      { key: "signal:wwv", label: "WWV (United States)", href: "/signals/wwv", n: 12 },
      { key: "eibi:Nowhere Radio", label: "Nowhere Radio", href: "/stations/nowhere-radio", n: 6 },
    ]);
    expect(countries).toEqual([{ key: "ROU", label: "Romania", n: 84 }]);
  });

  // Value: protects=a catalog slug the catalog dropped is left out rather than shown as a slug; fails_when=a stale slug renders; why_new=new list; seam=popularRows; no_claim=catalog history
  it("drops a catalog station that no longer exists", () => {
    const { stations } = popularRows({ stations: [{ txKind: "signal", txName: "gone", country: "", n: 9 }], countries: [] }, [], countryName);
    expect(stations).toEqual([]);
  });

  // Value: protects=the count reads "84 listens" or "1 listen", never "heard"; fails_when=the copy says heard or mispluralises; why_new=hard rule (schedules are hints); seam=listensText; no_claim=none
  it("says listens, never heard", () => {
    expect(listensText(84)).toBe("84 listens");
    expect(listensText(1)).toBe("1 listen");
    expect(listensText(1234)).toBe("1,234 listens");
  });
});
