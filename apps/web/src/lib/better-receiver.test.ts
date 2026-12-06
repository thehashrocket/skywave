import { describe, expect, it } from "vitest";
import { BETTER_SNR_DB, JUMP_KHZ, offerText, stationOnDial, suggestBetter, type PathContext, type SearchPick } from "./better-receiver";
import type { Receiver } from "./kiwi-list";
import { UTILITY_MAX_KM } from "./signal-rank";
import type { Transmitter } from "./signal-stations";
import { heldStationRow } from "./station-pages";

function rx(host: string, over: Partial<Receiver> = {}): Receiver {
  return {
    id: host,
    name: host.toUpperCase(),
    location: "",
    antenna: "",
    host,
    port: 8073,
    users: 0,
    usersMax: 8,
    snr: 20,
    minKhz: 0,
    maxKhz: 30_000,
    ...over,
  };
}

const here = rx("here", { snr: 10 });
const never = () => false;
const at = (freqKhz: number, anchorKhz: number | null, receivers: Receiver[], exclude: (r: Receiver) => boolean = never) =>
  suggestBetter({ receivers, playing: { host: "here", port: 8073 }, freqKhz, anchorKhz, exclude });

describe("suggestBetter", () => {
  // Value: protects=a receiver that can't tune the dial's frequency gets an offer at once, whatever the move; fails_when=the uncovered case waits on the jump or SNR gates; why_new=switch prompt; seam=none; no_claim=whether the Kiwi itself refuses the tune (it doesn't: the service checks a global range)
  it("offers the best covering receiver when the playing one can't tune the frequency", () => {
    const narrow = rx("here", { snr: 40, minKhz: 0, maxKhz: 10_000 });
    const s = at(15_000, 14_990, [narrow, rx("other", { snr: 5 })]);
    expect(s?.reason).toBe("uncovered");
    expect(s?.target.host).toBe("other");
  });

  // Value: protects=a stronger receiver is offered only after a real move and a real gap (the list's SNR isn't per-frequency, so either alone would nag); fails_when=either gate is dropped or the thresholds slip by one; why_new=switch prompt thresholds (owner: ≥1 MHz, ≥12 dB); seam=none; no_claim=whether the list's SNR predicts reception
  it("offers a much stronger receiver only after a big move", () => {
    const strong = rx("strong", { snr: 10 + BETTER_SNR_DB });
    expect(at(10_000 + JUMP_KHZ, 10_000, [here, strong])?.reason).toBe("stronger");
    expect(at(10_000 - JUMP_KHZ, 10_000, [here, strong])?.reason).toBe("stronger");
    expect(at(10_000 + JUMP_KHZ - 1, 10_000, [here, strong])).toBeNull();
    expect(at(10_000 + JUMP_KHZ, 10_000, [here, rx("strong", { snr: 10 + BETTER_SNR_DB - 1 })])).toBeNull();
  });

  // Value: protects=a broadcast the listener picked (no anchor) gets the stronger offer with no move, but still only with a 12 dB gap; fails_when=a null anchor is treated as 0 kHz or NaN, or skips the SNR gate too; why_new=stronger receiver offer missing after a Find a station pick; seam=none; no_claim=whether the list's SNR predicts reception
  it("offers a much stronger receiver for a picked broadcast without a move", () => {
    const strong = rx("strong", { snr: 10 + BETTER_SNR_DB });
    expect(at(10_000, null, [here, strong])?.reason).toBe("stronger");
    expect(at(10_000, null, [here, rx("strong", { snr: 10 + BETTER_SNR_DB - 1 })])).toBeNull();
  });

  // Value: protects=the gap the prompt reads out is whole dB, rounded down so it never claims more than the list says; fails_when=raw float arithmetic reaches the text ("14.299999999999997 dB"); why_new=conventions review; seam=none; no_claim=none beyond protects
  it("reports the gap in whole dB, rounded down", () => {
    const s = at(20_000, 5_000, [rx("here", { snr: 10.1 }), rx("strong", { snr: 24.4 })]);
    expect(s).toMatchObject({ reason: "stronger", gapDb: 14 });
  });

  // Value: protects=no offer is made on missing data: an unlisted (typed) receiver, or an unknown SNR on either side; fails_when=a null SNR reads as 0 or -1 and triggers "stronger", or an unlisted receiver gets offers; why_new=switch prompt; seam=none; no_claim=none beyond protects
  it("stays quiet without the data to judge", () => {
    expect(
      suggestBetter({
        receivers: [rx("strong", { snr: 40 })],
        playing: { host: "typed.example", port: 8073 },
        freqKhz: 20_000,
        anchorKhz: 5_000,
        exclude: never,
      }),
    ).toBeNull();
    expect(at(20_000, 5_000, [rx("here", { snr: null }), rx("strong", { snr: 40 })])).toBeNull();
    expect(at(20_000, 5_000, [here, rx("strong", { snr: null })])).toBeNull();
  });

  // Value: protects=the offer never names a receiver that's full, excluded (just refused, or dismissed), or the one already playing, and moves on to the next; fails_when=the target skips any of those filters, so accepting cuts audio for a refusal; why_new=switch prompt; seam=none; no_claim=the refusal memory itself (use-pick-best tests)
  it("skips full, excluded and playing receivers, and matches the host in any case", () => {
    const list = [
      rx("HERE", { snr: 10 }),
      rx("full", { snr: 50, users: 8 }),
      rx("refused", { snr: 45 }),
      rx("next", { snr: 30 }),
    ];
    const s = at(20_000, 5_000, list, (r) => r.host === "refused");
    expect(s?.target.host).toBe("next");
    expect(s?.playing.host).toBe("HERE");
    expect(at(20_000, 5_000, [here])).toBeNull();
  });
});

describe("suggestBetter with a signal station's transmitter", () => {
  const NARO_FOMINSK: Transmitter = { lat: 55.38, lon: 36.73, label: "Naro-Fominsk", confidence: "known" };
  // Noon over Japan: a path from Moscow west to London is dark at its midpoint,
  // one east to Novosibirsk still lit (as in signal-rank.test).
  const path: PathContext = { station: "The Buzzer", tx: NARO_FOMINSK, sun: { declination: 0, subsolarLon: 140 } };
  const london = rx("london", { snr: 5, lat: 51.5, lon: -0.12 });
  const novosibirsk = rx("novosibirsk", { snr: 40, lat: 55.0, lon: 82.9 });
  const sydney = rx("sydney", { snr: 40, lat: -33.9, lon: 151.2 });
  const near = rx("moscow", { snr: 40, lat: 55.75, lon: 37.62 });
  const playingAt = (host: string, khz: number, receivers: Receiver[], p: PathContext = path) =>
    suggestBetter({ receivers, playing: { host, port: 8073 }, freqKhz: khz, anchorKhz: khz, exclude: never, path: p });

  // Value: protects=a receiver too far from the transmitter to hear it gets an offer of a well-placed one at once (no 1 MHz move), even when its listed SNR is far higher; fails_when=the path offer is gated on the jump or on SNR, or the target is chosen by SNR; why_new=owner asked for transmitter-path offers so a Kiwi that will never hear a signal station is flagged; seam=none; no_claim=whether the path tests predict reception (#61 replay)
  it("offers a well-placed receiver when the one playing is too far, whatever its SNR", () => {
    const s = playingAt("sydney", 4_625, [sydney, london]);
    expect(s?.reason).toBe("path");
    expect(s?.target.host).toBe("london");
    expect(s?.reason === "path" && s.fault.kind).toBe("far");
    expect(offerText(s!, 4_625)).toMatch(
      /^SYDNEY is 1[34],\d{3} km from The Buzzer's transmitter, too far to hear it well\.$/,
    );
  });

  // Value: protects=a receiver in range but on a path with the wrong light for the frequency (daylight below 8 MHz) is offered one with a dark path, and the text says which light the frequency needs; fails_when=the light test is ignored, or "needs" is read backwards; why_new=transmitter-path offers; seam=none; no_claim=none beyond protects
  it("offers a dark path below 8 MHz when the one playing is in daylight", () => {
    const s = playingAt("novosibirsk", 4_625, [novosibirsk, london]);
    expect(s?.target.host).toBe("london");
    expect(s?.reason === "path" && s.fault).toEqual({ kind: "light", needs: "dark" });
    expect(offerText(s!, 4_625)).toContain("The path from The Buzzer to NOVOSIBIRSK is in daylight; 4,625 kHz needs darkness.");
  });

  // Value: protects=from 10 MHz up a receiver inside the skip zone is flagged as too near, and the offer says so in words; fails_when=the near and far faults are swapped, or the "near" sentence reads as "too far" or drops the frequency; why_new=transmitter-path offers; ship coverage audit added the near text; seam=none; no_claim=none beyond protects
  it("names the skip zone for a receiver too close on the high bands", () => {
    const lit: PathContext = { ...path, sun: { declination: 0, subsolarLon: 20 } };
    const s = playingAt("moscow", 15_000, [near, london], lit);
    expect(s?.reason === "path" && s.fault.kind).toBe("near");
    expect(offerText(s!, 15_000)).toMatch(
      /^MOSCOW is only \d{2,3} km from The Buzzer's transmitter, inside its skip zone on 15,000 kHz\.$/,
    );
  });

  // Value: protects=for a schedule broadcast (rules skipZone false) a nearby receiver on a sunlit high-band path gets no offer to leave, while a too-far one still does; fails_when=suggestBetter drops path.rules for the ranking or either fit; why_new=owner chose (2026-12-03) to drop the skip zone for broadcasts; seam=none; no_claim=whether the broadcaster is heard nearby
  it("doesn't call a nearby receiver inside the skip zone for a broadcast", () => {
    const broadcast: PathContext = { ...path, sun: { declination: 0, subsolarLon: 20 }, rules: { skipZone: false } };
    expect(playingAt("moscow", 15_000, [near, london], broadcast)).toBeNull();
    expect(playingAt("sydney", 15_000, [sydney, near], broadcast)?.target.host).toBe("moscow");
  });

  // Value: protects=a utility station's shorter reach (rules maxKm) flags a receiver past it as too far, in words that say so, and offers a nearer one, where the broadcaster rules call the same receiver well placed; fails_when=suggestBetter or signalFit drops maxKm, or faultOf still measures "far" from MAX_SIGNAL_KM and calls a 6,572 km receiver inside the skip zone; why_new=owner chose a 4,000 km reach for USB utility stations (New York Radio heard as static on FREITAL, 2026-12-03); seam=none; no_claim=whether 4,000 km is the true reach of any one station
  it("calls a receiver past a utility station's reach too far, where a broadcaster's reaches it", () => {
    const barnegat: Transmitter = { lat: 39.75, lon: -74.3917, label: "USA-bg", confidence: "known" };
    // About 19:30 UTC on 3 December: the Freital path's midpoint over the Atlantic is dark.
    const sun = { declination: -22, subsolarLon: -112 };
    const freital = rx("freital", { snr: 30, lat: 51.0, lon: 13.65 });
    const montreal = rx("montreal", { snr: 10, lat: 45.5, lon: -73.6 });
    const nyRadio: PathContext = { station: "New York Radio", tx: barnegat, sun, rules: { skipZone: false, maxKm: UTILITY_MAX_KM } };
    const s = playingAt("freital", 6_640, [freital, montreal], nyRadio);
    expect(s?.target.host).toBe("montreal");
    expect(s?.reason === "path" && s.fault.kind).toBe("far");
    expect(offerText(s!, 6_640)).toBe("FREITAL is 6,572 km from New York Radio's transmitter, too far to hear it well.");
    expect(playingAt("freital", 6_640, [freital, montreal], { ...nyRadio, rules: { skipZone: false } })).toBeNull();
  });

  // Value: protects=from 10 MHz up a receiver in range on a dark path is offered one with a sunlit path, and the text says the frequency needs daylight; fails_when=faultOf reads "needs" from the wrong band edge (says darkness above 10 MHz) or the text swaps daylight and darkness; why_new=only the below-8 MHz light fault was tested (ship coverage audit); seam=none; no_claim=whether the light test predicts reception (#61 replay)
  it("offers a sunlit path from 10 MHz up when the one playing is in darkness", () => {
    const s = playingAt("london", 15_000, [london, novosibirsk]);
    expect(s?.target.host).toBe("novosibirsk");
    expect(s?.reason === "path" && s.fault).toEqual({ kind: "light", needs: "day" });
    expect(offerText(s!, 15_000)).toContain("The path from The Buzzer to LONDON is in darkness; 15,000 kHz needs daylight.");
  });

  // Value: protects=no path offer when the receiver playing passes as many path tests as the best other one (listed SNR doesn't count), or when either has no position; fails_when=a stronger-SNR receiver is offered with a station on the dial, or a receiver with no position is judged badly placed; why_new=transmitter-path offers; seam=none; no_claim=none beyond protects
  it("stays quiet when the one playing is as well placed, or nothing says where it is", () => {
    const dublin = rx("dublin", { snr: 60, lat: 53.35, lon: -6.26 });
    expect(playingAt("london", 4_625, [london, dublin, novosibirsk])).toBeNull();
    expect(playingAt("nowhere", 4_625, [rx("nowhere", { snr: 0 }), london])).toBeNull();
  });

  // Value: protects=a receiver with no position, with a station on the dial, still gets the listed-stronger offer after a real move (the path can't judge it), and not without the move; fails_when=the path branch returns null for an unplaced receiver instead of falling back, or the fallback skips the move rule; why_new=owner chose (2026-12-03) to keep the stronger offer for receivers with no position (round-2 review); seam=none; no_claim=none beyond protects
  it("falls back to the listed-stronger rule when the one playing has no position", () => {
    const list = [rx("nowhere", { snr: 0 }), rx("strong", { snr: 20, lat: 51.5, lon: -0.12 })];
    const moved = suggestBetter({ receivers: list, playing: { host: "nowhere", port: 8073 }, freqKhz: 4_625, anchorKhz: 3_000, exclude: never, path });
    expect(moved).toMatchObject({ reason: "stronger", gapDb: 20, target: { host: "strong" } });
    expect(playingAt("nowhere", 4_625, list)).toBeNull();
  });
});

describe("stationOnDial", () => {
  const sites = { "D-n": { lat: 52.6, lon: 13.4 }, "UAE-d": { lat: 24.4, lon: 54.5, group: true as const } };
  const tx = { lat: 40.68, lon: -105.04, label: "Fort Collins", confidence: "known" as const };
  const catalog = (slug: string) => (slug === "wwv" ? { slug, name: "WWV", tx } : slug === "notx" ? { slug, name: "No TX" } : undefined);
  // 9,500 kHz is in a broadcast band, so Find a station tunes it in AM: a broadcaster.
  const pick = (station: string, mode: "am" | "usb" = "am"): SearchPick => ({ station, khz: 6_640, mode });
  const eibi = (station: string, site?: string, khz = 9_500) => ({ station, source: "eibi", khz, lang: "E", ...(site && { site }) });

  // Value: protects=a lone EiBi broadcaster is judged from its placed site (a group as approx), even if its slug's catalog entry has no tx; a catalog station from its own; fails_when=the site key or group flag is ignored, the catalog's transmitter loses to the row's, or an EiBi row with a tx-less slug gets no site; why_new=owner opened EiBi sites to the page for path offers; seam=none; no_claim=whether EiBi's site is the one transmitting
  it("finds the transmitter of the one station on the dial", () => {
    // EiBi row matched to a catalog station without a transmitter: its placed site still counts.
    expect(stationOnDial([{ station: "No TX", slug: "notx", source: "eibi", site: "D-n", khz: 9_500, lang: "E" }], sites, catalog)?.slug).toBe("eibi:No TX@D-n");
    expect(stationOnDial([eibi("DW", "D-n")], sites, catalog)).toEqual({
      slug: "eibi:DW@D-n",
      name: "DW",
      tx: { lat: 52.6, lon: 13.4, label: "D-n", confidence: "known" },
      rules: { skipZone: false },
    });
    expect(stationOnDial([eibi("AWR", "UAE-d"), eibi("AWR", "UAE-d")], sites, catalog)?.tx.confidence).toBe("approx");
    expect(stationOnDial([{ station: "WWV", slug: "wwv", source: "catalog", khz: 10_000, lang: "" }], sites, catalog)?.tx).toBe(tx);
  });

  // Value: protects=no path context when it's unclear which transmitter is heard: two stations on the frequency, one station's rows on different sites, an unplaced or missing site, or a catalog station without a transmitter; fails_when=the first row wins on a shared frequency, or an unknown key is looked up anyway; why_new=path offers for EiBi; seam=none; no_claim=none beyond protects
  it("stays out when the transmitter isn't clear", () => {
    expect(stationOnDial([], sites, catalog)).toBeNull();
    expect(stationOnDial([eibi("DW", "D-n"), eibi("VOA", "D-n")], sites, catalog)).toBeNull();
    expect(stationOnDial([eibi("DW", "D-n"), eibi("DW", "UAE-d")], sites, catalog)).toBeNull();
    expect(stationOnDial([eibi("DW", "D-x")], sites, catalog)).toBeNull();
    expect(stationOnDial([eibi("DW")], sites, catalog)).toBeNull();
    expect(stationOnDial([eibi("DW", "D-n")], undefined, catalog)).toBeNull();
    expect(stationOnDial([{ station: "No TX", slug: "notx", source: "priyom", khz: 9_500, lang: "" }], sites, catalog)).toBeNull();
  });

  // Value: protects=a DRM listing ("… DIGITAL"), which no KiwiSDR decodes, is never the station the page names, even alone on the dial at a placed site, so Pick best ranks it by listed SNR and the report names no station (the server refuses DRM keys); a DRM listing beside another station still leaves the dial unnamed, as before; fails_when=a lone DRM listing is ranked by its site and sent as "eibi:… DIGITAL@<site>" (stored as refused, read as an old-copy refusal), or the analogue station beside one becomes named; why_new=run 16 specialist review, owner chose the page skip DRM too (2026-12-05); seam=none; no_claim=whether EiBi's DIGITAL suffix marks every DRM listing
  it("never names a DRM listing", () => {
    expect(stationOnDial([eibi("DW DIGITAL", "D-n")], sites, catalog)).toBeNull();
    expect(stationOnDial([eibi("DW DIGITAL", "D-n"), eibi("DW DIGITAL", "D-n")], sites, catalog)).toBeNull();
    expect(stationOnDial([eibi("DW", "D-n"), eibi("DW DIGITAL", "D-n")], sites, catalog)).toBeNull();
    expect(stationOnDial([eibi("DW", "D-n")], sites, catalog)?.slug).toBe("eibi:DW@D-n");
  });

  // Value: protects=on a shared frequency the station picked in Find a station is judged from its own site, and a pick not on the air there changes nothing; fails_when=the picked name is ignored (shared frequency stays null) or a stale pick hides the frequency's one station; why_new=owner chose (2026-12-03) that a Find a station pick wins on a shared frequency (New York Radio and San Francisco Radio on 6640 kHz); seam=none; no_claim=whether the picked station is the one audible
  it("judges the station picked in Find a station on a shared frequency", () => {
    const shared = [eibi("DW", "D-n"), eibi("AWR", "UAE-d")];
    expect(stationOnDial(shared, sites, catalog)).toBeNull();
    expect(stationOnDial(shared, sites, catalog, pick("AWR"))?.slug).toBe("eibi:AWR@UAE-d");
    expect(stationOnDial([eibi("DW", "D-n")], sites, catalog, pick("VOA"))?.slug).toBe("eibi:DW@D-n");
  });

  // Value: protects=a held station's other spellings on the air there (the ones its station page covers, EiBi rows only) count as that station, so two spellings at one site still rank by it and its key names the held spelling, while two sites, another station, or a catalog row whose name folds alike stay apart, and a DRM listing (no KiwiSDR decodes it) is never an analogue hold's spelling nor the reverse (#61 run 12, Codex P1); fails_when=a DRM listing counts as the held station, held rows match the exact spelling only (a second spelling makes the dial look shared, or ranks by one spelling's rows), the key takes the first row's spelling, or folding pulls in other stations or catalog rows; why_new=Codex final review of run 11 (a station page holds its first spelling), owner chose to hold the whole group 2026-12-05; seam=none; no_claim=which spellings EiBi lists at once
  it("counts a held station's other spellings as that station", () => {
    const held = { ...pick("Radio Free Asia"), khz: 9_500 };
    expect(stationOnDial([eibi("R. Free Asia", "D-n"), eibi("Radio Free Asia", "D-n")], sites, catalog, held)?.slug).toBe(
      "eibi:Radio Free Asia@D-n",
    );
    expect(stationOnDial([eibi("RADIO FREE ASIA", "D-n"), eibi("Radio Free Asia", "D-n")], sites, catalog, held)?.slug).toBe(
      "eibi:Radio Free Asia@D-n",
    );
    // Two sites are still unclear; another station isn't the held one's spelling.
    expect(stationOnDial([eibi("RADIO FREE ASIA", "D-n"), eibi("Radio Free Asia", "UAE-d")], sites, catalog, held)).toBeNull();
    expect(stationOnDial([eibi("Radio Free Asia", "D-n"), eibi("VOA", "UAE-d")], sites, catalog, held)?.slug).toBe(
      "eibi:Radio Free Asia@D-n",
    );
    // Without a hold each spelling is its own station, as before.
    expect(stationOnDial([eibi("RADIO FREE ASIA", "D-n"), eibi("Radio Free Asia", "D-n")], sites, catalog)).toBeNull();
    // A DRM listing shares the page but isn't the analogue hold's spelling (no KiwiSDR decodes it),
    // nor is an analogue row a DRM hold's.
    expect(stationOnDial([eibi("RADIO FREE ASIA DIGITAL", "UAE-d"), eibi("Radio Free Asia", "D-n")], sites, catalog, held)?.slug).toBe(
      "eibi:Radio Free Asia@D-n",
    );
    expect(heldStationRow({ station: "BBC DIGITAL", source: "eibi" }, "BBC")).toBe(false);
    expect(heldStationRow({ station: "BBC", source: "eibi" }, "BBC DIGITAL")).toBe(false);
    expect(heldStationRow({ station: "BBC DIGITAL", source: "eibi" }, "#BBC DIGITAL")).toBe(true);
    // A catalog row whose name folds alike isn't pulled in.
    const wwvHeld = { ...pick("WWV"), khz: 9_500 };
    expect(stationOnDial([eibi("WWV", "D-n"), { station: "wwv", slug: "wwv", source: "catalog", khz: 9_500, lang: "" }], sites, catalog, wwvHeld)?.slug).toBe(
      "eibi:WWV@D-n",
    );
  });

  // Value: protects=a picked station's reach follows the mode Find a station tuned for the clicked row, not its first schedule row's; fails_when=the utility test reads rows[0] (a CW or AM first row hides a USB pick, or a USB first row shortens an AM pick); why_new=/ship adversarial review (2026-12-03), owner chose the fix; seam=none; no_claim=which row the listener clicked
  it("judges a picked station's reach by the mode Find a station tuned", () => {
    const rows = [eibi("New York Radio", "D-n", 6_640), eibi("San Francisco R. LDOC", "UAE-d", 6_640)];
    expect(stationOnDial(rows, sites, catalog, pick("New York Radio", "usb"))?.rules).toEqual({ skipZone: false, maxKm: UTILITY_MAX_KM });
    expect(stationOnDial(rows, sites, catalog, pick("New York Radio", "am"))?.rules).toEqual({ skipZone: false });
    // Not on the air there: the one station's own row decides, as without a pick.
    expect(stationOnDial([eibi("DW", "D-n")], sites, catalog, pick("VOA", "usb"))?.rules).toEqual({ skipZone: false });
  });

  // Value: protects=an EiBi row Find a station tunes in USB (aircraft and ship bands), or one whose row gives USB, gets the utility reach; a broadcast-band row keeps the broadcaster's; fails_when=the mode test is skipped, reads the wrong frequency, or ignores a row's own mode; why_new=owner chose (2026-12-03) USB-tuned rows as utility stations with a 4,000 km reach; seam=clickMode (station-search) real; no_claim=that every USB row is low power
  it("gives a USB-tuned row a utility station's reach", () => {
    expect(stationOnDial([eibi("New York Radio", "D-n", 6_640)], sites, catalog)?.rules).toEqual({ skipZone: false, maxKm: UTILITY_MAX_KM });
    expect(stationOnDial([{ ...eibi("Odd", "D-n"), mode: "usb" as const }], sites, catalog)?.rules).toEqual({ skipZone: false, maxKm: UTILITY_MAX_KM });
    expect(stationOnDial([eibi("DW", "D-n")], sites, catalog)?.rules).toEqual({ skipZone: false });
  });
});
