/**
 * The listening history kept in this browser (#258): one entry per listen,
 * newest first, under `skywave.history` in localStorage. Nothing here sends
 * anything: no request, no analytics event, no database row. Summaries (#259),
 * export and import (#260) build on this list.
 *
 * A listen is audio playing on one receiver and frequency for HISTORY_MIN_MS,
 * the bar the site-wide count uses (LISTEN_MIN_MS, #261), so a dial sweep or a
 * Pick best hunt is never logged. A station is what the schedule listed there
 * when the listen started, or the station the listener picked on a shared
 * frequency (`held`): a hint, never a claim it was heard.
 */
import { placesOf, type Broadcast, type PlaceNames } from "./eibi";
import { LISTEN_MIN_MS } from "./listen-count";
import { isMode, type Mode } from "./radio-types";
import { heldStationRow } from "./station-pages";

/** How long audio must play on one receiver and frequency to be logged (owner decision: the #261 bar). */
export const HISTORY_MIN_MS = LISTEN_MIN_MS;
/** The most entries kept; past it the oldest drop (owner decision, #258). */
export const HISTORY_MAX = 500;
/** A listen's length is kept up to a day: a tab left playing overnight still reads sensibly. */
export const HISTORY_SECONDS_MAX = 24 * 60 * 60;

export const HISTORY_KEY = "skywave.history";

/** The station a listen names: listed there, or picked by the listener (`held`). */
export type HistoryStation = {
  name: string;
  /** The catalog station's slug, for a signal station's page. */
  slug?: string;
  /** The listener chose it on a shared frequency (Find a station, a station page, a signal station). */
  held?: true;
};

export type HistoryEntry = {
  id: string;
  /** When the listen started, ms since the epoch on the server's clock (serverNow). */
  at: number;
  host: string;
  port: number;
  /** The receiver's name and place as the list gave them then; absent for a typed-in receiver. */
  name?: string;
  location?: string;
  freqKhz: number;
  mode: Mode;
  station: HistoryStation | null;
  /** The broadcaster's country (EiBi's ITU column, #263); null when nothing was listed or the row has none. */
  country: { code: string; name: string } | null;
  /** Where the transmitter is, when it's another country than the broadcaster's ("Cyprus"). Shown, never ranked. */
  siteCountry?: string;
  /** The transmitter site's place name, when the schedule places it. */
  siteName?: string;
  /** How long it played, rounded to 10 s and capped at HISTORY_SECONDS_MAX. */
  seconds: number;
};

/** What the page knows about a listen besides the receiver and tune: the list's receiver, the schedule's station. */
export type ListenDetails = Pick<HistoryEntry, "name" | "location" | "station" | "country" | "siteCountry" | "siteName">;

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** One stored entry rebuilt from the fields it should have, or null when it can't be one. */
function readEntry(raw: unknown): HistoryEntry | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!str(r.id) || !num(r.at) || !str(r.host) || !Number.isInteger(r.port) || !num(r.freqKhz) || !isMode(r.mode)) return null;
  const entry: HistoryEntry = {
    id: r.id,
    at: r.at,
    host: r.host,
    port: r.port as number,
    freqKhz: r.freqKhz,
    mode: r.mode,
    station: null,
    country: null,
    seconds: num(r.seconds) ? Math.min(Math.max(0, r.seconds), HISTORY_SECONDS_MAX) : 0,
  };
  if (str(r.name)) entry.name = r.name;
  if (str(r.location)) entry.location = r.location;
  const s = r.station as Record<string, unknown> | null | undefined;
  if (typeof s === "object" && s !== null && str(s.name)) {
    entry.station = { name: s.name, ...(str(s.slug) && { slug: s.slug }), ...(s.held === true && { held: true as const }) };
  }
  const c = r.country as Record<string, unknown> | null | undefined;
  if (typeof c === "object" && c !== null && str(c.code) && str(c.name)) entry.country = { code: c.code, name: c.name };
  if (str(r.siteCountry)) entry.siteCountry = r.siteCountry;
  if (str(r.siteName)) entry.siteName = r.siteName;
  return entry;
}

/**
 * The history kept in this browser, newest first, each entry rebuilt from the
 * fields it should have (a malformed one is dropped). Null when storage can't
 * be read at all (blocked site data, some private modes), which isn't the same
 * as an empty history.
 */
export function readHistory(): HistoryEntry[] | null {
  let stored: string | null;
  try {
    stored = localStorage.getItem(HISTORY_KEY);
  } catch {
    return null;
  }
  try {
    const raw: unknown = JSON.parse(stored ?? "[]");
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const list: HistoryEntry[] = [];
    for (const r of raw) {
      const e = readEntry(r);
      if (!e || seen.has(e.id)) continue;
      seen.add(e.id);
      list.push(e);
    }
    return list.sort((a, b) => b.at - a.at).slice(0, HISTORY_MAX);
  } catch {
    return [];
  }
}

/** Keeps the history; an empty one removes the key. False when storage is full or blocked. */
export function writeHistory(list: readonly HistoryEntry[]): boolean {
  try {
    if (list.length === 0) localStorage.removeItem(HISTORY_KEY);
    else localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** The list with a new listen first, at most HISTORY_MAX: the oldest drop. */
export function addListen(list: readonly HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  return [entry, ...list.filter((e) => e.id !== entry.id)].slice(0, HISTORY_MAX);
}

/** The list with one listen's length updated; unchanged (the same array) when it isn't there (cleared meanwhile). */
export function setSeconds(list: readonly HistoryEntry[], id: string, seconds: number): readonly HistoryEntry[] {
  const at = list.findIndex((e) => e.id === id);
  if (at < 0 || list[at]!.seconds === seconds) return list;
  const next = list.slice();
  next[at] = { ...list[at]!, seconds };
  return next;
}

/** A length in ms as kept: whole seconds rounded to 10, capped at a day. */
export function roundSeconds(ms: number): number {
  return Math.min(HISTORY_SECONDS_MAX, Math.max(0, Math.round(ms / 10_000) * 10));
}

/** The station the listener holds on the dial: a Find a station or station-page pick by name, a signal station by slug. */
export type HeldStation = { station: string } | { slug: string };

type Row = Pick<Broadcast, "station" | "country" | "siteCountry"> & { slug?: string; source?: string; site?: string };

/**
 * What a listen names from the rows listed on its frequency at its start
 * (scheduledOn's order): the held station's row when it's among them, else the
 * first listed. Its broadcaster's country with code and name, and where the
 * transmitter is when that's another country or a placed site. Nothing listed:
 * no station and no country.
 */
export function historyStation(
  rows: readonly Row[],
  held: HeldStation | null,
  names: PlaceNames | undefined,
  sites: Readonly<Record<string, { name?: string }>> | undefined,
): Pick<HistoryEntry, "station" | "country" | "siteCountry" | "siteName"> {
  const mine = held ? rows.filter((r) => ("station" in held ? heldStationRow(r, held.station) : r.slug === held.slug)) : [];
  const row = mine[0] ?? rows[0];
  if (!row) return { station: null, country: null };
  const { country, from } = placesOf(row, names);
  const siteName = row.site && sites && Object.hasOwn(sites, row.site) ? sites[row.site]!.name : undefined;
  return {
    station: { name: row.station, ...(row.slug && { slug: row.slug }), ...(mine.length > 0 && { held: true as const }) },
    country: country && row.country ? { code: row.country, name: country } : null,
    ...(from && { siteCountry: from }),
    ...(siteName && { siteName }),
  };
}

/**
 * The station part of a history row. Never says heard or on the air (schedules
 * are hints): "Scheduled: Radio Japan (Japan) · from Yamata" or, for one the
 * listener chose on a shared frequency, "You picked: BBC (United Kingdom) ·
 * from Cyprus" (owner, #258 review). Null when nothing was listed.
 */
export function historyStationText(e: Pick<HistoryEntry, "station" | "country" | "siteCountry" | "siteName">): string | null {
  if (!e.station) return null;
  const name = e.country ? `${e.station.name} (${e.country.name})` : e.station.name;
  const from = [e.siteName, e.siteCountry].filter(Boolean).join(", ");
  return `${e.station.held ? "You picked" : "Scheduled"}: ${name}${from ? ` · from ${from}` : ""}`;
}

/** "under a minute", "4 min", "1 h 20 min": how long a listen played. */
export function durationText(seconds: number): string {
  const min = Math.round(seconds / 60);
  if (min < 1) return "under a minute";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
