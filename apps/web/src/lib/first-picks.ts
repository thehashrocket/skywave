import { isNonVoice, languageCodes } from "./eibi";
import type { BroadRegion } from "./eibi-targets";
import type { Mode } from "./radio-types";
import { groupName } from "./station-pages";
import {
  clickMode,
  type Filters,
  type FoundBroadcast,
  findBroadcasts,
  inBroadcastBand,
  inMainBands,
  type SearchRow,
} from "./station-search";

/**
 * "Scheduled now" picks under Listen (analytics review 2026-12-18): a few
 * voice broadcasts the schedule lists right now, so a first-time visitor who
 * doesn't know what WWV is has something they'd recognize to press. A
 * schedule is a hint, never a log: the copy says "scheduled", and a pick runs
 * Pick best like any other Listen.
 */

/** One pick: what to tune, and the station's name as the schedule gives it. */
export type FirstPick = { khz: number; mode: Mode; station: string; lang: string };

/** America/ zones in the US and Canada; every other America/ zone is Latin America. */
const NORTH_AMERICA = new Set([
  "New_York", "Chicago", "Denver", "Los_Angeles", "Phoenix", "Anchorage", "Juneau", "Sitka", "Nome",
  "Adak", "Metlakatla", "Yakutat", "Boise", "Detroit", "Menominee", "Toronto", "Montreal", "Vancouver",
  "Edmonton", "Winnipeg", "Halifax", "St_Johns", "Regina", "Moncton", "Glace_Bay", "Goose_Bay",
  "Whitehorse", "Dawson", "Dawson_Creek", "Fort_Nelson", "Creston", "Iqaluit", "Rankin_Inlet",
  "Resolute", "Cambridge_Bay", "Inuvik", "Yellowknife", "Swift_Current", "Atikokan", "Blanc-Sablon",
  "Nipigon", "Thunder_Bay", "Rainy_River", "Pangnirtung",
]);
const MIDDLE_EAST = new Set([
  "Riyadh", "Dubai", "Tehran", "Baghdad", "Jerusalem", "Tel_Aviv", "Amman", "Beirut", "Damascus",
  "Kuwait", "Qatar", "Bahrain", "Muscat", "Aden", "Gaza", "Hebron", "Nicosia", "Famagusta",
]);

/**
 * The broad region a browser's time zone sits in ("Europe/Berlin" is Europe),
 * or undefined when the zone doesn't say (UTC, Etc/..., an unknown name).
 * Only a guess at where the listener is, used to pick stations aimed there.
 */
export function regionForTimeZone(tz: string | undefined): BroadRegion | undefined {
  if (!tz) return undefined;
  const [area, ...rest] = tz.split("/");
  const place = rest.join("/");
  switch (area) {
    case "Europe":
      return "eu";
    case "Africa":
      return "af";
    case "Australia":
      return "oc";
    case "US":
    case "Canada":
      return "na";
    case "America":
      return NORTH_AMERICA.has(place) || /^(Indiana|Kentucky|North_Dakota)\//.test(place) ? "na" : "la";
    case "Asia":
      return MIDDLE_EAST.has(place) ? "me" : "as";
    case "Atlantic":
      return place === "Reykjavik" || place === "Faroe" || place === "Canary" || place === "Madeira" || place === "Azores"
        ? "eu"
        : undefined;
    case "Pacific":
      return place === "Honolulu" ? "na" : "oc";
    default:
      return undefined;
  }
}

/** The browser's time zone name, or undefined where it won't say. Browser only: the server's is its own. */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/**
 * What Find a station's on-now list opens with when no filters are saved
 * (#293): non-voice hidden, aimed at the time zone's broad region, or at any
 * area when the zone says nothing. Any language, on purpose: guessing it would
 * hide stations a shortwave listener may want (owner, 2026-12-31).
 */
export function firstVisitFilters(tz: string | undefined): Filters {
  const region = regionForTimeZone(tz);
  return { area: region ? { region } : null, language: { codes: [], nonVoice: false } };
}

/** EiBi's code for a browser language ("en-US" is "E"), for the languages most listeners read. */
const EIBI_LANGUAGE: Readonly<Record<string, string>> = {
  en: "E", es: "S", fr: "F", de: "D", pt: "P", it: "I", ru: "R", zh: "M", ja: "J", ko: "K",
  ar: "A", nl: "NL", tr: "TU", hi: "HI", id: "IN", th: "T",
};

export function eibiLanguageFor(locale: string | undefined): string | undefined {
  if (!locale) return undefined;
  return EIBI_LANGUAGE[locale.toLowerCase().split("-")[0]!];
}

/**
 * Up to `n` voice broadcasts scheduled now in the shortwave broadcast bands,
 * one per station: aimed at `region` when it's known (else at anywhere), the
 * listener's language first, then the 49 m to 19 m bands, then the schedule's
 * own order (lowest frequency first). Priyom's stand-in rows, marked
 * unconfirmed, DRM listings and rows in a mode other than AM are left out: a first press
 * should be a station heard in AM, as the rest of the band is. Empty when
 * nothing fits; with a region and nothing aimed there, it tries anywhere.
 */
export function firstPicks(
  schedule: readonly SearchRow[],
  ms: number,
  season: string,
  { region, lang }: { region?: BroadRegion; lang?: string },
  n = 3,
): FirstPick[] {
  const pick = (area: BroadRegion | undefined): FirstPick[] => {
    const found = findBroadcasts(schedule, "", ms, season, {
      area: area ? { region: area } : null,
      language: { codes: [], nonVoice: false },
    }).found;
    const usable = (f: FoundBroadcast) =>
      f.onNow &&
      !f.unconfirmed &&
      !groupName(f.station).drm &&
      inBroadcastBand(f.khz) && !isNonVoice(f.lang) && (f.mode ?? "am") === "am";
    const speaksLang = (f: FoundBroadcast) => (lang ? languageCodes(f.lang).includes(lang) : false);
    const ranked = found
      .filter(usable)
      .map((f, i) => ({ f, i }))
      .sort(
        (a, b) =>
          Number(speaksLang(b.f)) - Number(speaksLang(a.f)) ||
          Number(inMainBands(b.f.khz)) - Number(inMainBands(a.f.khz)) ||
          a.i - b.i,
      );
    const seen = new Set<string>();
    const out: FirstPick[] = [];
    for (const { f } of ranked) {
      if (seen.has(f.station)) continue;
      seen.add(f.station);
      out.push({ khz: f.khz, mode: clickMode(f.khz, f.lang, f.station), station: f.station, lang: f.lang });
      if (out.length === n) break;
    }
    return out;
  };
  const aimed = region ? pick(region) : [];
  return aimed.length > 0 ? aimed : pick(undefined);
}
