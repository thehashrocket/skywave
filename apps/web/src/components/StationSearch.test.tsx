// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Broadcast } from "@/lib/eibi";
import { TAB_IDS } from "@/lib/listen-tabs";
import { ListenTabs } from "./ListenTabs";
import { PHONE_ROWS } from "./SignalList";
import { ANNOUNCE_DELAY_MS, FILTERS_KEY, PAGE_ROWS, type SearchSchedule, StationSearch } from "./StationSearch";

/** Saved filters that hide nothing. */
const saveNoFilters = () => localStorage.setItem(FILTERS_KEY, JSON.stringify({ area: "", languages: [], nonVoice: true }));

// A returning listener with no filter on, so no test depends on the machine's time
// zone. A first visit, with nothing saved, has its own tests at the end (#293).
beforeEach(saveNoFilters);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

/** Thursday 19 November 2026, 12:00 UTC. */
const NOW = Date.UTC(2026, 10, 19, 12, 0);

const b = (station: string, khz: number, start: number, end: number, more: Partial<Broadcast> = {}): Broadcast => ({
  khz,
  start,
  end,
  days: "",
  station,
  lang: "E",
  target: "Eu",
  ...more,
});

const SCHEDULE: SearchSchedule = {
  season: "b26",
  targetNames: { Eu: "Europe", SAs: "South Asia", ENA: "Eastern North America" },
  broadcasts: [
    b("BBC", 9410, 660, 780), // on now
    b("BBC", 12095, 660, 780, { target: "SAs" }),
    b("BBC", 12095, 660, 780, { target: "ENA" }),
    b("BBC", 6195, 1080, 1140), // 18:00
    b("Shannon Volmet", 8957, 660, 780, { target: "" }),
    b("NHK Radio Japan", 9750, 0, 60, { days: "Sa" }),
    b("NHK World", 6000, 0, 60, { days: "Sa" }),
  ],
};

type Props = Parameters<typeof StationSearch>[0];

function show(over: Partial<Props> = {}) {
  const props: Props = {
    schedule: SCHEDULE,
    loadFailed: false,
    onRetry: vi.fn(),
    clock: NOW,
    freqKhz: 9410,
    strong: null,
    idle: false,
    onTune: vi.fn(),
    onPickBest: vi.fn(),
    ...over,
  };
  const view = render(<StationSearch {...props} />);
  const field = screen.getByLabelText("Station name") as HTMLInputElement;
  const type = (text: string) => fireEvent.change(field, { target: { value: text } });
  const announced = () => view.container.querySelector(".visually-hidden[role=status]")!.textContent!.trim();
  const rerender = (more: Partial<Props>) => view.rerender(<StationSearch {...props} {...more} />);
  return { props, field, type, announced, rerender, view };
}

/** What an empty field says over SCHEDULE at NOW. */
const BROWSE = "3 broadcasts on now, 49 to 19 m first. Type a name to find one station.";

const areaSelect = () => screen.getByLabelText("Aimed at") as HTMLSelectElement;
const pickArea = (value: string) => fireEvent.change(areaSelect(), { target: { value } });
const languagesButton = () => screen.getByRole("button", { name: /^Languages / });
const panelOptions = () => [...document.querySelectorAll(".language-option")].map((l) => l.textContent);

/** Shows the section and picks an area, for tests that only need the save. */
function pickAreaAfterShow(value: string) {
  show();
  pickArea(value);
}

/** The time zone the browser reports, for a first visit's guess. */
const realOptions = Intl.DateTimeFormat().resolvedOptions();
function browserZone(timeZone: string) {
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ ...realOptions, timeZone });
}

/** The visible status line (not live; the hidden live region repeats it). */
const statusLine = () => document.querySelector(".station-search-status")!.textContent;

const rowNames = () => screen.queryAllByRole("button", { name: /kHz/ }).map((r) => r.getAttribute("aria-label"));

describe("StationSearch", () => {
  // Value: protects=a Priyom RTTY slot found by name reads with Priyom's listed frequency first and then its dial ("17,532" then "RTTY · dial 17,529.875 USB"), says the same to a screen reader, and a click tunes the dial in USB (owner, #148); fails_when=search shows only the dial, loses the listed frequency, or tunes the listed frequency; why_new=pass-2 review: search rows lacked the owner's format; seam=none (a merged-schedule row given directly); no_claim=what the merge builds (on-air tests)
  it("shows an RTTY slot by Priyom's frequency, then the dial it tunes", () => {
    const f06 = {
      ...b("F06", 17_529.875, 720, 730),
      lang: "-TY",
      target: "",
      source: "priyom" as const,
      mode: "usb" as const,
      listedKhz: 17_532,
    };
    const { type, props } = show({ schedule: { ...SCHEDULE, broadcasts: [...SCHEDULE.broadcasts, f06] } });
    type("F06");
    const row = screen.getByRole("button", { name: /^17,532 kHz RTTY, dial 17,529\.875 USB, F06/ });
    expect(row.querySelector(".preset-freq")!.textContent).toBe("17,532");
    expect(row.querySelector(".station-band")!.textContent).toBe("SW 16 m");
    expect(row.textContent).toContain("RTTY · dial 17,529.875 USB");
    fireEvent.click(row);
    expect(props.onTune).toHaveBeenCalledWith(17_529.875, "usb", "F06");
  });

  // Value: protects=every state before results says what's happening: loading (field off) until both the schedule and the page's clock are in, a failed load with Try again (outside the live region) that keeps typed text, and the empty field's hint; fails_when=a failed load says "Loading" forever, retry is missing, the empty section is blank, or the field opens before the clock is set (results worked out for 1970); why_new=design review 3A, 5A and the eng re-check error state; clock-null case added by the /ship coverage audit; seam=none; no_claim=react-query's retry timing
  it("says what's happening before there are results", () => {
    const loading = show({ schedule: undefined });
    expect(loading.field.disabled).toBe(true);
    expect(statusLine()).toBe("Loading the schedule…");
    cleanup();
    const noClock = show({ clock: null });
    expect(noClock.field.disabled).toBe(true);
    expect(statusLine()).toBe("Loading the schedule…");
    cleanup();
    const failed = show({ schedule: undefined, loadFailed: true });
    expect(statusLine()).toBe("Couldn't load the station schedule.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(failed.props.onRetry).toHaveBeenCalledTimes(1);
    cleanup();
    show();
    // An empty field lists what's on now, 49 to 19 m first and what's outside the broadcast bands last (#109/#110 eng D1, design 2A, 5A, 9A).
    expect(statusLine()).toBe(BROWSE);
    expect(rowNames().map((n) => n!.match(/^[\d,.]+ kHz( USB)?/)![0])).toEqual([
      "9,410 kHz",
      "12,095 kHz",
      "8,957 kHz USB",
    ]);
    expect(screen.getByRole("heading", { name: "Outside the broadcast bands" })).toBeTruthy();
  });

  // Value: protects=an empty result says why: no name matched (quoting the query) versus one or several stations not scheduled in the next 24 hours; fails_when=a correctly typed station that's off today gets the spelling hint; why_new=design review 4A; seam=none; no_claim=none beyond protects
  it("tells a spelling miss from a station that's off", () => {
    const { type } = show();
    type("zzz");
    expect(statusLine()).toBe("No station named “zzz” in this season's schedule. Try part of the name.");
    type("radio japan");
    expect(statusLine()).toBe("NHK Radio Japan isn't scheduled in the next 24 hours.");
    type("nhk");
    expect(statusLine()).toBe("None of the 2 matching stations are scheduled in the next 24 hours.");
  });

  // Value: protects=rows read and speak as designed: the totals line, on-now rows first, a later row's time and wait, every target name joined, the mode only off AM, "Strong here" only on an on-now row this receiver's scan heard within 0.5 kHz, the tuned row as aria-current, and a click tuning in the row's mode; fails_when=a target is dropped, Strong shows on a later row or another frequency, a USB row says nothing, the tuned row is colour-only, or a click tunes AM everywhere; why_new=station search D1, D2, D11, design 2A, 7A, 8A, 9A, 14A, 15B, re-check D4; seam=none; no_claim=visual layout
  it("lists broadcasts with their time, targets, mode and Strong tag", () => {
    const { type, props } = show({
      strong: [
        { freqKhz: 12095.3, snrDb: 30, band: "25m" },
        { freqKhz: 6195, snrDb: 25, band: "49m" },
      ],
    });
    type("bbc volmet");
    expect(rowNames()).toEqual([]);
    type("bbc");
    expect(statusLine()).toBe("3 broadcasts: 2 on now, 1 later in the next 24 hours.");
    expect(rowNames()).toEqual([
      "9,410 kHz, BBC, English, on now, to Europe, broadcaster, 31 meter band",
      "12,095 kHz, BBC, English, on now, to South Asia, Eastern North America, strong here, broadcaster, 25 meter band",
      "6,195 kHz, BBC, English, starts 18:00 UTC, in 6 h, to Europe, broadcaster, 49 meter band",
    ]);
    expect(screen.getByRole("button", { name: /^9,410 kHz/ }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("button", { name: /^12,095 kHz/ }).getAttribute("aria-current")).toBeNull();
    expect(screen.getAllByText("Strong here")).toHaveLength(1);
    type("volmet");
    expect(rowNames()).toEqual(["8,957 kHz USB, Shannon Volmet, English, on now, utility station, shortwave"]);
    fireEvent.click(screen.getByRole("button", { name: /^8,957 kHz/ }));
    expect(props.onTune).toHaveBeenCalledWith(8957, "usb", "Shannon Volmet");
    type("bbc");
    fireEvent.click(screen.getByRole("button", { name: /^12,095 kHz/ }));
    expect(props.onTune).toHaveBeenLastCalledWith(12095, "am", "BBC");
  });

  // Value: protects=#129 each row links its station's page beside (not inside) the row's button, in a new tab with no opener or referrer (this page's URL can name a receiver), and a catalog station's row goes straight to its /signals page; fails_when=the link nests in the button (invalid, and clicking it would also tune), opens in the listening tab, leaks the URL, or points at a redirect; why_new=#129 links; seam=none; no_claim=layout
  it("links each row's station page in a new tab", () => {
    const { type } = show({
      schedule: { ...SCHEDULE, broadcasts: [...SCHEDULE.broadcasts, b("WWV Colorado (m.ann.)", 10000, 0, 1440)] },
    });
    type("bbc");
    const links = screen.getAllByRole("link", { name: "BBC: station page (opens in a new tab)" });
    expect(links).toHaveLength(3);
    for (const a of links) {
      expect(a.getAttribute("href")).toBe("/stations/bbc");
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
      expect(a.closest("button")).toBeNull();
    }
    type("wwv");
    expect(screen.getAllByRole("link", { name: /station page/ })[0]!.getAttribute("href")).toBe("/signals/wwv");
  });

  // Value: protects=Escape empties the field and its results in every browser, back to the hint; fails_when=the Escape handler is dropped or checks the wrong key, so browsers that don't clear a search field on Escape keep the old results; why_new=StationSearch's onKeyDown had no test (/ship coverage audit); seam=none; no_claim=the browser's own clearing of type=search fields
  it("clears the search on Escape", () => {
    const { type, field } = show();
    type("bbc");
    expect(rowNames()).toHaveLength(3);
    fireEvent.keyDown(field, { key: "Escape" });
    expect(field.value).toBe("");
    expect(rowNames()).toHaveLength(3);
    expect(statusLine()).toBe(BROWSE);
  });

  // Value: protects=with a language picked and non-voice included, the status line says non-voice rows are in the list too (they match no language), and browse rows drop the visible "on now" the status line already says while keeping it in their spoken label and in name-search rows; fails_when=the line reads "in English" over aircraft-data rows, or browse rows repeat "on now" (cutting off names) or lose it for screen readers; why_new=#116 (design critique 2026-11-23); seam=none; no_claim=column widths (CSS, not run in jsdom)
  it("names included non-voice and doesn't repeat on now while browsing", () => {
    const { type, view } = show();
    const visibleWhen = () => [...view.container.querySelectorAll(".station-when")].map((w) => w.textContent);
    expect(view.container.querySelector(".station-search")!.hasAttribute("data-browse")).toBe(true);
    expect(visibleWhen()).toEqual(["", "", "USB"]);
    expect(rowNames()[0]).toBe("9,410 kHz, BBC, English, on now, to Europe, broadcaster, 31 meter band");
    fireEvent.click(languagesButton());
    fireEvent.click(screen.getByLabelText("English"));
    expect(statusLine()).toBe(
      "3 broadcasts on now in English (plus non-voice), 49 to 19 m first. Type a name to find one station.",
    );
    fireEvent.click(screen.getByLabelText("Include non-voice (time signals, Morse, data)"));
    expect(statusLine()).toMatch(/^3 broadcasts on now in English with non-voice hidden,/);
    type("bbc");
    expect(view.container.querySelector(".station-search")!.hasAttribute("data-browse")).toBe(false);
    expect(visibleWhen()).toEqual(["on now", "on now", "18:00 UTCin 6 h"]);
  });

  // Value: protects=with one language picked, a row in that language shows the station name alone so the ellipsis cuts less of it, while non-voice kinds, other languages and the spoken label keep their text; fails_when=the language is dropped with zero or several languages picked, dropped from the accessible name, or a "Time signal" or "Digital data" label is dropped with it; why_new=design critique 2026-11-27: every row ended in the language the filter already named; seam=filtering and ordering are station-search.ts's tests; no_claim=does not check how much of a long name fits at a given width
  it("doesn't repeat the one picked language on its rows", () => {
    const broadcasts = [
      ...SCHEDULE.broadcasts,
      b("WBCQ The Planet", 7490, 660, 780, { target: "ENA" }),
      b("WWV", 10_000, 660, 780, { lang: "-TS", target: "" }),
      b("NSS US Navy", 4_285, 660, 780, { lang: "-TY", target: "" }),
      b("RFI", 11_700, 660, 780, { lang: "F,E" }),
      b("E11", 5_810, 660, 780, { unconfirmed: true }),
    ];
    const { view } = show({ schedule: { ...SCHEDULE, broadcasts } });
    const names = () => [...view.container.querySelectorAll(".signal-station-name")].map((n) => n.textContent);
    const pick = (name: string) => {
      fireEvent.click(languagesButton());
      fireEvent.click(screen.getByLabelText(name));
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    };
    const kinds = ["WWV · Time signal", "NSS US Navy · Digital data", "RFI · French, English"];
    // No language picked: every row names its language, as before.
    expect(names()).toEqual(expect.arrayContaining(["WBCQ The Planet · English", ...kinds]));

    pick("English");
    expect(names()).toEqual(expect.arrayContaining(["WBCQ The Planet", "BBC", "Shannon Volmet", ...kinds]));
    expect(names()).toContain(`E11 (season schedule, not confirmed)`);
    expect(names().filter((n) => n!.endsWith("· English"))).toEqual([]);
    // A screen reader hears one row at a time, without the filter beside it.
    expect(rowNames().some((n) => n!.startsWith("12,095 kHz, BBC, English, on now, to South Asia"))).toBe(true);
    expect(view.container.querySelector("[data-current] .signal-station-name")!.textContent).toBe("BBC");

    pick("French");
    expect(names()).toEqual(expect.arrayContaining(["WBCQ The Planet · English", "BBC · English", ...kinds]));
  });

  // Value: protects=names from a schedule cached before this deploy show tidied in rows as in the area filter, and the filter's "(beam heading)" option suffix stays out of the status line, which uses the bare name; fails_when=a row says "to Taiwan *" beside a "Taiwan" option, or the status reads "to West-northwest (beam heading)"; why_new=/ship review of PR #119 (#117 follow-up); seam=none; no_claim=react-query's cache lifetime
  it("tidies cached target names in rows and keeps option labels out of the status line", () => {
    const cached: SearchSchedule = {
      ...SCHEDULE,
      targetNames: { ...SCHEDULE.targetNames, TWN: "Taiwan *", WNW: "West-northwest" },
      broadcasts: [b("RTI", 9735, 660, 780, { target: "TWN" }), b("CNR1", 9800, 660, 780, { lang: "M", target: "WNW" })],
    };
    show({ schedule: cached });
    expect(rowNames()).toContain("9,735 kHz, RTI, English, on now, to Taiwan, broadcaster, 31 meter band");
    const options = [...areaSelect().options].map((o) => o.textContent);
    expect(options).toContain("Taiwan");
    expect(options).toContain("West-northwest (beam heading)");
    pickArea("code:WNW");
    expect(statusLine()).toMatch(/^1 broadcast on now to West-northwest,/);
  });

  // Value: protects=a row shows its band under the frequency ("SW 31 m", "SW" between the meter bands, "MW", "LW") and an icon for what sort of station it is, says both in its spoken label, shows no icon where the schedule doesn't say, and the key names every icon in words; fails_when=the band goes by the dial of an RTTY slot or a ham bulletin on 3,900 kHz reads as a broadcaster, a jammer gets an icon, a kind is only in the icon, or the key shows over an empty list; why_new=Jason asked for band labels and signal icons (2026-12-23); seam=none; no_claim=how each station is sorted (signal-kind tests), or the drawings
  it("labels each row's band and what sort of station it is", () => {
    const { type, view } = show({
      schedule: {
        ...SCHEDULE,
        broadcasts: [
          b("BBC", 9410, 660, 780, { target: "" }),
          b("BBC", 1413, 660, 780, { target: "" }),
          b("Shannon Volmet", 8957, 660, 780, { target: "" }),
          b("DCF77 Mainflingen", 77.5, 660, 780, { lang: "-TS", target: "" }),
          b("NZART Official Broadc.", 3900, 660, 780, { target: "" }),
          b("CNR1 Jammer/Firedrake", 7280, 660, 780, { lang: "M", target: "" }),
        ],
      },
    });
    const rows = [...view.container.querySelectorAll(".preset-tune")].map((row) => [
      row.querySelector(".preset-freq")!.textContent,
      row.querySelector(".station-band")!.textContent,
      row.querySelector(".station-second .kind-icon")?.getAttribute("data-kind"),
      row.getAttribute("aria-label")!.split("on now")[1],
    ]);
    expect(rows).toEqual([
      ["7,280", "SW 41 m", undefined, ", 41 meter band"],
      ["9,410", "SW 31 m", "broadcast", ", broadcaster, 31 meter band"],
      ["3,900", "SW 75 m", "ham", ", ham station, 75 meter band"],
      ["77.5", "LW", "utility", ", utility station, long wave"],
      ["1,413", "MW", "broadcast", ", broadcaster, medium wave"],
      ["8,957", "SW", "utility", ", utility station, shortwave"],
    ]);
    // Under the name, on rows with no route too, so the name has its line to itself.
    expect(view.container.querySelector(".signal-station .kind-icon")).toBeNull();
    const key = screen.getByRole("list", { name: "What the station icons mean" });
    expect([...key.querySelectorAll("li")].map((li) => li.textContent!.trim())).toEqual([
      "Broadcaster",
      "Ham",
      "Utility (ships, aircraft, weather, time signals, numbers stations)",
      "No icon: the schedule doesn’t say",
    ]);
    type("zzz");
    expect(screen.queryByRole("list", { name: "What the station icons mean" })).toBeNull();
  });

  // Value: protects=#263 a Find a station row names the broadcaster's country beside the station and, on the second line, a relay site's country before the target ("from Cyprus to Europe"), a domestic one once, and none for a code with no name; fails_when=the site country is shown as the station's, a raw code shows, or the spoken label leaves the country out; why_new=new copy; seam=none; no_claim=that the station is on the air
  it("names each row's country and a relay site's", () => {
    const placed: SearchSchedule = {
      ...SCHEDULE,
      countryNames: { G: "United Kingdom", CYP: "Cyprus", ROU: "Romania" },
      broadcasts: [
        b("BBC", 9410, 660, 780, { country: "G", siteCountry: "CYP" }),
        b("Radio Romania", 9500, 660, 780, { country: "ROU" }),
        b("Mystery", 9600, 660, 780, { country: "XYZ" }),
      ],
    };
    show({ schedule: placed });
    expect(rowNames()).toEqual([
      "9,410 kHz, BBC (United Kingdom), English, on now, from Cyprus, to Europe, broadcaster, 31 meter band",
      "9,500 kHz, Radio Romania (Romania), English, on now, to Europe, broadcaster, 31 meter band",
      "9,600 kHz, Mystery, English, on now, to Europe, broadcaster, 31 meter band",
    ]);
    expect(screen.getByText("BBC (United Kingdom) · English")).toBeTruthy();
    expect(screen.getByText("from Cyprus to Europe")).toBeTruthy();
  });

  // Value: protects=a schedule cached from a server older than this deploy (no targetNames) still lists rows, just without a "to" line; fails_when=the list crashes on deploy skew; why_new=station search build review (correctness reviewer); seam=none; no_claim=react-query's cache lifetime
  it("lists rows from a schedule without target names", () => {
    const old = { ...SCHEDULE, targetNames: undefined } as unknown as SearchSchedule;
    const { type } = show({ schedule: old });
    type("bbc");
    expect(rowNames()[0]).toBe("9,410 kHz, BBC, English, on now, broadcaster, 31 meter band");
  });

  // Value: protects=after a click the note says why there may be no sound: nothing playing (with Pick best for the dial), out of the receiver's range (same button), or when a later broadcast starts, in a click-only live region, and an idle note goes once a receiver plays, and a later click on an on-now row the receiver reaches clears the note; fails_when=a click with nothing playing is silent, Pick best is missing or wired wrong, or a stale note lingers (a "starts at" note left under an on-now row); why_new=station search D10, design 6B/7A, re-check D6; on-now clearing added by the /ship coverage audit; seam=none; no_claim=screen reader timing
  it("explains a click that may play nothing", () => {
    const { type, props, rerender } = show({ idle: true, freqKhz: 6195 });
    type("bbc");
    fireEvent.click(screen.getByRole("button", { name: /^6,195 kHz/ }));
    expect(screen.getByText("Nothing is playing.").getAttribute("role")).toBe("status");
    fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,195 kHz" }));
    expect(props.onPickBest).toHaveBeenCalledWith(6195, "am", "search", "BBC");
    rerender({ idle: false });
    expect(screen.queryByText("Nothing is playing.")).toBeNull();
    rerender({ idle: false, reaches: (khz) => khz < 10_000 });
    fireEvent.click(screen.getByRole("button", { name: /^12,095 kHz/ }));
    expect(screen.getByText("This receiver doesn't reach 12,095 kHz.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Pick best for/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^6,195 kHz/ }));
    expect(screen.getByText("BBC · English starts at 18:00 UTC, in 6 h.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Pick best for/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^9,410 kHz/ }));
    expect(document.querySelector(".station-search-note [role=status]")!.textContent).toBe("");
  });

  // Value: protects=Pick best under a note names and picks for the clicked row's frequency and mode, wherever the dial is now (a refused retune moves it back); fails_when=the button reads the dial, so "doesn't reach 12,095 kHz" is followed by a pick for another frequency; why_new=/ship adversarial review (Codex O1); seam=none; no_claim=the page's dial handling (page test)
  it("picks best for the clicked row, not the dial", () => {
    const { type, props } = show({ freqKhz: 9410, reaches: (khz) => khz < 10_000 });
    type("bbc");
    fireEvent.click(screen.getByRole("button", { name: /^12,095 kHz/ }));
    fireEvent.click(screen.getByRole("button", { name: "Pick best for 12,095 kHz" }));
    expect(props.onPickBest).toHaveBeenCalledWith(12095, "am", "search", "BBC");
  });

  // Value: protects=the "starts at" note is worded from the clock each minute, and says the broadcast should be on once its start has passed; fails_when=the note keeps the wait from the click ("in 6 h" an hour later) or promises a start that has gone by; why_new=/ship adversarial review (native N2); seam=none; no_claim=none beyond protects
  it("keeps the starts-at note current", () => {
    const { type, rerender } = show();
    type("bbc");
    fireEvent.click(screen.getByRole("button", { name: /^6,195 kHz/ }));
    expect(screen.getByText("BBC · English starts at 18:00 UTC, in 6 h.")).toBeTruthy();
    rerender({ clock: NOW + 5.5 * 3_600_000 });
    expect(screen.getByText("BBC · English starts at 18:00 UTC, in 30 min.")).toBeTruthy();
    rerender({ clock: NOW + 6 * 3_600_000 + 60_000 });
    expect(screen.getByText("BBC · English should be on now.")).toBeTruthy();
  });

  // Value: protects=a row drops its language only when every code on it is the picked language's and none is non-voice: "HM,HMQ" drops, "HM,XYZ" (XYZ unnamed) keeps "· Hmong", and a saved non-voice pick never strips "Time signal"; fails_when=title() compares display names again or loses the non-voice guard; why_new=/ship adversarial review (Claude + Codex) of #180; seam=none; no_claim=codes EiBi doesn't use yet
  it("drops the language only for rows wholly in the picked language", () => {
    const broadcasts = [
      ...SCHEDULE.broadcasts,
      b("Hmong Radio", 9_900, 660, 780, { lang: "HM,HMQ" }),
      b("Hmong Mix", 9_950, 660, 780, { lang: "HM,XYZ" }),
      b("WWV", 10_000, 660, 780, { lang: "-TS", target: "" }),
    ];
    const names = () => [...document.querySelectorAll(".signal-station-name")].map((n) => n.textContent);
    show({ schedule: { ...SCHEDULE, broadcasts } });
    fireEvent.click(languagesButton());
    fireEvent.click(screen.getByLabelText("Hmong"));
    expect(names()).toEqual(expect.arrayContaining(["Hmong Radio", "Hmong Mix · Hmong", "WWV · Time signal"]));
    cleanup();
    // Storage the page never writes: a non-voice code saved as the one pick.
    localStorage.setItem(FILTERS_KEY, JSON.stringify({ area: "", languages: ["-TS"], nonVoice: true }));
    show({ schedule: { ...SCHEDULE, broadcasts } });
    expect(names()).toContain("WWV · Time signal");
  });

  // Value: protects=with one language picked, the "starts at" note under a clicked later row still names the language its row leaves out (owner decision, #180); fails_when=the note passes the picked name to title() and reads "BBC starts at 18:00 UTC"; why_new=the #180 row test never clicks a later row with a language picked; seam=none; no_claim=the note's wording without a pick (tested above)
  it("keeps the language in the starts-at note when one language is picked", () => {
    const { type } = show();
    fireEvent.click(languagesButton());
    fireEvent.click(screen.getByLabelText("English"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    type("bbc");
    const row = screen.getByRole("button", { name: /^6,195 kHz/ });
    expect(row.querySelector(".signal-station-name")!.textContent).toBe("BBC");
    fireEvent.click(row);
    expect(screen.getByText("BBC · English starts at 18:00 UTC, in 6 h.")).toBeTruthy();
  });

  // Value: protects=long results page in 20s with a counting button ("Show 20 more of R", then "Show the last R"), focus moving to the first new row, each page read out at once ("Showing 40 of 45."), rows past 8 marked for the phone's first page with its own reveal that moves focus to the ninth row and goes away, and a new query starting over; fails_when=rows past 20 are unreachable, focus is lost after either Show more, a screen reader hears nothing after paging or a wrong count, the phone sees all 20 at once, or a new search keeps the old page count; why_new=station search D5, design 2A, 11A, 12A, 13A; phone reveal and paging announcement added by the /ship coverage audit; seam=none; no_claim=the 520px CSS hiding (jsdom applies no media queries)
  it("pages long results", () => {
    const many: SearchSchedule = {
      ...SCHEDULE,
      broadcasts: Array.from({ length: 45 }, (_, i) => b("Many Radio", 5900 + i * 5, 660, 780)),
    };
    const { type, announced } = show({ schedule: many, freqKhz: 1 });
    type("many");
    expect(rowNames()).toHaveLength(PAGE_ROWS);
    const items = document.querySelectorAll(".station-results li");
    expect(items[PHONE_ROWS - 1]!.hasAttribute("data-beyond")).toBe(false);
    expect(items[PHONE_ROWS]!.hasAttribute("data-beyond")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: `Show ${PAGE_ROWS - PHONE_ROWS} more` }));
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^5,940 kHz/);
    expect(screen.queryByRole("button", { name: `Show ${PAGE_ROWS - PHONE_ROWS} more` })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 20 more of 25" }));
    expect(rowNames()).toHaveLength(40);
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^6,000 kHz/);
    expect(announced()).toBe("Showing 40 of 45.");
    fireEvent.click(screen.getByRole("button", { name: "Show the last 5" }));
    expect(rowNames()).toHaveLength(45);
    expect(announced()).toBe("Showing 45 of 45.");
    expect(screen.queryByRole("button", { name: /^Show / })).toBeNull();
    type("many radio");
    expect(rowNames()).toHaveLength(PAGE_ROWS);
  });

  // Value: protects=screen readers hear the count once typing pauses for 500 ms, not per keystroke; a load or Show more is read at once and cancels a count still waiting; a minute going by never adds an announcement; the same count is read again after a retype; fails_when=each keystroke is read over the typist, a late count overwrites a newer message, the minute clock chatters, or a retyped query is met with silence; why_new=design 13A, eng re-check C3/C6/C8; seam=fake timers; no_claim=real screen reader behaviour
  it("reads the count out once typing pauses", () => {
    vi.useFakeTimers();
    const { type, announced, rerender } = show({ schedule: undefined });
    expect(announced()).toBe("");
    rerender({ schedule: SCHEDULE });
    expect(announced()).toBe(BROWSE);
    type("b");
    act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS - 100));
    type("bb");
    act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS - 100));
    expect(announced()).toBe(BROWSE);
    type("bbc");
    act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS));
    expect(announced()).toBe("3 broadcasts: 2 on now, 1 later in the next 24 hours.");
    rerender({ schedule: SCHEDULE, clock: NOW + 7 * 60 * 60_000 });
    act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS * 2));
    expect(announced()).toBe("3 broadcasts: 2 on now, 1 later in the next 24 hours.");
    // The same words announced again still change the region, so they're read again.
    const raw = () => document.querySelector(".visually-hidden[role=status]")!.textContent;
    rerender({ schedule: SCHEDULE });
    const before = raw();
    type("");
    type("bbc");
    act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS));
    expect(raw()).not.toBe(before);
    expect(announced()).toBe("3 broadcasts: 2 on now, 1 later in the next 24 hours.");
  });

  // Value: protects=when filters hide every row the status line names them and what they hid, for a typed name (one station or several) and for the on-now list, and Clear filters (outside the live region) resets area, languages and non-voice; fails_when=the old "isn't scheduled" text shows under filters, or Clear filters leaves one filter set; why_new=#109/#110 eng D6; seam=none; no_claim=screen reader timing (jsdom)
  it("says what the filters hid and clears them", () => {
    const { type } = show();
    type("bbc");
    pickArea("region:af");
    expect(rowNames()).toEqual([]);
    expect(statusLine()).toBe("BBC has 3 broadcasts in the next 24 hours, none to Africa.");
    type("nhk");
    expect(statusLine()).toBe("None of the 2 matching stations are scheduled in the next 24 hours.");
    type("");
    expect(statusLine()).toBe("Nothing to Africa is on now.");
    fireEvent.click(screen.getByLabelText("Include non-voice (time signals, Morse, data)"));
    expect(statusLine()).toBe("Nothing to Africa with non-voice hidden is on now.");
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(statusLine()).toBe(BROWSE);
    expect(areaSelect().value).toBe("");
    expect((screen.getByLabelText("Include non-voice (time signals, Morse, data)") as HTMLInputElement).checked).toBe(
      true,
    );
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });

  // Value: protects=with a filter on and rows still listed, the on-now status says how many more are on now but filtered out, and Clear filters is offered then too, not only once nothing is left; fails_when=the hidden count is missing or wrong, it shows with no filter on, or Clear filters only appears for an empty list; why_new=a listener whose remembered filter hid CRI on 6,100 kHz (aimed at Europe, heard in the US) thought the site listed only a few stations (2026-12-13); seam=none; no_claim=which receivers can hear a broadcast
  it("says how many on-now broadcasts the filters hide while rows still show", () => {
    show();
    expect(statusLine()).toBe(BROWSE);
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    pickArea("region:eu");
    expect(rowNames().length).toBe(1);
    expect(statusLine()).toBe(
      "1 broadcast on now to Europe, 49 to 19 m first. Type a name to find one station. 2 more on now are hidden by your filters, and a station aimed elsewhere can still be heard.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(statusLine()).toBe(BROWSE);
    expect(rowNames().length).toBe(3);
  });

  // Value: protects=filters are saved on change and come back after mount, a corrupt or wrong-shaped value or a storage that throws falls back to a first visit's list without breaking the section, and a saved language the schedule lacks stays picked and is shown marked; fails_when=filters reset every visit, storage is read during render (hydration mismatch), a bad value crashes the section, or a stale pick vanishes (eng D8); why_new=#109/#110 persistence, eng D8, design 4A; seam=none; no_claim=real Safari private-mode quotas
  it("remembers filters", () => {
    browserZone("UTC");
    /** Nothing readable saved: a first visit's list, here with no region to guess (#293). */
    const FIRST_VISIT = /^3 broadcasts on now with non-voice hidden, 49 to 19 m first\./;
    localStorage.setItem(FILTERS_KEY, JSON.stringify({ area: "region:eu", languages: ["E", "VN"], nonVoice: false }));
    show();
    expect(areaSelect().value).toBe("region:eu");
    expect(statusLine()).toBe(
      "1 broadcast on now in English or Vietnamese to Europe with non-voice hidden, 49 to 19 m first. Type a name to find one station. 2 more on now are hidden by your filters, and a station aimed elsewhere can still be heard.",
    );
    expect(languagesButton().textContent).toBe("English, Vietnamese");
    fireEvent.click(languagesButton());
    expect(screen.getByText("none in this schedule").closest("label")!.textContent).toContain("Vietnamese");
    cleanup();
    pickAreaAfterShow("region:as");
    expect(JSON.parse(localStorage.getItem(FILTERS_KEY)!)).toEqual({
      area: "region:as",
      languages: ["E", "VN"],
      nonVoice: false,
    });
    cleanup();
    // An area this page can't read is Any; the rest is kept.
    localStorage.setItem(FILTERS_KEY, JSON.stringify({ area: "region:mars", languages: ["E"], nonVoice: true }));
    show();
    expect(areaSelect().value).toBe("");
    expect(statusLine()).toMatch(/^3 broadcasts on now in English \(plus non-voice\),/);
    cleanup();
    for (const bad of [
      "{not json",
      JSON.stringify({ area: { region: "eu" }, languages: [], nonVoice: true }),
      JSON.stringify([1]),
      // A value missing the non-voice toggle, or with a language that isn't a code, is also not this page's shape.
      JSON.stringify({ area: "", languages: [] }),
      JSON.stringify({ area: "", languages: [1], nonVoice: true }),
    ]) {
      localStorage.setItem(FILTERS_KEY, bad);
      show();
      expect(statusLine()).toMatch(FIRST_VISIT);
      cleanup();
    }
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    show();
    expect(statusLine()).toMatch(FIRST_VISIT);
    pickArea("region:eu");
    expect(statusLine()).toMatch(/^1 broadcast on now to Europe with non-voice hidden,/);
  });

  // Value: protects=with a placed receiver playing and Area on Any, the held line offers its region and one tap applies it; nothing is applied without the tap, and there's no offer without a position or once an area is set; fails_when=the region applies itself, the offer shows with no receiver, or it pushes the list (the line is always there); why_new=#109 eng D2, design 7A; seam=none; no_claim=the page passing the playing receiver (page test)
  it("offers the receiver's area", () => {
    show({ receiverPlace: { lat: 42.4, lon: -71.1 } });
    expect(areaSelect().value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Aimed at North America" }));
    expect(areaSelect().value).toBe("region:na");
    expect(screen.queryByRole("button", { name: /^Aimed at/ })).toBeNull();
    cleanup();
    show();
    expect(screen.queryByRole("button", { name: /^Aimed at/ })).toBeNull();
    expect(document.querySelector(".station-suggest")).toBeTruthy();
  });

  // Value: protects=a filter change starts the list over like a new query: first page, phone overflow closed, note cleared, and the new count read out after the pause; fails_when=a filter change keeps page 3 of the old list or a stale note; why_new=#109/#110 eng Q5; seam=fake timers; no_claim=none beyond protects
  it("starts the list over when a filter changes", () => {
    vi.useFakeTimers();
    const many: SearchSchedule = {
      ...SCHEDULE,
      broadcasts: Array.from({ length: 45 }, (_, i) => b("Many Radio", 5900 + i * 5, 660, 780)),
    };
    const { announced } = show({ schedule: many, freqKhz: 1, idle: true });
    fireEvent.click(screen.getByRole("button", { name: "Show 20 more of 25" }));
    expect(rowNames()).toHaveLength(40);
    fireEvent.click(screen.getByRole("button", { name: /^5,900 kHz/ }));
    expect(screen.getByText("Nothing is playing.")).toBeTruthy();
    pickArea("region:eu");
    expect(rowNames()).toHaveLength(PAGE_ROWS);
    expect(screen.queryByText("Nothing is playing.")).toBeNull();
    act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS));
    expect(announced()).toMatch(/^45 broadcasts on now to Europe,/);
  });

  // Value: protects=Pick best under a note about a row from the on-now list reports source "browse", and one from a typed name "search", so #61 can tell browsing from searching; fails_when=browse picks are recorded as "search"; why_new=#109/#110 eng D9 (owner raised it); seam=none; no_claim=the page passing it to Pick best (page test)
  it("labels a pick from the on-now list browse", () => {
    const { props, type } = show({ idle: true });
    fireEvent.click(screen.getByRole("button", { name: /^9,410 kHz/ }));
    fireEvent.click(screen.getByRole("button", { name: "Pick best for 9,410 kHz" }));
    expect(props.onPickBest).toHaveBeenLastCalledWith(9410, "am", "browse", "BBC");
    type("bbc");
    fireEvent.click(screen.getByRole("button", { name: /^9,410 kHz/ }));
    fireEvent.click(screen.getByRole("button", { name: "Pick best for 9,410 kHz" }));
    expect(props.onPickBest).toHaveBeenLastCalledWith(9410, "am", "search", "BBC");
  });

  // Value: protects=typing in the Languages filter lists names that start with the text first, then a later word that does, then other matches, each group in the usual order, so "hin" then Tab lands on Hindi, not Chinese; fails_when=matches stay in common-first order or the groups lose their order; why_new=TODOS P2 from the #109/#110 /ship browser check (scripted "hin" landed on Chinese); seam=none; no_claim=screen reader announcement of the reordered list
  it("lists start-of-name language matches first", () => {
    const tongues: SearchSchedule = {
      ...SCHEDULE,
      broadcasts: ["C", "C-A", "HI", "KC"].map((lang, i) => b(`Radio ${lang}`, 9000 + i * 10, 660, 780, { lang })),
    };
    show({ schedule: tongues });
    fireEvent.click(languagesButton());
    expect(panelOptions()).toEqual(["Chinese", "Chin-Asho", "Hindi", "Kachin"]);
    const filter = screen.getByLabelText("Filter languages");
    fireEvent.change(filter, { target: { value: "hin" } });
    expect(panelOptions()).toEqual(["Hindi", "Chinese", "Chin-Asho", "Kachin"]);
    fireEvent.change(filter, { target: { value: "asho" } });
    expect(panelOptions()).toEqual(["Chin-Asho"]);
    fireEvent.change(filter, { target: { value: "ch" } });
    expect(panelOptions()).toEqual(["Chinese", "Chin-Asho", "Kachin"]);
  });

  // Value: protects=a later-word match ("Pashto and Dari" for "dar") lists above a match inside a word ("Mandarin") even when that one is more common, and a pick stays on top while the filter text reorders the rest; fails_when=matchRank folds later-word matches into the inside-a-word group, or the ranking sort runs over picks and the rest together so a picked inside-a-word match drops below; why_new=the start-of-name test never puts a later-word match against an inside-a-word one, and no test types filter text with a pick pinned; seam=none; no_claim=the order inside the pinned group when several picks match
  it("lists later-word language matches before inside-a-word ones and keeps picks on top", () => {
    const tongues: SearchSchedule = {
      ...SCHEDULE,
      broadcasts: ["M", "DR", "AFG"].map((lang, i) => b(`Radio ${lang}`, 9000 + i * 10, 660, 780, { lang })),
    };
    show({ schedule: tongues });
    fireEvent.click(languagesButton());
    expect(panelOptions()).toEqual(["Mandarin", "Dari", "Pashto and Dari"]);
    fireEvent.change(screen.getByLabelText("Filter languages"), { target: { value: "dar" } });
    expect(panelOptions()).toEqual(["Dari", "Pashto and Dari", "Mandarin"]);
    fireEvent.click(screen.getByLabelText("Mandarin"));
    fireEvent.keyDown(screen.getByLabelText("Filter languages"), { key: "Escape" });
    fireEvent.click(languagesButton());
    fireEvent.change(screen.getByLabelText("Filter languages"), { target: { value: "dar" } });
    expect(panelOptions()).toEqual(["Mandarin", "Dari", "Pashto and Dari"]);
  });

  // Value: protects=the Languages control: the button names the picks ("Any language", then names, "+N" past two), opens a panel whose filter field takes focus, filters by name, says when nothing matches, ticks a language into the filter, keeps picks first on the next opening, and Escape closes it with focus back on the button; fails_when=focus is lost on close, picks hide behind "+N" with no way to find them, or a tick doesn't filter; why_new=#110 design 3A, 4A; seam=none; no_claim=the floating/in-place layout (CSS, no media queries in jsdom)
  it("picks languages from a filterable panel", () => {
    const many: SearchSchedule = {
      ...SCHEDULE,
      broadcasts: [
        ...SCHEDULE.broadcasts,
        b("Radio Paris", 9800, 660, 780, { lang: "F" }),
        b("Radio Ankara", 9900, 660, 780, { lang: "TU" }),
        b("RAI", 9950, 660, 780, { lang: "I" }),
      ],
    };
    show({ schedule: many });
    expect(languagesButton().textContent).toBe("Any language");
    fireEvent.click(languagesButton());
    const filter = screen.getByLabelText("Filter languages");
    expect(document.activeElement).toBe(filter);
    expect(panelOptions()).toEqual(["English", "French", "Italian", "Turkish"]);
    fireEvent.change(filter, { target: { value: "zz" } });
    expect(screen.getByText("No language matches “zz”.")).toBeTruthy();
    fireEvent.change(filter, { target: { value: "tur" } });
    fireEvent.click(screen.getByLabelText("Turkish"));
    expect(statusLine()).toMatch(/^1 broadcast on now in Turkish \(plus non-voice\),/);
    fireEvent.keyDown(filter, { key: "Escape" });
    expect(screen.queryByLabelText("Filter languages")).toBeNull();
    expect(document.activeElement).toBe(languagesButton());
    fireEvent.click(languagesButton());
    fireEvent.click(screen.getByLabelText("French"));
    fireEvent.click(screen.getByLabelText("Italian"));
    expect(languagesButton().textContent).toBe("French, Italian +1");
    // The status line names all three, where the button stops at two.
    expect(statusLine()).toMatch(/^3 broadcasts on now in French, Italian or Turkish \(plus non-voice\),/);
    fireEvent.keyDown(screen.getByLabelText("Filter languages"), { key: "Escape" });
    fireEvent.click(languagesButton());
    expect(panelOptions()).toEqual(["French", "Italian", "Turkish", "English"]);
  });

  // Value: protects=saved filters are read out once they apply, even when the schedule was already held at mount (announced unfiltered first); fails_when=a screen-reader user hears the unfiltered count and never the filtered one; why_new=build review (bugs reviewer, item 3); seam=fake timers; no_claim=real screen reader behaviour
  it("reads the filtered count out after saved filters load", () => {
    vi.useFakeTimers();
    localStorage.setItem(FILTERS_KEY, JSON.stringify({ area: "region:eu", languages: [], nonVoice: true }));
    const { announced } = show();
    act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS));
    expect(announced()).toMatch(/^1 broadcast on now to Europe,/);
  });

  // Value: protects=the Languages panel closes when focus leaves it (Tab past the last row), not only on Escape or a click outside, and a stale pick unticked while open stays listed until it closes (design 4A: rows don't move while open); fails_when=a keyboard user leaves the panel floating over the list, or the stale row vanishes under the pointer; why_new=build review (bugs reviewer, items 1-2); seam=none; no_claim=real browser focus order
  it("closes the Languages panel when focus leaves and keeps a stale row while open", () => {
    localStorage.setItem(FILTERS_KEY, JSON.stringify({ area: "", languages: ["VN"], nonVoice: true }));
    show();
    fireEvent.click(languagesButton());
    fireEvent.click(screen.getByRole("checkbox", { name: /Vietnamese/ }));
    expect(panelOptions()).toContain("Vietnamesenone in this schedule");
    expect((screen.getByRole("checkbox", { name: /Vietnamese/ }) as HTMLInputElement).checked).toBe(false);
    fireEvent.blur(screen.getByLabelText("Filter languages"), { relatedTarget: areaSelect() });
    expect(screen.queryByLabelText("Filter languages")).toBeNull();
    fireEvent.click(languagesButton());
    expect(panelOptions()).not.toContain("Vietnamesenone in this schedule");
  });

  // Value: protects=a specific area code from the select narrows the list, is named in the status line from the target names and saved as "code:...", and a saved code the schedule no longer uses comes back selected with its own "(none in this schedule)" option, worded in the status (several matching stations too) and cleared by Clear filters, which puts focus back in the name field; fails_when=areaOf/areaValue mangle a code, the stale code has no option (the select would show Any while the filter still hides every row), the status drops the area's name, or Clear filters leaves focus on a button that just vanished; why_new=component tests only pick broad regions, and areaCodes' stale entry is checked only in its lib test, not that the select offers it; seam=none; no_claim=the region table
  it("filters by one area code and keeps a stale saved one clearable", () => {
    show();
    pickArea("code:SAs");
    expect(areaSelect().value).toBe("code:SAs");
    expect(rowNames().map((n) => n!.match(/^[\d,.]+ kHz/)![0])).toEqual(["12,095 kHz"]);
    expect(statusLine()).toBe(
      "1 broadcast on now to South Asia, 49 to 19 m first. Type a name to find one station. 2 more on now are hidden by your filters, and a station aimed elsewhere can still be heard.",
    );
    expect(JSON.parse(localStorage.getItem(FILTERS_KEY)!)).toMatchObject({ area: "code:SAs" });
    cleanup();
    localStorage.setItem(FILTERS_KEY, JSON.stringify({ area: "code:XYZ", languages: [], nonVoice: true }));
    const { field, type } = show();
    expect(areaSelect().value).toBe("code:XYZ");
    expect(screen.getByRole("option", { name: "XYZ (none in this schedule)" })).toBeTruthy();
    expect(statusLine()).toBe("Nothing to XYZ is on now.");
    type("o");
    expect(statusLine()).toBe("The 3 matching stations have 1 broadcast in the next 24 hours, none to XYZ.");
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(areaSelect().value).toBe("");
    expect(document.activeElement).toBe(field);
  });

  // Value: protects=the Languages panel closes on a press anywhere outside it and stays open for a press inside it (a checkbox), and the button closes it again; fails_when=the outside-press listener is dropped (the panel floats over the list until Escape) or its contains check flips (ticking a language shuts the panel); why_new=Escape and focus-out are tested, the outside press is not; seam=none; no_claim=real pointer/touch event order in browsers
  it("closes the Languages panel on a press outside it, not inside", () => {
    show();
    fireEvent.click(languagesButton());
    fireEvent.pointerDown(screen.getByLabelText("English"));
    expect(screen.getByLabelText("Filter languages")).toBeTruthy();
    fireEvent.pointerDown(areaSelect());
    expect(screen.queryByLabelText("Filter languages")).toBeNull();
    fireEvent.click(languagesButton());
    expect(screen.getByLabelText("Filter languages")).toBeTruthy();
    fireEvent.click(languagesButton());
    expect(screen.queryByLabelText("Filter languages")).toBeNull();
  });

  // Value: protects=with saved filters and the schedule still loading, screen readers hear nothing until it lands and then the filtered count once, not a stray "Loading the schedule…"; fails_when=the saved-filter announce runs before the schedule is ready; why_new=/ship adversarial review (native #4, owner granted the fix-check); seam=fake timers; no_claim=real screen reader behaviour
  it("doesn't read out loading for saved filters before the schedule lands", () => {
    vi.useFakeTimers();
    localStorage.setItem(FILTERS_KEY, JSON.stringify({ area: "region:eu", languages: [], nonVoice: true }));
    const { announced, rerender } = show({ schedule: undefined });
    act(() => vi.advanceTimersByTime(ANNOUNCE_DELAY_MS * 2));
    expect(announced()).toBe("");
    rerender({ schedule: SCHEDULE });
    expect(announced()).toMatch(/^1 broadcast on now to Europe,/);
  });

  // Value: protects=the Languages button's accessible name carries the current picks after its label ("Languages Any language", "Languages French"), so a screen-reader user hears what is picked without opening the panel; fails_when=the button is named by its label alone (a bare <label for>) or loses its summary; why_new=/ship structured review (Codex P2), owner added it to the fix round; seam=none; no_claim=how a given screen reader voices the name (jsdom computes it)
  it("names the Languages button with its picks", () => {
    const many: SearchSchedule = {
      ...SCHEDULE,
      broadcasts: [...SCHEDULE.broadcasts, b("Radio Paris", 9800, 660, 780, { lang: "F" })],
    };
    show({ schedule: many });
    expect(screen.getByRole("button", { name: "Languages Any language" })).toBeTruthy();
    fireEvent.click(languagesButton());
    fireEvent.click(screen.getByLabelText("French"));
    expect(screen.getByRole("button", { name: "Languages French" })).toBeTruthy();
  });
});

describe("StationSearch in the tab row (#242)", () => {
  // Value: protects=while another tab is shown, the Find a station tab says what its list holds: how many are on now with its filters named, or the name typed, trimmed and quoted; and nothing while the schedule is still loading; fails_when=the tail drops the filters, counts the wrong list, shows a typed name untrimmed or a count while browsing a search, or guesses "0 on now" before the schedule loads; why_new=coverage audit (#242): Find a station's tail (useTabTail("find")) had no test, as its fold tail had none before; seam=ListenTabs render; no_claim=the status line's wording (tests above)
  it("summarises the list on its tab while another tab is shown", () => {
    const props: Props = {
      schedule: SCHEDULE,
      loadFailed: false,
      onRetry: vi.fn(),
      clock: NOW,
      freqKhz: 9410,
      strong: null,
      idle: false,
      onTune: vi.fn(),
      onPickBest: vi.fn(),
    };
    const inTabs = (over: Partial<Props> = {}) => (
      <ListenTabs tabs={TAB_IDS} selected="saved" onSelect={() => {}} onReveal={() => {}}>
        <StationSearch {...props} {...over} />
      </ListenTabs>
    );
    const tail = () => screen.getByRole("tab", { name: "Find a station" }).textContent;
    const view = render(inTabs({ schedule: undefined }));
    expect(tail()).toBe("Find a station");
    view.rerender(inTabs());
    expect(document.getElementById("listen-panel-find")!.hidden).toBe(true);
    expect(tail()).toBe("Find a station · 3 on now");
    pickArea("code:Eu");
    expect(tail()).toBe("Find a station · 1 on now to Europe");
    fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "  bbc " } });
    expect(tail()).toBe("Find a station · “bbc”");
  });
});

describe("StationSearch on a first visit (#293)", () => {
  beforeEach(() => localStorage.clear());

  const nonVoice = () => screen.getByLabelText("Include non-voice (time signals, Morse, data)") as HTMLInputElement;
  const withWwv: SearchSchedule = {
    ...SCHEDULE,
    broadcasts: [...SCHEDULE.broadcasts, b("WWV", 10_000, 0, 1440, { lang: "-TS", target: "Am" })],
  };

  // Value: protects=with nothing saved the on-now list opens on voice broadcasts aimed at the browser time zone's region, in any language, says so with how many it hides, and nothing is saved until a filter changes, when the whole choice is; fails_when=the guess is written to storage before a change, a zone with no region picks one anyway, a language is guessed too, or the status line leaves the guess out; why_new=first-screen review 2026-12-18; seam=StationSearch with Intl's time zone stubbed; no_claim=that the guess is where the listener is
  it("opens on voice broadcasts aimed at the visitor's region, and saves nothing", () => {
    browserZone("America/New_York");
    show({ schedule: withWwv });
    expect(areaSelect().value).toBe("region:na");
    expect(nonVoice().checked).toBe(false);
    expect(languagesButton().textContent).toBe("Any language");
    expect(statusLine()).toBe(
      "1 broadcast on now to North America with non-voice hidden, 49 to 19 m first. Type a name to find one station. 3 more on now are hidden by your filters, and a station aimed elsewhere can still be heard.",
    );
    expect(localStorage.getItem(FILTERS_KEY)).toBeNull();
    fireEvent.click(nonVoice());
    expect(JSON.parse(localStorage.getItem(FILTERS_KEY)!)).toEqual({ area: "region:na", languages: [], nonVoice: true });
    cleanup();
    localStorage.clear();
    browserZone("UTC");
    show({ schedule: withWwv });
    expect(areaSelect().value).toBe("");
    expect(nonVoice().checked).toBe(false);
    expect(localStorage.getItem(FILTERS_KEY)).toBeNull();
  });

  // Value: protects=a saved choice always wins over the guess, a saved "no filters" (Clear filters) included, on later visits too; fails_when=the guess overrides what's stored, or Clear filters isn't remembered and the guess is back next visit; why_new=#293; seam=StationSearch with Intl's time zone stubbed; no_claim=none beyond protects
  it("never overrides a saved choice", () => {
    browserZone("America/New_York");
    show();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(statusLine()).toBe(BROWSE);
    cleanup();
    show();
    expect(areaSelect().value).toBe("");
    expect(statusLine()).toBe(BROWSE);
  });

  // Value: protects=a name typed on a first visit is looked for everywhere, so WWV (a time signal, the dial's default) and a station aimed at another region are found, with the filters shown as off; clearing the name brings the guess back; fails_when=the guess also narrows a typed search ("WWV has 1 broadcast ... none to Africa with non-voice hidden"); why_new=#293; seam=StationSearch with Intl's time zone stubbed; no_claim=saved filters, which do narrow a typed search (tests above)
  it("looks everywhere for a typed name", () => {
    browserZone("Africa/Lagos");
    const { type } = show({ schedule: withWwv });
    expect(statusLine()).toMatch(/^Nothing to Africa with non-voice hidden is on now\./);
    type("wwv");
    expect(rowNames()).toHaveLength(1);
    expect(areaSelect().value).toBe("");
    expect(nonVoice().checked).toBe(true);
    type("");
    expect(areaSelect().value).toBe("region:af");
    expect(localStorage.getItem(FILTERS_KEY)).toBeNull();
  });

  // Value: protects=the guess stays inside this list: the page isn't told it as the listener's area (which names a shared frequency's stations, #115), and the playing receiver's region is still offered unless it's the one guessed; fails_when=onAreaRegion gets the guess, the offer goes because an area looks set, or it offers the region already showing; why_new=#293; seam=StationSearch with Intl's time zone stubbed; no_claim=the page's naming (page test)
  it("keeps the guess to the list, and still offers the receiver's area", () => {
    browserZone("Europe/Berlin");
    const onAreaRegion = vi.fn();
    const boston = { lat: 42.4, lon: -71.1 };
    show({ receiverPlace: boston, onAreaRegion });
    expect(areaSelect().value).toBe("region:eu");
    expect(onAreaRegion.mock.calls.every(([region]) => region === undefined)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Aimed at North America" }));
    expect(areaSelect().value).toBe("region:na");
    expect(onAreaRegion).toHaveBeenLastCalledWith("na");
    cleanup();
    localStorage.clear();
    browserZone("America/New_York");
    show({ receiverPlace: boston });
    expect(screen.queryByRole("button", { name: /^Aimed at/ })).toBeNull();
  });
});
