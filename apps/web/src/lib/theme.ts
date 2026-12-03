/**
 * The listener's color mode (#227): Auto follows the device's light/dark
 * setting, Light and Dark override it. Kept per browser in localStorage. No
 * "use client": the root layout reads THEME_SCRIPT from here, and a server
 * component gets only a reference, not the text, from a client module.
 *
 * Auto is the stylesheet's own default (a `prefers-color-scheme` media query),
 * so it is stored as no key and no `data-theme` attribute at all. Light and
 * Dark set `<html data-theme="light|dark">`, which globals.css reads.
 */

export const THEME_STORAGE_KEY = "skywave.theme";

/** Sent in this tab when the choice changes, so the control's label follows. */
export const THEME_CHANGE_EVENT = "skywave:theme";

export const THEMES = ["auto", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
type Scheme = "light" | "dark";

/** A stored value as a choice: "light" or "dark", anything else (nothing, garbage) Auto. */
export function parseTheme(stored: string | null): Theme {
  return stored === "light" || stored === "dark" ? stored : "auto";
}

/**
 * A choice this page made that storage refused to save (full, or blocked).
 * Storage then holds an older choice, so the resync below must not read it
 * back over this one: the choice stands until a save or another tab's works.
 */
let unsaved = false;

/** Sets `<html data-theme>` for a choice; Auto removes it and leaves the media query in charge. */
function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  if (theme === "auto") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}

/**
 * Saves and applies a choice, then tells this tab's listeners (other tabs hear
 * the storage event). Where storage throws, the choice still applies for this page.
 */
export function chooseTheme(theme: Theme): void {
  try {
    if (theme === "auto") localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, theme);
    unsaved = false;
  } catch {
    unsaved = true; // applied for this page only; storage still holds the old choice
  }
  applyTheme(theme);
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

/** What the device asks for, which Auto shows. Dark where matchMedia is missing, as the stylesheet does. */
export function deviceScheme(): Scheme {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
}

/**
 * The page's current choice: the `data-theme` attribute, which the head script
 * and chooseTheme keep in step with storage. Read from the attribute, not
 * storage, so a choice that storage refused still shows as chosen.
 */
export function currentTheme(root: HTMLElement = document.documentElement): Theme {
  return parseTheme(root.getAttribute("data-theme"));
}

/**
 * Calls `onChange` when the choice or the device's setting changes: a choice in
 * this tab, a choice in another tab (applied here first, D6), or the OS
 * flipping light/dark. Returns the unsubscribe, for useSyncExternalStore.
 *
 * It also re-reads storage on subscribe and when the page comes back from the
 * back/forward cache, for a storage event this page never got: another tab
 * chose while this one was cached or not yet subscribed, or the head script
 * was blocked. Where storage throws, the attribute stands.
 */
export function subscribeTheme(onChange: () => void): () => void {
  const otherTab = (e: StorageEvent) => {
    if (e.key !== THEME_STORAGE_KEY && e.key !== null) return; // null: storage cleared
    unsaved = false; // another tab's choice was saved, so storage is current again
    applyTheme(parseTheme(e.newValue));
    onChange();
  };
  const resync = () => {
    if (unsaved) return;
    let stored: string | null;
    try {
      stored = localStorage.getItem(THEME_STORAGE_KEY);
    } catch {
      return;
    }
    const theme = parseTheme(stored);
    if (theme === currentTheme()) return;
    applyTheme(theme);
    onChange();
  };
  const restored = (e: PageTransitionEvent) => {
    if (e.persisted) resync();
  };
  const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: light)") : null;
  window.addEventListener(THEME_CHANGE_EVENT, onChange);
  window.addEventListener("storage", otherTab);
  window.addEventListener("pageshow", restored);
  // Safari before 14 has only the older addListener on a media query list.
  if (media?.addEventListener) media.addEventListener("change", onChange);
  else media?.addListener?.(onChange);
  resync();
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", otherTab);
    window.removeEventListener("pageshow", restored);
    if (media?.removeEventListener) media.removeEventListener("change", onChange);
    else media?.removeListener?.(onChange);
  };
}

/**
 * Inline in the root layout's <head>, before the stylesheet paints: applies a
 * saved Light or Dark so the page never flashes the other mode. Built from the
 * constants above so the key and values can't drift from them.
 */
export const THEME_SCRIPT =
  `try{var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});` +
  `if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}`;
