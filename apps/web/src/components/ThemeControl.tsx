"use client";

import { useRef, useSyncExternalStore } from "react";
import { THEMES, type Theme, chooseTheme, currentTheme, deviceScheme, subscribeTheme } from "@/lib/theme";

const NAMES: Record<Theme, string> = { auto: "Auto", light: "Light", dark: "Dark" };

/** The choice, and under Auto the mode the device picked: "light", "dark", "auto:light" or "auto:dark". */
function snapshot(): string {
  const theme = currentTheme();
  return theme === "auto" ? `auto:${deviceScheme()}` : theme;
}

/**
 * The footer's Auto / Light / Dark switch (#227, design D8), styled like the
 * mode buttons. Under Auto it says which mode the device chose, so a listener
 * who finds the page light can see why. The server renders Auto, since only the
 * browser knows the choice; the head script has already applied it by then.
 */
export function ThemeControl() {
  const [theme, scheme] = useSyncExternalStore(subscribeTheme, snapshot, () => "auto").split(":") as [Theme, string?];
  const anchorRef = useRef<HTMLSpanElement>(null);
  return (
    <>
      <fieldset className="modes theme-control">
        <legend className="visually-hidden">Theme</legend>
        {THEMES.map((t) => (
          <label key={t} className="mode">
            <input
              type="radio"
              name="theme"
              value={t}
              checked={theme === t}
              onChange={() => chooseTheme(t)}
              // A focused radio keeps ← → (tuning-keys), so a mouse pick moves focus to the
              // anchor after the switch, as the mode radios do (D1): the arrows tune and Tab
              // goes on from here, which a blur to the page body may not. Keyboard picks
              // (detail 0) stay on the radio.
              onClick={(e) => {
                if (e.detail > 0) anchorRef.current?.focus();
              }}
            />
            <span>{t === "auto" && scheme ? `Auto (${scheme})` : NAMES[t]}</span>
          </label>
        ))}
      </fieldset>
      {/* Focusable by script only: where a mouse pick on the switch leaves focus. */}
      <span className="mode-anchor" ref={anchorRef} tabIndex={-1} />
    </>
  );
}
