import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site-url";
import { SIGNAL_STATIONS } from "@/lib/signal-stations";
import { groupStations } from "@/lib/station-pages";
import { getSchedule } from "@/server/routers/stations";

// The broadcaster pages come from the server's schedule, so it's built on request (#129).
export const dynamic = "force-dynamic";

/**
 * The pages search engines should find (#103): the main page, the owners
 * page, what's new (#225), the signal stations index and each station's page, the NAVTEX stations
 * (#217), then the
 * broadcasters index, its change log (#127) and each broadcaster's page this season (#129; catalog
 * stations are already listed at /signals), all on the site's own address
 * (siteUrl), never one that redirects.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl();
  const at = (path: string) => new URL(path, base).toString();
  const groups = [...groupStations((await getSchedule()).broadcasts).values()].filter((g) => !g.catalog);
  return [
    { url: at("/"), changeFrequency: "weekly", priority: 1 },
    { url: at("/owners"), changeFrequency: "monthly", priority: 0.3 },
    { url: at("/whats-new"), changeFrequency: "weekly", priority: 0.4 },
    { url: at("/signals"), changeFrequency: "weekly", priority: 0.8 },
    ...SIGNAL_STATIONS.map((s) => ({
      url: at(`/signals/${s.slug}`),
      changeFrequency: "weekly" as const,
      priority: s.schedule.kind === "defunct" ? 0.4 : 0.7,
    })),
    { url: at("/signals/navtex"), changeFrequency: "monthly", priority: 0.6 },
    { url: at("/stations"), changeFrequency: "weekly", priority: 0.6 },
    { url: at("/stations/changes"), changeFrequency: "daily", priority: 0.4 },
    ...groups.map((g) => ({ url: at(`/stations/${g.slug}`), changeFrequency: "weekly" as const, priority: 0.5 })),
  ];
}
