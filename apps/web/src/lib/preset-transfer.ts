/**
 * Moving a browser's saved frequencies to another browser without accounts (#97):
 * a `skywave-presets.json` file, and a share link whose list rides in the URL
 * fragment (`/#presets=…`), which never reaches the server or its logs.
 *
 * Everything here is pure (no React, no storage), so Presets.tsx only wires it
 * to buttons. The readers (readFile, decodeLink) never throw; encodeLink can,
 * in a browser without CompressionStream.
 */
import { isMode, type Mode } from "@/lib/radio-types";

/**
 * What a saved frequency carries between browsers: no id, which each browser
 * makes its own. `savedAt`: when it was saved, ms since the epoch on the
 * server's clock (#107); none for entries saved before.
 */
export type PresetEntry = { name: string; freqKhz: number; mode: Mode; savedAt?: number };
/** A file's or link's good entries, and how many weren't. */
export type Checked = { entries: PresetEntry[]; rejected: number };

export const FILE_NAME = "skywave-presets.json";
export const FILE_VERSION = 1;
const NAME_MAX = 80;
// The shared presets' limit (server/routers/presets.ts): a KiwiSDR tunes 0–32 MHz.
const FREQ_MAX_KHZ = 32_000;

/** No save is older than the stamps themselves (#107, 2026): 0 or a negative number is a bad value, not 1970. */
const EARLIEST_SAVED_AT = Date.UTC(2026, 0, 1);

/** A time `new Date` can hold (finite isn't enough: 1e20 is an Invalid Date, and formatting it throws), and no earlier than the stamps. */
export const isSavedAt = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(new Date(v).getTime()) && v >= EARLIEST_SAVED_AT;

/**
 * One entry from a file or link, rebuilt from the fields it should have, or null
 * if it can't be a saved frequency. The name is trimmed, as the shared presets'
 * are; a bad `savedAt` is dropped and the entry kept (it shows no saved time).
 */
export function checkEntry(p: unknown): PresetEntry | null {
  if (typeof p !== "object" || p === null || Array.isArray(p)) return null;
  const { name, freqKhz, mode, savedAt } = p as Record<string, unknown>;
  if (typeof name !== "string" || typeof freqKhz !== "number" || !isMode(mode)) return null;
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > NAME_MAX) return null;
  if (!Number.isFinite(freqKhz) || freqKhz <= 0 || freqKhz > FREQ_MAX_KHZ) return null;
  const entry: PresetEntry = { name: trimmed, freqKhz, mode };
  if (isSavedAt(savedAt)) entry.savedAt = savedAt;
  return entry;
}

function checkAll(items: unknown[]): Checked {
  const entries = items.map(checkEntry).filter((e): e is PresetEntry => e !== null);
  return { entries, rejected: items.length - entries.length };
}

/** The export file's text: only the fields above, so ids stay home (JSON leaves out a missing savedAt). */
export function exportFile(list: PresetEntry[]): string {
  const presets = list.map(({ name, freqKhz, mode, savedAt }) => ({ name, freqKhz, mode, savedAt }));
  return JSON.stringify({ version: FILE_VERSION, presets }, null, 2);
}

export type FileRead = ({ ok: true } & Checked) | { ok: false; error: string };

/** An import file's entries, or why it can't be read. Never throws. */
export function readFile(text: string): FileRead {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file isn't a Skywave presets file (it isn't JSON)." };
  }
  if (typeof raw !== "object" || raw === null) return { ok: false, error: "That file isn't a Skywave presets file." };
  const { version, presets } = raw as Record<string, unknown>;
  if (version !== FILE_VERSION) return { ok: false, error: "That presets file is from a version this page can't read." };
  if (!Array.isArray(presets)) return { ok: false, error: "That file isn't a Skywave presets file." };
  return { ok: true, ...checkAll(presets) };
}

/** Same frequency (to the dial's 10 Hz) and mode: one entry, whatever it's called. */
const keyOf = (p: { freqKhz: number; mode: string }) => `${Math.round(p.freqKhz * 100)}|${p.mode}`;

export type MergeResult<T> = { list: T[]; added: number; duplicates: number; overflow: number };

/**
 * `incoming` added to `existing` in order, skipping any frequency and mode
 * already there (or earlier in `incoming`), until the list holds `max`; the
 * rest are counted as `overflow`. The list comes back sorted by frequency,
 * as a save leaves it.
 */
export function mergePresets<T extends { freqKhz: number; mode: string }>(
  existing: T[],
  incoming: PresetEntry[],
  max: number,
  toItem: (e: PresetEntry) => T,
): MergeResult<T> {
  const seen = new Set(existing.map(keyOf));
  const list = [...existing];
  let duplicates = 0;
  let overflow = 0;
  for (const e of incoming) {
    const key = keyOf(e);
    if (seen.has(key)) duplicates++;
    else if (list.length >= max) overflow++;
    else {
      seen.add(key);
      list.push(toItem(e));
    }
  }
  return {
    list: list.sort((a, b) => a.freqKhz - b.freqKhz),
    added: list.length - existing.length,
    duplicates,
    overflow,
  };
}

// --- Share links -----------------------------------------------------------

/**
 * `#presets=1.<data>`: `1` is the link format, and `<data>` is base64url of the
 * deflate-raw of JSON tuples `[name, freqKhz, mode]`. Tuples and compression keep
 * 200 presets to one link. No save times (owner, #97): a link is passed to other
 * people, and the minute each preset was saved says when its sender listens. The
 * export file, which is the owner's own, keeps them.
 */
const HASH_KEY = "#presets=";
const LINK_PREFIX = `${HASH_KEY}1.`;
/** Past this a link is too long to paste reliably; the file still works. 200 presets with 80-character names come to about 8,300 (#97). */
export const LINK_MAX = 16_000;
/**
 * A browser's list holds at most 200 (Presets' LOCAL_MAX), so a link carries no
 * more: a longer one is hand-made, and would only fill the dialog with text its
 * sender chose (#97 review).
 */
export const LINK_ENTRIES_MAX = 200;

/**
 * `url` without a presets link's fragment, for anything that reports the page
 * address (Vercel Web Analytics' beforeSend). The page clears the fragment before
 * analytics load; this keeps the preset list out even if that order changes.
 */
export const withoutPresetsLink = (url: string) => url.replace(/#presets=.*$/s, "");

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** The bytes deflated. Written to the stream directly: some Blobs can't stream. */
async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  // The write's own rejection surfaces through the read below; don't leave it unhandled.
  writer.write(bytes as Uint8Array<ArrayBuffer>).catch(() => {});
  writer.close().catch(() => {});
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

/** 200 presets inflate to about 25 KB; past this a link is not a preset list (a deflate bomb is 1000:1). */
const LINK_INFLATED_MAX = 1_000_000;

/**
 * A link's bytes inflated, or null once the output passes LINK_INFLATED_MAX. The
 * input goes in small slices and the output is counted as it is read, so a crafted
 * link stops after about a megabyte instead of filling memory before any check.
 */
async function inflate(bytes: Uint8Array): Promise<Uint8Array | null> {
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  // Rejections here (bad data, or the read side cancelled below) surface through the reader.
  void (async () => {
    for (let i = 0; i < bytes.length; i += 512) await writer.write(bytes.slice(i, i + 512) as Uint8Array<ArrayBuffer>);
    await writer.close();
  })().catch(() => {});
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > LINK_INFLATED_MAX) {
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** Any JSON value as a presets fragment. Exported for tests that need links encodeLink would never make. */
export async function packLink(value: unknown): Promise<string> {
  const packed = await deflate(new TextEncoder().encode(JSON.stringify(value)));
  return `${LINK_PREFIX}${toBase64Url(packed)}`;
}

/** A link to `base` (origin and path) that carries `list`, or null if it would hold more than LINK_ENTRIES_MAX or be longer than LINK_MAX. */
export async function encodeLink(base: string, list: PresetEntry[]): Promise<string | null> {
  if (list.length > LINK_ENTRIES_MAX) return null;
  const url = base + (await packLink(list.map(({ name, freqKhz, mode }) => [name, freqKhz, mode])));
  return url.length > LINK_MAX ? null : url;
}

/** Whether a URL fragment is a presets link at all (well formed or not). */
export const isPresetsHash = (hash: string) => hash.startsWith(HASH_KEY);

/** A presets link's entries and how many were bad, or null if the fragment isn't a readable one. Never throws. */
export async function decodeLink(hash: string): Promise<Checked | null> {
  if (!hash.startsWith(LINK_PREFIX)) return null;
  const data = hash.slice(LINK_PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(data) || data.length > LINK_MAX) return null;
  try {
    const inflated = await inflate(fromBase64Url(data));
    if (!inflated) return null;
    const raw: unknown = JSON.parse(new TextDecoder().decode(inflated));
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > LINK_ENTRIES_MAX) return null;
    return checkAll(
      // A fourth field (a hand-made link's save time) is ignored: linked presets carry no stamp.
      raw.map((t: unknown) => (Array.isArray(t) ? { name: t[0], freqKhz: t[1], mode: t[2] } : null)),
    );
  } catch {
    return null;
  }
}
