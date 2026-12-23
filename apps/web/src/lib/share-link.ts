import { inTuneRange, isMode, type Mode } from "@/lib/radio-types";
import { formatHostPort, parseReceiver } from "@/lib/receiver";
import { isTabId, type ListenTabId } from "@/lib/listen-tabs";
import { findStation } from "@/lib/signal-stations";

/**
 * Links that open skywave tuned somewhere: `?f=9580&m=am`, plus
 * `&rx=host:port` (and `&tls=1` for an https-only receiver) to name the
 * receiver. Without rx, Listen picks the best receiver for the frequency.
 * `&sig=<slug>` names a signal station (#100): the page shows it in the
 * Signal stations panel, and Listen ranks receivers by its path.
 * `&pick=1` (with `f`) offers Pick best for the frequency, whatever receiver
 * is pinned: a station page's Listen (#129). `&st=<slug>` (only with it) names
 * that page's broadcaster, so on a frequency several share, Pick best judges
 * that one, as a Find a station pick does. `&tab=<id>` opens that tab of the
 * panel under the waterfall (#242, lib/listen-tabs) for that visit only.
 * A link never starts audio: browsers only allow that after a click.
 */
export type SharedTuning = {
  freqKhz?: number;
  mode?: Mode;
  receiver?: { host: string; port: number; secure: boolean };
  /** A signal station's slug, only when it's in the catalog. */
  signal?: string;
  /** Offer Pick best for the linked frequency (#129); only with a frequency. */
  pick?: true;
  /** The broadcaster page's slug that offered it (`/stations/<slug>`); only with pick. */
  station?: string;
  /** The panel tab to open for this visit (#242). */
  tab?: ListenTabId;
};

// Longer than any DNS name: refused rather than shown or dialed.
const HOST_MAX = 253;
// A station page's slug, as station-pages' couldBeStationSlug reads one (not imported:
// station-pages imports this file): lowercase words joined by hyphens, at most 80 plus a
// hash tag stationSlug adds for a name with letters ASCII can't spell.
const STATION_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STATION_SLUG_MAX = 88;

/** What a link's query string asks for, or null if it asks for nothing usable. */
export function parseShareLink(search: string): SharedTuning | null {
  const q = new URLSearchParams(search);
  const out: SharedTuning = {};
  const f = q.get("f");
  if (f !== null && /^\d+(\.\d+)?$/.test(f.trim())) {
    // To the dial's 10 Hz steps.
    const khz = Math.round(Number(f) * 100) / 100;
    if (inTuneRange(khz)) out.freqKhz = khz;
  }
  const m = q.get("m")?.trim().toLowerCase();
  if (isMode(m)) out.mode = m;
  const rx = q.get("rx");
  if (rx) {
    const parsed = parseReceiver(rx);
    // A hand-written rx=https://host says it as plainly as tls=1: without this it was dialed ws:// on 443.
    const secure = q.get("tls") === "1" || parsed.secure === true;
    const port = Number(parsed.port ?? "8073");
    if (
      parsed.host &&
      parsed.host.length <= HOST_MAX &&
      /^[a-z0-9.:-]+$/i.test(parsed.host) &&
      // A colon belongs only in an IPv6 address: "host:70000" is a bad port, not a host.
      (!parsed.host.includes(":") || parsed.host.split(":").length > 2) &&
      Number.isInteger(port) &&
      port >= 1 &&
      port <= 65_535
    ) {
      out.receiver = { host: parsed.host.toLowerCase(), port, secure };
    }
  }
  const sig = q.get("sig")?.trim().toLowerCase();
  if (sig && findStation(sig)) out.signal = sig;
  if (q.get("pick") === "1" && out.freqKhz !== undefined) {
    out.pick = true;
    const st = q.get("st")?.trim().toLowerCase();
    if (st && st.length <= STATION_SLUG_MAX && STATION_SLUG.test(st)) out.station = st;
  }
  const tab = q.get("tab")?.trim().toLowerCase();
  if (isTabId(tab)) out.tab = tab;
  return out.freqKhz === undefined && out.mode === undefined && !out.receiver && !out.signal && !out.tab ? null : out;
}

/** A link to `base` (origin and path) that opens tuned like this. */
export function buildShareLink(
  base: string,
  t: {
    freqKhz: number;
    mode: Mode;
    receiver?: { host: string; port: number; secure: boolean } | null;
    signal?: string | null;
    pick?: boolean;
    /** Written only with pick. */
    station?: string | null;
    /** No caller sets it yet (Copy link shares tuning, not a tab): for links made to open a tab (#242). */
    tab?: ListenTabId | null;
  },
): string {
  const q = new URLSearchParams();
  q.set("f", String(Math.round(t.freqKhz * 100) / 100));
  q.set("m", t.mode);
  if (t.receiver?.host) {
    q.set("rx", formatHostPort(t.receiver.host, t.receiver.port));
    if (t.receiver.secure) q.set("tls", "1");
  }
  if (t.signal) q.set("sig", t.signal);
  if (t.pick) {
    q.set("pick", "1");
    if (t.station) q.set("st", t.station);
  }
  if (t.tab) q.set("tab", t.tab);
  return `${base}?${q.toString()}`;
}
