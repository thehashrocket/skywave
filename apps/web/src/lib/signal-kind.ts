import { type Broadcast, languageCodes } from "./eibi";
import { BROADCAST_BANDS, MW_MAX_KHZ, MW_MIN_KHZ } from "./radio-types";
import { SIGNAL_STATIONS } from "./signal-stations";
import { fold } from "./station-search";

/**
 * What sort of station a schedule row is: a broadcaster, a ham station, or a
 * utility one (ships, aircraft, weather, navies, time signals, markers and
 * numbers stations: everything on shortwave that isn't for a general audience).
 *
 * EiBi doesn't say, and the frequency can't: ham and broadcast bands overlap,
 * broadcasters turn up in the ship and aircraft bands, and coast stations sit
 * at the top of medium wave. So this goes by what a row does say, in order: a
 * language code that only a utility station has (Morse, fax, aircraft data, time
 * signals), a word or call sign in the name, then the names below. What none of
 * them settles gets no kind, and the page shows none, rather than a guess.
 */
export type SignalKind = "broadcast" | "ham" | "utility";

type Row = Pick<Broadcast, "station" | "lang">;

/**
 * An amateur call sign leading the name ("WA0RCR", "OK0EU"): one or two
 * characters, a digit, then letters. An X after the digit is a US
 * experimental licence ("WO2XPY"), not a ham's.
 */
const HAM_CALL = /^(?:[A-Z]{1,2}|\d[A-Z])\d(?!X)[A-Z]{2,3}\b/;
/** The national ham societies' news bulletins (Ireland's, New Zealand's). */
const HAM_NAMES = /^(irts|nzart)\b/;

/** Neither: jammers (some relay a broadcaster to block another), and rows EiBi itself can't name. */
const UNTOLD = /\bjammer\b|^(unknown station|filler music|rfid devices|pescador preacher)\b/;

/** EiBi's codes for what only utility stations send. Music and empty carrier (-MX, -EC) settle nothing. */
const UTILITY_CODES: ReadonlySet<string> = new Set(["-CW", "-TY", "-HF", "-TS"]);

/** Words in a name that say utility (folded; "SingaporeVolmet" and "Meterolog.Radio" are EiBi's spellings). */
const UTILITY_WORDS =
  /volmet|meteo|meterolog|\b(fax|rtty|fsk|navtex|hfdl|wx|navy|coastguard|coastgd|uscg|military|air force|weather bureau|channel marker|numbers|aeradio|teleswitch|sub comms)\b/;

/**
 * Coast and aircraft stations whose names read like a broadcaster's ("Tokyo
 * Radio" talks to aircraft, "Hue Radio" to ships). By call sign, then place.
 * Add a name here when a season brings one in; until then it shows no kind.
 */
const UTILITY_NAMES = new RegExp(
  [
    "^(cba|cbm|cbp|cbv|eao|gbz|jfe|kfs|klb|kln|kph|lzw|osu|svo|tah|vaj|vcf|vco|vcp|vcs|vff|vmc|vmw|voj|vok|wlo|xsg|xsq|xsv|zbm|zlm|zsc)\\b",
    // Aircraft (oceanic and area control).
    "^(auckland|bodo|brisbane|chennai|colombo|dakar|delhi|gander|iceland|kolkata|mogadishu|mumbai|nadi|naha|new york|piarco|san francisco|santa maria|tahiti|tokyo) r(adio|\\.)",
    "^(ejercito del aire|search and rescue|seychelles control)\\b",
    // Ships.
    "^(arrecife|bjornoya|cabo de gata|cabo la nao|coruna|las palmas|lyngby|olimpia|reykjavik|stockholm|valencia|valentia) radio\\b",
    "^(cross|romaradio|telenor kystradio)\\b",
    "^(ben thuy|ca mau|can tho|da nang|hai phong|ho chi minh city|hon gai|hue|kien giang|mong cai|nha trang|phan rang|phan tiet|phu yen|quy nhon|vung tau) r(adio|\\.)",
    "^duyen hai information\\b",
    // A Taiwanese numbers station (V13), for all its name; not in the catalog yet (signal-stations.ts).
    "^star-star bc\\b",
    // An experimental licence for high-frequency trading.
    "^wo2xpy\\b",
  ].join("|"),
);

/** Broadcasters EiBi lists only outside the broadcast bands, or with no language. */
const BROADCAST_NAMES =
  /\bpirates?\b|^(ballsmacker radio|cmi voice of wilderness|febc|free north korea radio|hope radio|indy radio|music 4 joy|north korea reform r|r\.sedaye zindagi|r\.triunfal evangelica|r\.voz evangelica|rcw compania|radio cidade oldies|radio fronteira|radio mi amigo|radio northern star|radio tury|radio yhwh|realmix radio|trans world r|voice of martyrs|warsan radio|wbcq|winb|wrno)\b/;

/** The catalog's own names (UVB-76, E06, WWV): all time signals, markers and numbers stations. */
const CATALOG = new Set(SIGNAL_STATIONS.map((s) => fold(s.name)));

/** What the row itself says, before looking at the station's other rows. */
function told(row: Row): SignalKind | "untold" | undefined {
  const name = fold(row.station.trim());
  if (HAM_CALL.test(row.station.trim()) || HAM_NAMES.test(name)) return "ham";
  if (UNTOLD.test(name)) return "untold";
  if (languageCodes(row.lang).some((c) => UTILITY_CODES.has(c))) return "utility";
  if (CATALOG.has(name) || UTILITY_WORDS.test(name) || UTILITY_NAMES.test(name)) return "utility";
  return BROADCAST_NAMES.test(name) ? "broadcast" : undefined;
}

/** Long wave's broadcast band (ITU Region 1). */
const LW_BROADCAST = { startKhz: 148.5, endKhz: 283.5 };
const inBand = (khz: number) =>
  [...BROADCAST_BANDS, LW_BROADCAST, { startKhz: MW_MIN_KHZ, endKhz: MW_MAX_KHZ }].some(
    (b) => khz >= b.startKhz && khz <= b.endKhz,
  );

/**
 * Names with a programme (a language, or music) in a broadcast band, worked out
 * once per schedule: a station that broadcasts there is a broadcaster wherever
 * else it's listed (WRMI on 9955 kHz, Voice of Korea in the 80 m ham band).
 */
const broadcastersBySchedule = new WeakMap<readonly Broadcast[], ReadonlySet<string>>();
function broadcasters(schedule: readonly Broadcast[]): ReadonlySet<string> {
  let names = broadcastersBySchedule.get(schedule);
  if (!names)
    broadcastersBySchedule.set(
      schedule,
      (names = new Set(
        schedule.filter((b) => b.lang.trim() !== "" && inBand(b.khz) && told(b) === undefined).map((b) => b.station),
      )),
    );
  return names;
}

/** What sort of station a row of `schedule` is, or undefined when nothing in it says. */
export function signalKind(row: Row, schedule: readonly Broadcast[]): SignalKind | undefined {
  const kind = told(row);
  if (kind) return kind === "untold" ? undefined : kind;
  return broadcasters(schedule).has(row.station) ? "broadcast" : undefined;
}
