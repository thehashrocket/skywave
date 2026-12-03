import { describe, expect, it } from "vitest";
import { NAVTEX_CHANNELS } from "./navtex";
import {
  NAVTEX_SOURCE,
  NAVTEX_STATIONS,
  lettersOn,
  navareaName,
  slotHint,
  stationNote,
  stationsFor,
  type NavtexStation,
} from "./navtex-stations";

// Made-up rows: two Ks on 518 a world apart, one sending as A on 518 and L on 490, one K suspended.
const UK: NavtexStation = {
  name: "Alpha",
  country: "UK",
  areas: [1],
  lat: 50.6,
  lon: -1.3,
  freqs: [{ khz: 518, b1: "K" }],
};
const ALASKA: NavtexStation = {
  name: "Bravo",
  country: "USA",
  areas: [12],
  lat: 57.8,
  lon: -152.5,
  freqs: [{ khz: 518, b1: "K" }],
};
const BOTH: NavtexStation = {
  name: "Charlie",
  country: "France",
  areas: [1, 2],
  lat: 48.4,
  lon: -4.6,
  freqs: [
    { khz: 518, b1: "A" },
    { khz: 490, b1: "L" },
  ],
};
const QUIET: NavtexStation = {
  ...UK,
  name: "Delta",
  lat: 51.4,
  lon: 0,
  freqs: [{ khz: 518, b1: "K", quiet: "suspended" }],
};
const FIXTURE = [UK, ALASKA, BOTH, QUIET];
const LONDON = { lat: 51.5, lon: -0.1 };
const ANCHORAGE = { lat: 61.2, lon: -149.9 };

describe("navtex-stations", () => {
  // Value: protects=slot hints follow the A-X rule (A 0000, each letter 10 minutes on, every 4 hours) and say "scheduled"; fails_when=a letter is off by a slot, Y/Z/the placeholder gets a time, or the hint reads as on air; why_new=no NAVTEX data before (#217); seam=none; no_claim=that the station is actually transmitting
  it("gives each letter its scheduled slots", () => {
    expect(slotHint("A")).toBe("scheduled 0000, 0400, 0800, 1200, 1600, 2000 UTC");
    expect(slotHint("K")).toBe("scheduled 0140, 0540, 0940, 1340, 1740, 2140 UTC");
    expect(slotHint("X")).toBe("scheduled 0350, 0750, 1150, 1550, 1950, 2350 UTC");
    for (const bad of ["Y", "Z", "*", "a", "", "KK"]) expect(slotHint(bad)).toBeNull();
  });

  // Value: protects=a station letter resolves to the right transmitter for the receiver's area; fails_when=a repeated letter picks a station on the other side of the world; why_new=no NAVTEX data before; seam=receiver position; no_claim=that the station is actually transmitting
  it("names the nearest station with the letter, or all of them", () => {
    // Delta, suspended, is nearer London than Alpha: never named.
    expect(stationsFor("K", 518, LONDON, FIXTURE)).toEqual([UK]);
    expect(stationsFor("K", 518, ANCHORAGE, FIXTURE)).toEqual([ALASKA]);
    // No position: every candidate on the air, never a guess.
    expect(stationsFor("K", 518, undefined, FIXTURE)).toEqual([UK, ALASKA]);
    // A letter belongs to its frequency: Charlie is A on 518 and L on 490.
    expect(stationsFor("L", 518, LONDON, FIXTURE)).toEqual([]);
    expect(stationsFor("L", 490, ANCHORAGE, FIXTURE)).toEqual([BOTH]);
    expect(lettersOn(BOTH, 518)).toEqual(["A"]);
    expect(lettersOn(QUIET, 518)).toEqual([]);
    expect(stationNote("K", 518, LONDON, FIXTURE)).toBe("Alpha, UK");
    expect(stationNote("K", 518, undefined, FIXTURE)).toBe("Alpha, UK; Bravo, USA");
    expect(stationNote(null, 518, LONDON, FIXTURE)).toBeNull();
    expect(stationNote("K", undefined, LONDON, FIXTURE)).toBeNull();
    expect(stationNote("Q", 518, LONDON, FIXTURE)).toBeNull();
    const many = ["E", "F", "G", "H", "I"].map((n) => ({ ...UK, name: n }));
    expect(stationNote("K", 518, undefined, many)).toBe("E, UK; F, UK; G, UK +2 more");
  });

  // Value: protects=the GISIS table reads right where it matters: Niton is K on 518 for a UK receiver, and the repeated K's elsewhere go to their own stations; fails_when=a regenerated table loses Niton's second 518 letter, or a K far from the UK wins there; why_new=GISIS data (#217); seam=real station table; no_claim=that the station is actually transmitting
  it("resolves real letters from the GISIS table", () => {
    expect(stationNote("K", 518, LONDON)).toBe("Niton, UK");
    expect(stationNote("E", 518, LONDON)).toBe("Niton, UK");
    expect(stationsFor("K", 518).length).toBeGreaterThan(1);
    expect(stationNote("J", 518, ANCHORAGE)).toBe("Kodiak, USA");
  });

  // Value: protects=a typo in the station table (a bad letter, an unknown frequency, a NAVAREA past XXI, out-of-range coordinates, a letter twice on one frequency, a site listed twice, even at slightly different coordinates) fails the build; fails_when=such a row reaches the decode note, the map or /signals/navtex (review D8: Moisie, Rio Gallegos and Mar del Plata drew two dots each); why_new=no NAVTEX data before (#217); seam=none; no_claim=that the rows match GISIS
  it("has a well-formed station table and source", () => {
    const khzs = new Set(NAVTEX_CHANNELS.map((c) => c.khz));
    expect(NAVTEX_STATIONS.length).toBeGreaterThan(150);
    for (const s of NAVTEX_STATIONS) {
      expect(s.areas.length, s.name).toBeGreaterThan(0);
      for (const a of s.areas) expect(navareaName(a), s.name).toMatch(/^NAVAREA [IVX]+$/);
      expect(Math.abs(s.lat), s.name).toBeLessThanOrEqual(90);
      expect(Math.abs(s.lon), s.name).toBeLessThanOrEqual(180);
      expect(s.freqs.length, s.name).toBeGreaterThan(0);
      for (const f of s.freqs) {
        expect(khzs.has(f.khz), `${s.name} ${f.khz}`).toBe(true);
        expect(slotHint(f.b1), `${s.name} ${f.b1}`).not.toBeNull();
      }
      const pairs = s.freqs.map((f) => `${f.khz} ${f.b1}`);
      expect(new Set(pairs).size, s.name).toBe(pairs.length);
    }
    // One row per site, its frequencies together (#217 review: GISIS lists some
    // sites once per frequency, which drew two dots and two page entries).
    const sites = NAVTEX_STATIONS.map((s) => `${s.name}, ${s.country}`);
    expect(sites.filter((s, i) => sites.indexOf(s) !== i)).toEqual([]);
    expect(NAVTEX_SOURCE.read).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(NAVTEX_SOURCE.url).toMatch(/^https:\/\//);
    expect([1, 17, 21].map(navareaName)).toEqual(["NAVAREA I", "NAVAREA XVII", "NAVAREA XXI"]);
  });
});
