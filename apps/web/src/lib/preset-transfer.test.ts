// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  decodeLink,
  encodeLink,
  exportFile,
  LINK_ENTRIES_MAX,
  LINK_MAX,
  mergePresets,
  packLink,
  withoutPresetsLink,
  readFile,
  type PresetEntry,
} from "@/lib/preset-transfer";
import { MODES } from "@/lib/radio-types";

const SAVED = Date.parse("2026-11-23T22:14:00Z");
const withId = (e: PresetEntry) => ({ ...e, id: `id-${e.freqKhz}-${e.mode}` });
/** An entry as a link carries it: no save time. */
const unstamped = ({ name, freqKhz, mode }: PresetEntry): PresetEntry => ({ name, freqKhz, mode });
const fileOf = (presets: unknown) => JSON.stringify({ version: 1, presets });

const WORDS = ["Radio", "New Zealand", "evenings", "BBC", "Voice of", "Turkey", "WWV", "Pacific net", "Saturday", "Habana", "NHK", "fades at night", "VOLMET", "coast guard", "Romania", "strong"];
/**
 * A full list of 200 as a listener might save it: names of about 30 characters
 * made from station words (real names compress; padding would flatter the
 * length), two-decimal frequencies, every one stamped.
 */
const fullList = (): PresetEntry[] =>
  Array.from({ length: 200 }, (_, i) => ({
    name: [WORDS[i % 16], WORDS[(i * 7) % 16], WORDS[(i * 11 + 3) % 16], i].join(" ").slice(0, 30).trim(),
    freqKhz: Math.round((1000 + ((i * 7919) % 29_000) + (i % 100) / 100) * 100) / 100,
    mode: MODES[i % 4]!,
    savedAt: SAVED - i * 3_637_911,
  }));

describe("export and import files", () => {
  // Value: protects=export → import in a fresh browser gives back the same list, with stamps, and without ids (#97 acceptance); fails_when=a field is lost or changed on the way, ids travel, or an old entry gains a savedAt; why_new=#97; seam=pure functions, no storage; no_claim=the browser's download and file picker
  it("round-trips a list through the file", () => {
    const list: PresetEntry[] = [
      { name: "Radio Australia", freqKhz: 9580, mode: "am", savedAt: SAVED },
      { name: "Old save", freqKhz: 14_230.5, mode: "usb" },
    ];
    const text = exportFile(list.map(withId));
    expect(text).not.toContain("id-");
    expect(JSON.parse(text)).toEqual({ version: 1, presets: list });
    const r = readFile(text);
    expect(r).toEqual({ ok: true, entries: list, rejected: 0 });
    const fresh = mergePresets([], r.ok ? r.entries : [], 200, withId);
    expect(fresh.list.map(({ id: _, ...e }) => e)).toEqual([...list].sort((a, b) => a.freqKhz - b.freqKhz));
  });

  // Value: protects=malformed JSON, a wrong version or a file that isn't a presets file is refused with a reason and never throws (#97 acceptance); fails_when=readFile throws or reports ok for any of them; why_new=#97; seam=pure function; no_claim=the wording shown
  it.each([
    ["not JSON", "{ nope"],
    ["JSON null", "null"],
    ["a bare array", "[]"],
    ["version 2", JSON.stringify({ version: 2, presets: [] })],
    ["version as text", JSON.stringify({ version: "1", presets: [] })],
    ["presets not a list", JSON.stringify({ version: 1, presets: {} })],
  ])("refuses %s", (_what, text) => {
    expect(readFile(text).ok).toBe(false);
  });

  // Value: protects=each entry is checked like the shared presets are (name 1–80 after trimming, 0 < freqKhz ≤ 32,000, a known mode); bad ones are counted, a bad savedAt drops only the stamp (#97, #107); fails_when=a bad entry gets in, a good one is dropped for its stamp, or 1e20 survives as a stamp; why_new=#97; seam=pure function; no_claim=how loadLocal treats storage (unchanged)
  it("rejects bad entries and keeps good ones without a bad stamp", () => {
    const r = readFile(
      fileOf([
        { name: "  Good  ", freqKhz: 6070, mode: "am", savedAt: SAVED },
        { name: "Huge stamp", freqKhz: 7490, mode: "am", savedAt: 1e20 },
        { name: "Text stamp", freqKhz: 9700, mode: "am", savedAt: "yesterday" },
        { name: "", freqKhz: 6070, mode: "am" },
        { name: "   ", freqKhz: 6070, mode: "am" },
        { name: "x".repeat(81), freqKhz: 6070, mode: "am" },
        { name: "Zero", freqKhz: 0, mode: "am" },
        { name: "Too high", freqKhz: 32_000.01, mode: "am" },
        { name: "Infinity", freqKhz: "Infinity", mode: "am" },
        { name: "FM", freqKhz: 9580, mode: "fm" },
        { name: 5, freqKhz: 9580, mode: "am" },
        null,
        [1, 2, 3],
        "WWV",
      ]),
    );
    expect(r).toEqual({
      ok: true,
      entries: [
        { name: "Good", freqKhz: 6070, mode: "am", savedAt: SAVED },
        { name: "Huge stamp", freqKhz: 7490, mode: "am" },
        { name: "Text stamp", freqKhz: 9700, mode: "am" },
      ],
      rejected: 11,
    });
  });
});

describe("mergePresets", () => {
  const existing = [withId({ name: "WWV", freqKhz: 10_000, mode: "am" })];

  // Value: protects=importing the same file twice adds nothing, and a frequency already saved in the same mode is skipped whatever it's called, including repeats inside the file (#97 acceptance); fails_when=duplicates are added or the existing entry is renamed; why_new=#97; seam=pure function; no_claim=near-but-not-equal frequencies
  it("skips duplicates, so a second import adds nothing", () => {
    const incoming: PresetEntry[] = [
      { name: "Time signal", freqKhz: 10_000, mode: "am" },
      { name: "Same, USB", freqKhz: 10_000, mode: "usb" },
      { name: "RA", freqKhz: 9580, mode: "am" },
      { name: "RA again", freqKhz: 9580.001, mode: "am" },
    ];
    const once = mergePresets(existing, incoming, 200, withId);
    expect(once).toMatchObject({ added: 2, duplicates: 2, overflow: 0 });
    expect(once.list.map((p) => p.name)).toEqual(["RA", "WWV", "Same, USB"]);
    const twice = mergePresets(once.list, incoming, 200, withId);
    expect(twice).toMatchObject({ added: 0, duplicates: 4, overflow: 0 });
    expect(twice.list).toEqual(once.list);
  });

  // Value: protects=an import never grows the list past its limit; entries are taken in file order and the rest counted as didn't fit (#97, owner chose file order + a separate count); fails_when=the list passes max, a later entry displaces an earlier one, or the overflow count is wrong; why_new=#97; seam=pure function; no_claim=lists already over 200 from older versions
  it("stops at the limit and counts what didn't fit", () => {
    const incoming: PresetEntry[] = [
      { name: "A", freqKhz: 3000, mode: "am" },
      { name: "WWV", freqKhz: 10_000, mode: "am" },
      { name: "B", freqKhz: 2000, mode: "am" },
      { name: "C", freqKhz: 1000, mode: "am" },
    ];
    const r = mergePresets(existing, incoming, 3, withId);
    expect(r).toMatchObject({ added: 2, duplicates: 1, overflow: 1 });
    expect(r.list.map((p) => p.name)).toEqual(["B", "A", "WWV"]);
  });
});

describe("share links", () => {
  // Value: protects=a link round-trips names, two-decimal frequencies and modes through the fragment, not the query string, and carries no save times, which would say when the sender listens (#97; owner: links drop stamps, the file keeps them); fails_when=a field is lost or changed, the data leaves the fragment, or a stamp rides in the link; why_new=#97; seam=real CompressionStream in Node; no_claim=a browser's address bar or a chat app's handling of the link
  it("round-trips a list through the fragment, without save times", async () => {
    const list: PresetEntry[] = [
      { name: "Radio Ñuble — évening", freqKhz: 9580.25, mode: "am", savedAt: SAVED },
      { name: "Old save", freqKhz: 14_230, mode: "usb" },
    ];
    const url = await encodeLink("https://skywave.example/", list);
    expect(url).toMatch(/^https:\/\/skywave\.example\/#presets=1\.[A-Za-z0-9_-]+$/);
    expect(await decodeLink(new URL(url!).hash)).toEqual({ entries: list.map(unstamped), rejected: 0 });
    // A hand-made link's fourth field is ignored too, so a linked preset never shows a saved time.
    expect((await decodeLink(await packLink([["Planted", 6070, "am", SAVED]])))?.entries).toEqual([
      { name: "Planted", freqKhz: 6070, mode: "am" },
    ]);
  });

  // Value: protects=a link to a full list of 200 with typical ~30-character names, every one stamped, stays under the 16,000-character cap and decodes whole (#97 acceptance: "links stay usable at 200 presets"); fails_when=compression or the tuple format is lost, so a typical full list can't be shared by link; why_new=#97; seam=real CompressionStream in Node; no_claim=names at the 80-character maximum (next test)
  it("fits 200 presets in one link", async () => {
    const list = fullList();
    const url = await encodeLink("https://skywavehf.com/", list);
    expect(url).not.toBeNull();
    expect(url!.length).toBeLessThanOrEqual(LINK_MAX);
    expect((await decodeLink(new URL(url!).hash))?.entries).toEqual(list.map(unstamped));
  });

  // Value: protects=the worst full list a listener can save (200 presets, every name at the 80-character maximum and made of varied station words) still makes a link under the cap (#97 acceptance; owner raised the cap to 16,000 after stamped links measured ~10,200; links now carry no stamps); fails_when=the cap or the format shrinks so a full list of long names goes to the file; why_new=#97 review of the 8,000 cap; seam=real CompressionStream in Node; no_claim=names of random characters, which no listener types
  it("fits 200 presets with 80-character names", async () => {
    const list = fullList().map((p, i) => ({
      ...p,
      name: Array.from({ length: 20 }, (_, k) => WORDS[(i * 13 + k * 5 + k * k) % 16]).join(" ").slice(0, 80).trim(),
    }));
    expect(list.every((p) => p.name.length >= 79)).toBe(true);
    const url = await encodeLink("https://skywavehf.com/", list);
    expect(url).not.toBeNull();
    expect((await decodeLink(new URL(url!).hash))?.entries).toEqual(list.map(unstamped));
  });

  // Value: protects=a link that would pass the cap is refused (null) rather than made, so "Copy link" can send the listener to the file instead (the button's notice: Presets test); fails_when=an over-long link is returned; why_new=#97; seam=real CompressionStream in Node, names from a fixed-seed generator so a failure reproduces; no_claim=the exact list size where that starts
  it("refuses a link longer than the cap", async () => {
    // Names that don't compress (noise from a fixed seed), and more of them than a list holds.
    let seed = 97;
    const noise = () => String.fromCharCode(33 + ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) % 90));
    const list = Array.from({ length: 400 }, (_, i) => ({
      name: Array.from({ length: 80 }, noise).join(""),
      freqKhz: 1000 + i,
      mode: "am" as const,
    }));
    expect(await encodeLink("https://skywavehf.com/", list)).toBeNull();
  });

  // Value: protects=a malformed link (wrong prefix or format version, bad base64, bytes that aren't deflate, JSON that isn't a list of tuples, an empty list, more entries than LINK_ENTRIES_MAX, data longer than the cap) decodes to null and never throws, and bad tuples are counted, not added (#97 acceptance); fails_when=decodeLink throws or returns entries for any of them; why_new=#97; seam=real DecompressionStream in Node; no_claim=memory use while inflating a hand-made link
  it("reads malformed links as nothing, never throwing", async () => {
    for (const hash of ["", "#f=9580", "#presets=", "#presets=2.abc", "#presets=1.", "#presets=1.!!!", "#presets=1.AAAA"]) {
      expect(await decodeLink(hash)).toBeNull();
    }
    expect(await decodeLink(`#presets=1.${"A".repeat(LINK_MAX + 1)}`)).toBeNull();
    expect(await decodeLink(await packLink({ not: "a list" }))).toBeNull();
    expect(await decodeLink(await packLink([]))).toBeNull();
    const tooMany = Array.from({ length: LINK_ENTRIES_MAX + 1 }, (_, i) => [`S${i}`, 1000 + i, "am"]);
    expect(await decodeLink(await packLink(tooMany))).toBeNull();
    expect((await decodeLink(await packLink(tooMany.slice(0, LINK_ENTRIES_MAX))))?.entries).toHaveLength(LINK_ENTRIES_MAX);
    expect(await decodeLink(await packLink([["Good", 6070, "am"], ["Bad", -1, "am"], "x", null]))).toEqual({
      entries: [{ name: "Good", freqKhz: 6070, mode: "am" }],
      rejected: 3,
    });
  });

  // Value: protects=a link carries at most 200 presets (a browser's whole list), so Copy link refuses more and a hand-made longer link reads as nothing instead of filling the dialog with sender text (#97 review, owner chose cap 200); fails_when=the cap goes back to 1,000 or encodeLink makes a link decodeLink would refuse; why_new=/gstack-ship run 2 review finding; seam=real CompressionStream in Node; no_claim=lists over 200 saved by older versions (they go to the file)
  it("caps a link at 200 presets", async () => {
    expect(LINK_ENTRIES_MAX).toBe(200);
    const list = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `S${i}`, freqKhz: 1000 + i, mode: "am" as const }));
    expect(await encodeLink("https://skywavehf.com/", list(201))).toBeNull();
    const url = await encodeLink("https://skywavehf.com/", list(200));
    expect((await decodeLink(new URL(url!).hash))?.entries).toHaveLength(200);
  });

  // Value: protects=the analytics filter drops a presets link's fragment (the preset list) from a reported page address and leaves every other address alone (#97 review: analytics, owner chose the filter); fails_when=the fragment survives, or other fragments or query strings are cut; why_new=/gstack-ship run 2 owner review; seam=pure function; no_claim=what Vercel's collector or GA4 send (not visible in the repo)
  it("strips only a presets fragment from a page address", () => {
    expect(withoutPresetsLink("https://skywavehf.com/?f=9580#presets=1.abc_-")).toBe("https://skywavehf.com/?f=9580");
    expect(withoutPresetsLink("https://skywavehf.com/#presets=")).toBe("https://skywavehf.com/");
    expect(withoutPresetsLink("https://skywavehf.com/#presets-heading")).toBe("https://skywavehf.com/#presets-heading");
    expect(withoutPresetsLink("https://skywavehf.com/listen?f=7000")).toBe("https://skywavehf.com/listen?f=7000");
  });

  // Value: protects=a small link that inflates past 1 MB (a deflate bomb) is dropped while inflating, before JSON.parse, so it can't freeze the tab (#97 review: Codex + Claude adversarial); fails_when=the whole inflated payload is buffered and parsed, so the 2 MB name below comes back as one rejected entry; why_new=/gstack-ship review finding; seam=real DecompressionStream in Node; no_claim=memory use while inflating, which this can't measure
  it("stops inflating a link past 1 MB", async () => {
    const hash = await packLink([["a".repeat(2_000_000), 6070, "am"]]);
    expect(hash.length).toBeLessThan(LINK_MAX);
    expect(await decodeLink(hash)).toBeNull();
    // Under the limit the same shape still decodes (to a rejected over-long name).
    expect(await decodeLink(await packLink([["a".repeat(900_000), 6070, "am"]]))).toEqual({ entries: [], rejected: 1 });
  });
});
