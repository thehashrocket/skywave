import { LATEST_LISTENER_RELEASE } from "./whats-new";

/**
 * Tells an open tab when a newer skywave has been deployed (#225).
 *
 * Every tRPC reply carries the server's build (a hash of the web app's source,
 * next.config.ts webBuildId, so radio- or docs-only merges keep it) and
 * its newest what's-new release, beside x-server-ms (api/trpc route).
 * clockedFetch hands each reply's headers here, and UpdateNotice asks with its
 * own HEAD on pages that make no tRPC calls. A build that differs from this
 * tab's makes a notice: "new features" when the server's newest what's-new
 * entry is newer than this tab's, "updated" otherwise (a rollback included).
 * Local dev has no build id, so no header and never a notice.
 *
 * Assumes Vercel Skew Protection is off: with it on, an old tab's requests are
 * pinned to its own deployment and would never see the new build. The first
 * listener release after this one is checked by hand on the live site
 * (TODOS.md).
 */

export const BUILD_HEADER = "x-skywave-build";
export const RELEASE_HEADER = "x-skywave-release";

const VERSION = /^\d+\.\d+\.\d+\.\d+$/;
const BUILD = /^[\w.-]{1,64}$/;

/** This deployment's web build id, inlined at build time (next.config.ts webBuildId); null in local dev. */
export function thisBuild(): string | null {
  return process.env.NEXT_PUBLIC_SKYWAVE_BUILD || null;
}

/**
 * Orders two four-part versions ("0.64.22.0"): negative when `a` is older,
 * positive when newer, 0 when equal; null when either isn't a version.
 * Each part compares as a number, so 0.64.10.0 is above 0.64.9.0.
 */
export function compareVersions(a: string | null | undefined, b: string | null | undefined): number | null {
  if (!a || !b || !VERSION.test(a) || !VERSION.test(b)) return null;
  const [x, y] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return Math.sign(x[i]! - y[i]!);
  return 0;
}

/** The headers the server stamps on every tRPC reply; none without a build id. */
export function releaseHeaders(): Record<string, string> {
  const build = thisBuild();
  return build ? { [BUILD_HEADER]: build, [RELEASE_HEADER]: LATEST_LISTENER_RELEASE } : {};
}

/** A newer build is out: `features` when it brings a newer what's-new entry. */
export type Notice = { build: string; features: boolean };
/** What the bar reads: the notice, if any, and whether the player is busy (the bar waits). */
export type ReleaseState = { notice: Notice | null; held: boolean };

/** The server render's state, and the state before any reply: no notice. */
export const NO_RELEASE: ReleaseState = { notice: null, held: false };

let serverBuild: string | null = null;
let serverRelease: string | null = null;
let dismissed: string | null = null;
let held = false;
let state: ReleaseState = NO_RELEASE;
const listeners = new Set<() => void>();

function publish() {
  const notice =
    serverBuild && serverBuild !== dismissed
      ? { build: serverBuild, features: (compareVersions(serverRelease, LATEST_LISTENER_RELEASE) ?? 0) > 0 }
      : null;
  const same =
    state.held === held &&
    state.notice?.build === notice?.build &&
    state.notice?.features === notice?.features;
  if (same) return;
  state = { notice, held };
  for (const listener of listeners) listener();
}

/**
 * Reads a reply's build and release. A build other than this tab's makes (or
 * replaces) the notice; this tab's own build clears it (a rollback back to
 * it); a missing or malformed build changes nothing.
 */
export function noteServerRelease(headers: { get(name: string): string | null }, own: string | null = thisBuild()) {
  const build = headers.get(BUILD_HEADER);
  if (!own || !build || !BUILD.test(build)) return;
  if (build === own) {
    serverBuild = null;
  } else {
    serverBuild = build;
    const release = headers.get(RELEASE_HEADER);
    serverRelease = release && VERSION.test(release) ? release : null;
  }
  publish();
}

/** Later: hides the notice for this build; a newer one shows it again. */
export function dismissUpdate() {
  dismissed = serverBuild;
  publish();
}

/**
 * Whether the player is busy (connecting, tuning, listening, sound paused):
 * the bar waits until it isn't. Hiding for this is not a dismissal.
 */
export function setAudioHold(busy: boolean) {
  held = busy;
  publish();
}

/**
 * Dev only: `?update-bar=features` or `?update-bar=updated` shows the bar
 * without a second deploy, to check its layout beside the cookie bar.
 * Ignored in production builds.
 */
export function forceUpdateBar(search: string, env: string | undefined = process.env.NODE_ENV): boolean {
  if (env === "production") return false;
  const kind = new URLSearchParams(search).get("update-bar");
  if (kind !== "features" && kind !== "updated") return false;
  serverBuild = "dev-forced";
  serverRelease = kind === "features" ? "999.0.0.0" : LATEST_LISTENER_RELEASE;
  publish();
  return true;
}

export function subscribeRelease(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getReleaseState(): ReleaseState {
  return state;
}

export const SEEN_KEY = "skywave.whatsNewSeen";
const seenListeners = new Set<() => void>();
/** A version markSeen read storage for but couldn't write (storage full): this tab still counts it as seen (D11). */
let unsaved: string | null = null;

/**
 * The newest what's-new entry this browser has seen on /whats-new: a version,
 * "" when it has seen none, or null when storage can't be read (then no "New"
 * marker or labels ever show, rather than one that can never clear).
 */
export function readSeen(): string | null {
  try {
    return unsaved ?? window.localStorage.getItem(SEEN_KEY) ?? "";
  } catch {
    return null;
  }
}

/**
 * Records `version` as seen, and tells this tab's subscribers (other tabs hear the storage event).
 * When storage reads but won't take the write, the version is kept for this tab so the marker
 * still clears; it shows again after a reload, since nothing was stored.
 */
export function markSeen(version: string = LATEST_LISTENER_RELEASE) {
  let stored: string | null;
  try {
    stored = window.localStorage.getItem(SEEN_KEY);
  } catch {
    return;
  }
  if ((unsaved ?? stored) === version) return;
  try {
    window.localStorage.setItem(SEEN_KEY, version);
    unsaved = null;
  } catch {
    unsaved = version;
  }
  for (const listener of seenListeners) listener();
}

/** Calls `listener` once per write: this tab's via markSeen, another tab's via the storage event. */
export function subscribeSeen(listener: () => void): () => void {
  const otherTab = (e: StorageEvent) => {
    if (e.key === SEEN_KEY || e.key === null) listener();
  };
  seenListeners.add(listener);
  window.addEventListener("storage", otherTab);
  return () => {
    seenListeners.delete(listener);
    window.removeEventListener("storage", otherTab);
  };
}

/** Whether `latest` is newer than what was seen: always on a first visit, never when storage fails. */
export function hasNewSince(seen: string | null, latest: string = LATEST_LISTENER_RELEASE): boolean {
  if (seen === null) return false;
  if (seen === "") return true;
  return (compareVersions(latest, seen) ?? 1) > 0;
}

/** For tests: forget every notice, dismissal and hold. */
export function resetReleaseWatch() {
  serverBuild = null;
  serverRelease = null;
  dismissed = null;
  held = false;
  state = NO_RELEASE;
  unsaved = null;
}
