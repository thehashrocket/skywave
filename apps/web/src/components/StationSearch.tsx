"use client";

import { TabPanel, useTabTail } from "@/components/ListenTabs";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  languageChoices,
  languageCodes,
  languageNames,
  type LanguageChoice,
  MATCH_KHZ,
  NON_VOICE,
  pickedNames,
  type PlaceNames,
  placesOf,
  UNCONFIRMED,
  withCountry,
} from "@/lib/eibi";
import {
  areaCodes,
  areaLabel,
  BROAD_REGIONS,
  type BroadRegion,
  broadRegionAt,
  displayName,
  isBroadRegion,
  regionName,
} from "@/lib/eibi-targets";
import { browserTimeZone, firstVisitFilters } from "@/lib/first-picks";
import { bandLabel, type Mode } from "@/lib/radio-types";
import { type SignalKind, signalKind } from "@/lib/signal-kind";
import { stationPageHref } from "@/lib/station-pages";
import {
  type AreaFilter,
  clickMode,
  type Filters,
  filtering,
  findBroadcasts,
  type FoundBroadcast,
  inBroadcastBand,
  NO_FILTERS,
  type SearchResult,
  type SearchRow,
  startsParts,
  startsSentence,
} from "@/lib/station-search";
import type { ScanSignal } from "@/lib/use-radio";
import { KIND_WORDS, KindIcon, KindKey } from "./KindIcon";
import { LanguagePicker } from "./LanguagePicker";
import { PHONE_ROWS } from "./SignalList";

/** The schedule as the page gets it (stations.schedule); an older server sends no country names. */
export type SearchSchedule = { broadcasts: readonly SearchRow[]; season: string; targetNames: Record<string, string> } & PlaceNames;

type Props = {
  /** Undefined until it loads. */
  schedule?: SearchSchedule;
  /** The schedule couldn't be loaded (and none is held). */
  loadFailed: boolean;
  onRetry: () => void;
  /** The page's clock, the one the station names use (D6); null until it's set. */
  clock: number | null;
  freqKhz: number;
  /** This receiver's finished band scan, for "Strong here"; null when there's none for the receiver playing. */
  strong: readonly ScanSignal[] | null;
  /** No receiver playing or connecting. */
  idle: boolean;
  /** Whether the receiver playing reaches a frequency; undefined when that's unknown. */
  reaches?: (freqKhz: number) => boolean;
  /** Tune a clicked row; `station` names it, so a shared frequency's offer judges the one picked. */
  onTune: (freqKhz: number, mode: Mode, station: string) => void;
  /**
   * Pick best for the clicked row's frequency and mode: pick source "search"
   * for a row found by name, "browse" for one from the on-now list (eng D9).
   * `station` names the row, as for onTune.
   */
  onPickBest: (freqKhz: number, mode: Mode, source: "search" | "browse", station: string) => void;
  /** Where the receiver playing is, when the list gives its position: the area filter suggests its region (eng D2). */
  receiverPlace?: { lat: number; lon: number };
  /**
   * The broad region the listener set the area filter to, undefined for none, one
   * code or a first visit's guess (#293), which only narrows this list:
   * with no receiver playing, the page names a shared frequency's stations aimed
   * there first (#115). Called again whenever it changes.
   */
  onAreaRegion?: (region: BroadRegion | undefined) => void;
};

/** Rows per page (D5). */
export const PAGE_ROWS = 20;
/** How long typing must pause before the count is read out (design 13A). */
export const ANNOUNCE_DELAY_MS = 500;

// Three decimals: an RTTY dial sits 2.125 kHz below Priyom's listed frequency (#148).
const khz = (f: number) => f.toLocaleString("en-US", { maximumFractionDigits: 3 });
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const language = (codes: string) => languageNames(codes) || codes;
/** Whether every code on a row is one of the picked language's codes, none of them non-voice. */
const onlyIn = (lang: string, codes: readonly string[]) => {
  const own = languageCodes(lang);
  return own.length > 0 && own.every((c) => codes.includes(c) && !NON_VOICE.has(c));
};
/**
 * A row's name, its broadcaster's country when the page has its name (#263),
 * and language: "BBC (United Kingdom) · English". With one language picked
 * (`picked`, its codes), a row in just that language shows the station alone,
 * since the filter already says it (#180); other languages, rows with another
 * code too, and non-voice kinds ("Time signal") keep theirs.
 */
const title = (f: FoundBroadcast, names: PlaceNames, picked?: readonly string[]) => {
  const station = withCountry(f.station, placesOf(f, names).country);
  const text = f.lang && !(picked && onlyIn(f.lang, picked)) ? `${station} · ${language(f.lang)}` : station;
  return f.unconfirmed ? `${text} (${UNCONFIRMED})` : text;
};

/** Where filters are kept between visits (#109, #110). */
export const FILTERS_KEY = "skywave.stationFilters";

/**
 * The saved filters, or none if what's stored isn't the shape this page
 * writes. The area is kept as the select's value ("region:na"); one this page
 * can't read is Any, keeping the rest.
 */
function loadFilters(): Filters | null {
  try {
    const raw = localStorage.getItem(FILTERS_KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (!v || typeof v !== "object") return null;
    const { area, languages, nonVoice } = v as Record<string, unknown>;
    if (typeof area !== "string" || !Array.isArray(languages) || !languages.every((c) => typeof c === "string"))
      return null;
    if (typeof nonVoice !== "boolean") return null;
    return { area: areaOf(area), language: { codes: languages, nonVoice } };
  } catch {
    return null; // storage unavailable or unreadable
  }
}

function saveFilters(f: Filters) {
  try {
    const saved = { area: areaValue(f.area), languages: f.language.codes, nonVoice: f.language.nonVoice };
    localStorage.setItem(FILTERS_KEY, JSON.stringify(saved));
  } catch {
    /* ignore */
  }
}

/** "English", "English or Spanish", "English, French or Spanish", "5 languages". */
function orList(names: string[]): string {
  if (names.length > 3) return `${names.length} languages`;
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : (names[0] ?? "");
}

/**
 * The active filters in words, for the status line (eng D6): "in English to
 * Africa", "" for none. With a language picked, included non-voice rows are
 * named too, since they match no language (#116).
 */
function describeFilters(f: Filters, choices: readonly LanguageChoice[], areaName: string | undefined): string {
  const langs = pickedNames(choices, f.language.codes);
  return [
    langs.length ? `in ${orList(langs)}${f.language.nonVoice ? " (plus non-voice)" : ""}` : "",
    areaName ? `to ${areaName}` : "",
    f.language.nonVoice ? "" : "with non-voice hidden",
  ]
    .filter(Boolean)
    .join(" ");
}

/** What the filters leave out of the on-now list (Charles's report, 2026-12-13). */
const hiddenText = (n: number) =>
  `${n.toLocaleString("en-US")} more on now ${n === 1 ? "is" : "are"} hidden by your filters, and a station aimed elsewhere can still be heard.`;

/**
 * The status line: what's happening, the totals, or why nothing matched
 * (design 2A, 3A, 4A, 5A; filters #109/#110 design 2A, eng D6).
 */
function statusText(
  ready: boolean,
  loadFailed: boolean,
  query: string,
  result: SearchResult | null,
  described: string,
): string {
  if (!ready) return loadFailed ? "Couldn't load the station schedule." : "Loading the schedule…";
  if (!result) return "";
  const { found, names, unfiltered } = result;
  const what = described ? ` ${described}` : "";
  if (query.trim() === "") {
    if (found.length > 0) {
      const list = `${plural(found.length, "broadcast", "broadcasts")} on now${what}, 49 to 19 m first. Type a name to find one station.`;
      // Browsing, `unfiltered` is everything on now: say what the filters leave out, since an
      // "aimed at" filter is about the broadcaster's target, not what reaches this receiver.
      const hidden = unfiltered - found.length;
      return described && hidden > 0 ? `${list} ${hiddenText(hidden)}` : list;
    }
    return described ? `Nothing${what} is on now.` : "Nothing in the schedule is on now.";
  }
  if (found.length > 0) {
    const onNow = found.filter((f) => f.onNow).length;
    const count = (n: number) => n.toLocaleString("en-US");
    return `${plural(found.length, "broadcast", "broadcasts")}${what}: ${count(onNow)} on now, ${count(found.length - onNow)} later in the next 24 hours.`;
  }
  if (unfiltered > 0) {
    const has = plural(unfiltered, "broadcast", "broadcasts");
    return names.length === 1
      ? `${names[0]} has ${has} in the next 24 hours, none${what}.`
      : `The ${names.length} matching stations have ${has} in the next 24 hours, none${what}.`;
  }
  if (names.length === 0) return `No station named “${query.trim()}” in this season's schedule. Try part of the name.`;
  if (names.length === 1) return `${names[0]} isn't scheduled in the next 24 hours.`;
  return `None of the ${names.length} matching stations are scheduled in the next 24 hours.`;
}

/** A band label in words for a screen reader: "SW 31 m" is "31 meter band". */
const BAND_WORDS: Readonly<Record<string, string>> = { LW: "long wave", MW: "medium wave", SW: "shortwave" };
const spokenBand = (label: string) => BAND_WORDS[label] ?? `${label.replace(/^SW (\d+) m$/, "$1")} meter band`;

/**
 * What a row's button says to a screen reader (design 14A, 15B): "12,095 kHz,
 * BBC, English, on now, to South Asia, strong here, broadcaster, 25 meter band".
 * The kind and band come last: they repeat from row to row, so a listener
 * moving down the list can skip them.
 */
function spokenLabel(
  f: FoundBroadcast,
  mode: Mode,
  when: { time: string; until: string } | null,
  to: string,
  strongHere: boolean,
  places: { country?: string; from?: string },
  kind: SignalKind | undefined,
  band: string,
) {
  return [
    f.listedKhz !== undefined
      ? `${khz(f.listedKhz)} kHz RTTY, dial ${khz(f.khz)} ${mode.toUpperCase()}`
      : `${khz(f.khz)} kHz${mode === "am" ? "" : ` ${mode.toUpperCase()}`}`,
    withCountry(f.station, places.country),
    f.lang && language(f.lang),
    when ? `starts ${when.time}, ${when.until}` : "on now",
    places.from && `from ${places.from}`,
    to && `to ${to}`,
    strongHere && "strong here",
    kind && KIND_WORDS[kind],
    spokenBand(band),
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * A note under the count, after a click (design 6B, 7A): "idle" and "range"
 * show while still true; "later" is worded from the clock each minute.
 */
type Note = { kind: "idle" | "range"; khz: number; mode: Mode; browse: boolean; station: string } | { kind: "later"; row: FoundBroadcast };

const NO_NAMES: Readonly<Record<string, string>> = {};

/** The area select's value for a filter: "", "region:na", "code:WEu". */
const areaValue = (a: AreaFilter) => (a === null ? "" : "region" in a ? `region:${a.region}` : `code:${a.code}`);
function areaOf(value: string): AreaFilter {
  const region = value.startsWith("region:") ? value.slice(7) : "";
  if (isBroadRegion(region)) return { region };
  if (value.startsWith("code:") && value.length > 5) return { code: value.slice(5) };
  return null;
}

/**
 * Find a station by name (a listener's request): every broadcast of a
 * matching station on the air now or starting in the next 24 hours, one row
 * per frequency, time and language; a row tunes the dial there. With no name
 * typed, everything on the air now (#109/#110 eng D1), 49 m to 19 m first
 * (#293), then the other shortwave broadcast bands (design 5A). Both lists
 * narrow by where broadcasts are aimed and their language, remembered between
 * visits. Until a filter is changed, the on-now list opens on a guess: voice
 * broadcasts aimed at the browser time zone's region (#293).
 */
export function StationSearch({
  schedule,
  loadFailed,
  onRetry,
  clock,
  freqKhz,
  strong,
  idle,
  reaches,
  onTune,
  onPickBest,
  receiverPlace,
  onAreaRegion,
}: Props) {
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE_ROWS);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  // The text to read out, and a count that flips a trailing no-break space so the
  // same words are read again when they're announced again (retyping a query).
  const [announced, setAnnounced] = useState({ text: "", n: 0 });
  const announce = (text: string) => setAnnounced((a) => ({ text, n: a.n + 1 }));
  const listRef = useRef<HTMLDivElement>(null);
  const focusRow = useRef<number | null>(null);
  const announceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const ready = schedule !== undefined && clock !== null;
  const typed = query.trim() !== "";

  // What the listener set, and a first visit's guess until they set something (#293).
  // The guess is only for browsing: a typed name looks everywhere, or "WWV" (a time
  // signal) and a station aimed at another region would read as not found.
  const [chosen, setChosen] = useState<Filters>(NO_FILTERS);
  const [guess, setGuess] = useState<Filters | null>(null);
  const filters = guess && !typed ? guess : chosen;
  const result = useMemo(
    () => (ready ? findBroadcasts(schedule.broadcasts, query, clock, schedule.season, filters) : null),
    [ready, schedule, query, clock, filters],
  );
  const found = result?.found ?? [];
  const visible = found.slice(0, shown);
  const remaining = found.length - visible.length;

  const broadcasts = schedule?.broadcasts;
  const choices = useMemo(() => languageChoices(broadcasts ?? [], filters.language.codes), [broadcasts, filters.language.codes]);
  const { area } = filters;
  const savedCode = area && "code" in area ? area.code : undefined;
  // An older server sends no targetNames; its codes show as themselves.
  const targetNames = schedule?.targetNames ?? NO_NAMES;
  const placeNames = useMemo<PlaceNames>(() => ({ countryNames: schedule?.countryNames }), [schedule?.countryNames]);
  const codes = useMemo(() => areaCodes(broadcasts ?? [], targetNames, savedCode), [broadcasts, targetNames, savedCode]);
  const areaName = !area ? undefined : "region" in area ? regionName(area.region) : codes.find((c) => c.code === area.code)?.name;
  const described = describeFilters(filters, choices, areaName);
  const pickedChoices = choices.filter((c) => c.codes.some((code) => filters.language.codes.includes(code)));
  // The one language picked, whose rows needn't repeat it (#180).
  const onlyLanguage = pickedChoices.length === 1 ? pickedChoices[0]!.codes : undefined;
  const status = statusText(ready, loadFailed, query, result, described);
  // For its tab while another is shown (#242): what the list holds, its filters included.
  // Browsing (nothing typed), every row found is on now.
  let tabTail: string | null = null;
  if (ready && typed) tabTail = `“${query.trim()}”`;
  else if (ready) tabTail = `${found.length.toLocaleString("en-US")} on now${described ? ` ${described}` : ""}`;
  useTabTail("find", tabTail);
  // The receiver's region, offered while the listener hasn't set an area, unless the guess is already it.
  const receiverRegion =
    receiverPlace && chosen.area === null ? broadRegionAt(receiverPlace.lat, receiverPlace.lon) : undefined;
  const suggested = area && "region" in area && area.region === receiverRegion ? undefined : receiverRegion;
  const areaRegion = chosen.area && "region" in chosen.area ? chosen.area.region : undefined;
  useEffect(() => {
    onAreaRegion?.(areaRegion);
  }, [areaRegion, onAreaRegion]);

  // The count is read out once typing pauses; loading, a failure and paging
  // at once, and any of those cancels a count still waiting (design 13A). A
  // minute going by changes the count silently.
  const statusRef = useRef(status);
  statusRef.current = status;
  const announceNow = (text: string) => {
    clearTimeout(announceTimer.current);
    announce(text);
  };
  const phase = ready ? "ready" : loadFailed ? "failed" : "loading";
  useEffect(() => {
    if (phase !== "loading") announceNow(statusRef.current);
  }, [phase]);
  useEffect(() => () => clearTimeout(announceTimer.current), []);
  // Saved filters, or the guess when there are none, load after the first render,
  // so the server's HTML and the page's first render agree (as page.tsx loads the
  // receiver). The guess is never saved: only a change is (refilter). The count is
  // read out again for them: a schedule already held was just announced
  // unfiltered, and this runs after that effect so its announcement can't
  // cancel this one.
  useEffect(() => {
    const saved = loadFilters();
    if (saved) setChosen(saved);
    else setGuess(firstVisitFilters(browserTimeZone()));
    // Before the schedule is in, the loading effect reads the filtered count out once it lands.
    if (ready) restart();
  }, []);

  // After "Show more", focus moves to the first row it revealed.
  useEffect(() => {
    if (focusRow.current === null) return;
    listRef.current?.querySelectorAll<HTMLButtonElement>(".preset-tune")[focusRow.current]?.focus();
    focusRow.current = null;
  }, [shown, phoneOpen]);

  // A new list starts at its first page, with the count read out once changes pause (design 13A).
  const restart = () => {
    setShown(PAGE_ROWS);
    setPhoneOpen(false);
    setNote(null);
    clearTimeout(announceTimer.current);
    announceTimer.current = setTimeout(() => announce(statusRef.current), ANNOUNCE_DELAY_MS);
  };

  const edit = (text: string) => {
    setQuery(text);
    restart();
  };
  const refilter = (next: Filters) => {
    setGuess(null);
    setChosen(next);
    saveFilters(next);
    restart();
  };

  const tune = (f: FoundBroadcast) => {
    const mode = f.mode ?? clickMode(f.khz, f.lang, f.station);
    onTune(f.khz, mode, f.station);
    const browse = !typed;
    if (idle) setNote({ kind: "idle", khz: f.khz, mode, browse, station: f.station });
    else if (reaches && !reaches(f.khz)) setNote({ kind: "range", khz: f.khz, mode, browse, station: f.station });
    else if (!f.onNow && f.startsAt !== undefined) setNote({ kind: "later", row: f });
    else setNote(null);
  };

  const noteText =
    note?.kind === "idle" && idle
      ? "Nothing is playing."
      : note?.kind === "range" && !idle && reaches && !reaches(note.khz)
        ? `This receiver doesn't reach ${khz(note.khz)} kHz.`
        : note?.kind === "later" && note.row.startsAt !== undefined && clock !== null
          ? note.row.startsAt > clock
            ? `${title(note.row, placeNames)} ${startsSentence(note.row.startsAt, clock)}.`
            : `${title(note.row, placeNames)} should be on now.`
          : "";
  const offerPick = note !== null && note.kind !== "later" && noteText !== "";

  const isStrong = (f: FoundBroadcast) =>
    f.onNow && (strong?.some((s) => Math.abs(s.freqKhz - f.khz) <= MATCH_KHZ) ?? false);

  const row = (f: FoundBroadcast, i: number): ReactNode => {
    const mode = f.mode ?? clickMode(f.khz, f.lang, f.station);
    const targets = f.targets
      .map((t) => (Object.hasOwn(targetNames, t) ? displayName(targetNames[t]!) : undefined))
      .filter((n): n is string => !!n);
    const to = [...new Set(targets)].join(", ");
    const places = placesOf(f, placeNames);
    // Where it's sent from when that's another country than the broadcaster's (#263), then where to.
    const route = [places.from && `from ${places.from}`, to && `to ${to}`].filter(Boolean).join(" ");
    const strongHere = isStrong(f);
    const when = f.onNow ? null : startsParts(f.startsAt!, clock!);
    const current = Math.abs(f.khz - freqKhz) < 0.005;
    const kind = signalKind(f, broadcasts ?? []);
    const band = bandLabel(f.listedKhz ?? f.khz);
    const spoken = spokenLabel(f, mode, when, to, strongHere, places, kind, band);
    const rowId = [f.khz, f.station, f.lang, f.startsAt ?? "now"].join("|");
    return (
      <li key={rowId} data-current={current || undefined} data-beyond={i >= PHONE_ROWS || undefined}>
        <button
          type="button"
          className="preset-tune"
          aria-current={current || undefined}
          aria-label={spoken}
          onClick={() => tune(f)}
        >
          {/* A Priyom RTTY slot leads with Priyom's listed frequency, then its dial (owner, #148). */}
          <span className="station-freq">
            <span className="preset-freq">{khz(f.listedKhz ?? f.khz)}</span>
            <span className="station-band">{band}</span>
          </span>
          <span className="station-when">
            <span>
              {/* Browse rows are all on now, as the status line says, so they don't repeat it (#116). */}
              {when ? when.time : typed ? "on now" : ""}
              {mode !== "am" && (
                <span className="preset-mode">
                  {when || typed ? " " : ""}
                  {f.listedKhz !== undefined ? `RTTY · dial ${khz(f.khz)} ${mode.toUpperCase()}` : mode.toUpperCase()}
                </span>
              )}
            </span>
            {when && <span className="station-when-until">{when.until}</span>}
          </span>
          <span className="signal-what">
            <span className="signal-station">
              <span className="signal-station-name">{title(f, placeNames, onlyLanguage)}</span>
            </span>
            {/* The icon leads the second line, alone when there's no route, so the name keeps
                the whole first one (search's columns are narrow on a desktop). */}
            {(kind || route || strongHere) && (
              <span className="station-second">
                {(kind || route) && (
                  <span className="station-route">
                    {kind && <KindIcon kind={kind} />}
                    {route && <span className="station-to">{route}</span>}
                  </span>
                )}
                {strongHere && (
                  <span className="station-strong" title="This receiver's scan heard a strong signal on this frequency.">
                    Strong here
                  </span>
                )}
              </span>
            )}
          </span>
        </button>
        {/* Beside the row, not in it: a link can't sit inside a button. A new tab, so the
            listening goes on, and no referrer, since this page's URL can name a receiver (#129). */}
        <a
          className="station-page-link"
          href={stationPageHref(f.station)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${f.station}: station page (opens in a new tab)`}
        >
          Page
        </a>
      </li>
    );
  };
  // With no name typed, the rows outside the broadcast bands follow under their own heading (design 9A).
  const split = typed ? -1 : visible.findIndex((f) => !inBroadcastBand(f.khz));
  const inBands = split < 0 ? visible : visible.slice(0, split);
  const outside = split < 0 ? [] : visible.slice(split);

  return (
    <div
      className="presets station-search"
      data-phone-open={phoneOpen || undefined}
      data-browse={(ready && !typed) || undefined}
    >
      <TabPanel id="find">
        <div className="station-filters">
          <div className="field station-search-field">
            <label htmlFor="station-search-input">Station name</label>
            <input
              id="station-search-input"
              type="search"
              value={query}
              disabled={!ready}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => edit(e.target.value)}
              onKeyDown={(e) => {
                // Browsers that don't clear a search field on Escape.
                if (e.key === "Escape" && query) edit("");
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="station-area-select">Aimed at</label>
            <select
              id="station-area-select"
              value={areaValue(filters.area)}
              disabled={!ready}
              onChange={(e) => refilter({ ...filters, area: areaOf(e.target.value) })}
            >
              <option value="">Any area</option>
              <optgroup label="Regions">
                {BROAD_REGIONS.map((r) => (
                  <option key={r.id} value={`region:${r.id}`}>
                    {r.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Areas and countries">
                {codes.map((c) => (
                  <option key={c.code} value={`code:${c.code}`}>
                    {c.stale ? `${areaLabel(c)} (none in this schedule)` : areaLabel(c)}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          <LanguagePicker
            choices={choices}
            picked={filters.language.codes}
            disabled={!ready}
            onChange={(codes) => refilter({ ...filters, language: { ...filters.language, codes } })}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={filters.language.nonVoice}
              disabled={!ready}
              onChange={(e) => refilter({ ...filters, language: { ...filters.language, nonVoice: e.target.checked } })}
            />
            Include non-voice (time signals, Morse, data)
          </label>
        </div>
        {/* Held, so the suggestion arriving with a receiver doesn't push the list down (design 7A). */}
        <p className="station-search-note station-suggest">
          {ready && suggested && (
            <>
              <button
                type="button"
                className="link-button inline"
                onClick={() => refilter({ ...filters, area: { region: suggested } })}
              >
                Aimed at {regionName(suggested)}
              </button>{" "}
              (where this receiver is)?
            </>
          )}
        </p>
        <p className="presets-note station-search-status">{status}</p>
        {!ready && loadFailed && (
          <button type="button" className="link-button station-search-retry" onClick={onRetry}>
            Try again
          </button>
        )}
        {/* Whenever a filter is on, not only once it hides everything: a remembered filter
            otherwise quietly shrinks the on-now list on every visit. */}
        {ready && filtering(filters) && (
          <button
            type="button"
            className="link-button station-search-clear"
            onClick={() => {
              refilter(NO_FILTERS);
              document.getElementById("station-search-input")?.focus();
            }}
          >
            Clear filters
          </button>
        )}
        {/* Read out after a pause in typing; the line above updates at once but isn't live. */}
        <div role="status" className="visually-hidden">
          {announced.text}
          {announced.n % 2 ? "\u00a0" : ""}
        </div>
        <div className="station-search-note">
          <span role="status">{noteText}</span>
          {offerPick && (
            <button
              type="button"
              className="link-button inline"
              onClick={() => onPickBest(note.khz, note.mode, note.browse ? "browse" : "search", note.station)}
            >
              Pick best for {khz(note.khz)} kHz
            </button>
          )}
        </div>

        {visible.length > 0 && <KindKey />}
        <div ref={listRef}>
          {inBands.length > 0 && <ul className="presets-list station-results">{inBands.map((f, i) => row(f, i))}</ul>}
          {outside.length > 0 && (
            <>
              <h3 className="station-outside" data-beyond={split >= PHONE_ROWS || undefined}>
                Outside the broadcast bands
              </h3>
              <ul className="presets-list station-results">{outside.map((f, i) => row(f, split + i))}</ul>
            </>
          )}
        </div>
        {visible.length > PHONE_ROWS && !phoneOpen && (
          // Phones only (the 520px block): the rest of this page of rows.
          <button
            type="button"
            className="link-button station-phone-more"
            onClick={() => {
              focusRow.current = PHONE_ROWS;
              setPhoneOpen(true);
            }}
          >
            Show {visible.length - PHONE_ROWS} more
          </button>
        )}
        {remaining > 0 && (
          <button
            type="button"
            className="link-button station-more"
            onClick={() => {
              focusRow.current = visible.length;
              setShown(shown + PAGE_ROWS);
              setPhoneOpen(true);
              announceNow(`Showing ${Math.min(shown + PAGE_ROWS, found.length)} of ${found.length}.`);
            }}
          >
            {remaining > PAGE_ROWS ? `Show ${PAGE_ROWS} more of ${remaining}` : `Show the last ${remaining}`}
          </button>
        )}
      </TabPanel>
    </div>
  );
}
