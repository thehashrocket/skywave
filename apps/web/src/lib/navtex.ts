/**
 * NAVTEX (#216): the maritime safety text broadcast the radio service decodes
 * (apps/radio/skywave_radio/navtex.py, #214/#215). Its frequencies and their
 * dials, the message header spelled out, and the listener's type filter.
 *
 * A message runs `ZCZC B1B2B3B4` ... `NNNN`: B1 the station letter (A-X), B2
 * the message type, B3B4 a serial number. The decoder sends headers and all as
 * plain text; this splits that text back into messages for the panel.
 */

/**
 * How far below a NAVTEX frequency the USB dial sits (owner, #216): the tones,
 * 85 Hz either side of the listed frequency, land at about 1615 and 1785 Hz,
 * mid-passband (300-2700 Hz, dsp.py PASSBANDS), where the decoder's tone search
 * finds them. Which tone is mark is unconfirmed on the air; see TODOS.md.
 */
export const NAVTEX_DIAL_OFFSET_KHZ = 1.7;

export type NavtexChannel = { khz: number; dialKhz: number; what: string };

const channel = (khz: number, what: string): NavtexChannel => ({
  khz,
  // Rounded to the dial's 10 Hz: 4209.5 - 1.7 is 4207.799... in floating point.
  dialKhz: Math.round((khz - NAVTEX_DIAL_OFFSET_KHZ) * 100) / 100,
  what,
});

/** The three NAVTEX frequencies, each tuned in USB at its dial. */
export const NAVTEX_CHANNELS: readonly NavtexChannel[] = [
  channel(518, "international, in English"),
  channel(490, "national languages"),
  channel(4209.5, "HF"),
];

/**
 * The NAVTEX frequency a dial is on (#217), or undefined off all three. Less
 * than 0.5 kHz from a channel's dialKhz, as the decoder still copies a dial
 * nudged for better copy (#217 review); 0.5 kHz or more off is off it (owner,
 * #217 final review D14). The channels are 28 kHz and more apart.
 */
export function channelAtDial(dialKhz: number): NavtexChannel | undefined {
  return NAVTEX_CHANNELS.find((ch) => Math.abs(ch.dialKhz - dialKhz) < 0.5);
}

/** What the B2 letter says a message is (IMO NAVTEX Manual). Letters not listed are reserved. */
const TYPE_NAMES: Readonly<Record<string, string>> = {
  A: "Navigational warning",
  B: "Weather warning",
  C: "Ice report",
  D: "Search and rescue",
  E: "Weather forecast",
  F: "Pilot service",
  G: "AIS",
  H: "LORAN",
  J: "Satellite navigation",
  K: "Other navigation aids",
  L: "Navigational warning",
  V: "Special service",
  W: "Special service",
  X: "Special service",
  Y: "Special service",
  Z: "No messages on hand",
};

/** A message's header. A field the decoder couldn't read (its placeholder, `*`) is null. */
export type NavtexHeader = {
  station: string | null;
  type: string | null;
  serial: string | null;
};

/** The header's type in words: "Weather forecast", "Reserved type Q", or "Unknown type" when unread. */
export function typeName(type: string | null): string {
  if (type === null) return "Unknown type";
  return TYPE_NAMES[type] ?? `Reserved type ${type}`;
}

/**
 * One readable line for a header: "Station K · Weather forecast · No. 01", or
 * with the station a letter names (#217) "Station K (Niton, UK) · …".
 */
export function headerLine(h: NavtexHeader, station?: string | null): string {
  const named = station ? ` (${station})` : "";
  return `Station ${h.station ?? "?"}${named} · ${typeName(h.type)} · No. ${h.serial ?? "??"}`;
}

// ZCZC, then B1B2B3B4, a space between allowed; any of the four may be the placeholder.
const HEADER_SOURCE = "ZCZC ?(?<b1>[A-Z*])(?<b2>[A-Z*])(?<b3>[0-9*])(?<b4>[0-9*])";
// Global for matchAll, which copies it; never exec'd, so its lastIndex stays 0.
const HEADER = new RegExp(HEADER_SOURCE, "g");
const HEADER_AT_START = new RegExp(`^${HEADER_SOURCE}`);
// Not global, so search() has no lastIndex to share.
const HEADER_SEARCH = new RegExp(HEADER_SOURCE);
const END = "NNNN";

const read = (c: string): string | null => (c === "*" ? null : c);

/** The header a match of HEADER found; the placeholder (`*`) reads as null. */
function headerOf(m: RegExpMatchArray): NavtexHeader {
  // Every group is in the pattern, so each is set on a match.
  const { b1 = "*", b2 = "*", b3 = "*", b4 = "*" } = m.groups ?? {};
  return { station: read(b1), type: read(b2), serial: b3 === "*" || b4 === "*" ? null : b3 + b4 };
}

/** Parses `ZCZC KE01` (or `ZCZCKE01`) at the start of the text; null if it isn't a header. */
export function parseHeader(text: string): NavtexHeader | null {
  const m = HEADER_AT_START.exec(text);
  return m ? headerOf(m) : null;
}

/**
 * The station letter of the last message the type filter shows (null if its
 * letter is unread), and its place among all the messages, hidden ones counted;
 * null with none shown (#217, final review owner D13): the map rings the sender
 * of the message the panel ends on, not one it hides. A type it couldn't read
 * is always shown, as in the panel.
 */
export function lastShownMessage(
  text: string,
  hidden: ReadonlySet<NavtexGroup>,
): { station: string | null; index: number } | null {
  let index = -1;
  let last: { station: string | null; index: number } | null = null;
  for (const s of splitMessages(text)) {
    if (s.kind !== "message") continue;
    index++;
    const g = groupOf(s.header.type);
    if (g === null || !hidden.has(g)) last = { station: s.header.station, index };
  }
  return last;
}

export type NavtexSegment =
  /** Text outside any message: picked up mid-message, or between messages. */
  | { kind: "text"; text: string }
  /** `raw` is the ZCZC line as decoded; `body` runs to NNNN (included) or to where the text ends. */
  | { kind: "message"; header: NavtexHeader; raw: string; body: string };

/**
 * Splits decoded NAVTEX text into messages and the text between them. A
 * message ends at its NNNN, or where the next header starts when its NNNN was
 * lost. Joined back, the segments are the text unchanged.
 */
export function splitMessages(text: string): NavtexSegment[] {
  const out: NavtexSegment[] = [];
  const starts = [...text.matchAll(HEADER)];
  let at = 0;
  const pushText = (end: number) => {
    if (end > at) out.push({ kind: "text", text: text.slice(at, end) });
  };
  starts.forEach((m, i) => {
    const start = m.index;
    pushText(start);
    const next = starts[i + 1]?.index ?? text.length;
    const raw = m[0];
    const bodyStart = start + raw.length;
    const end = text.indexOf(END, bodyStart);
    const stop = end !== -1 && end + END.length <= next ? end + END.length : next;
    out.push({ kind: "message", header: headerOf(m), raw, body: text.slice(bodyStart, stop) });
    at = stop;
  });
  pushText(text.length);
  return out;
}

/** The decoder's mark for text it lost (navtex.py GAP_MARKER), here for text the trim drops. */
const GAP = "[…]";

/**
 * Keeps the last `max` characters of decoded NAVTEX text without a message
 * losing its header (#216 red team): a plain cut can drop a message's header
 * and keep its body, which then reads as unplaced text the type filter can't
 * hide. A message still running at the cut keeps its header ahead of a gap
 * mark (#216 final review: one message longer than `max`, so the result can
 * run a header and gap mark over it), even with a later header in them, so a
 * long message isn't dropped whole when the next one starts (#216 final
 * review). Otherwise the kept text starts at the first header in it, or is
 * the plain cut when there is none.
 */
export function trimToMessage(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.length - max;
  const kept = text.slice(cut);
  // The last header that starts before the cut, even one the cut lands in, so
  // a message is never filed under the one before it (whose NNNN was lost).
  let last: RegExpExecArray | undefined;
  for (const m of text.matchAll(HEADER)) {
    if (m.index >= cut) break;
    last = m;
  }
  // An NNNN the cut splits, or one that starts at the cut, still ended the message.
  if (last && !text.slice(last.index, cut + END.length).includes(END)) {
    // A cut inside the header, or the gap mark an earlier trim put after it, keeps
    // the text from the header on: a few characters over `max`, never the header lost.
    const headerEnd = last.index + last[0].length;
    const bodyAt = text.startsWith(GAP, headerEnd) ? headerEnd + GAP.length : headerEnd;
    if (cut <= bodyAt) return text.slice(last.index);
    return `${last[0]}${GAP}${kept}`;
  }
  const at = kept.search(HEADER_SEARCH);
  return at >= 0 ? kept.slice(at) : kept;
}

/**
 * Decoded NAVTEX text and, for each message header in it in order, where that
 * header came in (#217 review): the tag it was appended with, null if unknown.
 * `last` is the tag the latest chunk came with.
 */
export type TaggedText<T> = { text: string; tags: readonly (T | null)[]; last?: T | null };

function countHeaders(text: string): number {
  let n = 0;
  for (const _ of text.matchAll(HEADER)) n++;
  return n;
}

/**
 * Appends a chunk of decoded text, trimmed as trimToMessage does, tagging the
 * headers it completes with `tag` (#217 review: where the service was when it
 * sent them). Counted, not matched by text, so a repeated bulletin's identical
 * header can't take another's tag: the headers the trim drops are the first
 * ones, and a header it re-sends ahead of a gap mark is still its message's.
 * A chunk from elsewhere than the one before it (`same` says, by value) after
 * a line the old text left unfinished starts on a new line behind a gap mark
 * (#217 final review, owner D13): a header never spans a line, so the end of
 * one frequency's text and the start of another's can't join into a header
 * no station sent.
 */
export function appendTagged<T>(
  log: TaggedText<T>,
  chunk: string,
  tag: T | null,
  max: number,
  same: (a: T | null, b: T | null) => boolean = Object.is,
): TaggedText<T> {
  const cut = chunk !== "" && log.text !== "" && !log.text.endsWith("\n") && !same(log.last ?? null, tag);
  const joined = log.text + (cut ? `${GAP}\n` : "") + chunk;
  const before = countHeaders(log.text);
  // The headers already in keep their tags; unknown should the two ever disagree.
  const old: (T | null)[] =
    log.tags.length >= before
      ? log.tags.slice(log.tags.length - before)
      : [...Array<T | null>(before - log.tags.length).fill(null), ...log.tags];
  const all = [...old, ...Array<T | null>(countHeaders(joined) - before).fill(tag)];
  const text = trimToMessage(joined, max);
  return { text, tags: all.slice(all.length - countHeaders(text)), last: chunk === "" ? log.last : tag };
}

/**
 * The listener's type filter groups (owner, #216): six, not one per B2 letter.
 * Every group can be hidden, the safety ones (A/L, B, D) included, though a
 * ship's NAVTEX receiver may never reject those under IMO rules: this is a
 * listening site, not a receiver anyone navigates by (owner, #216, 2026-12-02).
 */
export const NAVTEX_GROUPS = [
  { id: "nav", label: "Navigational warnings" },
  { id: "wx-warning", label: "Weather warnings" },
  { id: "wx-forecast", label: "Weather forecasts" },
  { id: "sar", label: "Search and rescue" },
  { id: "ice", label: "Ice reports" },
  { id: "other", label: "Other" },
] as const;
export type NavtexGroup = (typeof NAVTEX_GROUPS)[number]["id"];

const GROUP_OF: Readonly<Record<string, NavtexGroup>> = {
  A: "nav",
  L: "nav",
  B: "wx-warning",
  E: "wx-forecast",
  D: "sar",
  C: "ice",
};

/** The filter group a message type falls in; null when the type wasn't read, which the filter never hides (owner, #216). */
export function groupOf(type: string | null): NavtexGroup | null {
  return type === null ? null : (GROUP_OF[type] ?? "other");
}

const KEY = "skywave.navtexHidden";
const isGroup = (v: unknown): v is NavtexGroup => NAVTEX_GROUPS.some((g) => g.id === v);

/** The groups this browser hides; empty (everything shown) when none or unreadable. Stored as section-folds.ts stores folds. */
export function loadHiddenGroups(): ReadonlySet<NavtexGroup> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter(isGroup) : []);
  } catch {
    return new Set();
  }
}

/** Saves the hidden groups; none hidden removes the key. */
export function saveHiddenGroups(hidden: ReadonlySet<NavtexGroup>): void {
  try {
    if (hidden.size === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(NAVTEX_GROUPS.map((g) => g.id).filter((id) => hidden.has(id))));
  } catch {
    /* storage full or blocked: the filter lasts this visit only */
  }
}
