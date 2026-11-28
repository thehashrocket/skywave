"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";
import { withoutPresetsLink } from "@/lib/preset-transfer";

/** Each page address Vercel Web Analytics reports, without a presets link's preset list (#97). */
export const stripPresetsLink = (event: BeforeSendEvent): BeforeSendEvent => ({ ...event, url: withoutPresetsLink(event.url) });

/**
 * Vercel Web Analytics, as a client component so it can take a beforeSend: a
 * share link (#presets=…) carries a listener's preset list in the fragment, and
 * that never goes to analytics. Presets also clears it before analytics load.
 */
export function SiteAnalytics() {
  return <Analytics beforeSend={stripPresetsLink} />;
}
