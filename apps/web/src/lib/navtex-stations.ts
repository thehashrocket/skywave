/**
 * NAVTEX transmitters (#217): where each one is, its NAVAREA, and the station
 * letter (B1) it sends under on each frequency, so a decoded `ZCZC KE01` can
 * say "K: Niton, UK" and the map can show where a message came from.
 *
 * A letter is only unique within a NAVAREA, and a site can send under a
 * different letter on each frequency (or two on one: Niton is E and K on
 * 518), so the letter belongs to the frequency. Which of several stations
 * with one letter is meant is a guess from the playing receiver's position:
 * the nearest.
 *
 * Each letter has a fixed 10-minute slot every 4 hours (A at 0000 UTC, B at
 * 0010, ... X at 0350, then again 4 hours on); every station in the source
 * keeps its letter's slots. Those are the plan's times: a hint, never a claim
 * that the station is sending.
 *
 * Source (owner, #217): IMO GISIS, GMDSS Master Plan, "7: NAVTEX service",
 * read 2026-12-02 (NAVTEX_SOURCE). Facts only: one row per transmitter site,
 * positions are its antenna's, names lightly shortened ("broadcast for ..."
 * notes dropped) and countries in short form (UK, USA, Russia). Left out:
 * - the stations in its 490 kHz table that send on 486 kHz (7, China) or
 *   424 kHz (5, Japan), which skywave doesn't tune;
 * - Surt, Libya (518 S, planned), which has no position;
 * - Kuwait's Hamala (518 B), whose longitude (28.58 E) is in Egypt: the same
 *   transmitter as Bahrain's Hamala B, kept;
 * and corrected: GISIS's "Busherhr" and "Saudnes", spelled right on the
 * same sites' other rows.
 * Refresh by exporting the GISIS page again and bumping `read`.
 */

import { distanceKm, type LatLon } from "./great-circle";

/**
 * One letter a station sends under on one frequency (`khz`, a NAVTEX_CHANNELS
 * khz). `quiet` when GISIS lists it as temporarily suspended or planned: then
 * it's never named for a decoded letter or drawn on the map. Operational and
 * under trial count as on the air.
 */
export type NavtexFrequency = { khz: number; b1: string; quiet?: "suspended" | "planned" };

export type NavtexStation = {
  name: string;
  country: string;
  /** NAVAREAs, 1-21 (I-XXI); two for a station listed under both. */
  areas: readonly number[];
  lat: number;
  lon: number;
  freqs: readonly NavtexFrequency[];
};

export const NAVTEX_SOURCE = {
  name: "IMO GISIS, GMDSS Master Plan: NAVTEX service",
  url: "https://gisis.imo.org/Public/GMDSS/Default.aspx",
  read: "2026-12-02",
} as const;

// prettier-ignore
const NAVAREAS = [
  "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI",
  "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI",
];

/** "NAVAREA XVII" for 17. */
export const navareaName = (area: number): string => `NAVAREA ${NAVAREAS[area - 1]}`;

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWX";

// "0140": as GISIS prints slot times, without signal-page's colon.
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}${String(min % 60).padStart(2, "0")}`;

/**
 * A letter's slots as a hint, "scheduled 0140, 0540, 0940, 1340, 1740, 2140
 * UTC" for K (its first 10 minutes per letter after 0000, then every 4
 * hours); never "on air". Null for anything but A-X.
 */
export function slotHint(b1: string): string | null {
  const i = b1.length === 1 ? LETTERS.indexOf(b1) : -1;
  if (i < 0) return null;
  return `scheduled ${[0, 1, 2, 3, 4, 5].map((k) => hhmm(i * 10 + k * 240)).join(", ")} UTC`;
}

/** The letters a station is on the air under on a frequency: Niton's ["E", "K"] on 518. */
export function lettersOn(s: NavtexStation, khz: number): string[] {
  return s.freqs.filter((f) => f.khz === khz && !f.quiet).map((f) => f.b1);
}

/** Whether GISIS has a station on the air on any frequency. */
export const onAirAnywhere = (s: NavtexStation) => s.freqs.some((f) => !f.quiet);

/**
 * The stations a letter on a frequency may be: with the receiver's place, the
 * nearest one; without it, all of them by name. Never one listed as suspended
 * or planned there.
 */
export function stationsFor(
  b1: string,
  khz: number,
  place?: LatLon,
  stations: readonly NavtexStation[] = NAVTEX_STATIONS,
): NavtexStation[] {
  const all = stations.filter((s) => lettersOn(s, khz).includes(b1));
  if (!place || all.length <= 1) return [...all].sort((a, b) => a.name.localeCompare(b.name));
  const near = (s: NavtexStation) => distanceKm(place, s);
  return [all.reduce((best, s) => (near(s) < near(best) ? s : best))];
}

/** How many candidates the note names before "+N more". */
const NOTE_MAX = 3;

/** "Niton, UK"; or, the place unknown, "Niton, UK; Kerkyra, Greece +2 more"; null when none. */
export function stationNote(
  b1: string | null,
  khz: number | undefined,
  place?: LatLon,
  stations: readonly NavtexStation[] = NAVTEX_STATIONS,
): string | null {
  if (b1 === null || khz === undefined) return null;
  const found = stationsFor(b1, khz, place, stations);
  if (found.length === 0) return null;
  const names = found
    .slice(0, NOTE_MAX)
    .map((s) => `${s.name}, ${s.country}`)
    .join("; ");
  return found.length > NOTE_MAX ? `${names} +${found.length - NOTE_MAX} more` : names;
}

// Generated from the GISIS export (one row per site, in GISIS's order); see the header for what was left out.
export const NAVTEX_STATIONS: readonly NavtexStation[] = [
  {
    name: "Oostende Radio",
    country: "Belgium",
    areas: [1],
    lat: 51.1825,
    lon: 2.8078,
    freqs: [
      { khz: 518, b1: "T" },
      { khz: 518, b1: "V" },
      { khz: 490, b1: "B" },
    ],
  },
  { name: "Tallinn", country: "Estonia", areas: [1], lat: 59.464, lon: 24.357, freqs: [{ khz: 518, b1: "F" }] },
  {
    name: "Torshavn Radio",
    country: "Faroes, Denmark",
    areas: [1],
    lat: 62.0145,
    lon: -6.7908,
    freqs: [{ khz: 518, b1: "D" }],
  },
  {
    name: "Corsen (Ouessant Island)",
    country: "France",
    areas: [1, 2],
    lat: 48.4757,
    lon: -5.053,
    freqs: [
      { khz: 518, b1: "A" },
      { khz: 490, b1: "E" },
    ],
  },
  {
    name: "Pinneberg",
    country: "Germany",
    areas: [1],
    lat: 53.675,
    lon: 9.8083,
    freqs: [
      { khz: 518, b1: "S" },
      { khz: 490, b1: "L" },
    ],
  },
  {
    name: "Reykjavik Radio / Saudanes",
    country: "Iceland",
    areas: [1],
    lat: 66.1862,
    lon: -18.952,
    freqs: [
      { khz: 518, b1: "R" },
      { khz: 490, b1: "E" },
    ],
  },
  {
    name: "Reykjavik Radio / Reykjavik",
    country: "Iceland",
    areas: [1],
    lat: 64.1508,
    lon: -22.0275,
    freqs: [
      { khz: 518, b1: "X" },
      { khz: 490, b1: "K" },
    ],
  },
  {
    name: "Valentia",
    country: "Ireland",
    areas: [1],
    lat: 51.9333,
    lon: -10.35,
    freqs: [{ khz: 518, b1: "W", quiet: "suspended" }],
  },
  {
    name: "Malin Head",
    country: "Ireland",
    areas: [1],
    lat: 55.3633,
    lon: -7.3398,
    freqs: [
      { khz: 518, b1: "Q" },
      { khz: 490, b1: "A" },
    ],
  },
  {
    name: "Netherlands Coastguard Radio (PBK)",
    country: "Netherlands",
    areas: [1],
    lat: 52.9177,
    lon: 4.739,
    freqs: [{ khz: 518, b1: "P" }],
  },
  { name: "Tjøme", country: "Norway", areas: [1], lat: 59.0775, lon: 10.4062, freqs: [{ khz: 518, b1: "M" }] },
  { name: "Rogaland Radio", country: "Norway", areas: [1], lat: 58.6487, lon: 5.6097, freqs: [{ khz: 518, b1: "L" }] },
  { name: "Ørlandet", country: "Norway", areas: [1], lat: 63.6617, lon: 9.5467, freqs: [{ khz: 518, b1: "N" }] },
  { name: "Bjuröklubb", country: "Sweden", areas: [1], lat: 64.4618, lon: 21.5912, freqs: [{ khz: 518, b1: "H" }] },
  { name: "Gislövshammar", country: "Sweden", areas: [1], lat: 55.4895, lon: 14.3145, freqs: [{ khz: 518, b1: "J" }] },
  { name: "Grimeton", country: "Sweden", areas: [1], lat: 57.1053, lon: 12.3893, freqs: [{ khz: 518, b1: "I" }] },
  {
    name: "Portpatrick",
    country: "UK",
    areas: [1],
    lat: 54.8438,
    lon: -5.1243,
    freqs: [
      { khz: 518, b1: "O" },
      { khz: 490, b1: "C" },
    ],
  },
  {
    name: "Niton",
    country: "UK",
    areas: [1],
    lat: 50.5863,
    lon: -1.2545,
    freqs: [
      { khz: 518, b1: "E" },
      { khz: 518, b1: "K" },
      { khz: 490, b1: "I" },
      { khz: 490, b1: "T" },
    ],
  },
  {
    name: "Cullercoats",
    country: "UK",
    areas: [1],
    lat: 55.0747,
    lon: -1.4632,
    freqs: [
      { khz: 518, b1: "G" },
      { khz: 490, b1: "U" },
    ],
  },
  {
    name: "Sao Vicente Radio",
    country: "Cabo Verde",
    areas: [2],
    lat: 16.854,
    lon: -25.0023,
    freqs: [
      { khz: 518, b1: "U", quiet: "suspended" },
      { khz: 490, b1: "P", quiet: "suspended" },
    ],
  },
  {
    name: "Lagos",
    country: "Nigeria",
    areas: [2],
    lat: 6.3998,
    lon: 3.3818,
    freqs: [
      { khz: 518, b1: "S", quiet: "planned" },
      { khz: 490, b1: "L", quiet: "planned" },
    ],
  },
  {
    name: "Oron",
    country: "Nigeria",
    areas: [2],
    lat: 4.8002,
    lon: 8.2557,
    freqs: [
      { khz: 518, b1: "H", quiet: "planned" },
      { khz: 490, b1: "O", quiet: "planned" },
    ],
  },
  {
    name: "CENCOMAR (Penalva)",
    country: "Portugal",
    areas: [2],
    lat: 38.6033,
    lon: -9.03,
    freqs: [
      { khz: 518, b1: "R" },
      { khz: 490, b1: "G" },
    ],
  },
  {
    name: "CENCOMARMADEIRA (Porto Santo)",
    country: "Portugal",
    areas: [2],
    lat: 33.095,
    lon: -16.34,
    freqs: [
      { khz: 518, b1: "P" },
      { khz: 490, b1: "M" },
    ],
  },
  {
    name: "CENCOMARACORES (S. Miguel)",
    country: "Portugal",
    areas: [2],
    lat: 37.8083,
    lon: -25.5533,
    freqs: [
      { khz: 518, b1: "F" },
      { khz: 490, b1: "J" },
    ],
  },
  {
    name: "Dakar",
    country: "Senegal",
    areas: [2],
    lat: 14.7708,
    lon: -17.34,
    freqs: [
      { khz: 518, b1: "C", quiet: "suspended" },
      { khz: 490, b1: "M", quiet: "suspended" },
    ],
  },
  {
    name: "Coruña",
    country: "Spain",
    areas: [2],
    lat: 43.3672,
    lon: -8.4522,
    freqs: [
      { khz: 518, b1: "D" },
      { khz: 490, b1: "W" },
    ],
  },
  {
    name: "Tarifa",
    country: "Spain",
    areas: [2, 3],
    lat: 36.0422,
    lon: -5.5563,
    freqs: [
      { khz: 518, b1: "G" },
      { khz: 490, b1: "T" },
    ],
  },
  {
    name: "Las Palmas",
    country: "Spain",
    areas: [2],
    lat: 28.4328,
    lon: -16.3362,
    freqs: [
      { khz: 518, b1: "I" },
      { khz: 490, b1: "A" },
    ],
  },
  {
    name: "Ain Taya Radio",
    country: "Algeria",
    areas: [3],
    lat: 36.8038,
    lon: 3.2605,
    freqs: [
      { khz: 518, b1: "B" },
      { khz: 490, b1: "K" },
    ],
  },
  {
    name: "Baku (Chilov)",
    country: "Azerbaijan",
    areas: [3],
    lat: 40.3272,
    lon: 50.6123,
    freqs: [
      { khz: 518, b1: "R" },
      { khz: 490, b1: "M" },
    ],
  },
  { name: "Varna Radio", country: "Bulgaria", areas: [3], lat: 43.0668, lon: 27.7865, freqs: [{ khz: 518, b1: "J" }] },
  {
    name: "Split",
    country: "Croatia",
    areas: [3],
    lat: 43.1757,
    lon: 16.423,
    freqs: [
      { khz: 518, b1: "Q" },
      { khz: 490, b1: "F", quiet: "planned" },
    ],
  },
  { name: "Cyprus Radio", country: "Cyprus", areas: [3], lat: 34.8753, lon: 32.615, freqs: [{ khz: 518, b1: "M" }] },
  { name: "Alexandria", country: "Egypt", areas: [3], lat: 31.1987, lon: 29.8643, freqs: [{ khz: 518, b1: "N" }] },
  {
    name: "CROSS La Garde",
    country: "France",
    areas: [3],
    lat: 43.1043,
    lon: 5.9915,
    freqs: [
      { khz: 518, b1: "W" },
      { khz: 490, b1: "S" },
    ],
  },
  {
    name: "Irakleio",
    country: "Greece",
    areas: [3],
    lat: 35.3222,
    lon: 25.7487,
    freqs: [
      { khz: 518, b1: "H" },
      { khz: 490, b1: "Q" },
      { khz: 4209.5, b1: "S" },
    ],
  },
  {
    name: "Kerkyra",
    country: "Greece",
    areas: [3],
    lat: 39.6072,
    lon: 19.8912,
    freqs: [
      { khz: 518, b1: "K" },
      { khz: 490, b1: "P" },
    ],
  },
  {
    name: "Limnos",
    country: "Greece",
    areas: [3],
    lat: 39.9068,
    lon: 25.1807,
    freqs: [
      { khz: 518, b1: "L" },
      { khz: 490, b1: "R" },
    ],
  },
  {
    name: "Fereydoonkenar Radio",
    country: "Iran",
    areas: [3],
    lat: 36.7,
    lon: 52.55,
    freqs: [
      { khz: 518, b1: "G" },
      { khz: 490, b1: "J" },
    ],
  },
  { name: "RCC Haifa", country: "Israel", areas: [3], lat: 32.915, lon: 35.1183, freqs: [{ khz: 518, b1: "P" }] },
  {
    name: "La Maddalena",
    country: "Italy",
    areas: [3],
    lat: 41.2203,
    lon: 9.3928,
    freqs: [
      { khz: 518, b1: "R" },
      { khz: 490, b1: "I" },
      { khz: 4209.5, b1: "E", quiet: "planned" },
      { khz: 4209.5, b1: "F", quiet: "planned" },
    ],
  },
  {
    name: "Mondolfo",
    country: "Italy",
    areas: [3],
    lat: 43.7418,
    lon: 13.1388,
    freqs: [
      { khz: 518, b1: "U" },
      { khz: 490, b1: "E" },
    ],
  },
  {
    name: "Sellia Marina",
    country: "Italy",
    areas: [3],
    lat: 38.8702,
    lon: 16.7177,
    freqs: [
      { khz: 518, b1: "V" },
      { khz: 490, b1: "W" },
    ],
  },
  {
    name: "Malta Radio",
    country: "Malta",
    areas: [3],
    lat: 35.8382,
    lon: 14.4897,
    freqs: [
      { khz: 518, b1: "O" },
      { khz: 518, b1: "T" },
    ],
  },
  { name: "Novorossiysk", country: "Russia", areas: [3], lat: 44.6, lon: 37.9667, freqs: [{ khz: 518, b1: "A" }] },
  { name: "Astrakhan", country: "Russia", areas: [3], lat: 45.7833, lon: 47.55, freqs: [{ khz: 518, b1: "W" }] },
  {
    name: "Cabo La Nao",
    country: "Spain",
    areas: [3],
    lat: 38.7178,
    lon: 0.1758,
    freqs: [
      { khz: 518, b1: "X" },
      { khz: 490, b1: "M" },
    ],
  },
  {
    name: "Kelibia",
    country: "Tunisia",
    areas: [3],
    lat: 36.8013,
    lon: 11.0382,
    freqs: [{ khz: 518, b1: "T", quiet: "suspended" }],
  },
  {
    name: "Istanbul",
    country: "Türkiye",
    areas: [3],
    lat: 41.0667,
    lon: 28.95,
    freqs: [
      { khz: 518, b1: "D" },
      { khz: 490, b1: "B" },
      { khz: 4209.5, b1: "M" },
    ],
  },
  {
    name: "Samsun",
    country: "Türkiye",
    areas: [3],
    lat: 41.3833,
    lon: 36.1833,
    freqs: [
      { khz: 518, b1: "E" },
      { khz: 490, b1: "A" },
    ],
  },
  {
    name: "Antalya",
    country: "Türkiye",
    areas: [3],
    lat: 36.15,
    lon: 32.4333,
    freqs: [
      { khz: 518, b1: "F" },
      { khz: 490, b1: "D" },
    ],
  },
  {
    name: "Izmir",
    country: "Türkiye",
    areas: [3],
    lat: 38.2667,
    lon: 26.2667,
    freqs: [
      { khz: 518, b1: "I" },
      { khz: 490, b1: "C" },
    ],
  },
  {
    name: "Berdiansk",
    country: "Ukraine",
    areas: [3],
    lat: 46.6358,
    lon: 36.762,
    freqs: [
      { khz: 518, b1: "G", quiet: "suspended" },
      { khz: 490, b1: "U", quiet: "suspended" },
    ],
  },
  {
    name: "Odesa",
    country: "Ukraine",
    areas: [3],
    lat: 46.3775,
    lon: 30.7475,
    freqs: [
      { khz: 518, b1: "C" },
      { khz: 490, b1: "X" },
    ],
  },
  {
    name: "Bermuda",
    country: "Bermuda (United Kingdom)",
    areas: [4],
    lat: 32.3512,
    lon: -64.6577,
    freqs: [{ khz: 518, b1: "B" }],
  },
  { name: "Moisie", country: "Canada", areas: [4], lat: 50.1958, lon: -66.1123, freqs: [{ khz: 518, b1: "C" }] },
  {
    name: "Port Caledonia",
    country: "Canada",
    areas: [4],
    lat: 46.1858,
    lon: -59.8962,
    freqs: [
      { khz: 518, b1: "Q" },
      { khz: 490, b1: "J" },
    ],
  },
  {
    name: "Chebogue",
    country: "Canada",
    areas: [4],
    lat: 43.7442,
    lon: -66.122,
    freqs: [
      { khz: 518, b1: "U" },
      { khz: 490, b1: "V" },
    ],
  },
  {
    name: "Robin Hood Bay",
    country: "Canada",
    areas: [4],
    lat: 47.6108,
    lon: -52.6697,
    freqs: [{ khz: 518, b1: "O" }],
  },
  { name: "Cartwright", country: "Canada", areas: [4], lat: 53.7087, lon: -57.0225, freqs: [{ khz: 518, b1: "X" }] },
  {
    name: "Iqaluit",
    country: "Canada",
    areas: [4],
    lat: 63.7303,
    lon: -68.545,
    freqs: [
      { khz: 518, b1: "T" },
      { khz: 490, b1: "S" },
    ],
  },
  {
    name: "Pass Lake",
    country: "Canada",
    areas: [4],
    lat: 48.5633,
    lon: -88.6562,
    freqs: [{ khz: 518, b1: "P", quiet: "suspended" }],
  },
  {
    name: "Ferndale",
    country: "Canada",
    areas: [4],
    lat: 44.937,
    lon: -81.2333,
    freqs: [{ khz: 518, b1: "H", quiet: "suspended" }],
  },
  {
    name: "Barranquilla",
    country: "Colombia",
    areas: [4],
    lat: 11.0047,
    lon: -74.7837,
    freqs: [
      { khz: 518, b1: "C" },
      { khz: 490, b1: "K" },
    ],
  },
  {
    name: "Kook Island (Nuuk), Greenland",
    country: "Greenland (Denmark)",
    areas: [4],
    lat: 64.0667,
    lon: -52.0167,
    freqs: [{ khz: 518, b1: "W" }],
  },
  {
    name: "Simiutaq, Greenland",
    country: "Greenland (Denmark)",
    areas: [4],
    lat: 60.6833,
    lon: -46.5833,
    freqs: [{ khz: 518, b1: "M" }],
  },
  { name: "Curaçao", country: "Netherlands", areas: [4], lat: 12.1718, lon: -68.8637, freqs: [{ khz: 518, b1: "H" }] },
  { name: "Miami", country: "USA", areas: [4], lat: 25.6233, lon: -80.3895, freqs: [{ khz: 518, b1: "A" }] },
  { name: "Boston", country: "USA", areas: [4], lat: 41.7137, lon: -70.5045, freqs: [{ khz: 518, b1: "F" }] },
  { name: "New Orleans", country: "USA", areas: [4], lat: 29.8847, lon: -89.9455, freqs: [{ khz: 518, b1: "G" }] },
  { name: "Charleston", country: "USA", areas: [4], lat: 32.8445, lon: -79.95, freqs: [{ khz: 518, b1: "E" }] },
  { name: "Puerto Rico RCF", country: "USA", areas: [4], lat: 18.4667, lon: -67.072, freqs: [{ khz: 518, b1: "R" }] },
  { name: "Portsmouth", country: "USA", areas: [4], lat: 36.7287, lon: -76.01, freqs: [{ khz: 518, b1: "N" }] },
  {
    name: "Buenos Aires",
    country: "Argentina",
    areas: [6],
    lat: -35.4833,
    lon: -57.1667,
    freqs: [
      { khz: 518, b1: "R" },
      { khz: 490, b1: "F" },
    ],
  },
  {
    name: "Bahia Blanca",
    country: "Argentina",
    areas: [6],
    lat: -38.8667,
    lon: -62.1,
    freqs: [
      { khz: 518, b1: "P" },
      { khz: 490, b1: "D" },
    ],
  },
  {
    name: "Ushuaia",
    country: "Argentina",
    areas: [6],
    lat: -54.8,
    lon: -68.3,
    freqs: [
      { khz: 518, b1: "M" },
      { khz: 490, b1: "A" },
    ],
  },
  {
    name: "Comodoro Rivadavia",
    country: "Argentina",
    areas: [6],
    lat: -45.8417,
    lon: -67.4733,
    freqs: [
      { khz: 518, b1: "O" },
      { khz: 490, b1: "C" },
    ],
  },
  {
    name: "Rio Gallegos",
    country: "Argentina",
    areas: [6],
    lat: -51.6167,
    lon: -69.2167,
    freqs: [{ khz: 518, b1: "N" }],
  },
  {
    name: "Mar del Plata",
    country: "Argentina",
    areas: [6],
    lat: -38.0652,
    lon: -57.5417,
    freqs: [{ khz: 518, b1: "Q" }],
  },
  {
    name: "La Paloma",
    country: "Uruguay",
    areas: [6],
    lat: -34.6667,
    lon: -54.15,
    freqs: [
      { khz: 518, b1: "F", quiet: "suspended" },
      { khz: 490, b1: "A", quiet: "suspended" },
    ],
  },
  {
    name: "Walvis Bay",
    country: "Namibia",
    areas: [7],
    lat: -23.05,
    lon: 14.6167,
    freqs: [{ khz: 518, b1: "B", quiet: "suspended" }],
  },
  {
    name: "Cape Columbine",
    country: "South Africa",
    areas: [7],
    lat: -32.8257,
    lon: 17.8495,
    freqs: [{ khz: 518, b1: "U" }],
  },
  {
    name: "Cape Town Radio",
    country: "South Africa",
    areas: [7],
    lat: -33.6828,
    lon: 18.7182,
    freqs: [{ khz: 518, b1: "C" }],
  },
  {
    name: "Port Elizabeth Radio",
    country: "South Africa",
    areas: [7],
    lat: -34.0367,
    lon: 25.5562,
    freqs: [{ khz: 518, b1: "I" }],
  },
  {
    name: "Durban Radio",
    country: "South Africa",
    areas: [7],
    lat: -29.8058,
    lon: 30.8158,
    freqs: [{ khz: 518, b1: "O" }],
  },
  {
    name: "Keating Point",
    country: "India",
    areas: [8],
    lat: 9.2567,
    lon: 92.775,
    freqs: [
      { khz: 518, b1: "V" },
      { khz: 490, b1: "K" },
    ],
  },
  {
    name: "Veraval",
    country: "India",
    areas: [8],
    lat: 20.91,
    lon: 70.35,
    freqs: [
      { khz: 518, b1: "H" },
      { khz: 490, b1: "P" },
    ],
  },
  {
    name: "Vengurla Point",
    country: "India",
    areas: [8],
    lat: 15.8533,
    lon: 73.6167,
    freqs: [
      { khz: 518, b1: "J" },
      { khz: 490, b1: "R" },
    ],
  },
  {
    name: "Muttam Point",
    country: "India",
    areas: [8],
    lat: 8.1233,
    lon: 77.3183,
    freqs: [
      { khz: 518, b1: "L" },
      { khz: 490, b1: "T" },
    ],
  },
  {
    name: "Porto Novo",
    country: "India",
    areas: [8],
    lat: 11.5033,
    lon: 79.77,
    freqs: [
      { khz: 518, b1: "O" },
      { khz: 490, b1: "E" },
    ],
  },
  {
    name: "Vakalpudi",
    country: "India",
    areas: [8],
    lat: 17.0133,
    lon: 82.285,
    freqs: [
      { khz: 518, b1: "Q" },
      { khz: 490, b1: "G" },
    ],
  },
  {
    name: "Balasore",
    country: "India",
    areas: [8],
    lat: 21.4867,
    lon: 86.9167,
    freqs: [
      { khz: 518, b1: "S" },
      { khz: 490, b1: "I" },
    ],
  },
  { name: "Mauritius", country: "Mauritius", areas: [8], lat: -20.1675, lon: 57.4782, freqs: [{ khz: 518, b1: "C" }] },
  {
    name: "Kyaukphyu Radio",
    country: "Myanmar",
    areas: [8],
    lat: 19.2838,
    lon: 93.5257,
    freqs: [{ khz: 518, b1: "I" }],
  },
  {
    name: "Myeik Radio",
    country: "Myanmar",
    areas: [8],
    lat: 12.4257,
    lon: 98.5992,
    freqs: [
      { khz: 518, b1: "G" },
      { khz: 490, b1: "R" },
    ],
  },
  {
    name: "Mahe",
    country: "Seychelles",
    areas: [8],
    lat: -4.6553,
    lon: 55.473,
    freqs: [
      { khz: 518, b1: "T" },
      { khz: 490, b1: "M" },
    ],
  },
  { name: "Hamala", country: "Bahrain", areas: [9], lat: 26.1588, lon: 50.4725, freqs: [{ khz: 518, b1: "B" }] },
  {
    name: "Serapeum (Ismailia)",
    country: "Egypt",
    areas: [9],
    lat: 30.4667,
    lon: 32.3667,
    freqs: [
      { khz: 518, b1: "X" },
      { khz: 4209.5, b1: "X" },
    ],
  },
  { name: "Kosseir", country: "Egypt", areas: [9], lat: 26.1108, lon: 34.2795, freqs: [{ khz: 518, b1: "V" }] },
  {
    name: "Abbas Radio",
    country: "Iran",
    areas: [9],
    lat: 27.1,
    lon: 56.05,
    freqs: [
      { khz: 518, b1: "F" },
      { khz: 490, b1: "I" },
    ],
  },
  {
    name: "Bushehr Radio",
    country: "Iran",
    areas: [9],
    lat: 28.9833,
    lon: 50.8167,
    freqs: [
      { khz: 518, b1: "A" },
      { khz: 490, b1: "D" },
    ],
  },
  {
    name: "Wattayah",
    country: "Oman",
    areas: [9],
    lat: 23.6128,
    lon: 58.5043,
    freqs: [
      { khz: 518, b1: "M", quiet: "suspended" },
      { khz: 490, b1: "F", quiet: "planned" },
    ],
  },
  {
    name: "Salalah",
    country: "Oman",
    areas: [9],
    lat: 17.0317,
    lon: 54.2612,
    freqs: [
      { khz: 518, b1: "D", quiet: "planned" },
      { khz: 490, b1: "V", quiet: "planned" },
    ],
  },
  {
    name: "Karachi",
    country: "Pakistan",
    areas: [9],
    lat: 24.8795,
    lon: 67.1657,
    freqs: [{ khz: 518, b1: "P", quiet: "suspended" }],
  },
  {
    name: "Jeddah",
    country: "Saudi Arabia",
    areas: [9],
    lat: 20.6533,
    lon: 39.5432,
    freqs: [
      { khz: 518, b1: "H" },
      { khz: 490, b1: "O" },
    ],
  },
  { name: "Sanya", country: "China", areas: [11], lat: 18.2915, lon: 109.3633, freqs: [{ khz: 518, b1: "M" }] },
  { name: "Fuzhou", country: "China", areas: [11], lat: 25.9993, lon: 119.4417, freqs: [{ khz: 518, b1: "O" }] },
  { name: "Dalian", country: "China", areas: [11], lat: 38.8448, lon: 121.5182, freqs: [{ khz: 518, b1: "R" }] },
  {
    name: "Guangzhou",
    country: "China",
    areas: [11],
    lat: 23.1565,
    lon: 113.5117,
    freqs: [
      { khz: 518, b1: "N" },
      { khz: 4209.5, b1: "G" },
    ],
  },
  {
    name: "Shanghai",
    country: "China",
    areas: [11],
    lat: 31.6245,
    lon: 121.7307,
    freqs: [
      { khz: 518, b1: "Q" },
      { khz: 4209.5, b1: "Q" },
    ],
  },
  {
    name: "Pyongyang",
    country: "North Korea",
    areas: [11],
    lat: 38.993,
    lon: 125.7155,
    freqs: [
      { khz: 518, b1: "D" },
      { khz: 490, b1: "A" },
    ],
  },
  {
    name: "Hamhung",
    country: "North Korea",
    areas: [11],
    lat: 39.8333,
    lon: 127.6837,
    freqs: [
      { khz: 518, b1: "E" },
      { khz: 490, b1: "B" },
    ],
  },
  {
    name: "Hong Kong, China",
    country: "Hong Kong, China",
    areas: [11],
    lat: 22.2095,
    lon: 114.2505,
    freqs: [{ khz: 518, b1: "L" }],
  },
  { name: "Jayapura", country: "Indonesia", areas: [11], lat: -2.5188, lon: 140.7217, freqs: [{ khz: 518, b1: "A" }] },
  { name: "Ambon", country: "Indonesia", areas: [11], lat: -3.6947, lon: 128.198, freqs: [{ khz: 518, b1: "B" }] },
  { name: "Makassar", country: "Indonesia", areas: [11], lat: -5.0815, lon: 119.4972, freqs: [{ khz: 518, b1: "D" }] },
  { name: "Jakarta", country: "Indonesia", areas: [11], lat: -6.1192, lon: 106.863, freqs: [{ khz: 518, b1: "E" }] },
  { name: "Kushiro", country: "Japan", areas: [11], lat: 42.9558, lon: 144.5895, freqs: [{ khz: 518, b1: "K" }] },
  { name: "Otaru", country: "Japan", areas: [11], lat: 43.3255, lon: 140.4472, freqs: [{ khz: 518, b1: "J" }] },
  { name: "Yokohama", country: "Japan", areas: [11], lat: 35.2425, lon: 139.9213, freqs: [{ khz: 518, b1: "I" }] },
  { name: "Moji", country: "Japan", areas: [11], lat: 34.015, lon: 130.935, freqs: [{ khz: 518, b1: "H" }] },
  { name: "Naha", country: "Japan", areas: [11], lat: 26.0912, lon: 127.6687, freqs: [{ khz: 518, b1: "G" }] },
  { name: "Penang", country: "Malaysia", areas: [11], lat: 5.4263, lon: 100.4067, freqs: [{ khz: 518, b1: "U" }] },
  { name: "Miri", country: "Malaysia", areas: [11], lat: 4.4403, lon: 114.0252, freqs: [{ khz: 518, b1: "T" }] },
  { name: "Sandakan", country: "Malaysia", areas: [11], lat: 5.8975, lon: 118.004, freqs: [{ khz: 518, b1: "S" }] },
  {
    name: "Manila",
    country: "Philippines",
    areas: [11],
    lat: 14.5555,
    lon: 121.065,
    freqs: [{ khz: 518, b1: "J", quiet: "suspended" }],
  },
  {
    name: "Davao",
    country: "Philippines",
    areas: [11],
    lat: 7.1217,
    lon: 125.657,
    freqs: [{ khz: 518, b1: "R", quiet: "planned" }],
  },
  {
    name: "Jukbyeon",
    country: "South Korea",
    areas: [11],
    lat: 37.0575,
    lon: 129.4283,
    freqs: [
      { khz: 518, b1: "V" },
      { khz: 490, b1: "J" },
    ],
  },
  {
    name: "Byeonsan",
    country: "South Korea",
    areas: [11],
    lat: 35.597,
    lon: 126.4863,
    freqs: [
      { khz: 518, b1: "W" },
      { khz: 490, b1: "K" },
    ],
  },
  {
    name: "Singapore POCC",
    country: "Singapore",
    areas: [11],
    lat: 1.3442,
    lon: 103.9725,
    freqs: [{ khz: 518, b1: "C" }],
  },
  {
    name: "Phetchaburi",
    country: "Thailand",
    areas: [11],
    lat: 13.024,
    lon: 100.0187,
    freqs: [
      { khz: 518, b1: "F" },
      { khz: 490, b1: "S" },
    ],
  },
  {
    name: "Donsak",
    country: "Thailand",
    areas: [11],
    lat: 9.3153,
    lon: 99.7045,
    freqs: [
      { khz: 518, b1: "W" },
      { khz: 490, b1: "O" },
    ],
  },
  {
    name: "Da Nang Radio",
    country: "Vietnam",
    areas: [11],
    lat: 16.0548,
    lon: 108.157,
    freqs: [
      { khz: 518, b1: "K" },
      { khz: 490, b1: "F" },
    ],
  },
  {
    name: "Ho Chi Minh Radio",
    country: "Vietnam",
    areas: [11],
    lat: 10.395,
    lon: 107.144,
    freqs: [{ khz: 518, b1: "X" }],
  },
  {
    name: "Digby Island",
    country: "Canada",
    areas: [12],
    lat: 54.3008,
    lon: -130.4028,
    freqs: [{ khz: 518, b1: "D" }],
  },
  {
    name: "Amphitrite Point",
    country: "Canada",
    areas: [12],
    lat: 48.9213,
    lon: -125.5397,
    freqs: [{ khz: 518, b1: "H" }],
  },
  {
    name: "Buenaventura",
    country: "Colombia",
    areas: [12],
    lat: 3.903,
    lon: -77.0625,
    freqs: [
      { khz: 518, b1: "O" },
      { khz: 490, b1: "C" },
    ],
  },
  {
    name: "Ayora",
    country: "Ecuador",
    areas: [12],
    lat: -0.7172,
    lon: -90.3272,
    freqs: [
      { khz: 518, b1: "L", quiet: "suspended" },
      { khz: 490, b1: "A", quiet: "suspended" },
    ],
  },
  { name: "San Francisco", country: "USA", areas: [12], lat: 37.9255, lon: -122.7312, freqs: [{ khz: 518, b1: "C" }] },
  {
    name: "Kodiak",
    country: "USA",
    areas: [12],
    lat: 57.7772,
    lon: -152.5287,
    freqs: [
      { khz: 518, b1: "J" },
      { khz: 518, b1: "X" },
    ],
  },
  { name: "Cambria", country: "USA", areas: [12], lat: 35.5187, lon: -121.06, freqs: [{ khz: 518, b1: "Q" }] },
  { name: "Astoria", country: "USA", areas: [12], lat: 46.2067, lon: -123.9563, freqs: [{ khz: 518, b1: "W" }] },
  {
    name: "Petropavlovsk-Kamchatskiy",
    country: "Russia",
    areas: [13],
    lat: 53.25,
    lon: 158.4167,
    freqs: [{ khz: 518, b1: "C" }],
  },
  { name: "Magadan", country: "Russia", areas: [13], lat: 59.6833, lon: 150.15, freqs: [{ khz: 518, b1: "D" }] },
  { name: "Kholmsk", country: "Russia", areas: [13], lat: 47.0333, lon: 142.05, freqs: [{ khz: 518, b1: "B" }] },
  { name: "Vladivostok", country: "Russia", areas: [13], lat: 43.3833, lon: 131.9, freqs: [{ khz: 518, b1: "A" }] },
  { name: "Okhotsk", country: "Russia", areas: [13], lat: 59.3667, lon: 143.2, freqs: [{ khz: 518, b1: "G" }] },
  {
    name: "Isla de Pascua",
    country: "Chile",
    areas: [15],
    lat: -27.1475,
    lon: -109.3768,
    freqs: [
      { khz: 518, b1: "F" },
      { khz: 490, b1: "L" },
    ],
  },
  {
    name: "Antofagasta",
    country: "Chile",
    areas: [15],
    lat: -23.4912,
    lon: -70.4232,
    freqs: [
      { khz: 518, b1: "A" },
      { khz: 490, b1: "G" },
    ],
  },
  {
    name: "Valparaiso",
    country: "Chile",
    areas: [15],
    lat: -32.8062,
    lon: -71.4872,
    freqs: [
      { khz: 518, b1: "B" },
      { khz: 490, b1: "H" },
    ],
  },
  {
    name: "Talcahuano",
    country: "Chile",
    areas: [15],
    lat: -36.6292,
    lon: -73.1168,
    freqs: [
      { khz: 518, b1: "C" },
      { khz: 490, b1: "I" },
    ],
  },
  {
    name: "Puerto Montt",
    country: "Chile",
    areas: [15],
    lat: -41.7843,
    lon: -73.8792,
    freqs: [
      { khz: 518, b1: "D" },
      { khz: 490, b1: "J" },
    ],
  },
  {
    name: "Magallanes",
    country: "Chile",
    areas: [15],
    lat: -52.9283,
    lon: -70.8903,
    freqs: [
      { khz: 518, b1: "E" },
      { khz: 490, b1: "K" },
    ],
  },
  { name: "Callao", country: "Peru", areas: [16], lat: -12.03, lon: -77.13, freqs: [{ khz: 518, b1: "U" }] },
  {
    name: "Mollendo",
    country: "Peru",
    areas: [16],
    lat: -17.005,
    lon: -72.0312,
    freqs: [{ khz: 518, b1: "W", quiet: "suspended" }],
  },
  {
    name: "Paita",
    country: "Peru",
    areas: [16],
    lat: -5.1,
    lon: -81.1167,
    freqs: [{ khz: 518, b1: "S", quiet: "suspended" }],
  },
  {
    name: "Upernavik, Greenland",
    country: "Greenland (Denmark)",
    areas: [18],
    lat: 72.7833,
    lon: -56.15,
    freqs: [{ khz: 518, b1: "I" }],
  },
  { name: "Bodø Radio", country: "Norway", areas: [19], lat: 67.2692, lon: 14.4228, freqs: [{ khz: 518, b1: "B" }] },
  { name: "Vardø Radio", country: "Norway", areas: [19], lat: 70.3712, lon: 31.0972, freqs: [{ khz: 518, b1: "C" }] },
  {
    name: "Svalbard (Isfjord)",
    country: "Norway",
    areas: [19],
    lat: 78.057,
    lon: 13.6098,
    freqs: [{ khz: 518, b1: "A" }],
  },
  { name: "Murmansk", country: "Russia", areas: [20], lat: 68.7667, lon: 32.9667, freqs: [{ khz: 518, b1: "K" }] },
  { name: "Sabetta", country: "Russia", areas: [20], lat: 71.2833, lon: 72.0167, freqs: [{ khz: 518, b1: "M" }] },
  {
    name: "Arkhangelsk (Iles station)",
    country: "Russia",
    areas: [20],
    lat: 64.3565,
    lon: 40.5913,
    freqs: [{ khz: 518, b1: "L" }],
  },
  { name: "Tiksi", country: "Russia", areas: [21], lat: 71.6333, lon: 128.8333, freqs: [{ khz: 518, b1: "Q" }] },
  { name: "Poti", country: "Georgia", areas: [3], lat: 42.1328, lon: 41.661, freqs: [{ khz: 490, b1: "G" }] },
  { name: "Piombino", country: "Italy", areas: [3], lat: 42.9227, lon: 10.5408, freqs: [{ khz: 490, b1: "N" }] },
  {
    name: "Constanta Radio",
    country: "Romania",
    areas: [3],
    lat: 44.1,
    lon: 28.6333,
    freqs: [{ khz: 490, b1: "L", quiet: "suspended" }],
  },
  { name: "Taganrog", country: "Russia", areas: [3], lat: 47.1333, lon: 38.3333, freqs: [{ khz: 490, b1: "O" }] },
  {
    name: "Lattakia Radio",
    country: "Syria",
    areas: [3],
    lat: 35.5355,
    lon: 35.775,
    freqs: [{ khz: 490, b1: "K", quiet: "suspended" }],
  },
  { name: "Moisie", country: "Canada", areas: [4], lat: 50.1958, lon: -66.1122, freqs: [{ khz: 490, b1: "D" }] },
  { name: "Rio Gallegos", country: "Argentina", areas: [6], lat: -51.6167, lon: -69.2, freqs: [{ khz: 490, b1: "B" }] },
  {
    name: "Mar del Plata",
    country: "Argentina",
    areas: [6],
    lat: -38.05,
    lon: -57.5333,
    freqs: [{ khz: 490, b1: "E" }],
  },
  { name: "Yangon Radio", country: "Myanmar", areas: [8], lat: 16.7108, lon: 96.288, freqs: [{ khz: 490, b1: "Q" }] },
  { name: "UMM QASR", country: "Iraq", areas: [9], lat: 30.0315, lon: 47.948, freqs: [{ khz: 490, b1: "W" }] },
  {
    name: "Brgy. Melville, Balabac, Palawan",
    country: "Philippines",
    areas: [11],
    lat: 7.8,
    lon: 116.9833,
    freqs: [{ khz: 490, b1: "I", quiet: "planned" }],
  },
  {
    name: "Vung Tau Radio",
    country: "Vietnam",
    areas: [11],
    lat: 10.395,
    lon: 107.1453,
    freqs: [{ khz: 490, b1: "V" }],
  },
  { name: "Tianjin", country: "China", areas: [11], lat: 39.05, lon: 117.4167, freqs: [{ khz: 4209.5, b1: "S" }] },
  { name: "Guam", country: "USA", areas: [11], lat: 13.477, lon: 144.835, freqs: [{ khz: 4209.5, b1: "V" }] },
  {
    name: "Hai Phong Radio",
    country: "Vietnam",
    areas: [11],
    lat: 20.8503,
    lon: 106.7337,
    freqs: [{ khz: 4209.5, b1: "M" }],
  },
  {
    name: "Nha Trang Radio",
    country: "Vietnam",
    areas: [11],
    lat: 12.2197,
    lon: 109.175,
    freqs: [{ khz: 4209.5, b1: "C" }],
  },
  { name: "Honolulu", country: "USA", areas: [12], lat: 21.435, lon: -158.144, freqs: [{ khz: 4209.5, b1: "O" }] },
];
