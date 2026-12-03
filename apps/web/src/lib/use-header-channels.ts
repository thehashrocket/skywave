"use client";

import { useState } from "react";
import { assignHeaderChannels, type HeaderChannels } from "./navtex";

const NONE: HeaderChannels = { text: "", raws: [], khz: [] };

/**
 * The NAVTEX frequency each message header in the decoded text came in on
 * (#217 review), in order: what `khz` was when the header first showed. The
 * decode panel names each message's station from it, and the map rings the
 * last one's, so a dial moved by hand doesn't rename messages already in.
 */
export function useHeaderChannels(text: string, khz: number | null): readonly (number | null)[] {
  const [seen, setSeen] = useState<HeaderChannels>(NONE);
  if (seen.text === text) return seen.khz;
  // Derived from the text as it arrives (React's "storing information from
  // previous renders"): React re-renders at once with the new value.
  const next = assignHeaderChannels(seen, text, khz);
  setSeen(next);
  return next.khz;
}
