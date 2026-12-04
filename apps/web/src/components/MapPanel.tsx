"use client";

import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import { receiverKey, type Receiver } from "@/lib/kiwi-list";
import {
  navtexSenders,
  type BeaconLayer,
  type Follow,
  type MapPlaying,
  type NavtexLayer,
  type Place,
} from "@/lib/receiver-map-model";
import { clampKhz } from "@/lib/radio-types";
import { formatHostPort } from "@/lib/receiver";
import {
  captionParts,
  listOrder,
  mergeEndedRows,
  type CaptionPart,
  type HeardVia,
  type ListSite,
  type StationRow,
  type StationSite,
} from "@/lib/station-map-model";
import { khzText } from "@/lib/station-pages";
import { loadLocationPref, type LocationState } from "@/lib/use-listener-location";
import type { SolarClock } from "@/lib/use-solar-clock";
import type { useWorldMapLayers } from "@/lib/use-world-map-layers";
import { MapStationRows } from "./MapStationRows";

/** Stands in while there's no list, so the map's props don't change on every render. */
const NO_RECEIVERS: readonly Receiver[] = [];

/** The map's code failing to load (a new deploy, a dropped connection) mustn't take the radio down with it. */
class MapBoundary extends Component<
  { onError: (reason: string, codeGone: boolean) => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    const load = loadFailure(error);
    // Offline looks the same as a deploy; a reload then only trades the page for the browser's offline page.
    const codeGone = load === "missing" && navigator.onLine !== false;
    this.props.onError(load ? "its code didn't load" : "it stopped working", codeGone);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** A download of the map's code that hasn't finished by now isn't going to. */
export const CODE_TIMEOUT_MS = 30_000;

/** Rejects if `promise` hasn't settled within `ms`, so a stalled download ends in Retry instead of a blank map. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Loading the map timed out")), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * A failed or stalled code download, as opposed to the map breaking once
 * loaded. "missing": the file didn't come, which after a deploy no retry can
 * fix (a dropped connection looks the same); "stalled": our own time limit.
 */
function loadFailure(error: unknown): "missing" | "stalled" | null {
  if (!(error instanceof Error)) return null;
  if (error.name === "ChunkLoadError" || /chunk|dynamically imported module/i.test(error.message)) return "missing";
  return /timed out/i.test(error.message) ? "stalled" : null;
}

/** The list's age turns to a warning past this. */
const OLD_LIST_MS = 30 * 60_000;

/** The shared receiver list query, as the map needs it. */
export type MapList = {
  receivers: readonly Receiver[] | undefined;
  /** How old the server's copy is now, by its own clock plus this browser's time since; undefined with no list. */
  ageMs: number | undefined;
  /** The first load failed and there's no list to draw. */
  failed: boolean;
  retry: () => void;
};

/** The station schedule query, as the map's notice needs it (DD7, D34). */
export type MapSchedule = {
  failed: boolean;
  /** A Retry is in flight: the button waits (D34). */
  retrying: boolean;
  retry: () => void;
};

/** What useWorldMapLayers gives the panel: stations, the dial's sites, location, and the view choices. */
export type WorldMap = ReturnType<typeof useWorldMapLayers>;

type Props = {
  /** The radio has started (or the page has been idle) and the map is in view: the map may load. */
  admitted: boolean;
  /** A tune is starting or connecting: the pre-load line says the map waits for it (D41), and a map whose code arrives now waits too (X2). */
  busy?: boolean;
  list: MapList;
  freqKhz: number;
  sun: SolarClock | null;
  playing: MapPlaying | null;
  last: Place | null;
  onListen: (r: Receiver) => void;
  /** Opens the receiver table: from the map's failure notice, and Browse receivers (DD19). */
  onBrowse: () => void;
  /** The IBP beacons to draw (beacon mode), or null. */
  beacons?: BeaconLayer | null;
  /** The NAVTEX stations to draw (NAVTEX decoder on, #217), or null. */
  navtex?: NavtexLayer | null;
  /** Stations, the listener and the view (the World map, D23). */
  world: WorldMap;
  /** The station schedule's state, for its notice and Retry (D34). */
  schedule: MapSchedule;
  /** The receiver playing, for the caption's "heard via" (D27). */
  heardVia?: HeardVia;
  /** Tune on a station row (D8, D17); says what it started, for the status line. */
  onTune: (row: StationRow, site: StationSite) => MapTuneResult;
  /**
   * What the receiver says it plays: a new value each time it answers (a connecting
   * one starts playing, or every retune is answered); khz null when it stopped. A
   * "Tuning to" becomes "Tuned to" when it names the Tune's frequency.
   */
  heardAt?: { khz: number | null } | null;
};

/** The location note's words for each state (DD9); null keeps the line's height, empty. */
function locationNote(state: LocationState): string | null {
  switch (state.status) {
    case "asking":
      return "Waiting for your browser…";
    case "denied":
      return "Your browser blocked location. The map works without it.";
    case "error":
      return "Couldn't find your location.";
    case "shown":
      // D14: the tiles around the listener come from OpenFreeMap, so the note names it.
      return "Your location stays on this page. skywave doesn't send or save it. Map tiles come from OpenFreeMap.";
    default:
      return null;
  }
}

/**
 * The World map's panel. Always rendered, with its space reserved, so the page
 * doesn't jump when the map arrives; the MapLibre adapter loads only once
 * admitted and then stays mounted. Above the map: the Flat/Globe and location
 * toolbar (DD3), the location note (DD22) and the caption (DD4); under it the
 * legend (DD16) and the on-air list (DD5).
 */
/**
 * What a map Tune started: the receiver already plays it ("tuned"); the dial moved and
 * the receiver hasn't said it plays it yet ("tuning"); a search; nothing.
 */
export type MapTuneResult = "tuned" | "tuning" | "finding" | null;

export function MapPanel({
  admitted,
  busy = false,
  list,
  freqKhz,
  sun,
  playing,
  last,
  onListen,
  onBrowse,
  beacons = null,
  navtex = null,
  world,
  schedule,
  heardVia = null,
  onTune,
  heardAt,
}: Props) {
  const [follow, setFollow] = useState<Follow>("follow");
  // How many stations the map rings as the last NAVTEX message's sender (#217):
  // the legend names the ring only when one is drawn.
  const senders = useMemo(() => (navtex ? navtexSenders(navtex).length : 0), [navtex]);
  const [centerRequest, setCenterRequest] = useState(0);
  // Why the map can't show, and whether its code may be gone (a deploy
  // replaced it), which a reload fixes and Retry may not.
  const [failure, setFailure] = useState<{ reason: string; codeGone: boolean } | null>(null);
  // Retry remounts the adapter, which removes the old map first.
  const [attempt, setAttempt] = useState(0);

  // X2: code that arrives while a tune is starting waits for it, so creating the
  // map (WebGL, tiles) never competes with the radio's connection.
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const gate = useRef<{ wait: Promise<void>; open: () => void } | null>(null);
  // After every commit, not only when busy changes: a busy render React threw away can still
  // have built a gate, and nothing else would open it.
  useEffect(() => {
    if (busy || !gate.current) return;
    gate.current.open();
    gate.current = null;
  });
  // A new lazy component per attempt: React.lazy keeps a failed import's
  // error, so Retry must ask for the code again.
  const ReceiverMap = useMemo(
    () =>
      lazy(async () => {
        const code = await withTimeout(import("./ReceiverMap"), CODE_TIMEOUT_MS);
        // Checked again each time the gate opens: a tune that starts as it opens holds it again.
        while (busyRef.current) {
          if (!gate.current) {
            let open!: () => void;
            const wait = new Promise<void>((resolve) => (open = resolve));
            gate.current = { wait, open };
          }
          await gate.current.wait;
        }
        return code;
      }),
    [attempt],
  );
  const onUserMove = useCallback(() => setFollow("stay"), []);
  // Shown at once with Retry. If the check then says the map's worker is from before an
  // upgrade deploy (the route said 410), this same failure adds Reload page. Retry stays:
  // the browser may still hold the old worker, which the server can't see (owner, Step 11).
  // A late answer after Retry, or after a newer failure, changes nothing.
  const onFail = useCallback((reason: string, workerCheck?: Promise<boolean>) => {
    const shown = { reason, codeGone: false };
    setFailure(shown);
    void workerCheck?.then((gone) => {
      if (gone) setFailure((f) => (f === shown ? { ...shown, codeGone: true } : f));
    });
  }, []);
  const onBoundaryError = useCallback((reason: string, codeGone: boolean) => setFailure({ reason, codeGone }), []);
  const frameRef = useRef<HTMLDivElement>(null);

  const receivers = list.receivers;
  const playingReceiver = playing && receivers?.find((r) => receiverKey(r) === receiverKey(playing));
  const located = playingReceiver?.lat !== undefined && playingReceiver?.lon !== undefined;
  // Center does something only with a map showing and a receiver listening at a known place.
  const canCenter = located && playing?.phase === "listening" && admitted && !failure;
  const freqText = freqKhz.toLocaleString("en-US");

  // The location button and its note (DD9, DD22): the note's line appears on the first press and keeps its height.
  const location = world.location;
  const [locatePressed, setLocatePressed] = useState(false);
  const [locateRequest, setLocateRequest] = useState(0);
  const [locateHandled, setLocateHandled] = useState(0);
  // A location remembered from an earlier visit may come back on its own (D18): keep its note's line from
  // the first paint. Read after the server's render, as the page's folds are, so hydration matches.
  const [locateRemembered, setLocateRemembered] = useState(false);
  useLayoutEffect(() => setLocateRemembered(loadLocationPref()), []);
  const note = locationNote(location.state);

  // Caption (DD4, DD8): names pan the map; "+N more" opens the list. Held while focus is on one of its buttons (D40).
  const [panRequest, setPanRequest] = useState<{ lon: number; lat: number; n: number } | null>(null);
  const pan = (lon: number, lat: number) => setPanRequest((p) => ({ lon, lat, n: (p?.n ?? 0) + 1 }));
  const parts = useMemo(() => captionParts(world.dial, heardVia), [world.dial, heardVia]);
  const captionRef = useRef<HTMLParagraphElement>(null);
  const [heldParts, setHeldParts] = useState<CaptionPart[] | null>(null);
  const shownParts = heldParts ?? parts;
  const holdCaption = () => {
    if (!heldParts) setHeldParts(parts);
  };
  const releaseCaption = (e: FocusEvent) => {
    if (!captionRef.current?.contains(e.relatedTarget as Node | null)) setHeldParts(null);
  };

  // The on-air list (DD5, D20, D30): built only while open; ordered when opened and each minute (D37).
  const [listOpen, setListOpen] = useState(false);
  const listRef = useRef<HTMLDetailsElement>(null);
  const dialRef = useRef(world.dial);
  dialRef.current = world.dial;
  const sites = world.stationSites;
  const ordered = useMemo(() => (listOpen ? listOrder(sites, dialRef.current) : []), [listOpen, sites]);
  // The group or row with focus stays put, an ended row marked, until focus leaves (DD10, D37).
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const shownList = useRef<ListSite[]>([]);
  const listSites = useMemo(() => {
    const merged = mergeEndedRows(shownList.current, ordered, focusKey);
    shownList.current = merged;
    return merged;
  }, [ordered, focusKey]);
  const onListFocus = (e: FocusEvent) => {
    const at = (e.target as HTMLElement).closest<HTMLElement>("[data-row], [data-site]");
    setFocusKey(at?.dataset.row ?? at?.dataset.site ?? null);
  };
  const onListBlur = (e: FocusEvent) => {
    if (!listRef.current?.contains(e.relatedTarget as Node | null)) setFocusKey(null);
  };
  const openList = () => {
    setListOpen(true);
    const summary = listRef.current?.querySelector("summary");
    summary?.focus();
    summary?.scrollIntoView?.({ block: "nearest" });
  };

  // DD11: Tune never scrolls; a polite status line says what Tune started: the dial
  // moved, or a receiver search. Nothing started (no receiver list yet): it stays
  // quiet, and the page's status row says why.
  const [tuned, setTuned] = useState("");
  // The frequency a "Tuning to" or "Tuned to" line is about, and whether it still
  // waits for the receiver to say it plays it. Null for any other line.
  const line = useRef<{ khz: number; what: string; waiting: boolean } | null>(null);
  const tune = useCallback(
    (row: StationRow, site: StationSite) => {
      const result = onTune(row, site);
      const what = `${khzText(row.khz)}, ${row.station}`;
      line.current =
        result === "tuning" || result === "tuned"
          ? { khz: clampKhz(row.khz), what, waiting: result === "tuning" }
          : null;
      setTuned(
        result === "tuned"
          ? `Tuned to ${what}`
          : result === "tuning"
            ? `Tuning to ${what}`
            : result === "finding"
              ? `Finding a receiver for ${what}`
              : "",
      );
    },
    [onTune],
  );
  // The receiver answered: "Tuned to" once it plays the Tune's frequency; anything
  // else (an older tune's answer) keeps waiting. It stopped: nothing is tuned, so the
  // line goes, "Tuned to" as well as "Tuning to".
  useEffect(() => {
    const l = line.current;
    if (!l || !heardAt) return;
    if (heardAt.khz === null) {
      line.current = null;
      setTuned("");
    } else if (l.waiting && heardAt.khz === l.khz) {
      line.current = { ...l, waiting: false };
      setTuned(`Tuned to ${l.what}`);
    }
  }, [heardAt]);
  // The dial left the Tune's frequency (a refused retune puts it back, or the listener
  // moved it): the line no longer says where the radio is, so it goes.
  useEffect(() => {
    const l = line.current;
    if (l && freqKhz !== l.khz) {
      line.current = null;
      setTuned("");
    }
  }, [freqKhz]);

  // Kept across the page's S-meter renders: an open list of a few hundred sites
  // rebuilds only when its sites, the dial or Tune change.
  const listRows = useMemo(
    () =>
      listOpen &&
      listSites.map((s) => (
        <MapStationRows key={s.key} site={s} rows={s.rows} khz={freqKhz} onTune={(row) => tune(row, s)} />
      )),
    [listOpen, listSites, freqKhz, tune],
  );

  const dial = world.dial;
  const siteCount = sites.length;
  const anyApprox = sites.some((s) => s.confidence === "approx");
  const anyCountry = sites.some((s) => s.confidence === "country");
  const lit = dial.siteKeys.size;
  const noLocated = admitted && !!receivers && !receivers.some((r) => r.lat !== undefined);
  const waitingLine = busy ? "The map opens once the radio is playing." : "The map opens in a few seconds.";

  return (
    <div className="map-panel">
      <div className="map-tools">
        <fieldset className="modes map-view">
          <legend className="visually-hidden">Map view</legend>
          {(["flat", "globe"] as const).map((p) => (
            <label key={p} className="mode">
              <input
                type="radio"
                name="map-view"
                value={p}
                checked={world.projection === p}
                onChange={() => world.setProjection(p)}
              />
              <span>{p === "flat" ? "Flat" : "Globe"}</span>
            </label>
          ))}
        </fieldset>
        <div className="map-tools-end">
          <button
            type="button"
            className="map-locate"
            aria-pressed={location.on}
            onClick={() => {
              setLocatePressed(true);
              if (!location.on) setLocateRequest((n) => n + 1);
              location.toggle();
            }}
          >
            {location.on ? "Hide my location" : "Show my location"}
          </button>
          {playing && (
            <button
              type="button"
              className="map-center"
              aria-label="Center on receiver"
              disabled={!canCenter}
              onClick={() => {
                setFollow("follow");
                setCenterRequest((n) => n + 1);
              }}
            >
              Center
            </button>
          )}
        </div>
      </div>

      {(locatePressed || locateRemembered || location.state.status === "shown") && (
        <p className="map-location-note" role="status">
          {note}
        </p>
      )}

      <p className="map-caption" ref={captionRef} onFocus={holdCaption} onBlur={releaseCaption}>
        {shownParts.map((p, i) =>
          p.kind === "text" ? (
            <span key={i}>{p.text}</span>
          ) : p.kind === "more" ? (
            <button key={i} type="button" className="link-button inline" onClick={openList}>
              {p.text}
            </button>
          ) : (
            <button key={i} type="button" className="link-button inline" onClick={() => pan(p.lon, p.lat)}>
              {p.text}
            </button>
          ),
        )}
      </p>

      {/* Focus lands here after the card closes; the section around it is the "World map" region. */}
      <div className="map-frame" ref={frameRef} tabIndex={-1} data-map-region>
        {admitted && !failure ? (
          <MapBoundary key={attempt} onError={onBoundaryError}>
            <Suspense fallback={<p className="map-shell">{busy ? waitingLine : "Loading the map…"}</p>}>
              <ReceiverMap
                receivers={receivers ?? NO_RECEIVERS}
                freqKhz={freqKhz}
                sun={sun}
                playing={playing}
                last={last}
                follow={follow}
                centerRequest={centerRequest}
                onUserMove={onUserMove}
                onListen={onListen}
                onFail={onFail}
                beacons={beacons}
                navtex={navtex}
                stationLayer={world.stationLayer}
                stationSites={world.stationSites}
                dialKeys={world.dial.siteKeys}
                stationsShown={world.stationsShown}
                you={world.you}
                projection={world.projection}
                locateRequest={locateRequest}
                locateHandled={locateHandled}
                onLocateHandled={setLocateHandled}
                panRequest={panRequest}
                onTune={tune}
              />
            </Suspense>
          </MapBoundary>
        ) : (
          !failure && <p className="map-shell">{waitingLine}</p>
        )}

        {failure ? (
          <div className="map-overlay">
            <p>Map unavailable: {failure.reason}.</p>
            <p>
              <button
                type="button"
                className="link-button inline"
                onClick={() => {
                  setFailure(null);
                  setAttempt((n) => n + 1);
                  // The button goes away; keep focus on the map.
                  frameRef.current?.focus();
                }}
              >
                Retry map
              </button>{" "}
              ·{" "}
              <button type="button" className="link-button inline" onClick={onBrowse}>
                Browse receivers
              </button>
            </p>
            {/* The costly way out, on its own line so it isn't hit by mistake. */}
            {failure.codeGone && (
              <p className="map-overlay-costly">
                The map may have changed since this page loaded.{" "}
                <button type="button" className="link-button inline" onClick={() => window.location.reload()}>
                  Reload page (stops the radio)
                </button>
              </p>
            )}
          </div>
        ) : (
          admitted && (
            // Notices sit at the top and leave the map live underneath (D19, DD7).
            <div className="map-notices">
              {list.failed && (
                <p className="map-notice">
                  Receiver list unavailable.{" "}
                  <button type="button" className="link-button inline" onClick={list.retry}>
                    Retry receiver list
                  </button>
                </p>
              )}
              {noLocated && <p className="map-notice">No receivers with a location to show.</p>}
              {schedule.failed && (
                <p className="map-notice">
                  Station schedule unavailable.{" "}
                  <button
                    type="button"
                    className="link-button inline"
                    disabled={schedule.retrying}
                    onClick={schedule.retry}
                  >
                    Retry
                  </button>
                </p>
              )}
            </div>
          )
        )}

        {playing && receivers && !located && (
          <p className="map-chip">
            Playing {playingReceiver?.name ?? formatHostPort(playing.host, playing.port)} · no location
          </p>
        )}
      </div>

      <div className="map-legend">
        <span>
          Shaded: night now ·{" "}
          <span className="key-night" aria-hidden="true">
            ●
          </span>{" "}
          night ·{" "}
          <span className="key-full" aria-hidden="true">
            ○
          </span>{" "}
          full · faint: can&apos;t tune {freqText} ·{" "}
          <span className="key-listening" aria-hidden="true">
            ●
          </span>{" "}
          listening ·{" "}
          <span className="key-last" aria-hidden="true">
            ○
          </span>{" "}
          last
          {world.stationsShown && siteCount > 0 && (
            <>
              {" · "}
              <span className="key-station" aria-hidden="true">
                ◆
              </span>{" "}
              station on air
              {anyApprox && (
                <>
                  {" ("}
                  <span className="key-station" aria-hidden="true">
                    ◇
                  </span>{" "}
                  approximate{anyCountry && ", faint = country only"})
                </>
              )}
              {!anyApprox && anyCountry && " (faint = country only)"}
            </>
          )}
          {lit > 0 && (
            <>
              {" · "}
              <span className="key-station" aria-hidden="true">
                ◆○
              </span>{" "}
              scheduled on {freqText}
            </>
          )}
          {world.you && (
            <>
              {" · "}
              <span className="key-you" aria-hidden="true">
                ◎
              </span>{" "}
              you
            </>
          )}
          {beacons && (
            <>
              {" · "}
              <span className="key-beacon" aria-hidden="true">
                ●
              </span>{" "}
              beacon on air ·{" "}
              <span className="key-beacon" aria-hidden="true">
                ○
              </span>{" "}
              beacon
            </>
          )}
          {navtex && (
            <>
              {" · "}
              {navtex.khz !== null && (
                <>
                  <span className="key-navtex" aria-hidden="true">
                    ●
                  </span>{" "}
                  NAVTEX on {navtex.khz.toLocaleString("en-US")} kHz, by letter ·{" "}
                </>
              )}
              <span className="key-navtex" aria-hidden="true">
                ○
              </span>{" "}
              {navtex.khz !== null ? "other NAVTEX" : "NAVTEX station"}
              {senders === 1 && " · red ring: likely sender of the last message"}
              {senders > 1 && " · red rings: possible senders of the last message"}
            </>
          )}
          <label className="map-stations-toggle">
            <input
              type="checkbox"
              checked={world.stationsShown}
              onChange={(e) => world.setStationsShown(e.target.checked)}
            />{" "}
            Stations
          </label>
        </span>
        <span className="map-legend-times">
          {sun && `Greyline ${utcTime(sun.at)} UTC`}
          {sun && list.ageMs !== undefined && " · "}
          {list.ageMs !== undefined && (
            <span data-old={list.ageMs > OLD_LIST_MS || undefined}>List {listAge(list.ageMs)}</span>
          )}
        </span>
      </div>
      <p className="map-note">
        Shaded areas are in darkness now. Night often carries distant shortwave; Pick best ranks by signal and load, or
        by the path from a station&apos;s transmitter when it knows where that is.
      </p>

      <div className="map-onair">
        <details
          ref={listRef}
          open={listOpen}
          onToggle={(e) => setListOpen(e.currentTarget.open)}
          onFocus={onListFocus}
          onBlur={onListBlur}
        >
          <summary>
            {`Scheduled now, by transmitter site (${!dial.loaded ? "loading" : `${siteCount} ${siteCount === 1 ? "site" : "sites"}`})`}
          </summary>
          {listRows}
        </details>
        <button type="button" className="link-button inline map-browse" onClick={onBrowse}>
          Browse receivers
        </button>
      </div>

      <p className="visually-hidden" role="status">
        {tuned}
      </p>
    </div>
  );
}

function utcTime(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16);
}

function listAge(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return "just fetched";
  if (minutes < 60) return `${minutes} min old`;
  return `${Math.round(minutes / 60)} h old`;
}
