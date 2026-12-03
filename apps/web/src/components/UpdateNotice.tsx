"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type FocusEvent, type KeyboardEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { NO_RELEASE, dismissUpdate, forceUpdateBar, getReleaseState, subscribeRelease } from "@/lib/release-watch";
import { REMEASURE_PATH, clockedFetch } from "@/lib/server-clock";

/** How often a visible tab asks for the server's build, besides on load and on coming back into view. */
export const CHECK_EVERY_MS = 10 * 60_000;
/** A Reload still on the page this long after the press (offline, a stalled load) can be pressed again. */
export const RELOAD_GIVE_BACK_MS = 10_000;
const CHECK_TIMEOUT_MS = 5_000;
/** Lets the empty status line settle before the message lands, so screen readers say it. */
const ANNOUNCE_AFTER_MS = 100;

export const FEATURES_TEXT = "skywave has new features. Reload to get them.";
export const UPDATED_TEXT = "skywave has been updated. Reload to get the latest version.";

/** The reload itself, apart so tests can watch it (jsdom has no navigation). */
export const page = { reload: () => window.location.reload() };

/** One HEAD for the server's build; clockedFetch hands the reply to release-watch. */
function check() {
  const abort = new AbortController();
  const giveUp = setTimeout(() => abort.abort(), CHECK_TIMEOUT_MS);
  clockedFetch(REMEASURE_PATH, { method: "HEAD", cache: "no-store", signal: abort.signal })
    .catch(() => {})
    .finally(() => clearTimeout(giveUp));
}

/**
 * Tells a listener who has skywave open that a newer one is deployed (#225),
 * and offers Reload. It never reloads by itself, and it waits while the
 * player is busy, since a reload ends the audio; after Stop it comes back
 * until Later. It never takes focus: a status line says the message once per
 * build, Escape inside it does Later, and Later returns focus to where it was.
 * It asks for the server's build on load, when the tab comes back into view
 * and every 10 minutes while visible, so pages without tRPC calls learn too.
 */
export function UpdateNotice() {
  const { notice, held } = useSyncExternalStore(subscribeRelease, getReleaseState, () => NO_RELEASE);
  const pathname = usePathname();
  const [reloading, setReloading] = useState(false);
  const [said, setSaid] = useState("");
  const announced = useRef<string | null>(null);
  const cameFrom = useRef<HTMLElement | null>(null);
  const bar = useRef<HTMLElement>(null);

  useEffect(() => {
    forceUpdateBar(window.location.search);
    check();
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    const every = setInterval(onVisible, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(every);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const showing = notice !== null && !held;
  const message = notice?.features ? FEATURES_TEXT : UPDATED_TEXT;

  // Said once per build: a return after Stop stays quiet; a newer build speaks again.
  useEffect(() => {
    if (!showing || announced.current === notice.build) return;
    const build = notice.build;
    setSaid("");
    const timer = setTimeout(() => {
      announced.current = build;
      setSaid(message);
    }, ANNOUNCE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [showing, notice?.build, message]);

  useEffect(() => {
    if (!reloading) return;
    const timer = setTimeout(() => setReloading(false), RELOAD_GIVE_BACK_MS);
    return () => clearTimeout(timer);
  }, [reloading]);

  const reload = () => {
    if (reloading) return;
    setReloading(true);
    page.reload();
  };

  const later = () => {
    const hadFocus = !!bar.current?.contains(document.activeElement);
    const back = cameFrom.current;
    dismissUpdate();
    if (!hadFocus) return;
    if (back?.isConnected) {
      back.focus({ preventScroll: true });
      return;
    }
    const main = document.querySelector("main");
    if (!main) return;
    // A tabindex added only to land focus here comes off when focus leaves, so a
    // later click on the page's empty space doesn't focus <main> itself.
    if (!main.hasAttribute("tabindex")) {
      main.setAttribute("tabindex", "-1");
      main.addEventListener("blur", () => main.removeAttribute("tabindex"), { once: true });
    }
    main.focus({ preventScroll: true });
  };

  const onFocus = (e: FocusEvent<HTMLElement>) => {
    const from = e.relatedTarget;
    if (!bar.current?.contains(from as Node | null)) cameFrom.current = from instanceof HTMLElement ? from : null;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    later();
  };

  // On the player, leaving the page would stop what's playing: a new tab there.
  const onPlayer = pathname === "/";
  return (
    <>
      <p className="visually-hidden" role="status">
        {said}
      </p>
      {showing && (
        <section
          ref={bar}
          className="update-notice"
          aria-labelledby="update-notice-text"
          onFocus={onFocus}
          onKeyDown={onKeyDown}
        >
          <p id="update-notice-text">{message}</p>
          <span className="update-notice-actions">
            <button type="button" className="pick-best" aria-disabled={reloading || undefined} onClick={reload}>
              {reloading ? "Reloading…" : "Reload"}
            </button>
            {notice?.features && pathname !== "/whats-new" && (
              <Link
                href="/whats-new"
                className="link-button inline"
                target={onPlayer ? "_blank" : undefined}
                rel={onPlayer ? "noopener noreferrer" : undefined}
              >
                What&rsquo;s new
              </Link>
            )}
            <button type="button" className="link-button inline" onClick={later}>
              Later
            </button>
          </span>
        </section>
      )}
    </>
  );
}
