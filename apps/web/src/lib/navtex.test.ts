// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { PASSBANDS } from "./radio-types";
import {
  NAVTEX_CHANNELS,
  appendTagged,
  channelAtDial,
  groupOf,
  headerLine,
  lastShownMessage,
  loadHiddenGroups,
  parseHeader,
  splitMessages,
  trimToMessage,
  typeName,
  type TaggedText,
} from "./navtex";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("navtex", () => {
  // Value: protects=a NAVTEX header becomes station, type in words and serial; fails_when=B2 codes map to the wrong type or a bad header crashes the panel; why_new=no header parsing before; seam=none; no_claim=which station a letter names (navtex-stations tests, #217)
  it("spells out a header", () => {
    expect(parseHeader("ZCZC KE01")).toEqual({ station: "K", type: "E", serial: "01" });
    expect(headerLine(parseHeader("ZCZC KE01")!)).toBe("Station K · Weather forecast · No. 01");
    expect(headerLine(parseHeader("ZCZCOA42")!)).toBe("Station O · Navigational warning · No. 42");
    expect(["A", "B", "C", "D", "E", "L", "Z"].map(typeName)).toEqual([
      "Navigational warning",
      "Weather warning",
      "Ice report",
      "Search and rescue",
      "Weather forecast",
      "Navigational warning",
      "No messages on hand",
    ]);
    expect(typeName("Q")).toBe("Reserved type Q");
    // A placeholder in the header leaves that field unread, never guessed.
    expect(headerLine(parseHeader("ZCZC *B1*")!)).toBe("Station ? · Weather warning · No. ??");
    expect(headerLine(parseHeader("ZCZC K*07")!)).toBe("Station K · Unknown type · No. 07");
    expect(parseHeader("ZCZC")).toBeNull();
    expect(parseHeader("Z*ZC KE01")).toBeNull();
    expect(parseHeader("text ZCZC KE01")).toBeNull();
  });

  // Value: protects=#217 the header names the station when one is known and reads as before when not, the dial maps to its NAVTEX frequency even nudged for better copy, and the map gets the letter of the last message the type filter shows; fails_when=4209.5's dial (4207.8, a float sum) misses its channel, a dial nudged 10 Hz loses the names (review D2), a dial half a kHz or more off counts as NAVTEX, the note changes the line without a station, an earlier header is taken for the last, or a message the filter hides is taken (final review D13) or its place miscounted; why_new=station lookup (#217); seam=none; no_claim=which station a letter is (navtex-stations tests)
  it("finds the channel, names the station, and reads the last letter", () => {
    expect([516.3, 488.3, 4207.8].map((k) => channelAtDial(k)?.khz)).toEqual([518, 490, 4209.5]);
    expect([516.31, 516.2, 516.79, 487.9, 4208.1].map((k) => channelAtDial(k)?.khz)).toEqual([518, 518, 518, 490, 4209.5]);
    expect(channelAtDial(516.8)).toBeUndefined();
    expect(channelAtDial(518)).toBeUndefined();
    const h = parseHeader("ZCZC KE01")!;
    expect(headerLine(h, "Niton, UK")).toBe("Station K (Niton, UK) · Weather forecast · No. 01");
    expect(headerLine(h, null)).toBe(headerLine(h));
    const all = new Set<never>();
    expect(lastShownMessage("ZCZC KA01\nX\nNNNN\nZCZC OE02\nY", all)).toEqual({ station: "O", index: 1 });
    expect(lastShownMessage("ZCZC KA01\nNNNN\nZCZC *E02", all)).toEqual({ station: null, index: 1 });
    expect(lastShownMessage("no header", all)).toBeNull();
    // The last message the type filter shows, counted among all of them (final review D13).
    const noForecasts = new Set(["wx-forecast"] as const);
    expect(lastShownMessage("ZCZC KA01\nX\nNNNN\nZCZC OE02\nY", noForecasts)).toEqual({ station: "K", index: 0 });
    expect(lastShownMessage("ZCZC KE01\nX\nNNNN\nZCZC OE02\nY", noForecasts)).toBeNull();
    // A type it can't read is always shown, as in the panel.
    expect(lastShownMessage("ZCZC KA01\nNNNN\nZCZC O*02\nY", noForecasts)).toEqual({ station: "O", index: 1 });
  });

  // Value: protects=#217 review D6: each message header keeps the tag of the chunk that completed it, through the trim dropping messages from the front, a trim that re-sends a header ahead of a gap mark, and repeated bulletins with identical headers; text from two places never joins into one header (final review D13); fails_when=a trim shifts tags onto the wrong messages (Codex: two identical KE01 headers, the first dropped, the survivor takes the dropped one's tag), new headers take an old tag, a header split across one place's chunks is lost, two places' text forms a header, or a finished line gets a gap mark; why_new=per-message origin (review D6, replaces after-the-fact header matching); seam=none; no_claim=where the service was (use-radio tests)
  it("tags each header with the chunk that brought it", () => {
    const none: TaggedText<string> = { text: "", tags: [] };
    const msg = "ZCZC KE01\nA\nNNNN\n"; // 17 characters
    const a = appendTagged(none, msg, "518", 1000);
    expect(a).toEqual({ text: msg, tags: ["518"], last: "518" });
    // The same bulletin again, from 490: identical header, its own tag.
    const b = appendTagged(a, msg, "490", 1000);
    expect(b.tags).toEqual(["518", "490"]);
    // The trim drops the first copy: the survivor is the 490 one.
    expect(appendTagged(b, "", null, msg.length)).toEqual({ text: msg, tags: ["490"], last: "490" });
    // A trim and a third copy in one chunk: the first dropped, the rest in order.
    expect(appendTagged(b, msg, "4209.5", 2 * msg.length).tags).toEqual(["490", "4209.5"]);
    // A header split across two chunks from one place is whole, with their tag.
    const half = appendTagged(none, "ZCZC K", "518", 1000);
    expect(half.tags).toEqual([]);
    expect(appendTagged(half, "E01\nX", "518", 1000).tags).toEqual(["518"]);
    // From two places, the old line ends at a gap mark and no header forms (final review D13).
    expect(appendTagged(half, "E01\nX", "490", 1000)).toEqual({ text: "ZCZC K[…]\nE01\nX", tags: [], last: "490" });
    // A finished line needs no mark: a header can't span lines.
    expect(appendTagged(appendTagged(none, "NNNN\n", "518", 1000), "ZCZC KE01", "490", 1000).text).toBe("NNNN\nZCZC KE01");
    // A message longer than the cap keeps its header (and tag) ahead of a gap mark.
    const long = appendTagged(none, `ZCZC KE01\n${"A".repeat(30)}`, "518", 20);
    expect(long.text.startsWith("ZCZC KE01[…]")).toBe(true);
    expect(long.tags).toEqual(["518"]);
    // Unknown origins stay null, and tags that ever fell short read as unknown.
    expect(appendTagged(none, msg, null, 1000).tags).toEqual([null]);
    expect(appendTagged({ text: msg, tags: [] }, msg, "490", 1000).tags).toEqual([null, "490"]);
  });

  // Value: protects=decoded text splits into messages at ZCZC and NNNN without losing a character; fails_when=text between messages is dropped, a message with a lost NNNN swallows the next one, or a message cut off at the end disappears; why_new=no message parsing before (#216); seam=none; no_claim=what the decoder emits (radio tests)
  it("splits text into messages", () => {
    const text = "OUT\nZCZC KA01\nONE\nNNNN\nnoise ZCZC KB02\nTWO\nZCZC KE03\nTHR";
    const segs = splitMessages(text);
    expect(segs.map((s) => (s.kind === "text" ? ["text", s.text] : [s.raw, s.body]))).toEqual([
      ["text", "OUT\n"],
      ["ZCZC KA01", "\nONE\nNNNN"],
      ["text", "\nnoise "],
      ["ZCZC KB02", "\nTWO\n"], // its NNNN was lost: it ends where the next starts
      ["ZCZC KE03", "\nTHR"], // still coming in
    ]);
    expect(segs.map((s) => (s.kind === "text" ? s.text : s.raw + s.body)).join("")).toBe(text);
    expect(splitMessages("")).toEqual([]);
    expect(splitMessages("no header")).toEqual([{ kind: "text", text: "no header" }]);
  });

  // Value: protects=the filter groups and never hides a message whose type wasn't read; fails_when=a type lands in the wrong group or an unread type gets a group; why_new=owner #216 filter; seam=none; no_claim=the panel's rendering (DecodePanel tests)
  it("groups types for the filter", () => {
    expect(["A", "L", "B", "E", "D", "C", "F", "Z"].map(groupOf)).toEqual([
      "nav",
      "nav",
      "wx-warning",
      "wx-forecast",
      "sar",
      "ice",
      "other",
      "other",
    ]);
    expect(groupOf(null)).toBeNull();
  });

  // Value: protects=each NAVTEX channel's dial sits 1.7 kHz below its listed frequency, so both tones land inside the USB passband; fails_when=the offset or a dial is wrong and the tones fall outside the passband; why_new=#216 owner decision on the offset; seam=none; no_claim=the page tuning it or turning the decoder on (page tests), which tone is mark (TODOS.md), propagation
  it("puts each channel's tones inside the USB passband", () => {
    expect(NAVTEX_CHANNELS.map((c) => [c.khz, c.dialKhz])).toEqual([
      [518, 516.3],
      [490, 488.3],
      [4209.5, 4207.8],
    ]);
    const [lo, hi] = PASSBANDS.usb;
    for (const c of NAVTEX_CHANNELS) {
      // The two tones sit 85 Hz either side of the listed frequency.
      const tonesHz = [-85, 85].map((d) => Math.round((c.khz - c.dialKhz) * 1000 + d));
      expect(tonesHz).toEqual([1615, 1785]);
      for (const t of tonesHz) expect(t > lo && t < hi).toBe(true);
    }
  });

  // Value: protects=trimmed NAVTEX text starts at a message's header when one is left, so a hidden type's body never surfaces headerless and unfiltered; fails_when=the trim is a plain cut, cuts past a header at the very front, drops text with no header in it, or loses the header of one message longer than the cap (#216 final review), drops a message still running at the cut whole once a later header is in view (#216 final review), or keeps one whose message ended (even where the cut lands on or splits its NNNN); why_new=#216 red team (4000-char buffer cut a header off); seam=none; no_claim=the buffer size (use-radio.test.ts)
  it("trims to the first whole message", () => {
    const msg = (t: string, n: string) => `ZCZC K${t}${n}\n${"X".repeat(20)}\nNNNN\n`;
    const text = msg("E", "01") + msg("A", "02") + msg("B", "03");
    expect(trimToMessage(text, text.length)).toBe(text);
    // The cut lands inside the first message's body: its header stays, ahead of a gap mark.
    expect(trimToMessage(text, text.length - 15)).toBe("ZCZC KE01[…]" + text.slice(15));
    // The cut lands exactly on a header: kept as is.
    expect(trimToMessage(text, text.length - msg("E", "01").length)).toBe(msg("A", "02") + msg("B", "03"));
    // One message longer than the cap: its header stays, ahead of a gap mark.
    expect(trimToMessage("ZCZC KE01\n" + "Y".repeat(50), 20)).toBe("ZCZC KE01[…]" + "Y".repeat(20));
    // ...and again on the next cut, so its type stays filterable.
    const once = trimToMessage("ZCZC KE01\n" + "Y".repeat(50), 20) + "Z".repeat(10);
    expect(trimToMessage(once, 20)).toBe("ZCZC KE01[…]" + "Y".repeat(10) + "Z".repeat(10));
    // A long message the next one follows keeps its header too, not dropped whole when that header comes in.
    const long = "ZCZC KA01\n" + "X".repeat(50) + "\nNNNN\n" + "ZCZC KE02\nYYYYY";
    expect(trimToMessage(long, 40)).toBe("ZCZC KA01[…]" + long.slice(-40));
    // A message that ended before the cut, or no header at all: the plain cut stands.
    expect(trimToMessage("ZCZC KE01\nX\nNNNN\n" + "Y".repeat(50), 20)).toBe("Y".repeat(20));
    // ...also when the cut lands on or inside its NNNN (at 13 to 16), which still ended it.
    const ended = "ZCZC KE01\nXX\nNNNN\n" + "Y".repeat(20);
    for (const cut of [13, 14, 15, 16]) expect(trimToMessage(ended, ended.length - cut)).toBe(ended.slice(cut));
    expect(trimToMessage("Y".repeat(50), 20)).toBe("Y".repeat(20));
  });

  // Value: protects=a message longer than the cap keeps its header when its text arrives a few characters at a time, as the service's 0.5 s batches send NAVTEX, so its type stays filterable; fails_when=a cut shorter than the kept header (the buffer starts at it) drops it and the body reads as unplaced text; why_new=the trim test's cuts are all 20+ characters, longer than any header (#216 /ship coverage audit); seam=none; no_claim=the real batch sizes on the air (radio service)
  it("keeps a long message's header when its text comes a few characters at a time", () => {
    const msg = "ZCZC KE01\n" + "0123456789".repeat(20);
    let buf = "";
    // About 3 to 4 characters per batch at NAVTEX's rate (session.py DECODED_INTERVAL_S).
    for (let i = 0; i < msg.length; i += 4) buf = trimToMessage(buf + msg.slice(i, i + 4), 40);
    expect(buf.startsWith("ZCZC KE01[…]")).toBe(true);
    expect(buf.endsWith(msg.slice(-20))).toBe(true); // the newest text stays
  });

  // Value: protects=a cut through a message's header never files that message's body under the header before it (whose NNNN was lost), so hiding forecasts can't hide a navigational warning; fails_when=the trim looks for the last header only in the text before the cut and misses one straddling it; why_new=no trim case cuts through a header (#216 /ship coverage audit); seam=none; no_claim=how often a fade loses NNNN on the air
  it("never files a message under the header before it when the cut lands in its header", () => {
    const text = "ZCZC KE01\nFAIR\nZCZC KA02\nWRECK AHEAD";
    for (const cut of [16, 18, 20]) {
      const kept = trimToMessage(text, text.length - cut);
      const types = splitMessages(kept).flatMap((s) => (s.kind === "message" ? [s.header.type] : []));
      expect(types, kept).not.toContain("E");
    }
  });

  // Value: protects=a damaged, foreign or blocked saved filter hides nothing it doesn't know and never throws, so the NAVTEX panel (and the page, which has no error boundary) still renders and the audio keeps playing; fails_when=the try/catch or the isGroup filter goes and a bad key throws in DecodePanel's state init or hides an unknown group; why_new=DecodePanel.test.tsx stores only valid values; seam=localStorage; no_claim=a full storage quota on save
  it("reads a bad or blocked saved filter as nothing hidden", () => {
    localStorage.setItem("skywave.navtexHidden", "{bad");
    expect([...loadHiddenGroups()]).toEqual([]);
    localStorage.setItem("skywave.navtexHidden", JSON.stringify("nav"));
    expect([...loadHiddenGroups()]).toEqual([]);
    localStorage.setItem("skywave.navtexHidden", JSON.stringify(["ice", "zzz", 7]));
    expect([...loadHiddenGroups()]).toEqual(["ice"]);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect([...loadHiddenGroups()]).toEqual([]);
  });
});
