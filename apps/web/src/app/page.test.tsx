// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Broadcast } from "@/lib/eibi";
import type { Receiver } from "@/lib/kiwi-list";
import { getReleaseState, resetReleaseWatch } from "@/lib/release-watch";
import { noteResponse, resetServerClock } from "@/lib/server-clock";
import { activeChannelAt, findStation } from "@/lib/signal-stations";
import { fakeIntersectionObserver } from "@/test/fake-intersection-observer";
import type {
  DecodedOrigin,
  DecodeMode,
  DecodeState,
  RadioRefusal,
  RadioStatus,
  ScanState,
  Settled,
} from "@/lib/use-radio";

const radio = {
  status: { state: "idle" } as RadioStatus,
  refusal: null as RadioRefusal | null,
  settled: null as Settled | null,
  meter: null,
  tuning: false,
  heardAudio: false,
  audioSuspended: false,
  resumeAudio: vi.fn(),
  sessionEndsAt: null as number | null,
  keepListening: vi.fn(),
  canScan: false,
  scanOff: false,
  scan: null as ScanState | null,
  startScan: vi.fn(),
  canView: false,
  viewError: null as string | null,
  showView: vi.fn(),
  onWideFrame: () => () => {},
  decodeModes: null as readonly DecodeMode[] | null,
  decodeState: null as DecodeState | null,
  decoded: "",
  decodedOrigins: [] as readonly (DecodedOrigin | null)[],
  setDecode: vi.fn(),
  clearDecoded: vi.fn(),
  clearDecodedOn: vi.fn(),
  tune: vi.fn(async () => {}),
  retune: vi.fn(),
  stop: vi.fn(),
  setVolume: vi.fn(),
  getAnalyser: () => null,
  onSpectrum: () => () => {},
};

vi.mock("@/lib/use-radio", () => ({ useRadio: () => radio }));
// These talk to tRPC or draw on a canvas; the page's own wiring is what's under test.
vi.mock("@/components/Presets", async () => {
  const { useRevealTab } = await import("@/components/ListenTabs");
  return {
    Presets: ({ onSelect }: { onSelect: (p: { freqKhz: number; mode: "am" }) => void }) => {
      presetSelect.current = onSelect;
      const revealTab = useRevealTab();
      presetReveal.current = revealTab;
      // A saved frequency to click and leave focus on, as the real list's buttons do (#89),
      // and what a Saved list link does to the tabs (#242: opens Saved for this visit).
      return (
        <output aria-label="presets">
          <button type="button" onClick={() => onSelect({ freqKhz: 9_580, mode: "am" })}>
            preset 9580
          </button>
          <button type="button" onClick={() => revealTab("saved")}>
            presets link
          </button>
        </output>
      );
    },
  };
});
vi.mock("@/components/AudioSpectrum", () => ({
  AudioSpectrum: ({ active }: { active: boolean }) => (
    <output aria-label="audio spectrum">{active ? "moving" : "flat"}</output>
  ),
}));
vi.mock("@/components/Waterfall", () => ({
  Waterfall: ({ expanded, onClickOffset }: { expanded: boolean; onClickOffset: (hz: number) => void }) => {
    waterfallClick.current = onClickOffset;
    return <output aria-label="waterfall">{expanded ? "open" : "strip"}</output>;
  },
}));
vi.mock("@/components/WideWaterfall", async () => {
  const { useState } = await import("react");
  return {
    WideWaterfall: (props: WideProps) => {
      // Which mount this is: a new receiver must get a new one (a blank picture).
      const [mount] = useState(() => ++wide.mounts);
      wide.current = { ...props, mount };
      return (
        <output aria-label="wide waterfall">
          {props.view.zoom} {props.view.cfKhz} {props.frozen ? "frozen" : ""} {props.error ?? ""}
        </output>
      );
    },
  };
});
vi.mock("@/components/MapPanel", () => ({
  MapPanel: ({
    admitted,
    last,
    onListen,
    onBrowse,
    beacons,
    navtex,
    onTune,
    busy,
    heardAt,
    children,
  }: {
    busy?: boolean;
    heardAt?: { khz: number | null } | null;
    onTune?: (row: import("@/lib/station-map-model").StationRow, site: unknown) => unknown;
    admitted: boolean;
    last: { host: string; port: number } | null;
    onListen: (r: Receiver) => void;
    onBrowse: () => void;
    beacons?: { atMs: number; selected: string | null; off?: readonly string[] } | null;
    navtex?: { khz: number | null; heard: string | null; place?: { lat: number; lon: number } } | null;
    children?: React.ReactNode;
  }) => (
    <>
      <output aria-label="map navtex">{navtex ? JSON.stringify(navtex) : "off"}</output>
      <output aria-label="map beacons">{beacons ? `on, selected ${beacons.selected ?? "none"}` : "off"}</output>
      <output aria-label="map beacons off">{beacons?.off?.join(" ") ?? ""}</output>
      {children}
      <output aria-label="map admitted">{admitted ? "yes" : "no"}</output>
      <output aria-label="map busy">{busy ? "yes" : "no"}</output>
      <output aria-label="map heard at">{heardAt ? String(heardAt.khz) : "none"}</output>
      <output aria-label="map last">{last ? `${last.host}:${last.port}` : "none"}</output>
      <button type="button" onClick={() => onListen(listed)}>
        map listen
      </button>
      <button type="button" onClick={onBrowse}>
        map browse
      </button>
      <button
        type="button"
        onClick={() => {
          mapTuneResult.current = onTune?.(mapTuneRow.current, mapTuneSite.current);
        }}
      >
        map tune
      </button>
    </>
  ),
}));

// A map card row (D8): an EiBi broadcast with no catalog page, on 9,535 kHz.
const mapRow: import("@/lib/station-map-model").StationRow = {
  key: "eibi:D-n|9535|Deutsche Welle|E",
  khz: 9535,
  station: "Deutsche Welle",
  listed: "Deutsche Welle",
  lang: "E",
  language: "English",
  minutesLeft: 30,
  drm: false,
  href: "/stations/deutsche-welle",
};

// The row the mock's "map tune" hands over; a test may swap it (reset before each test).
const mapTuneRow: { current: import("@/lib/station-map-model").StationRow } = { current: mapRow };
// The site that row is drawn at (null: none given).
const mapTuneSite: { current: import("@/lib/station-map-model").StationSite | null } = { current: null };
// What the last "map tune" said it started (MapPanel announces it).
const mapTuneResult: { current: unknown } = { current: undefined };

const listed: Receiver = {
  id: "k1vl",
  name: "K1VL",
  location: "Vermont",
  antenna: "doublet",
  host: "sdr.k1vl.com",
  port: 8076,
  users: 1,
  usersMax: 8,
  snr: 30,
  minKhz: 0,
  maxKhz: 30_000,
};
const backup: Receiver = { ...listed, id: "backup", name: "Backup", host: "backup.example", port: 8073 };

// The public list as the page sees it; tests swap in loading or failed.
const waterfallClick: { current?: (hz: number) => void } = {};
type WideProps = {
  view: { zoom: number; cfKhz: number };
  stations?: { khz: number; label: string }[];
  frozen: boolean;
  error: string | null;
  passband: [number, number];
  onTune: (khz: number) => void;
};
const wide: { current?: WideProps & { mount: number }; mounts: number } = { mounts: 0 };
const presetSelect: { current?: (p: { freqKhz: number; mode: "am" }) => void } = {};
// The mocked Presets' useRevealTab, to open a tab from outside a React event, as the real
// list's hashchange listener does.
const presetReveal: { current?: (id: "saved") => void } = {};
const receiverList: { data?: { receivers: Receiver[] }; errorUpdatedAt: number } = { errorUpdatedAt: 0 };
const schedule: {
  data?: {
    season: string;
    bundled: boolean;
    broadcasts: Broadcast[];
    targetNames?: Record<string, string>;
    sites?: Record<string, { lat: number; lon: number; group?: true }>;
  };
  isError?: boolean;
  refetch?: () => void;
} = {};
// Next season's hints (#130): none, as outside the weeks before a season change, unless a test sets them.
const nextSeasonHints: {
  current: { planSeason: string; switchMs: number; changes: Record<string, number> } | undefined;
} = {
  current: undefined,
};
vi.mock("@/lib/use-schedule", () => ({
  useSchedule: () => schedule,
  useNextSeasonHints: () => ({ data: nextSeasonHints.current }),
}));
// NCDXF's beacons off the air (#69), as useBeaconStatus hands them to the page.
const beaconsOff: { current: ReadonlyMap<string, string | null> } = { current: new Map() };
// And RBN's quiet beacons (#69 v2), as useRbnQuiet hands them over.
const rbnQuiet: { current: import("@/lib/use-beacon-status").RbnQuiet } = {
  current: { day: null, quiet: new Map() },
};
vi.mock("@/lib/use-beacon-status", () => ({
  useBeaconStatus: () => beaconsOff.current,
  useRbnQuiet: () => rbnQuiet.current,
}));
const submitReport = vi.fn();
// Priyom's numbers-station schedule (#100): none from the server unless a test sets it.
const priyomSchedule: { current: import("@/lib/priyom-schedule").PriyomTx[] | null } = { current: null };
// The merged schedule's copy (#148): the same transmissions, fetched just now (or at
// `priyomCopyState.fetchedAt`), one object per list; "loading" stands for the first answer
// still on its way.
const priyomCopyState: { loading: boolean; fetchedAt?: number } = { loading: false };
const priyomCopies = new WeakMap<
  object,
  { transmissions: import("@/lib/priyom-schedule").PriyomTx[]; fetchedAt: number }
>();
vi.mock("@/lib/use-priyom-schedule", () => ({
  usePriyomSchedule: () => priyomSchedule.current,
  usePriyomCopy: () => {
    if (priyomCopyState.loading) return undefined;
    const txs = priyomSchedule.current;
    if (txs === null) return null;
    if (!priyomCopies.has(txs))
      priyomCopies.set(txs, { transmissions: txs, fetchedAt: priyomCopyState.fetchedAt ?? Date.now() });
    return priyomCopies.get(txs);
  },
}));
// No listener reports (#102) unless a test sets them: the panel shows no "heard" badges.
const signalHeard: { current: Record<string, import("@/lib/signal-heard").LastHeard> | null } = { current: null };
vi.mock("@/lib/use-signal-last-heard", () => ({ useSignalLastHeard: () => signalHeard.current }));
// A shared-frequency answer (#150): sends unless it's "can't tell", as the real hook does.
const submitGroupReport = vi.fn((_p: unknown, answer: unknown) => answer !== "unsure");
vi.mock("@/lib/use-submit-report", () => ({
  useSubmitReport: () => submitReport,
  useSubmitGroupReport: () => submitGroupReport,
}));
// The site-wide listen count (#261) has its own tests (use-listen-count.test.ts); here it sends nothing.
vi.mock("@/lib/use-listen-count", () => ({ useListenCount: () => {} }));
// The radio service's measured noise floors (issue #67), as useNoise hands them to the page.
const noise: { current: import("@/lib/noise-rank").NoiseLevels | null } = { current: null };
vi.mock("@/lib/use-noise", () => ({ useNoise: () => noise.current }));
// Receivers another Skywave listener holds (#155), by noiseKey, as useHeld hands them to the page.
const held: { current: ReadonlySet<string> } = { current: new Set() };
vi.mock("@/lib/use-held", () => ({ useHeld: () => held.current }));
vi.mock("@/lib/use-receiver-list", async (actual) => ({
  ...(await actual<typeof import("@/lib/use-receiver-list")>()),
  useReceiverList: () => receiverList,
  // The World map's view of the same list (D12: the map left the picker).
  useMapList: () => ({ receivers: [listed, backup], ageMs: 0, failed: false, retry: () => {} }),
}));

vi.mock("@/components/ReceiverPicker", () => ({
  ReceiverPicker: ({
    open,
    current,
    sun,
    onChoose,
    onPickBest,
    onStopPicking,
    children,
    held: heldKeys,
  }: {
    held?: ReadonlySet<string>;
    open: boolean;
    current: { host: string; port: number; phase: string } | null;
    sun: unknown;
    children?: React.ReactNode;
    onChoose: (r: Receiver) => void;
    onPickBest: (r: Receiver[]) => void;
    onStopPicking: () => void;
  }) => (
    <>
      <output aria-label="browse">{open ? "open" : "closed"}</output>
      <output aria-label="tuned">{current ? `${current.host}:${current.port}` : "none"}</output>
      <output aria-label="phase">{current?.phase ?? "none"}</output>
      <output aria-label="sun">{sun ? "set" : "none"}</output>
      <output aria-label="held">{[...(heldKeys ?? [])].join(",") || "none"}</output>
      <button type="button" onClick={() => onChoose(listed)}>
        choose listed
      </button>
      <button type="button" onClick={() => onPickBest([listed, backup])}>
        pick best
      </button>
      <button type="button" onClick={onStopPicking}>
        stop picking
      </button>
      {children}
    </>
  ),
}));

const { default: ListenPage } = await import("./page");

/**
 * 11:00 UTC on 2026-11-25: midday over Poland and Berlin, so a path between them
 * is sunlit, which a 20 MHz signal ranking needs (#139).
 */
const MIDDAY_OVER_EUROPE = Date.UTC(2026, 10, 25, 11, 0);

/** Shows a tab of the panel under the waterfall, as a click on it does (#242). */
function openTab(name: string) {
  act(() => fireEvent.click(screen.getByRole("tab", { name })));
}

/** A receiver the listener pinned on an earlier visit, as the page saves it. */
function savePin(p: { host: string; port: number; fromList?: boolean; secure?: boolean; label?: string }) {
  localStorage.setItem("skywave.pin", JSON.stringify({ label: p.host, ...p }));
}

beforeEach(() => {
  localStorage.clear();
  // No filter on Find a station, so its list doesn't go by the machine's time zone (#293).
  localStorage.setItem("skywave.stationFilters", JSON.stringify({ area: "", languages: [], nonVoice: true }));
  mapTuneRow.current = mapRow;
  mapTuneSite.current = null;
  mapTuneResult.current = undefined;
  receiverList.data = { receivers: [listed, backup] };
  receiverList.errorUpdatedAt = 0;
  radio.status = { state: "idle" };
  radio.refusal = null;
  radio.settled = null;
  radio.tuning = false;
  radio.heardAudio = false;
  radio.audioSuspended = false;
  radio.resumeAudio.mockClear();
  radio.sessionEndsAt = null;
  radio.keepListening.mockClear();
  radio.canScan = false;
  radio.scanOff = false;
  radio.scan = null;
  radio.canView = false;
  radio.viewError = null;
  radio.decodeModes = null;
  radio.decodeState = null;
  radio.decoded = "";
  radio.decodedOrigins = [];
  schedule.data = undefined;
  nextSeasonHints.current = undefined;
  noise.current = null;
  held.current = new Set();
  beaconsOff.current = new Map();
  rbnQuiet.current = { day: null, quiet: new Map() };
  radio.showView.mockClear();
  radio.setDecode.mockClear();
  radio.startScan.mockClear();
  radio.tune.mockClear();
  radio.stop.mockClear();
});

afterEach(cleanup);

/**
 * Unfolds the beacon or GhostNet strip in the Beacons and nets tab (#236, #242), shown first.
 * The toggle is fired by hand, as jsdom's own summary activation is asynchronous.
 */
function openSectionStrip(strip: "beacons" | "ghostnet") {
  // The strips are in the Beacons and nets tab (#242).
  const tab = screen.queryByRole("tab", { name: "Beacons and nets" });
  if (tab && tab.getAttribute("aria-selected") !== "true") act(() => fireEvent.click(tab));
  const details = document.querySelector<HTMLDetailsElement>(`details.${strip}`)!;
  if (details.open) return;
  details.open = true;
  act(() => fireEvent(details, new Event("toggle")));
}

describe("ListenPage", () => {
  // Value: protects=the "How skywave uses it" link to /owners opens a new tab, so reading it never unmounts the player and cuts the audio; fails_when=target="_blank" is dropped or the link is swapped for a same-tab next/link; why_new=new link on the listening page; seam=none; no_claim=browser tab behavior (jsdom doesn't navigate)
  it("opens the owners page in a new tab so what's playing keeps playing", () => {
    render(<ListenPage />);
    const link = screen.getByRole("link", { name: "How skywave uses it" });
    expect(link.getAttribute("href")).toBe("/owners");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  // Value: protects=the listening page renders its footer in player mode (new-tab links), so the credit can't cut the audio; fails_when=page.tsx drops onPlayer from <SiteFooter>; why_new=new footer; seam=SiteFooter's own new-tab rule is tested in SiteFooter.test.tsx; no_claim=footer layout
  it("renders the credit footer with links that leave what's playing alone", () => {
    render(<ListenPage />);
    expect(screen.getByRole("link", { name: "For Kiwi owners" }).getAttribute("target")).toBe("_blank");
  });

  // Value: protects=the Receiver field is named by its label and described by the choice (Auto or the pinned receiver) plus the visible typing hint (PR #36: visible, and kept once a host is typed), which stay once a host is typed; fails_when=the hint goes back to a placeholder (gone once typed), is hidden, or aria-describedby is dropped or mispointed; why_new=Auto chip replaced the "blank picks the best" hint; seam=none; no_claim=how the chip looks beside the label (jsdom applies no CSS)
  it("describes the Receiver field with the receiver choice and the typing hint", () => {
    render(<ListenPage />);
    const auto = {
      name: "Receiver",
      description: "Auto (best for this frequency) or type an address",
    };
    const host = screen.getByRole("textbox", auto) as HTMLInputElement;
    fireEvent.change(host, { target: { value: "kiwi.example" } });
    expect(screen.getByRole("textbox", auto)).toBe(host);
    expect(host.placeholder).toBe("");
    expect(document.getElementById("host-hint")!.className).not.toContain("visually-hidden");
    fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
    expect(screen.getByRole("textbox", { name: "Receiver", description: "K1VL or type an address" })).toBe(host);
  });

  it("normalizes a pasted URL, tunes it, and remembers it once it plays", () => {
    const view = render(<ListenPage />);
    const host = screen.getByLabelText("Receiver") as HTMLInputElement;
    fireEvent.change(host, { target: { value: "http://f4kiy.ddns.net:8074/" } });
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));

    expect(radio.tune).toHaveBeenCalledWith({ host: "f4kiy.ddns.net", port: 8074, freqKhz: 10_000, mode: "am" });
    expect(host.value).toBe("f4kiy.ddns.net");
    expect((screen.getByLabelText("Port") as HTMLInputElement).value).toBe("8074");
    // A typo or dead receiver shouldn't become the saved default.
    expect(localStorage.getItem("skywave.receiver")).toBeNull();

    radio.status = { state: "listening", host: "f4kiy.ddns.net", port: 8074 };
    view.rerender(<ListenPage />);
    expect(JSON.parse(localStorage.getItem("skywave.receiver")!)).toEqual({ host: "f4kiy.ddns.net", port: "8074" });
  });

  // Value: protects=a receiver that refuses apps after playing doesn't stay the saved default; fails_when=the no_apps check is dropped or forgets a receiver other than the saved one; why_new=Codex adversarial: the saved default kept refusing; seam=none; no_claim=what the fields show (they keep the host until the listener changes it)
  it("forgets the saved receiver when it refuses apps, but not for another receiver or another error", () => {
    const view = render(<ListenPage />);
    fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "kiwi.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
    view.rerender(<ListenPage />);
    expect(JSON.parse(localStorage.getItem("skywave.receiver")!)).toEqual({ host: "kiwi.example", port: "8073" });

    radio.status = { state: "error", code: "busy", message: "full", host: "kiwi.example", port: 8073 };
    view.rerender(<ListenPage />);
    radio.status = { state: "error", code: "no_apps", message: "own page", host: "other.example", port: 8073 };
    view.rerender(<ListenPage />);
    expect(localStorage.getItem("skywave.receiver")).not.toBeNull();

    radio.status = { state: "error", code: "no_apps", message: "own page", host: "kiwi.example", port: 8073 };
    view.rerender(<ListenPage />);
    expect(localStorage.getItem("skywave.receiver")).toBeNull();
  });

  // Value: protects=a pasted https:// receiver is dialed over wss:// and stays secure after the field is normalized and saved; fails_when=normalizing a bare host drops the flag or typing a new host keeps it; why_new=wss dialing; seam=none; no_claim=the service's TLS (radio tests)
  it("dials a pasted https receiver securely, remembers that, and forgets it when the host is retyped", () => {
    const view = render(<ListenPage />);
    const host = screen.getByLabelText("Receiver") as HTMLInputElement;
    fireEvent.change(host, { target: { value: "https://kiwi.example.org/" } });
    fireEvent.blur(host);
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    expect(radio.tune).toHaveBeenLastCalledWith({
      host: "kiwi.example.org",
      port: 443,
      freqKhz: 10_000,
      mode: "am",
      secure: true,
    });

    radio.status = { state: "listening", host: "kiwi.example.org", port: 443 };
    view.rerender(<ListenPage />);
    expect(JSON.parse(localStorage.getItem("skywave.receiver")!)).toEqual({
      host: "kiwi.example.org",
      port: "443",
      secure: true,
    });

    radio.status = { state: "idle" };
    view.rerender(<ListenPage />);
    fireEvent.change(host, { target: { value: "other.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    expect(radio.tune).toHaveBeenLastCalledWith({ host: "other.example", port: 443, freqKhz: 10_000, mode: "am" });
  });

  it("tunes a receiver chosen from the list, even while listening, and saves it once it plays", () => {
    radio.status = { state: "listening", host: "f4kiy.ddns.net", port: 8073 };
    const view = render(<ListenPage />);
    localStorage.clear();
    fireEvent.click(screen.getByRole("button", { name: "choose listed" }));

    expect(radio.tune).toHaveBeenCalledWith({
      host: "sdr.k1vl.com",
      port: 8076,
      freqKhz: 10_000,
      mode: "am",
      source: "list",
    });
    expect((screen.getByLabelText("Receiver") as HTMLInputElement).value).toBe("sdr.k1vl.com");
    expect(localStorage.getItem("skywave.receiver")).toBeNull();

    radio.status = { state: "listening", host: "sdr.k1vl.com", port: 8076 };
    view.rerender(<ListenPage />);
    expect(JSON.parse(localStorage.getItem("skywave.receiver")!)).toEqual({
      host: "sdr.k1vl.com",
      port: "8076",
      fromList: true,
    });
  });

  // Value: protects=after the service refuses a listener's switch (Skywave's own cap) while the old station plays on, dial moves go to the station still playing, the Receiver field shows it again, and the status row says why (#144, owner D5-D8); fails_when=the page keeps tuning the refused receiver, keeps its name in the field, or hides the reason; why_new=TODO "Restore the receiver after a refused switch" had no fix; seam=mocked radio hook; no_claim=the service's message order (radio test_listener_caps.py)
  it("goes back to the station still playing when a switch is refused", () => {
    vi.useFakeTimers();
    try {
      savePin({ host: "f4kiy.ddns.net", port: 8073 });
      radio.status = { state: "listening", host: "f4kiy.ddns.net", port: 8073 };
      const view = render(<ListenPage />);
      fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
      expect((screen.getByLabelText("Receiver") as HTMLInputElement).value).toBe("sdr.k1vl.com");
      // The refusal and the old station's status land in one render.
      radio.refusal = {
        seq: 1,
        host: "sdr.k1vl.com",
        port: 8076,
        code: "skywave_cap",
        message: "sdr.k1vl.com already has 1 Skywave listener.",
        stillOn: { host: "f4kiy.ddns.net", port: 8073 },
      };
      radio.status = { state: "listening", host: "f4kiy.ddns.net", port: 8073 };
      view.rerender(<ListenPage />);
      expect((screen.getByLabelText("Receiver") as HTMLInputElement).value).toBe("f4kiy.ddns.net");
      expect(screen.getByText("sdr.k1vl.com already has 1 Skywave listener.")).toBeTruthy();
      radio.retune.mockClear();
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
      act(() => vi.advanceTimersByTime(500));
      expect(radio.retune).toHaveBeenCalledWith(expect.objectContaining({ host: "f4kiy.ddns.net", port: 8073 }));
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=a refused switch to a typed address puts the Receiver field back to the pinned station, not the address just typed (owner D7, final review D1); fails_when=pinTo saves the field after typing (draftRef), so the refused address stays in the field and Enter retries it; why_new=final review found the typed path restored the typed text; seam=mocked radio hook; no_claim=the list-choice path (test above)
  it("puts the Receiver field back after a refused typed switch", () => {
    savePin({ host: "f4kiy.ddns.net", port: 8073 });
    radio.status = { state: "listening", host: "f4kiy.ddns.net", port: 8073 };
    const view = render(<ListenPage />);
    const field = screen.getByLabelText("Receiver") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "kiwi.example" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: "kiwi.example" }));
    radio.refusal = {
      seq: 1,
      host: "kiwi.example",
      port: 8073,
      code: "skywave_cap",
      message: "kiwi.example already has 1 Skywave listener.",
      stillOn: { host: "f4kiy.ddns.net", port: 8073 },
    };
    view.rerender(<ListenPage />);
    expect((screen.getByLabelText("Receiver") as HTMLInputElement).value).toBe("f4kiy.ddns.net");
    expect(screen.getByText("kiwi.example already has 1 Skywave listener.")).toBeTruthy();
  });

  // Value: protects=a switch refused while the station before it is still connecting restores that station's scheme (wss) and list tag from the tuning the switch replaced, and matches the refusal whatever the host's case, so dial retunes keep reaching it and it is never saved without https (owner D2); fails_when=the restore looks the station up only in the heard history (empty while connecting) or compares hosts case-sensitively; why_new=final review (native adversarial) found the https flag lost; seam=mocked radio hook; no_claim=the service's stillOn contents (radio tests)
  it("keeps the scheme of a station still connecting when a switch is refused", () => {
    vi.useFakeTimers();
    try {
      const view = render(<ListenPage />);
      const field = screen.getByLabelText("Receiver") as HTMLInputElement;
      fireEvent.change(field, { target: { value: "https://wss.example:8073/" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: "wss.example", secure: true }));
      radio.status = { state: "connecting", host: "wss.example", port: 8073 };
      view.rerender(<ListenPage />);
      fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
      radio.refusal = {
        seq: 1,
        host: "SDR.K1VL.COM",
        port: 8076,
        code: "skywave_cap",
        message: "full of skywave",
        stillOn: { host: "wss.example", port: 8073 },
      };
      view.rerender(<ListenPage />);
      expect(screen.getByText("full of skywave")).toBeTruthy();
      radio.retune.mockClear();
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
      act(() => vi.advanceTimersByTime(500));
      expect(radio.retune).toHaveBeenCalledWith(
        expect.objectContaining({ host: "wss.example", port: 8073, secure: true }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=once a listener's switch is answered, a later refusal of that receiver (by Pick best, while another station plays) doesn't put back the pin and Receiver field from before that old click (owner D2); fails_when=the saved click survives the switch playing and another receiver being tuned; why_new=every review round since run 2 raised it; seam=mocked radio hook, real Pick best; no_claim=Pick best's own choice of candidates
  it("forgets a switch's saved click once the switch plays", () => {
    savePin({ host: "f4kiy.ddns.net", port: 8073 });
    radio.status = { state: "listening", host: "f4kiy.ddns.net", port: 8073 };
    const view = render(<ListenPage />);
    fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
    radio.status = { state: "listening", host: listed.host, port: listed.port };
    view.rerender(<ListenPage />);
    // A later refusal naming that receiver (as if another route tuned it) finds no click to undo.
    radio.refusal = {
      seq: 7,
      host: listed.host,
      port: listed.port,
      code: "skywave_cap",
      message: "taken",
      stillOn: { host: "f4kiy.ddns.net", port: 8073 },
    };
    view.rerender(<ListenPage />);
    expect((screen.getByLabelText("Receiver") as HTMLInputElement).value).toBe(listed.host);
    expect(screen.queryByText("taken")).toBeNull();
  });

  // Value: protects=the page wires /held (#155) into Pick best and the table: a receiver another Skywave listener holds is tried after the free one even when it ranks first, and the table is handed the held set; fails_when=page.tsx stops passing isHeld to usePickBest, stops feeding heldRef, or drops the held prop on ReceiverPicker; why_new=the hook tests inject isHeld and held directly; seam=useHeld and ReceiverPicker mocked; no_claim=the better-receiver offer (use-better-receiver tests) or /held's own answer
  it("tries a receiver another Skywave listener holds last, and tells the table", () => {
    held.current = new Set([`${listed.host}:${listed.port}`]);
    render(<ListenPage />);
    expect(screen.getByLabelText("held").textContent).toBe(`${listed.host}:${listed.port}`);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    expect(radio.tune).toHaveBeenCalledTimes(1);
    expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: backup.host, port: backup.port }));
  });

  // Value: protects=a failed Pick best run leaves no dead receiver saved; fails_when=tuneReceiver saves before the receiver plays; why_new=no test covered a chain that fails; seam=none; no_claim=real browser storage
  it("doesn't save receivers that Pick best tried and abandoned", () => {
    const view = render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
    view.rerender(<ListenPage />);
    expect(localStorage.getItem("skywave.receiver")).toBeNull();
  });

  // Value: protects=choosing from the list ends a running Pick best chain; fails_when=onChoose stops calling pickBest.cancel(), so a late busy overrides the user's choice; why_new=Stop was the only cancel path tested; seam=none; no_claim=real socket ordering
  it("choosing from the list ends Pick best, so a late failure doesn't override the choice", () => {
    const view = render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
    radio.tune.mockClear();
    radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
    view.rerender(<ListenPage />);
    expect(radio.tune).not.toHaveBeenCalled();
  });

  // Value: protects=Listen on the map is a user choice like the table: it ends a running Pick best chain; fails_when=the map's onListen bypasses chooseReceiver (tuneReceiver directly), so a late busy tunes over the user's pick; why_new=R1; seam=MapPanel mocked; no_claim=the card itself (ReceiverMap tests)
  it("listening from the map ends Pick best, so a late failure doesn't override the choice", () => {
    const view = render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    fireEvent.click(screen.getByRole("button", { name: "map listen" }));
    expect(radio.tune).toHaveBeenLastCalledWith(
      expect.objectContaining({ host: listed.host, port: listed.port, source: "list" }),
    );
    radio.tune.mockClear();
    radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
    view.rerender(<ListenPage />);
    expect(radio.tune).not.toHaveBeenCalled();
  });

  // Value: protects=the map stays out of the network between "listening" and the session's first audio, then loads; fails_when=the page gates on status instead of use-radio's heardAudio, or treats listening-without-audio as idle; why_new=R7; seam=fake timers, use-radio mocked; no_claim=idle-callback timing (hook tests)
  it("admits the map only once audio arrives", () => {
    vi.useFakeTimers();
    try {
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      const view = render(<ListenPage />);
      // No IntersectionObserver in jsdom: the World map's section counts as in view, so only audio is left.
      act(() => vi.advanceTimersByTime(30_000));
      expect(screen.getByLabelText("map admitted").textContent).toBe("no");
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(1_000));
      expect(screen.getByLabelText("map admitted").textContent).toBe("yes");
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=a map that can't draw still leaves a way to pick a receiver: Browse receivers opens the drawer at its table, with Back to map first (DD19, D43); fails_when=Browse doesn't open the drawer or the table, or Back is missing; why_new=design state table (map failed); drawer part added when the map left it (D12); seam=MapPanel and ReceiverPicker mocked; no_claim=focus/scroll in a real browser
  it("opens the drawer at the receiver table from the map's Browse receivers", () => {
    localStorage.setItem("skywave.receiver", JSON.stringify({ host: "f4kiy.ddns.net", port: "8073" }));
    render(<ListenPage />);
    expect(screen.getByLabelText("browse").textContent).toBe("closed");
    expect(screen.queryByRole("button", { name: "Back to map" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "map browse" }));
    expect(screen.getByLabelText("browse").textContent).toBe("open");
    expect(screen.getByRole("button", { name: "Change receiver" }).getAttribute("aria-expanded")).toBe("true");
    const drawer = document.getElementById("receiver-drawer")!;
    expect(drawer.querySelector("button")!.textContent).toBe("Back to map");
  });

  // Value: protects=D43 Browse receivers always moves focus into the drawer: with no table to land on yet (the list loading or failed, whose line is a status span that can't take focus), the drawer itself; fails_when=focus stays on the map's button behind a drawer that just opened; why_new=/review (Browse focus fallback); seam=ReceiverPicker mocked (renders neither the table nor the status line); no_claim=scroll position
  it("moves focus into the drawer from Browse receivers when there's no table to land on", () => {
    render(<ListenPage />);
    const browse = screen.getByRole("button", { name: "map browse" });
    browse.focus();
    fireEvent.click(browse);
    expect(document.activeElement).toBe(document.getElementById("receiver-drawer"));
  });

  // Value: protects=D29/E3 focus comes back to the World map heading from a drawer the map opened, by Back to map or by choosing a receiver, while "change" keeps sending it to change; fails_when=closeDrawer ignores where the drawer was opened from, Back leaves focus in an inert drawer, or Back outlives the drawer; why_new=D29, DD19, D43; seam=MapPanel and ReceiverPicker mocked; no_claim=scroll position
  it("returns focus to the World map heading from a drawer the map opened", () => {
    localStorage.setItem("skywave.receiver", JSON.stringify({ host: "f4kiy.ddns.net", port: "8073" }));
    render(<ListenPage />);
    const mapToggle = () => document.querySelector<HTMLElement>("#map-heading button")!;
    const change = screen.getByRole("button", { name: "Change receiver" });

    fireEvent.click(screen.getByRole("button", { name: "map browse" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to map" }));
    expect(change.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(mapToggle());
    expect(screen.queryByRole("button", { name: "Back to map" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "map browse" }));
    const choose = screen.getByRole("button", { name: "choose listed" });
    choose.focus();
    fireEvent.click(choose);
    expect(change.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(mapToggle());

    // Opened by change, it goes back to change, as before the map moved.
    fireEvent.click(change);
    expect(screen.queryByRole("button", { name: "Back to map" })).toBeNull();
    screen.getByRole("button", { name: "choose listed" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
    expect(document.activeElement).toBe(change);
  });

  // Value: protects=D17/X5 a map row's Tune with nothing playing starts Pick best on the row's frequency and mode; while listening it moves the dial and asks the receiver playing, with no Pick best that could cut the audio; fails_when=Tune always runs Pick best, never does, or tunes the old dial frequency; why_new=D8, D17; seam=MapPanel mocked (its row), use-radio mocked; no_claim=the better-receiver offer that follows (its own tests); also: Tune reports "finding" when idle, "tuning" while a receiver plays elsewhere or connects (it hasn't said it plays the Tune's frequency yet; owner, Step 16 review) and "tuned" only when it already plays it in that mode, and the map hears each answer (heardAt: a receiver starting, every retune answered, a stop) (DD11)
  it("tunes a map row: Pick best when idle, the dial alone while listening", () => {
    render(<ListenPage />);
    fireEvent.click(screen.getByRole("button", { name: "map tune" }));
    expect(radio.tune).toHaveBeenCalledWith(expect.objectContaining({ freqKhz: 9535, mode: "am", source: "list" }));
    expect(mapTuneResult.current).toBe("finding");
    cleanup();
    radio.tune.mockClear();

    radio.status = { state: "listening", host: listed.host, port: listed.port };
    radio.heardAudio = true;
    render(<ListenPage />);
    fireEvent.click(screen.getByRole("button", { name: "map tune" }));
    expect(radio.tune).not.toHaveBeenCalled();
    expect(Number(screen.getByRole("slider", { name: "Tuning dial" }).getAttribute("aria-valuenow"))).toBe(9535);
    // The receiver hasn't said it plays 9,535 kHz yet: a playing one may refuse the retune.
    expect(mapTuneResult.current).toBe("tuning");
    expect(screen.getByLabelText("map heard at").textContent).toBe("null");
    cleanup();

    // Already playing it in that mode: nothing is sent, so it's tuned now.
    radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9535, mode: "am" };
    render(<ListenPage />);
    expect(screen.getByLabelText("map heard at").textContent).toBe("9535");
    fireEvent.click(screen.getByRole("button", { name: "map tune" }));
    expect(radio.tune).not.toHaveBeenCalled();
    expect(mapTuneResult.current).toBe("tuned");
    cleanup();

    // Every retune answered: the map hears what the receiver kept.
    radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 7000, mode: "am" };
    radio.settled = { freqKhz: 9535, mode: "am" };
    render(<ListenPage />);
    expect(screen.getByLabelText("map heard at").textContent).toBe("9535");
    radio.settled = null;
    cleanup();

    // Still connecting: the dial moves, but it isn't "Tuned to" until a receiver plays.
    radio.status = { state: "connecting", host: listed.host, port: listed.port };
    render(<ListenPage />);
    fireEvent.click(screen.getByRole("button", { name: "map tune" }));
    expect(radio.tune).not.toHaveBeenCalled();
    expect(mapTuneResult.current).toBe("tuning");
    expect(screen.getByLabelText("map heard at").textContent).toBe("none");
  });

  // Value: protects=a first-time visitor who opens the drawer finds the receiver list already open, a returning one doesn't get it in the way; fails_when=the first-visit setBrowseOpen(!host) is dropped or inverted; why_new=the picker mock ignored `open`; seam=none; no_claim=the details element's own toggle
  it("opens the receiver list on a first visit only", () => {
    render(<ListenPage />);
    expect(screen.getByLabelText("browse").textContent).toBe("open");
    cleanup();

    localStorage.setItem("skywave.receiver", JSON.stringify({ host: "f4kiy.ddns.net", port: "8073" }));
    render(<ListenPage />);
    expect(screen.getByLabelText("browse").textContent).toBe("closed");
  });

  // Value: protects=a shared link opens the page tuned to its frequency, mode and receiver, ready for Listen, and is applied once; fails_when=the link is ignored, starts a first visit's drawer, or stays in the URL; why_new=deep links for launch; seam=none; no_claim=clipboard permissions in real browsers
  it("opens tuned from a shared link, dialing its receiver public-only", () => {
    window.history.replaceState(null, "", "/?f=9580&m=usb&rx=kiwi.example:8074");
    render(<ListenPage />);
    expect(window.location.search).toBe("");
    expect(screen.getByLabelText("browse").textContent).toBe("closed");
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    expect(radio.tune).toHaveBeenCalledWith({
      host: "kiwi.example",
      port: 8074,
      freqKhz: 9580,
      mode: "usb",
      source: "list",
    });
    // Saved as the pin only once it plays, like any other choice.
    expect(localStorage.getItem("skywave.pin")).toBeNull();
  });

  // Value: protects=Copy link puts where the dial is, and the tuned receiver, on the clipboard; fails_when=the link leaves out the receiver or the tuning; why_new=deep links for launch; seam=navigator.clipboard; no_claim=real clipboard permissions
  it("copies a link to the current tuning", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    savePin({ host: "kiwi.example", port: 8073 });
    render(<ListenPage />);
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/?f=10000&m=am&rx=kiwi.example%3A8073`);
    expect(await screen.findByRole("button", { name: "Link copied" })).toBeTruthy();
  });

  // Value: protects=#61 v18 Copy link, pressed while a station page's offer shows (its Pick best for the link's frequency), carries that offer (pick=1), its station (st) and the link's own mode (m, even after a switch to USB), so whoever opens it gets the same station held, ranked the same way, on a shared frequency; once the offer is gone (the dial moved) it copies a plain tuning, as before; fails_when=the copied link drops pick or st during the offer, or writes the dial's switched mode (the recipient ranks a broadcaster with the utility reach), (the recipient's Pick best ranks with no station, the pre-v18 wrong-station case), or keeps them after the offer ends; why_new=Codex review of run 20, owner chose to carry pick and st (2026-12-06); seam=navigator.clipboard, the schedule and list hooks mocked; no_claim=real clipboard permissions
  it("copies a station page's offer and station while the offer shows", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    window.history.replaceState(null, "", "/?f=6640&m=am&pick=1&st=new-york-radio");
    render(<ListenPage />);
    expect(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenLastCalledWith(`${window.location.origin}/?f=6640&m=am&pick=1&st=new-york-radio`);
    // Switched to USB first: still the link's AM, so whoever opens it ranks the station as here.
    fireEvent.click(await screen.findByRole("button", { name: "Link copied" }));
    act(() => fireEvent.click(screen.getByRole("radio", { name: "USB" })));
    fireEvent.click(screen.getByRole("button", { name: /Copy link|Link copied/ }));
    expect(writeText).toHaveBeenLastCalledWith(`${window.location.origin}/?f=6640&m=am&pick=1&st=new-york-radio`);
    // The dial moved: the offer is gone, and so is it from the link.
    fireEvent.click(await screen.findByRole("button", { name: "Link copied" }));
    const readout = screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement;
    act(() => readout.focus());
    fireEvent.change(readout, { target: { value: "9580" } });
    fireEvent.submit(readout.form!);
    expect(screen.queryByRole("button", { name: "Pick best for 6,640 kHz" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Copy link|Link copied/ }));
    expect(String((writeText.mock.lastCall as unknown as [string])[0])).not.toMatch(/pick=|st=/);
  });

  // Value: protects=a first visit opens Find a station, a tab the listener picks is shown (the others hidden but mounted) and remembered, and the next visit reopens it; fails_when=the first tab is wrong, the choice isn't saved, or a return visit opens the default; why_new=tabs replace folds (#242, owner: Find a station first, return visits reopen the last tab); seam=localStorage; no_claim=layout
  it("opens Find a station first, and the last tab chosen on the next visit", () => {
    const view = render(<ListenPage />);
    expect(screen.getByRole("tab", { name: "Find a station" }).getAttribute("aria-selected")).toBe("true");
    expect(document.getElementById("listen-panel-find")!.hidden).toBe(false);
    expect(document.getElementById("listen-panel-signal-stations")!.hidden).toBe(true);
    expect(localStorage.getItem("skywave.tab")).toBeNull();
    openTab("Signal stations");
    expect(document.getElementById("listen-panel-signal-stations")!.hidden).toBe(false);
    expect(document.getElementById("listen-panel-find")!.hidden).toBe(true);
    expect(localStorage.getItem("skywave.tab")).toBe("signal-stations");
    view.unmount();
    render(<ListenPage />);
    expect(screen.getByRole("tab", { name: "Signal stations" }).getAttribute("aria-selected")).toBe("true");
  });

  // Value: protects=&sig= opens the Signal stations tab and &tab= opens the named tab for that visit without changing the saved tab, and the query is cleared so a reload returns to the saved tab; fails_when=a link overwrites skywave.tab or is ignored, or a tab-only link stays in the address bar; why_new=new URL parameter (#242); seam=parseShareLink; no_claim=scroll position
  it.each([
    ["/?sig=uvb-76", "Signal stations"],
    ["/?tab=beacons", "Beacons and nets"],
    ["/?sig=uvb-76&tab=beacons", "Signal stations"],
  ])("opens the tab %s names for this visit only", (url, name) => {
    localStorage.setItem("skywave.tab", "saved");
    window.history.replaceState(null, "", url);
    render(<ListenPage />);
    expect(screen.getByRole("tab", { name }).getAttribute("aria-selected")).toBe("true");
    expect(localStorage.getItem("skywave.tab")).toBe("saved");
    expect(window.location.search).toBe("");
  });

  // Value: protects=a Saved list link opens Saved in the first paint on a public site, so the remembered tab never shows first and then flips, and it isn't remembered; a private site, whose Presets ignores such links, keeps the remembered tab; fails_when=the page leaves the Saved link to Presets' later effect again, or opens Saved for a link Presets won't take; why_new=#242 review (Codex P2, owner: fix); seam=Presets mocked (it never reads the fragment here, so only the page can open Saved), env stubbed; no_claim=the real Presets link parsing and dialog (Presets tests)
  it.each([
    ["1", "Saved"],
    ["", "Beacons and nets"],
  ])("opens Saved before the first paint for a Saved list link (public=%s)", (flag, name) => {
    vi.stubEnv("NEXT_PUBLIC_SITE_PUBLIC", flag);
    localStorage.setItem("skywave.tab", "beacons");
    window.history.replaceState(null, "", "/#presets=abc");
    try {
      render(<ListenPage />);
      expect(screen.getByRole("tab", { name }).getAttribute("aria-selected")).toBe("true");
      expect(localStorage.getItem("skywave.tab")).toBe("beacons");
    } finally {
      window.history.replaceState(null, "", "/");
      vi.unstubAllEnvs();
    }
  });

  // Value: protects=a link that only names a tab still gives a first visit its open receiver list, as a visit with no link does; fails_when=a tab-only link counts as a tuning link and shuts the first visit's list; why_new=&tab= links (#242); seam=localStorage; no_claim=the drawer's layout
  it("keeps a first visit's list open for a link that only names a tab", () => {
    window.history.replaceState(null, "", "/?tab=saved");
    render(<ListenPage />);
    expect(screen.getByRole("tab", { name: "Saved" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByLabelText("browse").textContent).toBe("open");
  });

  // Value: protects=a saved fold of a section that became a tab no longer hides it, and only the World map keeps its fold; fails_when=an old skywave.folded id still hides a panel, or the map's fold is lost; why_new=tabs replace skywave.folded for these sections for good (owner, #242); seam=localStorage; no_claim=none
  it("ignores old folds of sections that are tabs now", () => {
    localStorage.setItem("skywave.folded", JSON.stringify(["station-search", "map"]));
    render(<ListenPage />);
    expect(document.getElementById("listen-panel-find")!.hidden).toBe(false);
    expect(document.querySelector("#map-heading button")!.getAttribute("aria-expanded")).toBe("false");
  });

  // Value: protects=folding the World map from the page is saved and comes back folded on the next visit, and unfolding it clears the key; fails_when=the map toggle stops calling saveFolded, or the page stops loading the saved fold, so the map reopens every visit; why_new=coverage audit (#242): the page test that checked a fold was remembered was rewritten for tabs, leaving the map's page-level save untested; seam=localStorage; no_claim=the map's own loading (MapPanel tests)
  it("remembers the World map's fold on the next visit", () => {
    const toggle = () => document.querySelector<HTMLElement>("#map-heading button")!;
    const view = render(<ListenPage />);
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    act(() => fireEvent.click(toggle()));
    expect(JSON.parse(localStorage.getItem("skywave.folded")!)).toEqual(["map"]);
    view.unmount();
    render(<ListenPage />);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    act(() => fireEvent.click(toggle()));
    expect(localStorage.getItem("skywave.folded")).toBeNull();
  });

  // Value: protects=the World map link beside the tabs opens a folded map as it takes the listener there, and the map stays open on the next visit, as its heading's toggle does; an open map stays open; fails_when=the link only scrolls to a closed heading, the unfold isn't saved, or the link toggles an open map shut; why_new=#242 final review (owner: fix now, remembered); seam=localStorage; no_claim=the scroll itself (a plain #map-heading anchor in a real browser)
  it("opens a folded World map from the World map link, and remembers it", () => {
    localStorage.setItem("skywave.folded", JSON.stringify(["map"]));
    const toggle = () => document.querySelector<HTMLElement>("#map-heading button")!;
    const link = () => screen.getByRole("link", { name: "World map ↓" });
    render(<ListenPage />);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    act(() => fireEvent.click(link()));
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(localStorage.getItem("skywave.folded")).toBeNull();
    act(() => fireEvent.click(link()));
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
  });

  // Value: protects=a share link naming a signal station brings the page to the tab panel (where its tab is now shown) once, from the top; fails_when=focusSignalStations scrolls to an id that no longer exists (the old Signal stations heading), so the optional chaining silently scrolls nowhere, or the panel loses its id; why_new=coverage audit (#242): the scroll target moved from the section heading to the panel and nothing checked it; seam=scrollIntoView stubbed (jsdom has none); no_claim=where a real browser lands
  it("scrolls the tab panel into view for a link naming a signal station", () => {
    const scrolled: Element[] = [];
    const scroll = vi.fn(function (this: Element) {
      scrolled.push(this);
    });
    Element.prototype.scrollIntoView = scroll;
    try {
      window.history.replaceState(null, "", "/?sig=uvb-76");
      render(<ListenPage />);
      const panel = document.getElementById("listen-tabs")!;
      expect(panel.contains(screen.getByRole("tab", { name: "Signal stations" }))).toBe(true);
      expect(scrolled).toEqual([panel]);
      expect(scroll).toHaveBeenCalledWith({ block: "start" });
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  // Value: protects=← → on a focused tab move between tabs and never retune; ← → anywhere else still tune; fails_when=[role="tablist"] is missing from OWN_ARROWS, or the tab row swallows the page's keys; why_new=new arrow-key owner on the page (#242); seam=keepsArrowKeys; no_claim=tab styling
  it("moves between tabs with ← → on a tab, and tunes with them elsewhere", () => {
    render(<ListenPage />);
    const dialAt = () => Number(screen.getByRole("slider", { name: "Tuning dial" }).getAttribute("aria-valuenow"));
    const before = dialAt();
    const find = screen.getByRole("tab", { name: "Find a station" });
    find.focus();
    act(() => fireEvent.keyDown(find, { key: "ArrowRight" }));
    expect(screen.getByRole("tab", { name: "Signal stations" }).getAttribute("aria-selected")).toBe("true");
    expect(dialAt()).toBe(before);
    act(() => fireEvent.keyDown(document.body, { key: "ArrowRight" }));
    expect(dialAt()).toBe(before + 1);
  });

  // Value: protects=a share link naming a signal station (&sig, #100) with no frequency tunes the station's frequency, and header Listen ranks receivers by the path from its transmitter: a European receiver (low SNR, in range of UVB-76) before a stronger one in Australia (out of range), where the list's own order would pick Australia; Copy link keeps sig beside the receiver Pick best tuned; fails_when=sig is ignored, Listen falls back to the list's order, or Copy link drops the station; why_new=#100 share links and #99 ranking; seam=useRadio and the list hook mocked; no_claim=the ranking rules (signal-rank tests)
  it("opens a station from a shared link and ranks Listen by its path", async () => {
    const sydney = { ...listed, snr: 50, lat: -33.9, lon: 151.2 };
    const berlin = { ...backup, snr: 5, lat: 52.5, lon: 13.4 };
    receiverList.data = { receivers: [sydney, berlin] };
    window.history.replaceState(null, "", "/?sig=uvb-76");
    render(<ListenPage />);
    expect(window.location.search).toBe("");
    act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
    expect(radio.tune).toHaveBeenLastCalledWith(
      expect.objectContaining({ host: berlin.host, freqKhz: 4_625, mode: "usb" }),
    );
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/?f=4625&m=usb&rx=backup.example%3A8073&sig=uvb-76`,
    );
  });

  // Value: protects=a shared link naming a station with nothing of it to tune (off the air for good, a numbers station without its frequency, or a frequency that isn't the station's) leaves header Listen as plain Pick best on the dial (the list's order: Sydney's higher SNR), never a dead button or a path-ranked "signal" run on an unrelated frequency; fails_when=sig sets a station pick it can't tune (Listen does nothing, or #61 gets a false signal row); why_new=#100 review findings 1 and 2, then the /ship review (an unrelated f); seam=useRadio and the list hook mocked; no_claim=none
  it.each([
    ["?sig=chu", 10_000, "am"],
    ["?sig=e07", 10_000, "am"],
    ["?f=9580&m=am&sig=uvb-76", 9_580, "am"],
  ])("keeps plain Listen for %s, which has nothing of the station to tune", (search, freqKhz, mode) => {
    const sydney = { ...listed, snr: 50, lat: -33.9, lon: 151.2 };
    const berlin = { ...backup, snr: 5, lat: 52.5, lon: 13.4 };
    receiverList.data = { receivers: [sydney, berlin] };
    window.history.replaceState(null, "", `/${search}`);
    render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
    expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: sydney.host, freqKhz, mode }));
  });

  // Value: protects=D17 a map row's Tune on a catalog station with nothing playing ranks Pick best by the path from its transmitter (a European receiver before a stronger Australian one for UVB-76), and the station becomes the pick (not a Listen, owner 2026-12-03); fails_when=Tune runs plain Pick best on the list's order, or the pick is set too late for the run's ranking; why_new=feature-dev review (Tune only tested on a non-catalog row); seam=MapPanel mocked (its row), useRadio and the list hook mocked; no_claim=the ranking rules (signal-rank tests)
  // Value: protects=a map Tune on an EiBi row with nothing playing ranks Pick best by the path from that row's own transmitter site, so on a shared frequency the listener gets a receiver for the broadcaster they chose; it isn't a pick (no sig=); fails_when=the site is dropped and the run ranks by signal and load alone; why_new=/review pass 2 (Codex: Tune drops the row's site); seam=MapPanel mocked with a site, the list hook mocked; no_claim=signal-rank's path model
  // Value (extension): protects=DD11 a placed row's Tune that starts a run reports "finding", so the map announces it; fails_when=the transmitter branch of tuneStation returns null or drops listenAt's result; why_new=the tx branch's result was only checked with no list (null); seam=MapPanel mocked; no_claim=the announcement wording (MapPanel test)
  it("ranks a map Tune on an EiBi row by the path from its site", () => {
    const sydney = { ...listed, snr: 50, lat: -33.9, lon: 151.2 };
    const berlin = { ...backup, snr: 5, lat: 52.5, lon: 13.4 };
    receiverList.data = { receivers: [sydney, berlin] };
    mapTuneSite.current = {
      key: "eibi:D-n",
      source: "eibi",
      lat: 52.65,
      lon: 12.9,
      confidence: "known",
      name: "Nauen",
      label: "Nauen, Germany",
      rows: [mapRow],
    };
    render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "map tune" })));
    expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: berlin.host, freqKhz: 9_535 }));
    expect(mapTuneResult.current).toBe("finding");
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenLastCalledWith(expect.not.stringContaining("sig="));
  });

  it("ranks a map Tune on a catalog station by its path", () => {
    const sydney = { ...listed, snr: 50, lat: -33.9, lon: 151.2 };
    const berlin = { ...backup, snr: 5, lat: 52.5, lon: 13.4 };
    receiverList.data = { receivers: [sydney, berlin] };
    mapTuneRow.current = {
      ...mapRow,
      key: "uvb",
      khz: 4_625,
      mode: "usb",
      station: "UVB-76",
      listed: "UVB-76",
      slug: "uvb-76",
    };
    render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "map tune" })));
    expect(radio.tune).toHaveBeenLastCalledWith(
      expect.objectContaining({ host: berlin.host, freqKhz: 4_625, mode: "usb" }),
    );
    // The station is the pick (Copy link names it), though not a Listen (owner 2026-12-03).
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining("sig=uvb-76"));
  });

  // Value: protects=a map Tune on a row with no mode of its own picks the mode Find a station would (clickMode: USB for a Volmet on 8957 and a coastguard on 1770), not the dial's plain guess; fails_when=tuneStation goes back to guessMode and ship and aircraft stations open in AM from the map; why_new=found on Jason's question about default modes (2026-12-28); seam=MapPanel mocked (its row), use-radio mocked; no_claim=the mode rule itself (station-search.test)
  it.each([
    [8_957, "Shannon Volmet"],
    [1_770, "Shetland Coastguard"],
  ])("tunes a map row on %i kHz in the mode Find a station would", (khz, station) => {
    mapTuneRow.current = { ...mapRow, key: station, khz, station, listed: station };
    render(<ListenPage />);
    fireEvent.click(screen.getByRole("button", { name: "map tune" }));
    expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: khz, mode: "usb" }));
  });

  // Value: protects=CX4 a map Tune while listening makes a catalog station the pick, and a later Tune on a non-catalog row ends it, so a reception report isn't put down to the old station; fails_when=a non-catalog Tune leaves the earlier signal pick in place, or a catalog Tune doesn't set it; why_new=feature-dev review (CX4 unguarded); seam=MapPanel mocked (its row), Copy link reads the pick; no_claim=the report prompt itself
  it("picks a catalog station on a map Tune while listening, and a non-catalog Tune ends the pick", () => {
    radio.status = { state: "listening", host: listed.host, port: listed.port };
    radio.heardAudio = true;
    mapTuneRow.current = {
      ...mapRow,
      key: "uvb",
      khz: 4_625,
      mode: "usb",
      station: "UVB-76",
      listed: "UVB-76",
      slug: "uvb-76",
    };
    const view = render(<ListenPage />);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: "map tune" }));
    expect(radio.tune).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining("sig=uvb-76"));

    mapTuneRow.current = mapRow;
    view.rerender(<ListenPage />);
    fireEvent.click(screen.getByRole("button", { name: "map tune" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenLastCalledWith(expect.not.stringContaining("sig="));
  });

  // Value: protects=D12/X2 the page tells the map a tune is under way (it holds its code and says it opens once the radio plays), and a map already admitted stays admitted through a later tune; fails_when=busy isn't passed, or admission drops when a tune starts; why_new=feature-dev review (busy wiring untested at page level); seam=MapPanel mocked, use-radio mocked, fake timers; no_claim=the code gate itself (MapPanel tests)
  it("tells the map a tune is under way, and keeps it admitted through one", () => {
    vi.useFakeTimers();
    try {
      const view = render(<ListenPage />);
      act(() => vi.advanceTimersByTime(30_000));
      expect(screen.getByLabelText("map busy").textContent).toBe("no");
      expect(screen.getByLabelText("map admitted").textContent).toBe("yes");
      radio.status = { state: "connecting", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(screen.getByLabelText("map busy").textContent).toBe("yes");
      expect(screen.getByLabelText("map admitted").textContent).toBe("yes");
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=X2 the map stays held between Pick best's candidates (a refusal's "error" before the next one connects), not only while one connects; fails_when=busy is starting || connecting alone and the gate opens between candidates; why_new=/review cycle 2 (adversarial: gate opens between candidates); seam=MapPanel mocked, use-radio mocked; no_claim=the gate itself (MapPanel tests)
  it("keeps the map held while Pick best moves to its next receiver", () => {
    const view = render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    radio.status = { state: "connecting", host: listed.host, port: listed.port };
    view.rerender(<ListenPage />);
    radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
    view.rerender(<ListenPage />);
    expect(screen.getByLabelText("map busy").textContent).toBe("yes");
  });

  // Value: protects=X2 a receiver switch while the old one plays on (radio.tuning with the status still "listening") holds the map's code, so MapLibre never loads during the switch; fails_when=busy reads `starting` (tuning && !live), which is false while audio plays; why_new=/gstack-ship Step 11 (Codex adversarial: gate bypassed during a switch); seam=MapPanel mocked, use-radio mocked; no_claim=the gate itself (MapPanel tests)
  it("keeps the map held while a receiver switch runs under audio", () => {
    radio.status = { state: "listening", host: listed.host, port: listed.port };
    radio.heardAudio = true;
    const view = render(<ListenPage />);
    expect(screen.getByLabelText("map busy").textContent).toBe("no");
    radio.tuning = true;
    view.rerender(<ListenPage />);
    expect(screen.getByLabelText("map busy").textContent).toBe("yes");
    radio.tuning = false;
    view.rerender(<ListenPage />);
    expect(screen.getByLabelText("map busy").textContent).toBe("no");
  });

  // Value: protects=D32 the map never loads inside a folded section, even after its section was scrolled past (the in-view latch) before audio came; fails_when=admission reads only audio and the latch, so MapLibre starts in a hidden body; why_new=/review cycle 2 (adversarial: load while folded); seam=MapPanel mocked, use-radio mocked, fake timers; no_claim=keepSize (a loaded map stays loaded when folded)
  it("doesn't load the map while its section is folded", () => {
    vi.useFakeTimers();
    try {
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      radio.heardAudio = true;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(document.querySelector<HTMLElement>("#map-heading button")!));
      act(() => vi.advanceTimersByTime(30_000));
      expect(screen.getByLabelText("map admitted").textContent).toBe("no");
      act(() => fireEvent.click(document.querySelector<HTMLElement>("#map-heading button")!));
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(1_000));
      expect(screen.getByLabelText("map admitted").textContent).toBe("yes");
    } finally {
      vi.useRealTimers();
    }
  });

  describe("the band scan waits for someone to see it (#243)", () => {
    beforeEach(() => {
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      radio.heardAudio = true;
      radio.canScan = true;
    });
    const onThisReceiver = () => screen.getByRole("tab", { name: "On this receiver" });

    // Value: protects=no scan starts while another tab is shown than On this receiver or Find a station, whose "strong here" tags it feeds; fails_when=the scan effect ignores the tab shown; why_new=the scan ran for listeners who never looked (#243), now by tab (#242); seam=the scan effect in page.tsx with useRadio mocked, fake timers; no_claim=the radio service's cache
    it("starts no scan while another tab is shown", () => {
      vi.useFakeTimers();
      try {
        render(<ListenPage />);
        openTab("Saved");
        act(() => vi.advanceTimersByTime(60_000));
        expect(radio.startScan).not.toHaveBeenCalled();
        // Its tab says why nothing has been scanned.
        expect(onThisReceiver().textContent).toContain("scans when opened");
      } finally {
        vi.useRealTimers();
      }
    });

    // Value: protects=showing On this receiver after the settle delay starts the scan at once; fails_when=showing it waits another AUTO_SCAN_MS or never scans; why_new=new trigger (#243), now a tab (#242); seam=same; no_claim=scan results
    it("scans at once when On this receiver is shown after the wait", () => {
      vi.useFakeTimers();
      try {
        render(<ListenPage />);
        openTab("Saved");
        act(() => vi.advanceTimersByTime(30_000));
        openTab("On this receiver");
        expect(radio.startScan).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    // Value: protects=showing On this receiver before the settle delay still waits for it, so a quick switch isn't scanned; fails_when=showing the tab skips the wait; why_new=#243 acceptance; seam=same; no_claim=scan results
    it("still waits out the delay when shown early", () => {
      vi.useFakeTimers();
      try {
        render(<ListenPage />);
        openTab("Saved");
        act(() => vi.advanceTimersByTime(2_000));
        openTab("On this receiver");
        act(() => vi.advanceTimersByTime(5_000));
        expect(radio.startScan).not.toHaveBeenCalled();
        act(() => vi.advanceTimersByTime(5_000));
        expect(radio.startScan).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    // Value: protects=Find a station shown alone keeps the scan, so its "strong here" tags still come (owner 2026-12-03), and the On this receiver tab doesn't claim it waits to be opened; fails_when=the condition, or the tab's waitsForOpen, reads only the On this receiver tab; why_new=#243 owner decision, now a tab (#242); seam=same; no_claim=the tags themselves (StationSearch tests)
    it("scans while Find a station is shown", () => {
      vi.useFakeTimers();
      try {
        render(<ListenPage />);
        expect(screen.getByRole("tab", { name: "Find a station" }).getAttribute("aria-selected")).toBe("true");
        expect(onThisReceiver().textContent).not.toContain("scans when opened");
        act(() => vi.advanceTimersByTime(10_000));
        expect(radio.startScan).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    // Value: protects=showing a scan's tab during a receiver switch sends no scan for the receiver being left, which would reach the new receiver's Kiwi before its settle; a switch that ends back on the old one scans it then; fails_when=the scan effect ignores radio.tuning; why_new=/gstack-ship Codex adversarial review of #243 (owner: fix now); seam=same; no_claim=the service's ordering of tune and scan
    it("doesn't scan when a tab is shown mid-switch", () => {
      vi.useFakeTimers();
      try {
        const view = render(<ListenPage />);
        openTab("Saved");
        act(() => vi.advanceTimersByTime(30_000));
        // A switch starts: the status still names the receiver playing until the service answers.
        radio.tuning = true;
        radio.heardAudio = false;
        view.rerender(<ListenPage />);
        openTab("On this receiver");
        expect(radio.startScan).not.toHaveBeenCalled();
        // The switch fails and the same receiver plays on: now it's scanned.
        radio.tuning = false;
        radio.heardAudio = true;
        view.rerender(<ListenPage />);
        expect(radio.startScan).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
        radio.tuning = false;
      }
    });

    // Value: protects=a radio service that can't scan has no On this receiver tab, and a listener who last chose it sees Find a station; fails_when=the tab stays with an empty panel, or the page shows nothing; why_new=scanOff drops a tab (#242); seam=useRadio mocked; no_claim=none
    it("drops the On this receiver tab when the service can't scan", () => {
      localStorage.setItem("skywave.tab", "signals");
      radio.scanOff = true;
      try {
        render(<ListenPage />);
        expect(screen.queryByRole("tab", { name: "On this receiver" })).toBeNull();
        expect(screen.getByRole("tab", { name: "Find a station" }).getAttribute("aria-selected")).toBe("true");
        expect(localStorage.getItem("skywave.tab")).toBe("signals");
      } finally {
        radio.scanOff = false;
      }
    });
  });

  // Value: protects=X2 holds the map's code only while a tune starts or connects, so a map admitted while a receiver plays (Listen, then scroll down) draws at once; fails_when=the page passes its listening-inclusive busy and the map sits on "Loading the map…" until Stop; why_new=/review C1 (adversarial + red team); seam=MapPanel mocked, use-radio mocked; no_claim=the gate itself (MapPanel tests)
  it("doesn't hold the map while a receiver plays", () => {
    radio.status = { state: "listening", host: listed.host, port: listed.port };
    render(<ListenPage />);
    expect(screen.getByLabelText("map busy").textContent).toBe("no");
  });

  // Value: protects=a station link with its frequency but no mode tunes the station's mode (USB for UVB-76), not the mode this browser last saved, and Listen ranks by its path; fails_when=the saved mode (AM) wins; why_new=/ship review of #100; seam=useRadio and the list hook mocked; no_claim=none
  it("takes a station link's mode from its channel", () => {
    const sydney = { ...listed, snr: 50, lat: -33.9, lon: 151.2 };
    const berlin = { ...backup, snr: 5, lat: 52.5, lon: 13.4 };
    receiverList.data = { receivers: [sydney, berlin] };
    window.history.replaceState(null, "", "/?f=4625&sig=uvb-76");
    render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
    expect(radio.tune).toHaveBeenLastCalledWith(
      expect.objectContaining({ host: berlin.host, freqKhz: 4_625, mode: "usb" }),
    );
  });

  // Value: protects=header Listen on a picked numbers station ranks by its path only while Priyom lists it on the air; once its slot is over it's plain Pick best, so no "signal" run goes into silence; fails_when=the pick outlives the schedule; why_new=/ship review of #100, clock pinned in #139; seam=usePriyomSchedule mocked, Date pinned to midday over the Berlin path (20 MHz ranks by daylight, so the real clock made it fail at night); no_claim=the 10-minute on-air estimate, the daylight rule itself (signal-rank tests)
  it.each([
    ["on the air", 60_000, "backup.example"],
    ["over", 20 * 60_000, "sdr.k1vl.com"],
  ])("ranks header Listen by path only while the picked slot is %s", (_, agoMs, host) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MIDDAY_OVER_EUROPE);
    const sydney = { ...listed, snr: 50, lat: -33.9, lon: 151.2 };
    const berlin = { ...backup, snr: 5, lat: 52.5, lon: 13.4 };
    receiverList.data = { receivers: [sydney, berlin] };
    priyomSchedule.current = [
      { station: "E11", startMs: Date.now() - agoMs, khz: 20_167, mode: "usb", summary: "E11 20167kHz USB" },
    ];
    window.history.replaceState(null, "", "/?f=20167&m=usb&sig=e11");
    try {
      render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host, freqKhz: 20_167 }));
    } finally {
      priyomSchedule.current = null;
      vi.useRealTimers();
    }
  });

  // Value: protects=header Listen on an old link (E11 on 5371) while Priyom has E11 on the air elsewhere (4909) is plain Pick best, never a signal run ranked for the link's dead frequency (#148 D16); fails_when=the check goes back to "on the air anywhere"; why_new=D16 (Codex C4, pre-existing since #100); seam=usePriyomSchedule mocked, Date pinned; no_claim=the ranking itself
  it("runs plain Pick best for a link whose station is on the air on another frequency", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MIDDAY_OVER_EUROPE);
    const sydney = { ...listed, snr: 50, lat: -33.9, lon: 151.2 };
    const berlin = { ...backup, snr: 5, lat: 52.5, lon: 13.4 };
    receiverList.data = { receivers: [sydney, berlin] };
    priyomSchedule.current = [
      { station: "E11", startMs: Date.now() - 60_000, khz: 4_909, mode: "usb", summary: "E11 4909kHz USB" },
    ];
    window.history.replaceState(null, "", "/?f=5371&m=usb&sig=e11");
    try {
      render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      // Pick best by signal strength (Sydney), not by E11's path (Berlin).
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: "sdr.k1vl.com", freqKhz: 5_371 }));
    } finally {
      priyomSchedule.current = null;
      vi.useRealTimers();
    }
  });

  // Value: protects=the F06 data slot's panel row reads "17,532 kHz RTTY · dial 17,529.875 USB" (kHz with commas, #239) in two wrappable pieces, and its Listen tunes Priyom's RTTY slot on its USB dial (2.125 kHz below the listed 17,532) and leaves the RTTY decoder off, since F06's baud and shift needn't match the decoder's (#148 R15, owner: the decoder never auto-enables for these rows); fails_when=signal Listen starts calling setDecode for data rows the way GhostNet's RTTY slot does, or tunes the listed frequency; why_new=/ship coverage audit of #148: the rule was verified only by reading; seam=useRadio, the list hook and usePriyomSchedule mocked; no_claim=what the slot sounds like on the air (TODOS live-slot check)
  it("tunes an F06 slot's USB dial from the panel without turning the decoder on", () => {
    receiverList.data = { receivers: [listed, backup] };
    radio.decodeModes = ["rtty", "navtex"];
    priyomSchedule.current = [
      {
        station: "F06",
        designator: "F06a",
        startMs: Date.now() - 60_000,
        khz: 17_529.875,
        mode: "usb",
        data: true,
        listedKhz: 17_532,
        summary: "F06a 17532kHz RTTY",
      },
    ];
    try {
      render(<ListenPage />);
      openTab("Signal stations");
      // Its row shows Priyom's frequency, then the dial, in two pieces a phone cell may wrap between (owner, #148), in kHz like the rest of the page (#239).
      const cell = document.querySelector('tr[data-slug="f06"] .sched-freq')!;
      expect(cell.textContent).toBe("17,532 kHz RTTY · dial 17,529.875 USB");
      expect(cell.classList.contains("sched-freq-split")).toBe(true);
      expect([...cell.querySelectorAll(".sched-freq-parts > span")].map((e) => e.textContent)).toEqual([
        "17,532 kHz RTTY",
        "· dial 17,529.875 USB",
      ]);
      act(() => fireEvent.click(screen.getByRole("button", { name: /^Listen to F06 on/ })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 17_529.875, mode: "usb" }));
      expect(radio.setDecode).not.toHaveBeenCalled();
    } finally {
      priyomSchedule.current = null;
    }
  });

  // Value: protects=#102 the page hands signals.lastHeard's answer to the Signal stations panel, so a station listeners heard shows its "heard N ago" badge on the real page; fails_when=page.tsx drops heard={signalHeard} (the prop is optional, so TypeScript wouldn't notice) and every badge silently disappears; why_new=the panel test passes heard directly and this file mocked the hook to null; seam=useSignalLastHeard mocked; no_claim=the query's polling
  it("shows the panel's last-heard badge from the page's lastHeard query", () => {
    const minute = Math.floor(Date.now() / 60_000) * 60_000;
    signalHeard.current = { "uvb-76": { heardMs: minute - 40 * 60_000, either: null, heard24h: 1, notHeard24h: 0 } };
    try {
      render(<ListenPage />);
      openTab("Signal stations");
      const row = screen.getAllByRole("row").find((r) => within(r).queryByText("UVB-76", { exact: true }))!;
      expect(row.textContent).toMatch(/heard (40|41) min ago/);
    } finally {
      signalHeard.current = null;
    }
  });

  // Value: protects=with no receiver list yet, header Listen on a picked station opens the drawer, so the page message's Receiver field and Try again are in view, as plain Listen does; fails_when=the signal path sets the message but leaves the drawer shut; why_new=/ship review of #100 (important); seam=the list hook mocked; no_claim=none
  it("opens the drawer for a station's Listen with no receiver list", () => {
    receiverList.data = undefined;
    window.history.replaceState(null, "", "/?sig=uvb-76");
    render(<ListenPage />);
    const drawer = document.getElementById("receiver-drawer")!;
    expect(drawer.hasAttribute("inert")).toBe(true);
    act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
    expect(drawer.hasAttribute("inert")).toBe(false);
  });

  // Value: protects=with no receiver list yet, a map Tune on a catalog station opens the drawer (its Receiver field and Try again) and tunes nothing; fails_when=the Tune fails silently behind a closed drawer; why_new=/review (no-list map Tune untested); seam=the list hook and MapPanel mocked; no_claim=the message's wording; also: Tune reports nothing started, so the map stays quiet (DD11)
  it("opens the drawer for a map Tune on a catalog station with no receiver list", () => {
    receiverList.data = undefined;
    mapTuneRow.current = {
      ...mapRow,
      key: "uvb",
      khz: 4_625,
      mode: "usb",
      station: "UVB-76",
      listed: "UVB-76",
      slug: "uvb-76",
    };
    render(<ListenPage />);
    const drawer = document.getElementById("receiver-drawer")!;
    expect(drawer.hasAttribute("inert")).toBe(true);
    act(() => fireEvent.click(screen.getByRole("button", { name: "map tune" })));
    expect(drawer.hasAttribute("inert")).toBe(false);
    expect(radio.tune).not.toHaveBeenCalled();
    // The status row names the map's own control, Tune, not Listen or a Pick best button the map doesn't have.
    expect(screen.getByText("The receiver list is still loading. Press Tune again in a moment.")).toBeTruthy();
    // Nothing started, so the map announces nothing (the status row above speaks).
    expect(mapTuneResult.current).toBeNull();
  });

  // Value: protects=DD11 a map Tune on a row with no known transmitter and no receiver list reports that nothing started, so the map doesn't announce "Finding a receiver" for a search that never ran; fails_when=tuneStation ignores Pick best's start result; why_new=TODOS "say Tuned to only once something is tuned"; seam=the list hook and MapPanel mocked; no_claim=the status row's wording (test above)
  it("reports nothing started for a map Tune on an unplaced row with no receiver list", () => {
    receiverList.data = undefined;
    render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "map tune" })));
    expect(radio.tune).not.toHaveBeenCalled();
    expect(mapTuneResult.current).toBeNull();
  });

  it("tunes Pick best's choice", () => {
    render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    expect(radio.tune).toHaveBeenCalledWith({
      host: "sdr.k1vl.com",
      port: 8076,
      freqKhz: 10_000,
      mode: "am",
      source: "list",
    });
  });

  // Value: protects=both Pick best paths (the picker's button and a blank Listen) rank by measured noise when the dial's band has enough samples, and ignore levels for another band; fails_when=the page passes the list's order straight through, or uses a stale band's levels; why_new=issue #67; seam=useNoise mocked; no_claim=the scoring rules (noise-rank tests)
  it.each([
    ["the picker's Pick best", () => fireEvent.click(screen.getByRole("button", { name: "pick best" }))],
    ["a blank Listen", () => fireEvent.click(screen.getByRole("button", { name: "Listen" }))],
  ])("ranks %s by each receiver's noise against its own baseline", (_, press) => {
    window.history.replaceState(null, "", "/?f=7100&m=lsb");
    const quiet = { medianDb: 50, count: 6, baselineDb: 60, baselineCount: 40 };
    const usual = { medianDb: 60, count: 6, baselineDb: 60, baselineCount: 40 };
    noise.current = { band: "ham-40m", receivers: { "sdr.k1vl.com:8076": usual, "backup.example:8073": quiet } };
    render(<ListenPage />);
    act(press);
    expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: backup.host, freqKhz: 7_100 }));
  });

  it("ranks Pick best by the list alone when the noise levels are for another band", () => {
    window.history.replaceState(null, "", "/?f=7100&m=lsb");
    const quiet = { medianDb: 50, count: 6, baselineDb: 60, baselineCount: 40 };
    noise.current = { band: "ham-20m", receivers: { "backup.example:8073": quiet } };
    render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: listed.host }));
  });

  // Value: protects=Pick best wired to live radio status in the page; fails_when=page stops feeding status to usePickBest or tuneReceiver drops the retry; why_new=hook test mocks tune, page test never changed status; seam=none; no_claim=real socket or server codes
  it("moves Pick best to the next receiver when the first is full", () => {
    const view = render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
    view.rerender(<ListenPage />);

    expect((radio.tune.mock.calls as unknown as [{ host: string }][]).map(([t]) => t.host)).toEqual([
      listed.host,
      backup.host,
    ]);
  });

  // Value: protects=Stop ends a running Pick best chain; fails_when=pickBest.cancel() is dropped from the form submit, so a late busy error tunes another receiver after Stop; why_new=no test pressed Stop mid-chain; seam=none; no_claim=server-side stop
  it("Stop ends Pick best, so a late failure doesn't tune another receiver", () => {
    const view = render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    radio.status = { state: "connecting", host: listed.host, port: listed.port };
    view.rerender(<ListenPage />);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
    view.rerender(<ListenPage />);

    expect(radio.stop).toHaveBeenCalledTimes(1);
    expect(radio.tune).toHaveBeenCalledTimes(1);
  });

  // Value: protects=a dial retune queued before a list choice can't switch the service back; fails_when=tuneReceiver stops clearing the retune timer; why_new=adversarial review found the race; seam=none; no_claim=real timer jitter
  it("drops a pending dial retune when a receiver is chosen from the list", () => {
    vi.useFakeTimers();
    try {
      radio.status = { state: "listening", host: "f4kiy.ddns.net", port: 8073 };
      render(<ListenPage />);
      radio.retune.mockClear();
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
      fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
      act(() => vi.advanceTimersByTime(500));
      expect(radio.retune).not.toHaveBeenCalled();
      expect(radio.tune).toHaveBeenCalledWith(expect.objectContaining({ host: "sdr.k1vl.com" }));
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=Stop picking with nothing to go back to really stops; fails_when=stop only clears the chain and the first attempt connects later; why_new=Codex P1; seam=none; no_claim=server-side cancel timing
  it("Stop picking stops the attempt when nothing was playing before", () => {
    const view = render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    radio.status = { state: "connecting", host: listed.host, port: listed.port };
    view.rerender(<ListenPage />);
    fireEvent.click(screen.getByRole("button", { name: "stop picking" }));
    expect(radio.stop).toHaveBeenCalledTimes(1);
  });

  // Value: protects=a pinned list receiver stays public-only through Listen, a reload and dial retunes; fails_when=fromList isn't carried in the pin, the draft, storage or retune; why_new=adversarial review: the tag was lost through the host field; seam=none; no_claim=server enforcement (radio tests)
  it("keeps a list receiver tagged through Listen, reloads and retunes, until it's edited", () => {
    vi.useFakeTimers();
    try {
      savePin({ host: "sdr.k1vl.com", port: 8076, fromList: true, label: "K1VL" });
      const view = render(<ListenPage />);
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: "sdr.k1vl.com", source: "list" }));

      radio.status = { state: "listening", host: "sdr.k1vl.com", port: 8076 };
      view.rerender(<ListenPage />);
      radio.retune.mockClear();
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
      act(() => vi.advanceTimersByTime(500));
      expect(radio.retune).toHaveBeenCalledWith(expect.objectContaining({ source: "list" }));

      radio.status = { state: "idle" };
      view.rerender(<ListenPage />);
      // Retyping the address makes it the user's own.
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "sdr.k1vl.co" } });
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "sdr.k1vl.com" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      expect(radio.tune).toHaveBeenLastCalledWith({ host: "sdr.k1vl.com", port: 8076, freqKhz: 10_001, mode: "am" });
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=once the service has answered every tune, the dial and mode move to the tuning it kept (a refused or failed retune puts them back), but not while a newer move is queued, and a settle missing a field leaves that field; fails_when=the page ignores settled, applies it over a queued move, or writes undefined; why_new=TODO "Revert the web dial when the service refuses a retune"; seam=mocked radio hook; no_claim=the hook's counting (use-radio tests)
  it("moves the dial to the service's settled tuning unless a move is queued", () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem("skywave.receiver", JSON.stringify({ host: "kiwi.example", port: "8073" }));
      radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
      const view = render(<ListenPage />);
      const slider = screen.getByRole("slider", { name: "Tuning dial" });
      const at = () => slider.getAttribute("aria-valuenow");
      fireEvent.keyDown(slider, { key: "ArrowUp" });
      act(() => vi.advanceTimersByTime(500));
      expect(at()).toBe("10001");

      radio.settled = { freqKhz: 10_000, mode: "usb" };
      view.rerender(<ListenPage />);
      expect(at()).toBe("10000");
      expect((screen.getByRole("radio", { name: "USB" }) as HTMLInputElement).checked).toBe(true);

      fireEvent.keyDown(slider, { key: "ArrowUp" }); // queued, not yet sent
      radio.settled = { freqKhz: 9_000, mode: "usb" };
      view.rerender(<ListenPage />);
      expect(at()).toBe("10001");
      act(() => vi.advanceTimersByTime(500));

      radio.settled = {};
      view.rerender(<ListenPage />);
      expect(at()).toBe("10001");
      expect((screen.getByRole("radio", { name: "USB" }) as HTMLInputElement).checked).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=a failed attempt isn't redialed by a dial retune queued just before it failed; fails_when=the timer stops re-checking that a tune is live; why_new=pass-3 red team; seam=none; no_claim=real socket timing
  it("drops a queued dial retune when the attempt fails first", () => {
    vi.useFakeTimers();
    try {
      radio.status = { state: "connecting", host: "f4kiy.ddns.net", port: 8073 };
      const view = render(<ListenPage />);
      radio.retune.mockClear();
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
      radio.status = { state: "error", code: "blocked", message: "x", host: "f4kiy.ddns.net", port: 8073 };
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(500));
      expect(radio.retune).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=Stop picking returns to a playing list receiver outside the candidates with its list tag; fails_when=the page stops passing wasListed or compares ports wrongly; why_new=pass-2 review: the hook test pointed at a page test that didn't exist; seam=none; no_claim=server enforcement
  it("goes back to a list receiver the candidates don't include, still tagged", () => {
    localStorage.setItem("skywave.receiver", JSON.stringify({ host: "far.example", port: "8073", fromList: true }));
    radio.status = { state: "listening", host: "far.example", port: 8073 };
    render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    fireEvent.click(screen.getByRole("button", { name: "stop picking" }));
    expect(radio.tune).toHaveBeenLastCalledWith(
      expect.objectContaining({ host: "far.example", port: 8073, source: "list" }),
    );
  });

  // Value: protects=a typed receiver's dial retunes carry no list tag; fails_when=fromList leaks into typed retunes; why_new=state matrix typed x dial-retune; seam=none; no_claim=server enforcement
  it("retunes a typed receiver without the list tag", () => {
    vi.useFakeTimers();
    try {
      savePin({ host: "f4kiy.ddns.net", port: 8073 });
      radio.status = { state: "listening", host: "f4kiy.ddns.net", port: 8073 };
      render(<ListenPage />);
      radio.retune.mockClear();
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
      act(() => vi.advanceTimersByTime(500));
      expect(radio.retune).toHaveBeenCalledWith({ host: "f4kiy.ddns.net", port: 8073, freqKhz: 10_001, mode: "am" });
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=a dial retune queued just before Stop isn't sent after it; fails_when=the timer stops re-checking that a tune is live; why_new=state matrix pending-retune x stop; seam=none; no_claim=real timer jitter
  it("drops a queued dial retune when Stop is pressed", () => {
    vi.useFakeTimers();
    try {
      radio.status = { state: "listening", host: "f4kiy.ddns.net", port: 8073 };
      const view = render(<ListenPage />);
      radio.retune.mockClear();
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
      radio.status = { state: "idle" };
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(500));
      expect(radio.stop).toHaveBeenCalledTimes(1);
      expect(radio.retune).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=a pasted URL means what it says (no port is the scheme's port, as in the list) while a bare hostname keeps the typed port; fails_when=onBlur normalize is removed or portless URLs keep a stale port again; why_new=TODOS default ports; seam=none; no_claim=server validation
  it("splits a pasted URL on blur, using the scheme's port when it has none", () => {
    render(<ListenPage />);
    const host = screen.getByLabelText("Receiver") as HTMLInputElement;
    const port = screen.getByLabelText("Port") as HTMLInputElement;
    fireEvent.change(port, { target: { value: "8074" } });
    fireEvent.change(host, { target: { value: "f4kiy.ddns.net" } });
    fireEvent.blur(host);
    expect(port.value).toBe("8074");

    fireEvent.change(host, { target: { value: "http://F4KIY.ddns.net/" } });
    fireEvent.blur(host);
    expect(host.value).toBe("f4kiy.ddns.net");
    expect(port.value).toBe("80");

    fireEvent.change(host, { target: { value: "http://f4kiy.ddns.net:8075/" } });
    fireEvent.blur(host);
    expect(host.value).toBe("f4kiy.ddns.net");
    expect(port.value).toBe("8075");
    expect(radio.tune).not.toHaveBeenCalled();
  });

  // Value: protects=the table's dot marks what's actually playing, not what's typed in the field; fails_when=current is built from the host/port fields again; why_new=TODOS Pick best edges; seam=none; no_claim=the table's rendering (picker test)
  it("marks the receiver that's playing, not the one in the fields", () => {
    localStorage.setItem("skywave.receiver", JSON.stringify({ host: "f4kiy.ddns.net", port: "8073" }));
    const view = render(<ListenPage />);
    expect(screen.getByLabelText("tuned").textContent).toBe("none");

    radio.status = { state: "connecting", host: "f4kiy.ddns.net", port: 8073 };
    view.rerender(<ListenPage />);
    expect(screen.getByLabelText("tuned").textContent).toBe("f4kiy.ddns.net:8073");
    expect(screen.getByLabelText("phase").textContent).toBe("connecting");

    radio.status = { state: "listening", host: "sdr.k1vl.com", port: 8076 };
    view.rerender(<ListenPage />);
    expect(screen.getByLabelText("tuned").textContent).toBe("sdr.k1vl.com:8076");
    expect(screen.getByLabelText("phase").textContent).toBe("listening");

    // A new choice is marked from the click, before the service says anything.
    fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
    radio.status = { state: "listening", host: "f4kiy.ddns.net", port: 8073 };
    radio.tuning = true;
    view.rerender(<ListenPage />);
    expect(screen.getByLabelText("tuned").textContent).toBe("sdr.k1vl.com:8076");
    expect(screen.getByLabelText("phase").textContent).toBe("connecting");
  });

  // Value: protects=the fields stay open while a tune connects or plays, yet typing in them changes nothing until it's committed: dial retunes, the table's ring and saving follow the receiver tuned (red team R3, why the fields used to lock); fails_when=the inputs bind to the tuned receiver again, or lock again; why_new=switching receivers while listening; seam=none; no_claim=none beyond protects
  it("keeps the receiver fields open while busy, without moving where retunes go", () => {
    vi.useFakeTimers();
    try {
      savePin({ host: "kiwi.example", port: 8073 });
      radio.tuning = true;
      const view = render(<ListenPage />);
      const host = screen.getByLabelText("Receiver") as HTMLInputElement;
      expect(host.disabled).toBe(false);
      expect((screen.getByLabelText("Port") as HTMLInputElement).disabled).toBe(false);
      radio.tuning = false;
      radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
      view.rerender(<ListenPage />);
      fireEvent.change(host, { target: { value: "half.typ" } });
      radio.retune.mockClear();
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
      act(() => vi.advanceTimersByTime(500));
      expect(radio.retune).toHaveBeenCalledWith(expect.objectContaining({ host: "kiwi.example", freqKhz: 10_001 }));
      expect(screen.getByLabelText("tuned").textContent).toBe("kiwi.example:8073");
      expect(radio.tune).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=a double-click on Listen starts listening and doesn't stop it again; fails_when=the submit button ignores the second click now that Listen turns into Stop at once; why_new=red team; seam=none; no_claim=real double-click timing
  it("ignores the second click of a double-click on Listen", () => {
    const view = render(<ListenPage />);
    fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "kiwi.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Listen" }), { detail: 1 });
    expect(radio.tune).toHaveBeenCalledTimes(1);
    radio.tuning = true;
    view.rerender(<ListenPage />);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }), { detail: 2 });
    expect(radio.stop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }), { detail: 1 });
    expect(radio.stop).toHaveBeenCalledTimes(1);
  });

  // Value: protects=a port the service can't dial (0, out of range) becomes the Kiwi default before tuning; fails_when=validPort is bypassed, so the service quietly dials 8073 while the page waits on port 0; why_new=red team (PR 1); seam=none; no_claim=receivers on unusual ports
  it.each(["0", "70000"])("dials the default port for port %s", (typed) => {
    render(<ListenPage />);
    fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "kiwi.example" } });
    fireEvent.change(screen.getByLabelText("Port"), { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: "kiwi.example", port: 8073 }));
    expect((screen.getByLabelText("Port") as HTMLInputElement).value).toBe("8073");
  });

  // Value: protects=a saved port that isn't plain digits is dialed as the default, not read as hex or an exponent; fails_when=validPort is skipped when the last receiver seeds Back; why_new=PR 2a review; the field strips non-digits, so only a stored value can carry these (Codex, eng review 2026-10-21); seam=none; no_claim=none beyond protects
  it.each(["0x1F90", "1e3"])("dials the default port for a saved port %s", (stored) => {
    localStorage.setItem("skywave.receiver", JSON.stringify({ host: "kiwi.example", port: stored }));
    render(<ListenPage />);
    fireEvent.click(screen.getByRole("button", { name: "Back to kiwi.example" }));
    expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: "kiwi.example", port: 8073 }));
  });

  // Value: protects=dial moves while a first connection starts reach the radio; fails_when=sendRetune only runs once the service says connecting; why_new=red team (PR 1); seam=fake timers; no_claim=use-radio's handling (use-radio.test)
  it("retunes from the dial while a tune is starting", () => {
    vi.useFakeTimers();
    try {
      radio.tuning = true;
      savePin({ host: "kiwi.example", port: 8073 });
      render(<ListenPage />);
      radio.retune.mockClear();
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
      act(() => vi.advanceTimersByTime(500));
      expect(radio.retune).toHaveBeenCalledWith(expect.objectContaining({ host: "kiwi.example", freqKhz: 10_001 }));
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=Pick best's way back dials the old receiver as it was reached (https here), even after the page moved on to a new choice; fails_when=provenance only knows the receiver the page is tuned to; why_new=red team (PR 1); seam=none; no_claim=use-pick-best's ranking (its own tests)
  it("lets Pick best return to the old receiver over https after a click moved on", () => {
    const view = render(<ListenPage />);
    fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "https://kiwi.example.org/" } });
    fireEvent.blur(screen.getByLabelText("Receiver"));
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    radio.status = { state: "listening", host: "kiwi.example.org", port: 443 };
    view.rerender(<ListenPage />);
    // A table click, then Pick best before the service answers it.
    fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    for (const r of [listed, backup]) {
      radio.status = { state: "error", code: "busy", message: "full", host: r.host, port: r.port };
      view.rerender(<ListenPage />);
    }
    expect(radio.tune).toHaveBeenLastCalledWith(
      expect.objectContaining({ host: "kiwi.example.org", port: 443, secure: true }),
    );
  });

  // Value: protects=a tune started from idle or an error reads as connecting and can be stopped, matching the locked fields; fails_when=the button and status follow only the service's status; why_new=design review pass 2 (locked fields beside "Listen" and "Not listening"); seam=none; no_claim=how long the service takes to answer
  it("shows a tune that's starting as connecting, with Stop and no stale error", () => {
    radio.status = { state: "error", message: "This browser blocked audio. Click Listen again." };
    radio.tuning = true;
    render(<ListenPage />);
    expect(document.querySelector(".status-state")!.textContent).toBe("Connecting…");
    expect(screen.queryByText(/Click Listen again/)).toBeNull();
    expect(document.querySelector(".status")!.getAttribute("data-state")).toBe("connecting");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(radio.stop).toHaveBeenCalledTimes(1);
  });

  // Value: protects=the table's Night column gets the page's sun; fails_when=page passes no sun and every Night cell reads "–"; why_new=O6 shared clock; seam=picker mock; no_claim=the sun's position (solar.test)
  it("hands the picker the page's sun", () => {
    render(<ListenPage />);
    expect(screen.getByLabelText("sun").textContent).toBe("set");
  });

  // Value: protects=a bad saved value can't crash the page on load; fails_when=loadReceiver trusts storage again; why_new=TODOS small edges; seam=none; no_claim=other storage keys
  it.each(["null", '"kiwi.example"', '{"host":5,"port":"8073"}', "[]", "{not json"])(
    "starts fresh when the saved receiver is %s",
    (raw) => {
      localStorage.setItem("skywave.receiver", raw);
      render(<ListenPage />);
      expect((screen.getByLabelText("Receiver") as HTMLInputElement).value).toBe("");
      expect(screen.getByLabelText("browse").textContent).toBe("open");
    },
  );

  // Value: protects=dragging the dial doesn't rewrite storage on every retune; fails_when=the save effect stops skipping unchanged values; why_new=TODOS small edges; seam=none; no_claim=real storage cost
  it("writes the saved receiver once, not on every listening status", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    try {
      savePin({ host: "f4kiy.ddns.net", port: 8073 });
      setItem.mockClear();
      const view = render(<ListenPage />);
      for (const freqKhz of [10_000, 10_001, 10_002]) {
        radio.status = {
          state: "listening",
          host: "f4kiy.ddns.net",
          port: 8073,
          sampleRate: 12000,
          freqKhz,
        } as RadioStatus;
        view.rerender(<ListenPage />);
      }
      const keys = setItem.mock.calls.map(([key]) => key);
      expect(keys.filter((k) => k === "skywave.receiver")).toHaveLength(1);
      expect(keys.filter((k) => k === "skywave.pin")).toHaveLength(1);
    } finally {
      setItem.mockRestore();
    }
  });

  // Value: protects=a late "listening" from an attempt Pick best already left can't become the saved default, tagged wrong; fails_when=the save effect saves any listening status; why_new=TODOS provenance (pass-2/3 red team); seam=none; no_claim=real socket ordering
  it("saves only the receiver the page is tuned to", () => {
    localStorage.setItem("skywave.receiver", JSON.stringify({ host: "home.example", port: "8073" }));
    radio.status = { state: "listening", host: "home.example", port: 8073 };
    const view = render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    fireEvent.click(screen.getByRole("button", { name: "stop picking" })); // going back to home
    localStorage.clear();

    radio.status = { state: "listening", host: listed.host, port: listed.port };
    view.rerender(<ListenPage />);
    expect(localStorage.getItem("skywave.receiver")).toBeNull();

    radio.status = { state: "listening", host: "home.example", port: 8073 };
    view.rerender(<ListenPage />);
    expect(JSON.parse(localStorage.getItem("skywave.receiver")!)).toEqual({ host: "home.example", port: "8073" });
  });

  // Value: protects=Pick best goes back to an https-only receiver over wss and as typed; fails_when=the page's provenance drops the scheme; why_new=wss + provenance; seam=none; no_claim=the service's TLS
  it("goes back to a secure typed receiver securely", () => {
    localStorage.setItem("skywave.receiver", JSON.stringify({ host: "far.example", port: "443", secure: true }));
    radio.status = { state: "listening", host: "far.example", port: 443 };
    render(<ListenPage />);
    act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
    fireEvent.click(screen.getByRole("button", { name: "stop picking" }));
    expect(radio.tune).toHaveBeenLastCalledWith({
      host: "far.example",
      port: 443,
      freqKhz: 10_000,
      mode: "am",
      secure: true,
    });
  });

  // Value: protects=a dial retune queued during a Pick best run can't follow the run to its next receiver and switch back; fails_when=Pick best's next tune skips clearing the retune timer; why_new=state matrix pending-retune x Pick best next; seam=none; no_claim=real timer jitter
  it("drops a queued dial retune when Pick best moves on", () => {
    vi.useFakeTimers();
    try {
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      radio.status = { state: "connecting", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      radio.retune.mockClear();
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
      radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(500));
      expect(radio.retune).not.toHaveBeenCalled();
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: backup.host }));
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=choosing a list row while a list receiver plays keeps both tagged; fails_when=a row choice loses the tag when the page was already on the list; why_new=state matrix listed x choose-row; seam=none; no_claim=server enforcement
  it("keeps the list tag when choosing a row while a list receiver plays", () => {
    localStorage.setItem("skywave.receiver", JSON.stringify({ host: "far.example", port: "8073", fromList: true }));
    radio.status = { state: "listening", host: "far.example", port: 8073 };
    render(<ListenPage />);
    fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
    expect(radio.tune).toHaveBeenLastCalledWith(
      expect.objectContaining({ host: listed.host, port: listed.port, source: "list" }),
    );
  });

  // Value: protects=when the phone stopped the sound, a playing page says so in the live region and offers a tap that resumes it; a stopped page doesn't; fails_when=the button or "Sound paused." drops, the tap isn't wired to resumeAudio, or soundPaused stops gating on listening; why_new=#137 hook tests don't render the page; seam=useRadio mocked; no_claim=whether iOS honours the tap (hook tests and real device)
  it("offers a tap to resume only while a receiver plays and the phone stopped the sound (#137)", () => {
    const tap = { name: "Tap to resume audio" };
    radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
    const view = render(<ListenPage />);
    expect(screen.queryByRole("button", tap)).toBeNull();

    radio.audioSuspended = true;
    view.rerender(<ListenPage />);
    const live = document.querySelector('div.status[role="status"]')!;
    expect(live.textContent).toContain("Sound paused.");
    const resume = screen.getByRole("button", tap);
    // Outside the live region, like Back, so the button itself isn't announced.
    expect(resume.closest('[role="status"]')).toBeNull();
    fireEvent.click(resume);
    expect(radio.resumeAudio).toHaveBeenCalledTimes(1);

    // Stopped, then the phone suspends the idle context: Listen resumes it, not a tap.
    radio.status = { state: "idle" };
    view.rerender(<ListenPage />);
    expect(screen.queryByRole("button", tap)).toBeNull();
    expect(live.textContent).not.toContain("Sound paused.");
  });

  // Value: protects=in the session's last 5 minutes a playing page says when listening stops and why, and offers Keep listening wired to the service's extend; earlier, after the limit moves, or when nothing plays, it offers nothing (engagement review #7, owner chose one tap); fails_when=no warning before the cutoff, the button shows all hour or while stopped, or it isn't wired to keepListening; why_new=listeners lost audio at 60 minutes with no warning; seam=useRadio mocked, Date.now from the real clock; no_claim=the service accepting the extend (test_server.py)
  it("warns in the session's last 5 minutes and offers Keep listening", () => {
    const keep = { name: "Keep listening" };
    radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
    radio.sessionEndsAt = Date.now() + 50 * 60_000;
    const view = render(<ListenPage />);
    expect(screen.queryByRole("button", keep)).toBeNull();

    radio.sessionEndsAt = Date.now() + 4 * 60_000 + 30_000;
    view.rerender(<ListenPage />);
    const live = document.querySelector('div.status[role="status"]')!;
    expect(live.textContent).toContain("Stops in 5 min.");
    const button = screen.getByRole("button", keep);
    expect(button.closest('[role="status"]')).toBeNull();
    fireEvent.click(button);
    expect(radio.keepListening).toHaveBeenCalledTimes(1);

    // Value: protects=the warning still says when listening stops while another status message shows, so Keep listening is never offered with no reason beside it; fails_when=any status message hides "Stops in N min." and leaves the bare button; why_new=whole-repo review 2026-12-22; seam=useRadio mocked, a status message stands in for a Pick best note or a refusal; no_claim=how the two lines wrap on a phone
    radio.status = { state: "listening", host: "kiwi.example", port: 8073, message: "Back on kiwi.example." };
    view.rerender(<ListenPage />);
    expect(live.textContent).toContain("Back on kiwi.example.");
    expect(live.textContent).toContain("Stops in 5 min.");
    expect(live.textContent).not.toContain("Listens end after an hour");
    expect(screen.getByRole("button", keep)).toBeTruthy();
    radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
    view.rerender(<ListenPage />);
    expect(live.textContent).toContain("Listens end after an hour");

    // The service moved the end out: the warning goes.
    radio.sessionEndsAt = Date.now() + 60 * 60_000;
    view.rerender(<ListenPage />);
    expect(screen.queryByRole("button", keep)).toBeNull();
    expect(live.textContent).not.toContain("Stops in");

    radio.sessionEndsAt = Date.now() + 60_000;
    radio.status = { state: "stopped" };
    view.rerender(<ListenPage />);
    expect(screen.queryByRole("button", keep)).toBeNull();
  });

  describe("Back to the previous receiver", () => {
    /** Plays a typed receiver, then the listed one, so Back has somewhere to go. */
    function heardTwo() {
      const view = render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "kiwi.example" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
      view.rerender(<ListenPage />);
      fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      radio.tune.mockClear();
      return view;
    }

    // Value: protects=Back returns to the receiver exactly as it was dialed (list tag, scheme) and toggles, and the map's "last" ring marks the same receiver Back names; fails_when=Back reuses chooseReceiver's list-only path, forgets the previous on a switch, or lastPlace isn't passed (or follows another receiver); why_new=E1 Back path; map wiring untested (PR 2b review); seam=MapPanel mocked; no_claim=the ring's drawing (adapter tests)
    it("offers the receiver that played before, dialed the way it was, and toggles", () => {
      const view = render(<ListenPage />);
      expect(screen.queryByRole("button", { name: /^Back to/ })).toBeNull();
      expect(screen.getByLabelText("map last").textContent).toBe("none");
      cleanup();

      const two = heardTwo();
      expect(screen.getByLabelText("map last").textContent).toBe("kiwi.example:8073");
      const back = screen.getByRole("button", { name: "Back to kiwi.example" });
      // A live region would announce every new Back target.
      expect(back.closest('[role="status"]')).toBeNull();
      fireEvent.click(back);
      expect(radio.tune).toHaveBeenLastCalledWith({ host: "kiwi.example", port: 8073, freqKhz: 10_000, mode: "am" });
      // While it connects, Back offers the receiver just left, never itself.
      radio.status = { state: "connecting", host: "kiwi.example", port: 8073 };
      two.rerender(<ListenPage />);
      expect(screen.queryByRole("button", { name: "Back to kiwi.example" })).toBeNull();
      expect(screen.getByRole("button", { name: "Back to Vermont, K1VL" })).toBeTruthy();
      expect(screen.getByLabelText("map last").textContent).toBe("sdr.k1vl.com:8076");

      radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
      two.rerender(<ListenPage />);
      fireEvent.click(screen.getByRole("button", { name: "Back to Vermont, K1VL" }));
      expect(radio.tune).toHaveBeenLastCalledWith({
        host: "sdr.k1vl.com",
        port: 8076,
        freqKhz: 10_000,
        mode: "am",
        source: "list",
      });
      view.unmount();
    });

    // Value: protects=the Back link names the last receiver by its place (or host when the list has none), on one line, while its accessible name keeps the full receiver name; fails_when=the label goes back to the list's full name, or the short label replaces the accessible name too; why_new=design critique 2026-11-27: a 90-character Back link outweighed the status beside it; seam=which receiver Back targets is covered by the existing Back tests; no_claim=does not check the place text itself, which comes from the receiver list
    it("names Back by place, keeping the full name for screen readers", () => {
      const view = heardTwo();
      fireEvent.click(screen.getByRole("button", { name: "Back to kiwi.example" }));
      radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
      view.rerender(<ListenPage />);
      const back = screen.getByRole("button", { name: `Back to ${listed.location}, ${listed.name}` });
      expect(back.textContent).toBe(`Back to ${listed.location}`);
      expect(back.className).toContain("status-back");

      // A listed receiver with no place reads by its host, the full name still spoken.
      receiverList.data = { receivers: [{ ...listed, location: "" }, backup] };
      view.rerender(<ListenPage />);
      const byHost = screen.getByRole("button", { name: `Back to ${listed.host}, ${listed.name}` });
      expect(byHost.textContent).toBe(`Back to ${listed.host}`);

      // Back to a receiver in the place playing reads by host, so the two can be told apart (owner D1).
      receiverList.data = {
        receivers: [listed, { ...backup, host: "kiwi.example", port: 8073, location: listed.location }],
      };
      view.rerender(<ListenPage />);
      const samePlace = screen.getByRole("button", { name: `Back to ${listed.host}, ${listed.name}` });
      expect(samePlace.textContent).toBe(`Back to ${listed.host}`);
      view.unmount();
    });

    // Value: protects=Back restored from a saved receiver (only its host remembered) still gives screen readers the list's full name; fails_when=the accessible name falls back to the stored host label; why_new=Codex review of #185: saved receivers and shared links store only the host; seam=none; no_claim=shared links take the same path (label = host) but aren't driven here
    it("speaks a saved receiver's full name from the list", () => {
      localStorage.setItem("skywave.receiver", JSON.stringify({ host: listed.host, port: String(listed.port) }));
      render(<ListenPage />);
      const back = screen.getByRole("button", { name: `Back to ${listed.location}, ${listed.name}` });
      expect(back.textContent).toBe(`Back to ${listed.location}`);
    });

    // Value: protects=Back to an https-only receiver dials it over wss again; fails_when=the remembered receiver drops its secure flag, so Back dials ws:// and the receiver never answers; why_new=the Back test only covers a plain typed receiver and a listed one; seam=none; no_claim=the service's TLS (radio tests)
    it("goes back to a secure receiver securely", () => {
      const view = render(<ListenPage />);
      const host = screen.getByLabelText("Receiver");
      fireEvent.change(host, { target: { value: "https://kiwi.example.org/" } });
      fireEvent.blur(host);
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "listening", host: "kiwi.example.org", port: 443 };
      view.rerender(<ListenPage />);
      fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);

      fireEvent.click(screen.getByRole("button", { name: "Back to kiwi.example.org" }));
      expect(radio.tune).toHaveBeenLastCalledWith({
        host: "kiwi.example.org",
        port: 443,
        freqKhz: 10_000,
        mode: "am",
        secure: true,
      });
    });

    // Value: protects=a double-click on Back switches once, not there and straight back; fails_when=Back's click ignores e.detail; why_new=red team (the button flips to the receiver just left); seam=none; no_claim=real double-click timing
    it("switches once on a double-click", () => {
      const view = heardTwo();
      fireEvent.click(screen.getByRole("button", { name: "Back to kiwi.example" }), { detail: 1 });
      radio.tuning = true;
      view.rerender(<ListenPage />);
      // The button now offers the receiver just left; the second click lands there.
      fireEvent.click(screen.getByRole("button", { name: "Back to Vermont, K1VL" }), { detail: 2 });
      expect(radio.tune).toHaveBeenCalledTimes(1);
      expect(radio.tune).not.toHaveBeenCalledWith(expect.objectContaining({ host: "sdr.k1vl.com" }));
    });

    // Value: protects=Stop pressed while a switch connects keeps Back on the receiver you left; fails_when=Back ignores the receiver in the fields once nothing is playing; why_new=Codex structured P2 (PR 1); seam=none; no_claim=none beyond protects
    it("keeps Back on the receiver you left when Stop interrupts a switch", () => {
      const view = render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "kiwi.example" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
      view.rerender(<ListenPage />);
      fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
      radio.tuning = true;
      view.rerender(<ListenPage />);
      // Stop before the service answers.
      radio.tuning = false;
      radio.status = { state: "idle" };
      view.rerender(<ListenPage />);
      expect(screen.getByRole("button", { name: "Back to kiwi.example" })).toBeTruthy();
    });

    // Value: protects=when the radio service drops, Back offers the receiver before the one that dropped, not a retry of it; fails_when=a host-less error leaves Back pointing at the receiver just lost; why_new=Codex adversarial (PR 1); seam=none; no_claim=reconnecting by itself
    it("offers the receiver before when the service drops the current one", () => {
      const view = heardTwo();
      radio.status = { state: "error", message: "Lost the connection to the radio service. Is it running?" };
      view.rerender(<ListenPage />);
      expect(screen.getByRole("button", { name: "Back to kiwi.example" })).toBeTruthy();
    });

    // Value: protects=Back redials a receiver the way it was last reached (list tag, https); fails_when=the history keeps the flags from the first time it played; why_new=Codex adversarial (PR 1); seam=none; no_claim=server enforcement of source:"list"
    it("remembers how a receiver was last reached", () => {
      const view = render(<ListenPage />);
      // First typed by hand...
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "sdr.k1vl.com" } });
      fireEvent.change(screen.getByLabelText("Port"), { target: { value: "8076" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      // ...then chosen from the list while it plays; the service answers again.
      fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      radio.status = { state: "idle" };
      view.rerender(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "kiwi.example" } });
      fireEvent.change(screen.getByLabelText("Port"), { target: { value: "8073" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
      view.rerender(<ListenPage />);
      radio.tune.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Back to Vermont, K1VL" }));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: "sdr.k1vl.com", source: "list" }));
    });

    // Value: protects=a switch that fails offers Back to the receiver you were just hearing; fails_when=Back only learns a receiver once the next one plays; why_new=adversarial review (Claude + Codex, 3 sources); seam=none; no_claim=none beyond protects
    it("offers Back to the receiver you were hearing when a switch fails", () => {
      const view = render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "kiwi.example" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
      view.rerender(<ListenPage />);
      expect(screen.queryByRole("button", { name: /^Back to/ })).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
      radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(screen.getByRole("button", { name: "Back to kiwi.example" })).toBeTruthy();
      cleanup();

      // Two receivers in, a third fails: Back goes to the second.
      const two = heardTwo();
      // The listed receiver is playing; stop it first so the fields unlock.
      radio.status = { state: "idle" };
      two.rerender(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "third.example" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "error", code: "down", message: "down", host: "third.example", port: 8076 };
      two.rerender(<ListenPage />);
      expect(screen.getByRole("button", { name: "Back to Vermont, K1VL" })).toBeTruthy();
    });

    // Value: protects=Back keeps pointing at the earlier receiver through retunes and errors on this one; fails_when=previous updates on any listening status, not only a new receiver; why_new=testing specialist gap; seam=none; no_claim=none beyond protects
    it("keeps Back through a retune or an error on the current receiver", () => {
      const view = heardTwo();
      radio.status = { state: "error", message: "hiccup", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 7_000 } as RadioStatus;
      view.rerender(<ListenPage />);
      expect(screen.getByRole("button", { name: "Back to kiwi.example" })).toBeTruthy();
    });

    // Value: protects=after Stop, Back still points where it did while playing, not at the receiver just stopped; fails_when=backTo's idle branch is dropped, so Stop flips Back to the receiver you just left; why_new=the Back tests set idle only to unlock the fields and never assert Back there; seam=none; no_claim=what Back shows before anything has played
    it("keeps Back pointing where it did after Stop", () => {
      const view = heardTwo();
      expect(screen.getByRole("button", { name: "Back to kiwi.example" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
      expect(radio.stop).toHaveBeenCalledTimes(1);
      radio.status = { state: "idle" };
      view.rerender(<ListenPage />);
      expect(screen.getByRole("button", { name: "Back to kiwi.example" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Back to Vermont, K1VL" })).toBeNull();
    });

    // Value: protects=from the click until the service answers, Back offers the receiver being left, never the one being tuned; fails_when=backTo reads the service's status (still the old receiver) instead of the pending choice; why_new=the Back tests only check the connecting phase once the service has named the new receiver, with tuning false; seam=none; no_claim=how long the service takes to answer
    it("offers the receiver being left while a switch waits on the service", () => {
      const view = heardTwo();
      fireEvent.click(screen.getByRole("button", { name: "Back to kiwi.example" }));
      // The service hasn't answered: its status still names the listed receiver.
      radio.tuning = true;
      view.rerender(<ListenPage />);
      expect(screen.queryByRole("button", { name: "Back to kiwi.example" })).toBeNull();
      expect(screen.getByRole("button", { name: "Back to Vermont, K1VL" })).toBeTruthy();
    });

    // Value: protects=Back never offers a receiver that refuses apps (it plays ~10 s first); fails_when=the no_apps handler leaves it as the last receiver heard; why_new=red team R2; seam=none; no_claim=the service's no_apps detection (radio tests)
    it("never offers Back to a receiver that refused apps", () => {
      const view = heardTwo();
      radio.status = { state: "error", code: "no_apps", message: "own page", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "third.example" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "listening", host: "third.example", port: 8076 };
      view.rerender(<ListenPage />);
      expect(screen.queryByRole("button", { name: "Back to Vermont, K1VL" })).toBeNull();
      expect(screen.getByRole("button", { name: "Back to kiwi.example" })).toBeTruthy();
    });

    // Value: protects=Back is a user choice like the table: it ends Pick best and drops a queued dial retune; fails_when=Back bypasses switchTo; why_new=E1/O1 shared switch path; seam=fake timers; no_claim=real socket ordering
    it("ends Pick best and drops a queued dial retune", () => {
      vi.useFakeTimers();
      try {
        const view = heardTwo();
        act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
        radio.retune.mockClear();
        fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
        fireEvent.click(screen.getByRole("button", { name: "Back to kiwi.example" }));
        act(() => vi.advanceTimersByTime(500));
        expect(radio.retune).not.toHaveBeenCalled();

        radio.tune.mockClear();
        radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
        view.rerender(<ListenPage />);
        expect(radio.tune).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // Value: protects=the receiver choice sits at the top, collapsed into the header strip with its drawer right under it (UI critique), and the instrument and its live output still sit together after it, reached by heading (D19); fails_when=the drawer moves back below the waterfall, or between the radio and the waterfall, or the hidden headings go; why_new=the header strip replaced design D3's receivers-last order; seam=picker, waterfall and presets mocked; no_claim=visual spacing (browser check)
  it("puts the receiver drawer under the strip, then the instrument, waterfall and presets", () => {
    render(<ListenPage />);
    const order = [
      screen.getByRole("button", { name: "Change receiver" }),
      screen.getByLabelText("browse"),
      screen.getByText(/run by volunteers/),
      screen.getByRole("heading", { name: "Tuner" }),
      screen.getByRole("slider", { name: "Tuning dial" }),
      screen.getByText("Not listening"),
      screen.getByRole("heading", { name: "Waterfall" }),
      screen.getByLabelText("waterfall"),
      screen.getByLabelText("presets"),
    ];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  // Value: protects=the tabbed panel follows the waterfall and any decoded text, its tabs in the owner's order with each panel below in the same order, and the World map comes after it with a link to it in the tab row (#237, #242); fails_when=the panel moves between the waterfall and the decoded text, the tab or panel order drifts, or the map moves above the tabs; why_new=tabs replace the stack of folding sections (#242); seam=page render, waterfall and presets mocked; no_claim=scan behavior, visual spacing
  it("puts the tabbed panel under the waterfall and decoded text, and the World map after it", () => {
    radio.canScan = true;
    radio.decodeModes = ["rtty", "navtex"];
    radio.decodeState = { mode: "navtex", state: "searching", reverse: false };
    radio.status = { state: "listening", host: listed.host, port: listed.port };
    render(<ListenPage />);
    expect(screen.getAllByRole("tab").map((t) => t.getAttribute("aria-controls"))).toEqual([
      "listen-panel-signals",
      "listen-panel-find",
      "listen-panel-signal-stations",
      "listen-panel-beacons",
      "listen-panel-saved",
      "listen-panel-history",
    ]);
    const order = [
      screen.getByLabelText("waterfall"),
      document.querySelector(".decode-panel")!,
      screen.getByRole("tablist"),
      document.getElementById("listen-panel-signals")!,
      screen.getByLabelText("Station name"),
      document.getElementById("listen-panel-signal-stations")!,
      document.getElementById("listen-panel-beacons")!,
      screen.getByLabelText("presets"),
      document.getElementById("listen-panel-history")!,
      screen.getByRole("region", { name: "World map" }),
    ];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.getByRole("link", { name: "World map ↓" }).getAttribute("href")).toBe("#map-heading");
    // Before the first scan On this receiver still says when it will run.
    expect(screen.getByText(/about 10 seconds after a receiver starts playing/)).toBeTruthy();
  });

  describe("page-wide keys (#89)", () => {
    const dialAt = () => Number(screen.getByRole("slider", { name: "Tuning dial" }).getAttribute("aria-valuenow"));
    const checkedMode = () => document.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value ?? null;
    const preset = () => screen.getByRole("button", { name: "preset 9580" });

    // Value: protects=after clicking a saved frequency, ← → tune 1 kHz and Shift 10 from the button that keeps focus, while ↑ ↓ PgUp PgDn are left to scroll the page (D2); fails_when=the page handler is missing, steps differently from the dial, or takes a scroll key; why_new=arrows only worked on the focused dial; seam=presets mocked as one button; no_claim=real browser focus after a click (hand check)
    it("tunes with ← → from a preset button and leaves the scroll keys alone", () => {
      render(<ListenPage />);
      fireEvent.click(preset());
      expect(dialAt()).toBe(9_580);
      fireEvent.keyDown(preset(), { key: "ArrowRight" });
      expect(dialAt()).toBe(9_581);
      fireEvent.keyDown(preset(), { key: "ArrowLeft", shiftKey: true });
      expect(dialAt()).toBe(9_571);
      for (const key of ["ArrowUp", "ArrowDown", "PageUp", "PageDown"]) {
        // fireEvent returns false when the event's default was prevented.
        expect(fireEvent.keyDown(preset(), { key }), key).toBe(true);
      }
      expect(dialAt()).toBe(9_571);
    });

    // Value: protects=a page-wide arrow while listening retunes the receiver with the frequency it shows, not only the dial (O1: a listener added once must call the current handlers); fails_when=the window listener keeps the first render's onDial/sendRetune, so audio stays put while the dial moves; why_new=new window listener; seam=radio mocked; no_claim=real Kiwi retune
    it("retunes what's playing when ← → tune from the page", () => {
      vi.useFakeTimers();
      try {
        // Listening to a receiver, as a visit that pressed Listen on a saved one.
        savePin({ host: listed.host, port: listed.port, fromList: true });
        const view = render(<ListenPage />);
        fireEvent.click(screen.getByRole("button", { name: "Listen" }));
        radio.status = { state: "listening", host: listed.host, port: listed.port };
        view.rerender(<ListenPage />);
        fireEvent.click(preset());
        act(() => vi.advanceTimersByTime(500));
        radio.retune.mockClear();
        fireEvent.keyDown(preset(), { key: "ArrowRight" });
        act(() => vi.advanceTimersByTime(500));
        expect(radio.retune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 9_581, mode: "am" }));
      } finally {
        vi.useRealTimers();
      }
    });

    // Value: protects=text fields, the volume, a keyboard-focused mode radio and the dial keep their own arrow keys; fails_when=the guard misses one, so typing or a volume nudge also retunes (or the dial steps twice); why_new=new page-wide handler; seam=none; no_claim=caret movement itself (jsdom)
    it("leaves arrows to text fields, the volume, the mode radios and the dial", () => {
      render(<ListenPage />);
      const targets = [
        screen.getByLabelText("Volume"),
        document.getElementById("freq")!,
        screen.getByLabelText("Station name"),
        screen.getByLabelText("Receiver"),
        document.querySelector<HTMLInputElement>('input[name="mode"][value="usb"]')!,
      ];
      for (const target of targets) fireEvent.keyDown(target, { key: "ArrowRight" });
      expect(dialAt()).toBe(10_000);
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowRight" });
      expect(dialAt()).toBe(10_001); // once, not twice
    });

    // Value: protects=after choosing a receiver from the open list, → still tunes (D7: the list's buttons have no arrow keys of their own); fails_when=the guard starts skipping the receiver drawer; why_new=owner decision D7; seam=picker mocked; no_claim=the real drawer's markup
    it("tunes from a button in the receiver list", () => {
      render(<ListenPage />);
      fireEvent.keyDown(screen.getByRole("button", { name: "choose listed" }), { key: "ArrowRight" });
      expect(dialAt()).toBe(10_001);
    });

    // Value: protects=a mouse click on a mode moves focus to an anchor after the modes (not the page body, and not the group whose first Tab stop is the radio again), so → then tunes instead of picking the next mode, while a keyboard selection (click detail 0) keeps focus on the radios, where A/U/L/C still work (D1, review item 4); fails_when=the blur is dropped, fires on keyboard selection, or letters are blocked on a radio; why_new=owner decision D1; seam=none; no_claim=each browser's own focus-on-click rules (hand check)
    it("lets a clicked mode go of focus so → tunes, but not a keyboard choice", () => {
      render(<ListenPage />);
      const usb = document.querySelector<HTMLInputElement>('input[name="mode"][value="usb"]')!;
      usb.focus();
      fireEvent.click(usb, { detail: 1 });
      expect(checkedMode()).toBe("usb");
      // Focus moves to the anchor after the modes, not the page body or the group (whose
      // first tab stop is the radio again), so Tab carries on to the next control.
      expect(document.activeElement).toBe(document.querySelector(".mode-anchor"));
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowRight" });
      expect(dialAt()).toBe(10_001);
      expect(checkedMode()).toBe("usb");

      const lsb = document.querySelector<HTMLInputElement>('input[name="mode"][value="lsb"]')!;
      lsb.focus();
      fireEvent.click(lsb, { detail: 0 });
      expect(document.activeElement).toBe(lsb);
      // The radios keep their arrows but not letters: U still picks USB from here.
      fireEvent.keyDown(lsb, { key: "u" });
      expect(checkedMode()).toBe("usb");
    });

    // Value: protects=A U L C pick the mode from anywhere, never while typing in Find a station, never with Cmd/Ctrl (copy, address bar), and not at all once the listener turns them off, a choice kept across visits (D3, WCAG 2.1.4); and the checkbox doesn't deaden ← → (N2); fails_when=letters fire in a text field or with a modifier, the switch is ignored or forgotten, or the checkbox swallows arrows; why_new=mode hotkeys are new; seam=none; no_claim=speech input itself
    it("switches mode with A U L C, except while typing, with Cmd/Ctrl, or once turned off", () => {
      const view = render(<ListenPage />);
      fireEvent.keyDown(document.body, { key: "u" });
      expect(checkedMode()).toBe("usb");
      fireEvent.keyDown(document.body, { key: "c" });
      expect(checkedMode()).toBe("cw");
      fireEvent.keyDown(screen.getByLabelText("Station name"), { key: "a" });
      fireEvent.keyDown(document.body, { key: "l", ctrlKey: true });
      fireEvent.keyDown(document.body, { key: "a", metaKey: true });
      expect(checkedMode()).toBe("cw");

      const off = screen.getByLabelText("Letter keys change mode (A U L C)");
      fireEvent.click(off);
      fireEvent.keyDown(off, { key: "ArrowRight" });
      expect(dialAt()).toBe(10_001);
      fireEvent.keyDown(document.body, { key: "a" });
      expect(checkedMode()).toBe("cw");

      view.unmount();
      render(<ListenPage />);
      expect((screen.getByLabelText("Letter keys change mode (A U L C)") as HTMLInputElement).checked).toBe(false);
      fireEvent.keyDown(document.body, { key: "u" });
      expect(checkedMode()).not.toBe("usb");
    });

    // Value: protects=on a phone with no keyboard (the CSS that hides the switch), A/U/L/C change nothing, so no single-letter shortcut runs without its off switch in view (WCAG 2.1.4); fails_when=page.tsx stops checking PHONE_QUERY, so a letter typed by speech input switches the mode with the switch hidden; why_new=the switch is hidden on phones (analytics review 2026-12-18); seam=matchMedia stubbed; no_claim=the CSS hiding it (browser check)
    it("turns letter keys off on a phone, where the switch is hidden", () => {
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("hover: none") }));
      render(<ListenPage />);
      const checkedMode = () =>
        (["AM", "USB", "LSB", "CW"] as const).find(
          (name) => (screen.getByRole("radio", { name }) as HTMLInputElement).checked,
        );
      fireEvent.keyDown(document.body, { key: "u" });
      expect(checkedMode()).toBe("AM");
      vi.unstubAllGlobals();
    });

    // Value: protects=turning the letter keys back on is remembered too, so a listener who tried the off switch isn't stuck with it on the next visit (D3); fails_when=saveLetterKeys(true) stops clearing "skywave.letterKeys"="off"; why_new=the on half of the saved choice had no test; seam=none; no_claim=storage that throws
    it("remembers letter keys turned back on", () => {
      localStorage.setItem("skywave.letterKeys", "off");
      const view = render(<ListenPage />);
      const box = () => screen.getByLabelText("Letter keys change mode (A U L C)") as HTMLInputElement;
      expect(box().checked).toBe(false);
      fireEvent.click(box());
      view.unmount();
      render(<ListenPage />);
      expect(box().checked).toBe(true);
      fireEvent.keyDown(document.body, { key: "u" });
      expect(checkedMode()).toBe("usb");
    });

    // Value: protects=leaving the player (a client-side route change unmounts it) gives ← → back to the next page; fails_when=the keydown listener isn't removed on unmount, so arrows keep being swallowed site-wide; why_new=new window listener; seam=none; no_claim=Next.js routing itself
    it("lets go of the arrow keys once the page is gone", () => {
      const view = render(<ListenPage />);
      expect(fireEvent.keyDown(document.body, { key: "ArrowRight" })).toBe(false);
      view.unmount();
      expect(fireEvent.keyDown(document.body, { key: "ArrowRight" })).toBe(true);
    });

    // Value: protects=an arrow at the end of the dial changes nothing, so it sends no retune and isn't a listener action (review: it could drop a waiting beacon Listen); fails_when=the edge check is dropped and onDial runs with the same frequency; why_new=adversarial review finding; seam=radio and presets mocked; no_claim=the beacon wait itself (covered with the mode keys in IBP beacon mode)
    it("sends nothing for an arrow at the end of the dial", () => {
      vi.useFakeTimers();
      try {
        savePin({ host: listed.host, port: listed.port, fromList: true });
        const view = render(<ListenPage />);
        fireEvent.click(screen.getByRole("button", { name: "Listen" }));
        radio.status = { state: "listening", host: listed.host, port: listed.port };
        view.rerender(<ListenPage />);
        act(() => presetSelect.current!({ freqKhz: 30_000, mode: "am" }));
        act(() => vi.advanceTimersByTime(500));
        expect(dialAt()).toBe(30_000);
        radio.retune.mockClear();
        fireEvent.keyDown(preset(), { key: "ArrowRight" });
        act(() => vi.advanceTimersByTime(500));
        expect(radio.retune).not.toHaveBeenCalled();
        expect(dialAt()).toBe(30_000);
      } finally {
        vi.useRealTimers();
      }
    });

    // Value: protects=pressing the letter of the mode already on, or holding a letter, sends nothing to the receiver (D4: it isn't a listener action); fails_when=the hotkey path calls changeMode for the same mode or on key repeat; why_new=new path to changeMode; seam=radio mocked; no_claim=the beacon wait itself (see the IBP beacon test)
    it("sends nothing for the mode already on or a held letter", () => {
      vi.useFakeTimers();
      try {
        savePin({ host: listed.host, port: listed.port, fromList: true });
        const view = render(<ListenPage />);
        fireEvent.click(screen.getByRole("button", { name: "Listen" }));
        radio.status = { state: "listening", host: listed.host, port: listed.port };
        view.rerender(<ListenPage />);
        // The test can tell silence from a change: a real one is sent.
        fireEvent.keyDown(document.body, { key: "u" });
        act(() => vi.advanceTimersByTime(500));
        expect(radio.retune).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "usb" }));
        radio.retune.mockClear();
        fireEvent.keyDown(document.body, { key: "u" });
        fireEvent.keyDown(document.body, { key: "l", repeat: true });
        act(() => vi.advanceTimersByTime(500));
        expect(radio.retune).not.toHaveBeenCalled();
        expect(checkedMode()).toBe("usb");
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("sticky tuning bar (#90)", () => {
    // Where the bar's sentinel is, as scrolling would report it.
    let report: (intersecting: boolean | boolean[]) => void;
    beforeEach(() => {
      report = fakeIntersectionObserver();
      vi.stubGlobal("scrollTo", vi.fn());
    });
    afterEach(() => vi.unstubAllGlobals());

    /** Renders the page scrolled down past the modes, so the bar shows. */
    const renderScrolled = () => {
      const view = render(<ListenPage />);
      report(false);
      return view;
    };
    const inBar = () => within(screen.getByRole("region", { name: "Tuning bar" }));
    const checkedMode = () => document.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value ?? null;
    const dialAt = () => Number(screen.getByRole("slider", { name: "Tuning dial" }).getAttribute("aria-valuenow"));

    // Value: protects=the bar and the main controls share one mode: a bar press changes the page's mode, and a letter key shows in the bar; fails_when=the bar keeps its own mode or skips changeMode; why_new=no bar before #90; seam=radio mocked; no_claim=audio output
    it("changes mode from the bar, and follows a mode picked elsewhere", () => {
      renderScrolled();
      fireEvent.click(inBar().getByRole("button", { name: "USB" }));
      expect(checkedMode()).toBe("usb");
      fireEvent.keyDown(document.body, { key: "c" });
      expect(checkedMode()).toBe("cw");
      expect(inBar().getByRole("button", { name: "CW" }).getAttribute("aria-pressed")).toBe("true");
    });

    // Value: protects=a mode pressed in the bar while listening retunes the receiver in that mode, as the main modes do; fails_when=the bar sets the page's mode but skips changeMode's retune; why_new=the test above checks only the checked radio, and only while idle; seam=radio mocked; no_claim=the radio service applying the mode
    it("retunes what's playing when a mode is pressed in the bar", () => {
      vi.useFakeTimers();
      try {
        savePin({ host: listed.host, port: listed.port, fromList: true });
        const view = renderScrolled();
        fireEvent.click(inBar().getByRole("button", { name: "Listen" }), { detail: 1 });
        radio.status = { state: "listening", host: listed.host, port: listed.port };
        view.rerender(<ListenPage />);
        act(() => vi.advanceTimersByTime(500));
        radio.retune.mockClear();
        fireEvent.click(inBar().getByRole("button", { name: "LSB" }));
        act(() => vi.advanceTimersByTime(500));
        expect(radio.retune).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "lsb" }));
      } finally {
        vi.useRealTimers();
      }
    });

    // Value: protects=page-wide ← → and A/U/L/C still work with focus on a bar button (#89 contract); fails_when=the bar's controls become arrow- or letter-owning (radios, a slider); why_new=#89 rows cover the page's own focus targets only; seam=none; no_claim=none beyond protects
    it("keeps ← → tuning and letter keys with focus in the bar", () => {
      renderScrolled();
      const am = inBar().getByRole("button", { name: "AM" });
      am.focus();
      const before = dialAt();
      fireEvent.keyDown(am, { key: "ArrowRight" });
      expect(dialAt()).toBe(before + 1);
      fireEvent.keyDown(am, { key: "u" });
      expect(checkedMode()).toBe("usb");
    });

    // Value: protects=Listen and Stop in the bar start and stop the radio from anywhere on the page, freeing a volunteer's channel (D2); fails_when=the bar's button isn't the receiver form's submit; why_new=new path; seam=radio mocked; no_claim=the radio service's channel release
    it("listens and stops from the bar", () => {
      savePin({ host: listed.host, port: listed.port, fromList: true });
      const view = renderScrolled();
      fireEvent.click(inBar().getByRole("button", { name: "Listen" }), { detail: 1 });
      expect(radio.tune).toHaveBeenCalled();
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      fireEvent.click(inBar().getByRole("button", { name: "Stop" }), { detail: 1 });
      expect(radio.stop).toHaveBeenCalledTimes(1);
    });

    // Value: protects=a Listen from the bar that can't start (no receiver list) puts focus on the status row that says why (D16); fails_when=the bar's press isn't marked or the status row isn't focused; why_new=new path; seam=receiver list mocked as not loaded; no_claim=the scroll itself (browser focus scrolling)
    it("takes focus to the status row when Listen in the bar can't start", () => {
      receiverList.data = undefined;
      renderScrolled();
      fireEvent.click(inBar().getByRole("button", { name: "Listen" }), { detail: 1 });
      const status = document.querySelector(".status");
      expect(document.activeElement).toBe(status);
      expect(status!.textContent).toContain("The receiver list is still loading. Press Listen");
      expect(radio.tune).not.toHaveBeenCalled();
    });

    // Value: protects=a Listen from the bar on a pinned receiver that then refuses (busy) moves focus to the status row that says so, while the same refusal after the header's Listen doesn't move focus (D16, review P1); fails_when=only the list-loading case is handled, or every refusal steals focus; why_new=the tests above cover a Listen that can't start at all; seam=radio mocked; no_claim=the receiver's real refusal message
    it.each([
      ["the bar", true],
      ["the header", false],
    ])("after a refused Listen from %s, focus goes to the status row only from the bar", (_from, fromBar) => {
      savePin({ host: listed.host, port: listed.port, fromList: true });
      const view = renderScrolled();
      const listen = fromBar
        ? inBar().getByRole("button", { name: "Listen" })
        : within(document.querySelector<HTMLElement>(".console-header")!).getByRole("button", { name: "Listen" });
      listen.focus();
      fireEvent.click(listen, { detail: 1 });
      expect(radio.tune).toHaveBeenCalled();
      radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(document.activeElement === document.querySelector(".status")).toBe(fromBar);
    });

    // Value: protects=a refusal after a bar Listen moves focus only while the bar's Listen is still the latest listener action and focus hasn't moved on (review pass 2, owner D9); fails_when=the bar marker outlives another action (a receiver chosen in the drawer) or ignores where focus now is; why_new=the refused-Listen rows above change nothing between the press and the refusal; seam=radio and picker mocked; no_claim=real focus scrolling
    it.each([
      ["another receiver is chosen meanwhile", "choose"],
      ["focus has moved to another control", "focus"],
    ])("leaves focus alone after a bar Listen when %s", (_name, step) => {
      savePin({ host: listed.host, port: listed.port, fromList: true });
      const view = renderScrolled();
      const listen = inBar().getByRole("button", { name: "Listen" });
      listen.focus();
      fireEvent.click(listen, { detail: 1 });
      if (step === "choose") fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
      // "choose" keeps focus in the bar, so only the other action can stop the move; "focus" moves it off the bar.
      const keep =
        step === "choose"
          ? inBar().getByRole("button", { name: "AM" })
          : screen.getByRole("button", { name: "Copy link" });
      keep.focus();
      radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(document.activeElement).toBe(keep);
    });

    // Value: protects=only a Listen from the bar moves focus to the status row: the header's Listen, which sits beside the status row's message, keeps focus even right after a failed bar press (D16); fails_when=the bar flag isn't cleared by the submit that reads it, or the focus ignores where the press came from; why_new=the test above presses the bar only; seam=receiver list mocked as not loaded; no_claim=focus scrolling
    it("leaves focus on the header's Listen when it can't start, even after a bar press", () => {
      receiverList.data = undefined;
      renderScrolled();
      fireEvent.click(inBar().getByRole("button", { name: "Listen" }), { detail: 1 });
      expect(document.activeElement).toBe(document.querySelector(".status"));
      const header = screen.getAllByRole("button", { name: "Listen" }).find((b) => !b.closest(".tuning-bar"))!;
      header.focus();
      fireEvent.click(header, { detail: 1 });
      expect(document.activeElement).toBe(header);
      expect(radio.tune).not.toHaveBeenCalled();
    });

    // Value: protects=a bar Listen on Auto that does start leaves focus on the bar's button, so a keyboard user can press Stop where they are (D16 moves focus only when Listen can't start); fails_when=the status focus runs on every bar press, not only a failed start; why_new=the bar tests above cover a failed Auto start and a pinned start only; seam=radio mocked, receiver list loaded; no_claim=which receiver Auto picks
    it("keeps focus in the bar when Listen on Auto starts", () => {
      renderScrolled();
      const listen = inBar().getByRole("button", { name: "Listen" });
      listen.focus();
      fireEvent.click(listen, { detail: 1 });
      expect(radio.tune).toHaveBeenCalled();
      expect(document.activeElement).toBe(listen);
    });

    // Value: protects=the bar's receiver button names what the header strip does: the place playing while audio plays, else the pinned receiver's label (D13); fails_when=the bar shows the pin while another receiver (an Auto pick) plays, or drops the place for the host; why_new=the drawer test covers only the Auto label; seam=radio and receiver list mocked; no_claim=placeName formatting (its own tests)
    it("names the receiver playing, else the pinned one, on the bar's receiver button", () => {
      savePin({ host: backup.host, port: backup.port, fromList: true, label: "Backup" });
      const view = renderScrolled();
      expect(inBar().getByRole("button", { name: "Backup, change receiver" })).toBeTruthy();
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(inBar().getByRole("button", { name: "Vermont, change receiver" })).toBeTruthy();
    });

    // Value: protects=the bar's receiver button opens (never toggles) the drawer, scrolls to the top (instantly under reduced motion) and focuses the drawer once it renders open (D6), named by its visible text (D13); fails_when=focus lands while the drawer is inert, a second press shuts it, or the name drops the visible text; why_new=new path; seam=scrollTo and matchMedia stubbed; no_claim=the real scroll animation
    it.each([
      ["smooth", false],
      ["auto", true],
    ])("opens the receiver drawer from the bar (scroll %s)", (behavior, reduced) => {
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduced && q.includes("reduce") }));
      renderScrolled();
      const change = screen.getByRole("button", { name: "Change receiver" });
      expect(change.getAttribute("aria-expanded")).toBe("false");
      const receiver = inBar().getByRole("button", { name: "Auto (best for this frequency), change receiver" });
      fireEvent.click(receiver);
      expect(change.getAttribute("aria-expanded")).toBe("true");
      expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior });
      expect(document.activeElement).toBe(document.getElementById("receiver-drawer"));
      fireEvent.click(receiver);
      expect(change.getAttribute("aria-expanded")).toBe("true");
    });
  });

  describe("header strip and drawer", () => {
    const change = () => screen.getByRole("button", { name: "Change receiver" });
    const drawer = () => document.getElementById("receiver-drawer")!;

    // Value: protects=the drawer starts shut on every visit, a first one included, so the dial and Listen are on the first screen rather than under the map and a 690-row table, with "change" saying so and the closed drawer out of reach (inert); fails_when=a first visit opens the drawer again, aria-expanded drifts from the drawer, or a closed drawer stays reachable; why_new=r/shortwave feedback: a new visitor couldn't find the tuner; seam=none; no_claim=where the dial lands on screen (CSS, browser check)
    it("starts shut, a first visit included, and change toggles it", () => {
      render(<ListenPage />);
      expect(change().getAttribute("aria-expanded")).toBe("false");
      expect(drawer().hasAttribute("inert")).toBe(true);
      cleanup();

      localStorage.setItem("skywave.receiver", JSON.stringify({ host: "old.example", port: "8073" }));
      render(<ListenPage />);
      expect(change().getAttribute("aria-expanded")).toBe("false");
      expect(drawer().hasAttribute("inert")).toBe(true);
      fireEvent.click(change());
      expect(change().getAttribute("aria-expanded")).toBe("true");
      expect(drawer().hasAttribute("inert")).toBe(false);
    });

    // Value: protects=choosing a receiver in the drawer (table, map, typed + Switch/Enter, Pick best) closes it and puts focus on "change" rather than dropping it with the drawer; fails_when=a choice path skips closeDrawer or focus isn't moved; why_new=drawer; seam=picker and map mocked; no_claim=real focus rings
    it("closes after a choice, leaving focus on change", () => {
      render(<ListenPage />);
      fireEvent.click(change());
      const choose = screen.getByRole("button", { name: "choose listed" });
      act(() => choose.focus());
      fireEvent.click(choose);
      expect(drawer().hasAttribute("inert")).toBe(true);
      expect(document.activeElement).toBe(change());

      fireEvent.click(change());
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      expect(drawer().hasAttribute("inert")).toBe(true);

      fireEvent.click(change());
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "typed.example" } });
      fireEvent.keyDown(screen.getByLabelText("Receiver"), { key: "Enter" });
      fireEvent.submit(document.getElementById("receiver-form")!);
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: "typed.example" }));
      expect(drawer().hasAttribute("inert")).toBe(true);
    });

    // Value: protects=a blank Listen that can't pick (the list still loading or failed) opens the drawer, since its message points at the Receiver field and Try again inside it; fails_when=the drawer stays shut over the controls the message names; why_new=review: the message pointed into a closed drawer; seam=list hook mocked; no_claim=the message text (design-pass tests)
    it("opens the drawer when a blank Listen has no list to pick from", () => {
      localStorage.setItem("skywave.receiver", JSON.stringify({ host: "old.example", port: "8073" }));
      receiverList.data = undefined;
      render(<ListenPage />);
      expect(drawer().hasAttribute("inert")).toBe(true);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      expect(radio.tune).not.toHaveBeenCalled();
      expect(drawer().hasAttribute("inert")).toBe(false);
    });

    // Value: protects=the strip's Listen still submits the receiver form it sits outside of (form=), so a blank Listen runs Auto and a typed one tunes it; fails_when=the form attribute or the form's id drifts, so Listen does nothing; why_new=Listen moved out of the form into the strip; seam=list hook mocked; no_claim=browser implicit submission beyond jsdom
    it("submits the drawer's form from the strip's Listen", () => {
      receiverList.data = { receivers: [listed, { ...backup, snr: 10 }] };
      render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: listed.host }));
    });

    // Value: protects=D13/D32 the map loads only once its section nears the screen, never while folded, and stays loaded after it scrolls away; no drawer gate any more (D12); fails_when=admission ignores the section's place, loads while folded, is lost on scroll, or still waits for the drawer; why_new=the map moved out of the drawer (D1, D12; retires the drawer-gated test); seam=MapPanel mocked, fake IntersectionObserver, fake timers; no_claim=the real observer's 200px margin
    it("admits the map once its section nears the screen, never while folded, and keeps it", () => {
      const report = fakeIntersectionObserver();
      vi.useFakeTimers();
      try {
        localStorage.setItem("skywave.receiver", JSON.stringify({ host: "old.example", port: "8073" }));
        render(<ListenPage />);
        act(() => vi.advanceTimersByTime(30_000));
        const admitted = () => screen.getByLabelText("map admitted").textContent;
        expect(admitted()).toBe("no");
        // Folded: nothing watches the section, so scrolling to it loads nothing.
        const toggle = document.querySelector<HTMLElement>("#map-heading button")!;
        fireEvent.click(toggle);
        report(true);
        expect(admitted()).toBe("no");
        fireEvent.click(toggle);
        report(true);
        expect(admitted()).toBe("yes");
        report(false);
        expect(admitted()).toBe("yes");
      } finally {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    });

    // Value: protects=the dial goes compact with the waterfall's opening (the visit's first audio) and stays compact through Stop; fails_when=compact follows busy or heardAudio (a resize on every Listen/Stop) or isn't passed; why_new=compact dial; seam=none; no_claim=the compact geometry (globals.test, Dial.test)
    it("makes the dial compact on first audio, and keeps it", () => {
      const dial = () => document.querySelector(".dial")!;
      const view = render(<ListenPage />);
      expect(dial().hasAttribute("data-compact")).toBe(false);
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      expect(dial().hasAttribute("data-compact")).toBe(true);
      radio.status = { state: "stopped" };
      radio.heardAudio = false;
      view.rerender(<ListenPage />);
      expect(dial().hasAttribute("data-compact")).toBe(true);
    });

    // Value: protects=before the first audio, the intro's slot repeats the status (state and message) while a Listen connects or after it fails, so a phone listener sees it under Listen, hidden from screen readers since the status row speaks it; fails_when=the echo is missing while connecting or on an error, stays once audio arrives, shows while idle with nothing to say, or reaches the accessibility tree; why_new=engagement review 2026-12-14 finding 2 (status row 330 px below a phone's first screen); seam=page render with radio mocked; no_claim=that CSS shows it only at 860 px and narrower (browser check)
    it("repeats the status in the intro's slot while Listen works before the first audio", () => {
      const echo = () => document.querySelector(".console-intro-echo");
      const view = render(<ListenPage />);
      expect(echo()).toBeNull();
      expect(document.querySelector(".console-intro")!.hasAttribute("data-echo")).toBe(false);

      radio.status = { state: "connecting", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(echo()!.getAttribute("data-state")).toBe("Connecting…");
      expect(echo()!.getAttribute("aria-hidden")).toBe("true");
      expect(document.querySelector(".console-intro")!.hasAttribute("data-echo")).toBe(true);

      radio.status = { state: "error", code: "busy", message: "kiwi.example is full.", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(echo()!.getAttribute("data-message")).toBe("kiwi.example is full.");
      // No text of its own: the status row's words appear once in the page.
      expect(echo()!.textContent).toBe("");

      radio.status = { state: "listening", host: listed.host, port: listed.port };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      expect(echo()).toBeNull();
    });

    // Value: protects=a first-time visitor reads what skywave is and what Listen will play before pressing it, and the WWV sentence shows only while the dial is on the default 10,000 kHz AM; fails_when=the intro is dropped, stays after the first audio, names WWV on another frequency or without "usually", or both versions reach screen readers; why_new=design critique 2026-11-27: the page never says what it is; seam=the waterfallOpen latch has its own tests, and the strip's shortened line is checked in Waterfall.test; no_claim=does not check that WWV is actually audible on the receiver picked, or the held height (CSS, browser check)
    it("says what skywave is and what Listen plays until the first audio (#177)", () => {
      const intro = () => document.querySelector(".console-intro");
      // What a reader gets: the one version not hidden. The other keeps the line's height (CSS), so
      // a switch can't move the dial on a phone; it must stay out of the accessibility tree.
      const shown = () => {
        const parts = [...intro()!.children];
        expect(parts).toHaveLength(2);
        const visible = parts.filter((s) => !s.hasAttribute("aria-hidden"));
        expect(visible).toHaveLength(1);
        return visible[0]!.textContent;
      };
      const view = render(<ListenPage />);
      // Between the header and the drawer, plain text in reading order: not a live region.
      expect(intro()!.previousElementSibling!.tagName).toBe("HEADER");
      expect(intro()!.nextElementSibling!.id).toBe("receiver-drawer");
      expect(intro()!.hasAttribute("aria-live")).toBe(false);
      expect(intro()!.hasAttribute("role")).toBe(false);
      expect(shown()).toBe(
        "Shortwave and ham radio, live through receivers that volunteers run around the world. " +
          "Press Listen for 10,000 kHz, where WWV in Colorado usually ticks off the seconds and reads out the time each minute.",
      );
      // Off the default frequency, or in another mode, it names no station.
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      expect(shown()).toBe(
        "Shortwave and ham radio, live through receivers that volunteers run around the world. Press Listen to hear what's on this frequency.",
      );
      fireEvent.keyDown(document.body, { key: "ArrowLeft" });
      expect(shown()).toContain("WWV in Colorado usually ticks");
      fireEvent.keyDown(document.body, { key: "u" });
      expect((screen.getByRole("radio", { name: "USB" }) as HTMLInputElement).checked).toBe(true);
      expect(shown()).not.toContain("WWV");
      // Connecting isn't audio yet; the first audio takes it away, and Stop doesn't bring it back.
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(intro()).not.toBeNull();
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      expect(intro()).toBeNull();
      radio.status = { state: "stopped" };
      radio.heardAudio = false;
      view.rerender(<ListenPage />);
      expect(intro()).toBeNull();
    });

    // Value: protects=the audio spectrum joins the controls with the visit's first audio (the one layout change, with the waterfall) and stays through Stop, moving only while audio plays; fails_when=it shows before any audio (back on the first screen a new visitor sees), leaves on Stop, or moves while stopped; why_new=audio spectrum; seam=AudioSpectrum mocked; no_claim=the drawing (AudioSpectrum tests)
    it("adds the audio spectrum on first audio, moving only while it plays", () => {
      const spectrum = () => screen.queryByLabelText("audio spectrum")?.textContent ?? null;
      const view = render(<ListenPage />);
      expect(spectrum()).toBeNull();
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(spectrum()).toBeNull();
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      expect(spectrum()).toBe("moving");
      radio.status = { state: "stopped" };
      radio.heardAudio = false;
      view.rerender(<ListenPage />);
      expect(spectrum()).toBe("flat");
    });

    // Value: protects=wheel tuning steps an AM medium wave channel by where the receiver playing is: 10 kHz in the Americas, 9 elsewhere or unknown; fails_when=the page passes no step, ignores the receiver's longitude, or the region test is inverted; why_new=wheel tuning; seam=list hook mocked, fake timers; no_claim=the step table itself (radio-types tests)
    it("steps medium wave by the playing receiver's region", () => {
      vi.useFakeTimers();
      try {
        localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 1_000, mode: "am" }));
        receiverList.data = {
          receivers: [
            { ...listed, lon: -72.6 },
            { ...backup, lon: 6.5 },
          ],
        };
        savePin({ host: listed.host, port: listed.port, fromList: true });
        radio.status = { state: "listening", host: listed.host, port: listed.port };
        const view = render(<ListenPage />);
        const readout = screen.getByLabelText("Frequency in kilohertz");
        radio.retune.mockClear();
        fireEvent.pointerEnter(readout);
        act(() => vi.advanceTimersByTime(500)); // the pointer rests on the number
        fireEvent.wheel(readout, { deltaY: -100 });
        act(() => vi.advanceTimersByTime(200));
        expect(radio.retune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 1_010 }));

        radio.status = { state: "listening", host: backup.host, port: backup.port };
        view.rerender(<ListenPage />);
        fireEvent.wheel(readout, { deltaY: -100 });
        act(() => vi.advanceTimersByTime(200));
        expect((readout as HTMLInputElement).value).toBe("1,017.00"); // 1,010 is off the 9 kHz grid: next channel up is 1,017
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("Auto and pinned receivers", () => {
    // Rankable without a tie: equal receivers rank in a per-browser random order.
    beforeEach(() => {
      receiverList.data = { receivers: [listed, { ...backup, snr: 10 }] };
    });
    const chip = () => document.getElementById("host-choice")!.textContent;
    const field = () => screen.getByLabelText("Receiver") as HTMLInputElement;
    const listening = (view: ReturnType<typeof render>, host: string, port: number) => {
      radio.status = { state: "listening", host, port };
      view.rerender(<ListenPage />);
    };

    // Value: protects=a receiver behind kiwisdr.com's proxy pinned or saved before #277 loads as Auto with no Back to it, and one typed this visit that the service refuses as blocked goes back to Auto; fails_when=loadPin or loadReceiver lets a proxy host through, or a blocked proxy refusal leaves the pin, so every Listen is refused again; why_new=engagement review 2026-12-14 finding 1 (blocked fired for returning listeners after #280); seam=list hook mocked; no_claim=the service's refusal (radio test_hostguard.py)
    it("drops a pinned or saved proxied receiver, and one the service refuses as blocked", () => {
      savePin({ host: "abc.proxy.kiwisdr.com", port: 8073 });
      localStorage.setItem("skywave.receiver", JSON.stringify({ host: "def.proxy2.kiwisdr.com", port: "8073" }));
      const view = render(<ListenPage />);
      expect(chip()).toBe("Auto (best for this frequency)");
      expect(field().value).toBe("");
      expect(screen.queryByRole("button", { name: /^Back to/ })).toBeNull();

      // Typed this visit: pinned, refused as blocked, back to Auto.
      act(() => fireEvent.change(field(), { target: { value: "ghi.proxy.kiwisdr.com" } }));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      expect(chip()).not.toBe("Auto (best for this frequency)");
      radio.status = { state: "error", code: "blocked", message: "proxy", host: "ghi.proxy.kiwisdr.com", port: 8073 };
      view.rerender(<ListenPage />);
      expect(chip()).toBe("Auto (best for this frequency)");
    });

    // Value: protects=a blocked refusal for an ordinary host (an owner's opt-out or a private address) leaves a pin alone; fails_when=the proxy check is dropped and every blocked clears the pin; why_new=pairs with the proxy test above; seam=list hook mocked; no_claim=the service's refusal
    it("keeps a pin through a blocked refusal for a host not behind the proxy", () => {
      const view = render(<ListenPage />);
      act(() => fireEvent.change(field(), { target: { value: "kiwi.example" } }));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      const pinned = chip();
      expect(pinned).not.toBe("Auto (best for this frequency)");
      radio.status = { state: "error", code: "blocked", message: "owner", host: "kiwi.example", port: 8073 };
      view.rerender(<ListenPage />);
      expect(chip()).toBe(pinned);
    });

    // Value: protects=a receiver saved before pins existed doesn't pin (owner: start in Auto); it's only offered by Back, and Listen picks the best instead of redialing it; fails_when=loadReceiver fills the fields or the tuned receiver again; why_new=Auto default; seam=list hook mocked; no_claim=none beyond protects
    it("starts in Auto with an old saved receiver, offering it only through Back", () => {
      localStorage.setItem("skywave.receiver", JSON.stringify({ host: "old.example", port: "8073" }));
      render(<ListenPage />);
      expect(chip()).toBe("Auto (best for this frequency)");
      expect(field().value).toBe("");
      expect(screen.getByRole("button", { name: "Back to old.example" })).toBeTruthy();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      expect(radio.tune).toHaveBeenCalledTimes(1);
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: listed.host, source: "list" }));
    });

    // Value: protects=a pin survives a reload: the chip names it, the fields hold it, Listen redials it as it was dialed, and the list stays closed; fails_when=loadPin is dropped, mis-validated, or loses fromList; why_new=pins; seam=none; no_claim=none beyond protects
    it("restores a saved pin, and Listen redials it", () => {
      savePin({ host: listed.host, port: listed.port, fromList: true, label: "K1VL" });
      render(<ListenPage />);
      expect(chip()).toBe("K1VL");
      expect(field().value).toBe(listed.host);
      expect(screen.getByLabelText("browse").textContent).toBe("closed");
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      expect(radio.tune).toHaveBeenLastCalledWith({
        host: listed.host,
        port: listed.port,
        freqKhz: 10_000,
        mode: "am",
        source: "list",
      });
    });

    // Value: protects=a pin from a version we didn't write (or a bad value) reads as Auto, not a crash or a half pin; fails_when=loadPin trusts storage; why_new=pins; seam=none; no_claim=none beyond protects
    it.each([
      '{"host":"a.example","port":"8073"}',
      '{"host":"a.example","port":0}',
      '{"host":"a.example","port":80.5}',
      '{"host":"","port":8073}',
      '"a.example"',
      "{not json",
    ])("treats a saved pin %s as Auto", (raw) => {
      localStorage.setItem("skywave.pin", raw);
      render(<ListenPage />);
      expect(chip()).toBe("Auto (best for this frequency)");
      expect(field().value).toBe("");
    });

    // Value: protects=Auto landing on a receiver keeps Auto (the field stays blank, no pin is saved), while the last-heard receiver is still saved for Back; fails_when=tuneReceiver writes the fields or pickFrom pins; why_new=owner: only an explicit choice pins; seam=list hook mocked; no_claim=none beyond protects
    it("stays in Auto when Pick best lands on a receiver", () => {
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      listening(view, listed.host, listed.port);
      expect(chip()).toBe("Auto (best for this frequency)");
      expect(field().value).toBe("");
      expect(localStorage.getItem("skywave.pin")).toBeNull();
      expect(localStorage.getItem("skywave.receiver")).not.toBeNull();
    });

    // Value: protects=choosing from the table or map pins that receiver, but the pin is saved only once it plays, and a no_apps refusal drops it to Auto; fails_when=the pin is saved on click (a dead receiver would come back next visit) or survives no_apps in storage or on the chip; why_new=pins; seam=none; no_claim=none beyond protects
    it("pins a chosen receiver, saving it once it plays and dropping it to Auto on no_apps", () => {
      const view = render(<ListenPage />);
      fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
      expect(chip()).toBe("K1VL");
      expect(localStorage.getItem("skywave.pin")).toBeNull();
      listening(view, listed.host, listed.port);
      expect(JSON.parse(localStorage.getItem("skywave.pin")!)).toEqual({
        host: listed.host,
        port: listed.port,
        label: "K1VL",
        fromList: true,
      });
      radio.status = { state: "error", code: "no_apps", message: "own page", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(localStorage.getItem("skywave.pin")).toBeNull();
      // It would refuse every Listen, so the choice goes back to Auto too.
      expect(chip()).toBe("Auto (best for this frequency)");
    });

    // Value: protects=while listening, a typed address switches by Enter or Switch with no Stop in between (the service hands the slot over), Enter with nothing new does nothing rather than Stop, and Stop still stops; fails_when=submit-while-busy means Stop for Enter again, or Switch shows when nothing changed; why_new=switching receivers while listening; seam=none; no_claim=the service's handover (radio tests)
    it("switches to a typed address while listening, by Enter or Switch, without stopping", () => {
      savePin({ host: "kiwi.example", port: 8073 });
      radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
      const view = render(<ListenPage />);
      expect(screen.queryByRole("button", { name: "Switch" })).toBeNull();
      fireEvent.keyDown(field(), { key: "Enter" });
      expect(radio.stop).not.toHaveBeenCalled();
      expect(radio.tune).not.toHaveBeenCalled();

      fireEvent.change(field(), { target: { value: "http://other.example:8074/" } });
      fireEvent.keyDown(field(), { key: "Enter" });
      expect(radio.tune).toHaveBeenLastCalledWith({ host: "other.example", port: 8074, freqKhz: 10_000, mode: "am" });
      expect(chip()).toBe("other.example");
      listening(view, "other.example", 8074);

      fireEvent.change(field(), { target: { value: "third.example" } });
      fireEvent.click(screen.getByRole("button", { name: "Switch" }));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: "third.example", port: 8074 }));
      expect(radio.stop).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
      expect(radio.stop).toHaveBeenCalledTimes(1);
    });

    // Value: protects=unpinning while listening keeps the audio (no stop, no tune), keeps dial retunes on the receiver playing, forgets the saved pin and leaves focus in the field; fails_when=clearPin touches the tuned receiver, sends anything, or drops focus to the page; why_new=pins; seam=fake timers; no_claim=none beyond protects
    it("unpins without touching what plays", () => {
      vi.useFakeTimers();
      try {
        savePin({ host: "kiwi.example", port: 8073 });
        radio.status = { state: "listening", host: "kiwi.example", port: 8073 };
        render(<ListenPage />);
        fireEvent.click(screen.getByRole("button", { name: "Unpin kiwi.example and use Auto" }));
        expect(chip()).toBe("Auto (best for this frequency)");
        expect(field().value).toBe("");
        expect(document.activeElement).toBe(field());
        expect(localStorage.getItem("skywave.pin")).toBeNull();
        expect(radio.stop).not.toHaveBeenCalled();
        expect(radio.tune).not.toHaveBeenCalled();
        radio.retune.mockClear();
        fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
        act(() => vi.advanceTimersByTime(500));
        expect(radio.retune).toHaveBeenCalledWith({ host: "kiwi.example", port: 8073, freqKhz: 10_001, mode: "am" });
      } finally {
        vi.useRealTimers();
      }
    });

    // Value: protects=asking skywave to choose ends a pin (owner: drop to Auto), but only when a run starts; fails_when=pickFrom doesn't clear the pin, or clears it when nothing could be tried; why_new=owner decision on pin vs Pick best; seam=list hook mocked; no_claim=none beyond protects
    it("drops a pin to Auto when Pick best starts a run", () => {
      savePin({ host: "kiwi.example", port: 8073 });
      receiverList.data = { receivers: [] };
      const view = render(<ListenPage />);
      // A blank Listen with nothing that covers the frequency starts no run: the pin stays.
      fireEvent.change(field(), { target: { value: "" } });
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      expect(radio.tune).not.toHaveBeenCalled();
      expect(chip()).toBe("kiwi.example");
      view.rerender(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      expect(chip()).toBe("Auto (best for this frequency)");
      expect(localStorage.getItem("skywave.pin")).toBeNull();
    });

    // Value: protects=Back is undo, not a choice (owner): in Auto it stays Auto, and with a pin the pin moves to where Back goes; fails_when=Back always pins or never moves a pin; why_new=owner decision on Back; seam=none; no_claim=none beyond protects
    it("keeps the mode on Back: Auto stays Auto, a pin moves", () => {
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" }))); // Auto lands on K1VL
      listening(view, listed.host, listed.port);
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      listening(view, backup.host, backup.port);
      // Backup is in Vermont too, so Back names K1VL by host (#176 D1).
      fireEvent.click(screen.getByRole("button", { name: "Back to sdr.k1vl.com, K1VL" }));
      expect(chip()).toBe("Auto (best for this frequency)");
      cleanup();

      radio.status = { state: "idle" };
      const pinned = render(<ListenPage />);
      fireEvent.change(field(), { target: { value: "kiwi.example" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      listening(pinned, "kiwi.example", 8073);
      fireEvent.click(screen.getByRole("button", { name: "choose listed" }));
      listening(pinned, listed.host, listed.port);
      fireEvent.click(screen.getByRole("button", { name: "Back to kiwi.example" }));
      expect(chip()).toBe("kiwi.example");
    });
  });

  describe("Switch to a better receiver?", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    // K1VL tunes only up to 10 MHz here, so the dial above that is out of its range.
    const narrow = { ...listed, maxKhz: 10_000 };
    const prompt = () => document.querySelector(".switch-prompt")!;

    function playingNarrow() {
      receiverList.data = { receivers: [narrow, backup] };
      savePin({ host: listed.host, port: listed.port, fromList: true, label: "K1VL" });
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      const view = render(<ListenPage />);
      const readout = screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement;
      act(() => readout.focus());
      fireEvent.change(readout, { target: { value: "15000" } });
      fireEvent.submit(readout.form!);
      return view;
    }

    // Value: protects=the offer comes only once the dial rests, never tunes by itself, and its button switches through Pick best (leaving out the receiver playing) and drops the pin to Auto; fails_when=the prompt auto-switches, shows mid-move, or its button dials directly or keeps the pin; why_new=switch prompt (owner: ask, don't switch); seam=fake timers, list hook mocked; no_claim=the rule's thresholds (better-receiver tests)
    it("asks once the dial rests, and switches only on a click", () => {
      playingNarrow();
      expect(prompt().textContent).toBe("");
      act(() => vi.advanceTimersByTime(1_500));
      expect(prompt().textContent).toContain("K1VL can't tune 15,000 kHz. Switch to a better receiver?");
      act(() => vi.advanceTimersByTime(60_000));
      expect(radio.tune).not.toHaveBeenCalled();

      act(() => fireEvent.click(screen.getByRole("button", { name: "Switch to Backup" })));
      expect(radio.tune).toHaveBeenCalledTimes(1);
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: backup.host, freqKhz: 15_000 }));
      expect(document.getElementById("host-choice")!.textContent).toBe("Auto (best for this frequency)");
      expect(prompt().textContent).toBe("");
    });

    // Value: protects=the button tunes the receiver it names, never a better-ranked one the listener already declined; fails_when=the switch passes Pick best the plain ranking, whose first entry is the declined receiver (Claude review: a switch to a receiver the listener said no to, cutting audio); why_new=switch prompt; seam=fake timers, list hook mocked; no_claim=Pick best's later candidates
    it("switches to the receiver it names, past one already declined", () => {
      receiverList.data = {
        receivers: [narrow, backup, { ...backup, id: "third", name: "Third", host: "third.example", snr: 20 }],
      };
      savePin({ host: listed.host, port: listed.port, fromList: true, label: "K1VL" });
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      render(<ListenPage />);
      const readout = screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement;
      act(() => readout.focus());
      fireEvent.change(readout, { target: { value: "15000" } });
      fireEvent.submit(readout.form!);
      act(() => vi.advanceTimersByTime(1_500));
      fireEvent.click(screen.getByRole("button", { name: "Not now" }));
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
      act(() => vi.advanceTimersByTime(1_500));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Switch to Third" })));
      expect(radio.tune).toHaveBeenCalledTimes(1);
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: "third.example" }));
      expect(document.activeElement).toBe(document.querySelector("div.status"));
    });

    // Value: protects=Not now hides the offer, keeps focus on the page (status row), and the offer doesn't come back for the same receiver on the next rest; fails_when=dismiss isn't remembered or focus drops to the body; why_new=switch prompt; seam=fake timers; no_claim=none beyond protects
    it("stays away after Not now", () => {
      playingNarrow();
      act(() => vi.advanceTimersByTime(1_500));
      fireEvent.click(screen.getByRole("button", { name: "Not now" }));
      expect(prompt().textContent).toBe("");
      // The button went away; focus waits on the status row rather than dropping to the page.
      expect(document.activeElement).toBe(document.querySelector("div.status"));
      fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" });
      act(() => vi.advanceTimersByTime(5_000));
      expect(prompt().textContent).toBe("");
      expect(radio.tune).not.toHaveBeenCalled();
    });

    // Value: protects=a broadcast picked in Find a station gets the 12 dB stronger offer with no 1 MHz move, where a hand-tune the same distance gets none; fails_when=Find a station's onTune stops calling notePick, so the offer needs a big move again; why_new=stronger receiver offer missing after a Find a station pick; seam=fake timers, useRadio, useSchedule and the list hook mocked; no_claim=the hook's own pick rules (use-better-receiver tests)
    it("offers a much stronger receiver for a broadcast picked in Find a station", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_500, mode: "am" }));
      receiverList.data = { receivers: [{ ...listed, snr: 10 }, backup] };
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [
          { khz: 9_580, start: 0, end: 1440, days: "", station: "KBS World Radio", lang: "E", target: "NAm" },
        ],
      };
      savePin({ host: listed.host, port: listed.port, fromList: true, label: "K1VL" });
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      render(<ListenPage />);
      // A hand-tune 80 kHz up: no offer.
      const readout = screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement;
      act(() => readout.focus());
      fireEvent.change(readout, { target: { value: "9580" } });
      fireEvent.submit(readout.form!);
      act(() => vi.advanceTimersByTime(1_500));
      expect(prompt().textContent).toBe("");
      // The same frequency picked from Find a station.
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "kbs" } });
      fireEvent.click(screen.getByRole("button", { name: /^9,580 kHz/ }));
      act(() => vi.advanceTimersByTime(1_500));
      expect(prompt().textContent).toContain("Backup is listed 20 dB stronger. Switch to a better receiver?");
    });
  });

  describe("Did you hear it?", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      sessionStorage.clear();
      submitReport.mockClear();
      submitGroupReport.mockClear();
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [
          { khz: 9_580, start: 0, end: 1440, days: "", station: "KBS World Radio", lang: "E", target: "NAm" },
        ],
      };
      // Priyom's copy here (none on these frequencies): with none, a station page's Pick best
      // waits the full 5 s (owner, run 20); tests of that set null themselves.
      priyomSchedule.current = [];
    });
    afterEach(() => {
      vi.useRealTimers();
      priyomSchedule.current = null;
    });

    const line = () => document.querySelector(".switch-prompt")!;

    function listeningOn(freqKhz: number) {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz, mode: "am" }));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz, mode: "am" };
      radio.heardAudio = true;
      return render(<ListenPage />);
    }

    // Value: protects=after a minute on a scheduled station the question appears on the reserved line under the status row, names the station, the receiver's place and the frequency, and an answer is sent (with the comment) without touching playback, then thanks, and a receiver not chosen by Pick best sends no pick context (#61); fails_when=the hook isn't wired to the page, the place or answer is wrong, answering stops or retunes, or a restored receiver is credited to Pick best; why_new=reception prompt (#60); seam=useRadio and useSubmitReport mocked, fake timers; no_claim=the server's limits (reports.test)
    it("asks on the reserved line after a minute, and sends the answer without stopping", () => {
      listeningOn(9_580);
      act(() => vi.advanceTimersByTime(59_000));
      expect(line().textContent).toBe("");
      act(() => vi.advanceTimersByTime(1_000));
      expect(line().textContent).toContain("Did you hear KBS World Radio on the receiver in Vermont on 9,580 kHz?");

      fireEvent.click(screen.getByRole("button", { name: "Add a comment" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Comment (optional)" }), {
        target: { value: "S7, fading" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport).toHaveBeenCalledWith(
        expect.objectContaining({ host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" }),
        "heard",
        "S7, fading",
        // Restored from the last visit, not chosen by Pick best: no pick context (#61).
        undefined,
      );
      expect(line().textContent).toBe("Thanks for the report.");
      expect(document.activeElement).toBe(document.querySelector("div.status"));
      expect(radio.stop).not.toHaveBeenCalled();
      expect(radio.tune).not.toHaveBeenCalled();
    });

    // Value: protects=a catalog station alone on the dial is asked about as itself whether a link or a Listen got it there (#148 D3, replacing #101's Listen-only rule), after the dwell plus the stream's lag, by slug with its channel; only the Listen's answer carries pick context; fails_when=page.tsx stops passing the hand-tuned station, or a link's answer claims a pick; why_new=#148 D3; seam=useRadio, the list hook and useSubmitReport mocked, fake timers; no_claim=the dwell rules (use-reception-prompt.test)
    it("asks about a signal station tuned by a link, and after its Listen with the pick", () => {
      receiverList.data = { receivers: [listed, backup] };
      // A link naming UVB-76 with audio already playing there: no Listen, but UVB-76 is the one
      // station on the dial, so it's asked about as itself after the dwell, with no pick (#148 D3).
      window.history.replaceState(null, "", "/?f=4625&m=usb&sig=uvb-76");
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 4_625, mode: "usb" };
      radio.heardAudio = true;
      const linked = render(<ListenPage />);
      act(() => vi.advanceTimersByTime(61_499));
      expect(line().textContent).toBe("");
      act(() => vi.advanceTimersByTime(1));
      expect(line().textContent).toMatch(/^Did you hear UVB-76 on the receiver .* on 4,625 kHz\?/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![0].tx).toEqual({
        kind: "signal",
        name: "uvb-76",
        detail: "4625",
        label: "UVB-76",
      });
      linked.unmount();

      // The same link, then header Listen: Pick best on the station's path, and a question after the dwell.
      sessionStorage.clear();
      window.history.replaceState(null, "", "/?f=4625&m=usb&sig=uvb-76");
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      const { host, port } = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      radio.status = { state: "listening", host, port, freqKhz: 4_625, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(61_499));
      expect(line().textContent).toBe("");
      act(() => vi.advanceTimersByTime(1));
      expect(line().textContent).toMatch(/^Did you hear UVB-76 on the receiver .* on 4,625 kHz\?/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![0].tx).toEqual({
        kind: "signal",
        name: "uvb-76",
        detail: "4625",
        label: "UVB-76",
      });
      // The signal Listen's pick context goes with it (#61).
      expect(submitReport.mock.lastCall![3]).toMatchObject({ pickSource: "signal" });
    });

    // Value: protects=a station a link named, playing on its other day/night channel, is asked about once its row's Listen moves the receiver to the channel it's on now (no Pick best run, so no pick context); fails_when=that retune path keeps the link's listened:false (page.tsx) and the Listen never gets a question; why_new=the other test covers only a fresh Pick best run; seam=useRadio, the list hook and useSubmitReport mocked, fake timers; no_claim=when The Pip really switches channels
    it("asks about a link-named station after its row's Listen moves it to the channel on now", () => {
      receiverList.data = { receivers: [listed, backup] };
      const pip = findStation("the-pip")!;
      const now = activeChannelAt(pip, Date.now())!;
      const other = pip.channels.find((c) => c.khz !== now.khz)!;
      // A link to The Pip's other channel, with audio already playing there: no Listen, no question.
      window.history.replaceState(null, "", `/?f=${other.khz}&m=usb&sig=the-pip`);
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: other.khz, mode: "usb" };
      radio.heardAudio = true;
      const view = render(<ListenPage />);
      act(() => vi.advanceTimersByTime(3 * 60_000));
      expect(line().textContent).toBe("");
      // The row's Listen retunes the playing receiver to the channel on now (no Pick best).
      act(() => fireEvent.click(screen.getByRole("button", { name: /^Listen to The Pip/ })));
      expect(radio.tune).not.toHaveBeenCalled();
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: now.khz, mode: "usb" };
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(61_499));
      expect(line().textContent).toBe("");
      act(() => vi.advanceTimersByTime(1));
      expect(line().textContent).toMatch(/^Did you hear The Pip on the receiver/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![0].tx).toMatchObject({
        kind: "signal",
        name: "the-pip",
        detail: String(now.khz),
      });
    });

    // Value: protects=with 4+ stations on the frequency the question and the readout name the one aimed at the playing receiver's region and the answer records that region, never the region Find a station is filtered to; a listed receiver with no position keeps EiBi's first and records no region; fails_when=page.tsx hands the prompt the filter's region (audioRegion) or none, so #61's askRegion records where the listener browses; why_new=#115 review D3 (Codex: the region source was untested); seam=useRadio, useSchedule and useSubmitReport mocked, list hook mocked; no_claim=the ranking rules (eibi.test, reception.test)
    it.each<[string, Partial<Receiver>, string, string | undefined]>([
      ["a North American receiver", { lat: 44.3, lon: -72.6 }, "WWCR 2", "na"],
      ["a receiver with no listed position", {}, "Asia One", undefined],
    ])("asks a crowded frequency's station by %s's region, not the filter's", (_, place, station, region) => {
      schedule.data!.broadcasts = [
        { khz: 9_580, start: 0, end: 1440, days: "", station: "Asia One", lang: "M", target: "CHN" },
        { khz: 9_580, start: 0, end: 1440, days: "", station: "Africa Three", lang: "F", target: "Af" },
        { khz: 9_580, start: 0, end: 1440, days: "", station: "Euro Two", lang: "E", target: "Eu" },
        { khz: 9_580, start: 0, end: 1440, days: "", station: "WWCR 2", lang: "E", target: "NAm" },
      ];
      receiverList.data = { receivers: [{ ...listed, ...place }, backup] };
      // Find a station filtered to Africa: were the page to rank by it, Africa Three would lead.
      localStorage.setItem(
        "skywave.stationFilters",
        JSON.stringify({ area: "region:af", languages: [], nonVoice: true }),
      );
      listeningOn(9_580);
      act(() => vi.advanceTimersByTime(60_000));
      expect(line().textContent).toContain(`Did you hear ${station} on the receiver`);
      expect(screen.getAllByText(new RegExp(`^${station} ·`)).length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const tx = submitReport.mock.lastCall![0].tx;
      expect(tx).toMatchObject({ name: station, askRule: 3 });
      expect(tx.askRegion).toBe(region);
    });

    // Value: protects=beside Copy link the player shows the dial's band wherever it is, and the icon and word for the station the readout names only when one is on and its kind can be told; the station's link says its whole listing, for when the line is cut short; fails_when=the band or kind is read off another frequency or another of a shared frequency's stations, a jammer gets a guess, or an empty frequency keeps the last kind; why_new=owner asked for them in the player (2026-12-23); seam=useRadio and useSchedule mocked; no_claim=how kinds are told (signal-kind tests), or that the line fits (CSS)
    it.each([
      ["a broadcaster", 9_580, "SW 31 m", "Broadcaster"],
      ["a coast station", 8_424, "SW", "Utility"],
      ["a jammer", 7_300, "SW 41 m", null],
      ["nobody", 1_010, "MW", null],
    ])("shows the band by Copy link, and the kind of station: %s", (_, khz, band, kind) => {
      const all = { start: 0, end: 1440, days: "", target: "" };
      schedule.data!.broadcasts.push(
        { ...all, khz: 8_424, station: "SVO Olympia Radio", lang: "-TY" },
        { ...all, khz: 7_300, station: "Jammer", lang: "" },
      );
      listeningOn(khz);
      const foot = screen.getByRole("button", { name: "Copy link" }).parentElement!;
      expect(foot.querySelector(".station-band")!.textContent).toBe(band);
      expect(foot.querySelector(".readout-kind")?.textContent ?? null).toBe(kind);
      expect(foot.querySelectorAll(".kind-icon")).toHaveLength(kind ? 1 : 0);
    });

    // Value: protects=#130 the page hands the readout the playing station's next-season link only when the server's hints name that station's slug, pointing at its page's plans section with the count of slots that differ; fails_when=page.tsx stops passing the hints, looks up the wrong slug, links a station with no plan, or keeps a link from hints held past the season change (#130 review); why_new=FrequencyReadout.test feeds the prop directly and this page's tests always had no hints; seam=useNextSeasonHints mocked; no_claim=when the hook asks the server (previewWindow, use-schedule.ts)
    it("links the playing station's filed plans from the readout when the hints name it", () => {
      nextSeasonHints.current = {
        planSeason: "a27",
        switchMs: Date.parse("2027-03-28T00:00:00Z"),
        changes: { "kbs-world-radio": 2 },
      };
      const { unmount } = listeningOn(9_580);
      const link = screen.getByRole("link", {
        name: /^Next season for KBS World Radio: 2 slots differ in the filed plans/,
      });
      expect(link.getAttribute("href")).toBe("/stations/kbs-world-radio#station-next-season");
      unmount();
      nextSeasonHints.current = { ...nextSeasonHints.current, changes: { "radio-one": 2 } };
      listeningOn(9_580);
      expect(document.querySelector(".readout-station")!.textContent).toMatch(/^KBS World Radio/);
      expect(screen.queryByRole("link", { name: /^Next season/ })).toBeNull();
      // #130 review: hints a tab still holds from before the change (switchMs passed) link nothing.
      cleanup();
      nextSeasonHints.current = {
        planSeason: "a26",
        switchMs: Date.parse("2026-03-29T00:00:00Z"),
        changes: { "kbs-world-radio": 2 },
      };
      listeningOn(9_580);
      expect(document.querySelector(".readout-station")!.textContent).toMatch(/^KBS World Radio/);
      expect(screen.queryByRole("link", { name: /^Next season/ })).toBeNull();
    });

    const timeSignals10 = () => {
      const daily = (station: string, target: string) => ({
        khz: 10_000,
        start: 0,
        end: 1440,
        days: "",
        station,
        lang: "-TS",
        target,
      });
      schedule.data!.broadcasts = [
        daily("PPE Observatorio Nac.", "B"),
        daily("BPM Xian", "CHN"),
        daily("WWVH Hawaii (f.ann.)", "USA"),
        daily("ItalCable", "SEu"),
        daily("WWV Colorado (m.ann.)", "USA"),
      ];
      receiverList.data = { receivers: [{ ...listed, lat: undefined, lon: undefined }, backup] };
    };

    // Value: protects=#150 replacing D12 where catalog stations share the dial: hand-tuned to 10,000 kHz (WWV and WWVH, with PPE, BPM and ItalCable from EiBi) one question asks which was heard, offering WWV and WWVH by their hints, both, nothing, can't tell and didn't open, and the answer goes to the grouped submit naming both slugs, never EiBi's question about PPE, while the readout still names WWV (#152); fails_when=page.tsx stops passing the group, the EiBi question comes back, a choice is missing, or the answer goes through the single-station submit; why_new=#150 acceptance (prompt on 10000); seam=useRadio, useSchedule and both submit hooks mocked, fake timers; no_claim=the server's checks (reports.test)
    it("asks which time station was heard on a frequency WWV and WWVH share", () => {
      timeSignals10();
      listeningOn(10_000);
      act(() => vi.advanceTimersByTime(62_000));
      expect(document.querySelector(".readout-station")!.textContent).toMatch(/^WWV · .* \+\d+ more$/);
      expect(line().textContent).toMatch(/^Which did you hear on the receiver .* on 10,000 kHz: WWV or WWVH\?/);
      const answers = [...line().querySelectorAll(".reception-answers button")].map((b) => b.textContent);
      expect(answers).toEqual([
        "Heard WWV (a man's voice)",
        "Heard WWVH (a woman's voice)",
        "Heard both",
        "Heard nothing",
        "Something else / can't tell",
        "Didn't open",
      ]);
      fireEvent.click(screen.getByRole("button", { name: "Heard WWVH (a woman's voice)" }));
      expect(submitReport).not.toHaveBeenCalled();
      const [p, answer] = submitGroupReport.mock.lastCall!;
      expect(answer).toEqual({ heard: "wwvh" });
      expect((p as { tx: { group: { slug: string }[] } }).tx.group.map((m) => m.slug)).toEqual(["wwv", "wwvh"]);
      expect(line().textContent).toBe("Thanks for the report.");
    });

    // Value: protects="can't tell" on the shared-frequency question sends nothing through either submit path except the group hook's own refusal, and still thanks; fails_when=can't tell is mapped onto a station or sent as a single report; why_new=#150 acceptance (can't-tell files no signal report); seam=both submit hooks mocked (the real group hook's no-send is in use-submit-report.test); no_claim=none
    it("files nothing for can't tell", () => {
      timeSignals10();
      listeningOn(10_000);
      act(() => vi.advanceTimersByTime(62_000));
      fireEvent.click(screen.getByRole("button", { name: "Something else / can't tell" }));
      expect(submitGroupReport.mock.lastCall![1]).toBe("unsure");
      expect(submitGroupReport.mock.results.at(-1)!.value).toBe(false);
      expect(submitReport).not.toHaveBeenCalled();
      expect(line().textContent).toBe("Thanks for the report.");
    });

    // Value: protects=a Listen on WWV's row tuned to 10,000 kHz still asks the single WWV question (#150 leaves Listen-picked questions alone), with the signal pick context; fails_when=the group question takes over from a Listen pick, so a listener who chose WWV is asked about WWVH too; why_new=#150 acceptance (Listen-picked WWV on 10000); seam=useRadio, the list hook and both submit hooks mocked, fake timers; no_claim=the dwell rules (use-reception-prompt.test)
    it("asks only about WWV after its Listen on 10 MHz", () => {
      timeSignals10();
      receiverList.data = { receivers: [listed, backup] };
      window.history.replaceState(null, "", "/?f=10000&m=am&sig=wwv");
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      const { host, port } = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      radio.status = { state: "listening", host, port, freqKhz: 10_000, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(62_000));
      expect(line().textContent).toMatch(/^Did you hear WWV \(a man's voice\) on the receiver .* on 10,000 kHz\?/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![0].tx).toMatchObject({ kind: "signal", name: "wwv" });
      expect(submitReport.mock.lastCall![3]).toMatchObject({ pickSource: "signal" });
      expect(submitGroupReport).not.toHaveBeenCalled();
    });

    /** WWV's Listen on 10 MHz has played, then a station is picked by name in Find a station there. */
    function listenWwvThenFind(name: string, later = false) {
      timeSignals10();
      if (later) {
        // A station on 10 MHz three hours from now, for a row Find a station lists as later.
        const minute = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
        const start = (minute + 180) % 1380;
        schedule.data!.broadcasts.push({
          khz: 10_000,
          start,
          end: start + 60,
          days: "",
          station: "Later Test Radio",
          lang: "E",
          target: "USA",
        });
      }
      receiverList.data = { receivers: [listed, backup] };
      window.history.replaceState(null, "", "/?f=10000&m=am&sig=wwv");
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      const { host, port } = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      radio.status = { state: "listening", host, port, freqKhz: 10_000, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      openTab("Find a station");
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: name } });
      fireEvent.click(screen.getAllByRole("button", { name: /^10,000 kHz/ })[0]!);
      act(() => vi.advanceTimersByTime(62_000));
    }

    // Value: protects=WWVH picked in Find a station after WWV's Listen on 10 MHz ends the WWV pick, so the question asks which was heard rather than "Did you hear WWV?" while the offer judges WWVH, and the answer carries no context from the run ranked for WWV (#61); fails_when=a Find a station pick of another station leaves the signal pick standing, so question and offer disagree, or the WWV run's context rides on the WWV-or-WWVH answer; why_new=/ship review of the pass 2 fix (2026-12-03), owner chose the fix; seam=useRadio, the list hook and both submit hooks mocked, fake timers; no_claim=the dwell rules (use-reception-prompt.test)
    it("asks which was heard once WWVH is picked in Find a station after WWV's Listen", () => {
      listenWwvThenFind("wwvh");
      expect(line().textContent).toMatch(/^Which did you hear on the receiver .* on 10,000 kHz: WWV or WWVH\?/);
      // The Listen's run was ranked for WWV alone, so the answer goes without its context (#61).
      fireEvent.click(screen.getByRole("button", { name: "Heard WWVH (a woman's voice)" }));
      expect((submitGroupReport.mock.lastCall as unknown[])[3]).toBeUndefined();
    });

    // Value: protects=a Find a station row that isn't on now leaves WWV's Listen pick (nothing else was picked on the air); fails_when=noteSearchPick ends the signal pick for any station name, on the air or not; why_new=/ship final review (red team, 2026-12-03), owner chose the fix; seam=useRadio, the list hook and both submit hooks mocked, fake timers; no_claim=the dwell rules (use-reception-prompt.test)
    it("keeps asking about WWV when a later row on its frequency is clicked in Find a station", () => {
      listenWwvThenFind("later test", true);
      expect(line().textContent).toMatch(/^Did you hear WWV \(a man's voice\) on the receiver .* on 10,000 kHz\?/);
    });

    // Value: protects=WWV picked by name after its own Listen keeps the Listen's single WWV question and its run's context; fails_when=any Find a station pick ends the signal pick, even of the same station; why_new=/ship review of the pass 2 fix (2026-12-03); seam=useRadio, the list hook and both submit hooks mocked, fake timers; no_claim=the dwell rules (use-reception-prompt.test)
    it("keeps asking about WWV when WWV itself is picked in Find a station after its Listen", () => {
      listenWwvThenFind("wwv colorado");
      expect(line().textContent).toMatch(/^Did you hear WWV \(a man's voice\) on the receiver .* on 10,000 kHz\?/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![3]).toMatchObject({ pickSource: "signal" });
    });

    // Value: protects=a WWV Listen on 20 MHz (WWV's alone) followed by a hand-tune to 10 MHz, which WWVH shares, asks which was heard, not "Did you hear WWV?", while the pick itself stays (#150 review); fails_when=the Listen pick on one channel decides the question on another that catalog stations share, so a WWVH signal is filed as WWV heard; why_new=#150 review (important); seam=useRadio, the list hook and both submit hooks mocked, fake timers; no_claim=the dwell rules (use-reception-prompt.test)
    it("asks which was heard after a WWV Listen on 20 MHz is tuned by hand to 10 MHz", () => {
      timeSignals10();
      receiverList.data = { receivers: [listed, backup] };
      window.history.replaceState(null, "", "/?f=20000&m=am&sig=wwv");
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      const { host, port } = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      radio.status = { state: "listening", host, port, freqKhz: 20_000, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      const readout = screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement;
      act(() => readout.focus());
      fireEvent.change(readout, { target: { value: "10000" } });
      fireEvent.submit(readout.form!);
      radio.status = { state: "listening", host, port, freqKhz: 10_000, mode: "am" };
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(62_000));
      expect(line().textContent).toMatch(/^Which did you hear on the receiver .* on 10,000 kHz: WWV or WWVH\?/);
      expect(submitReport).not.toHaveBeenCalled();
    });

    // Value: protects=D3 on a frequency only one catalog station uses: hand-tuned to 20,000 kHz, where EiBi lists only WWV, the question is one signal question about wwv (with its hint), never EiBi's question about "WWV Colorado (m.ann.)"; fails_when=the hand-tuned signal path is lost and the EiBi question comes back, or WWV's catalog row isn't seen as the only station; why_new=R10 named this case; seam=useRadio, useSchedule and useSubmitReport mocked, fake timers; no_claim=that WWV is on the air
    it("asks one signal question about WWV alone on 20 MHz", () => {
      schedule.data!.broadcasts = [
        { khz: 20_000, start: 0, end: 1440, days: "", station: "WWV Colorado (m.ann.)", lang: "-TS", target: "USA" },
      ];
      receiverList.data = { receivers: [listed, backup] };
      listeningOn(20_000);
      act(() => vi.advanceTimersByTime(62_000));
      expect(line().textContent).toMatch(/^Did you hear WWV \(a man's voice\) on the receiver/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![0].tx).toEqual({
        kind: "signal",
        name: "wwv",
        detail: "20000",
        label: "WWV (a man's voice)",
      });
    });

    // Value: protects=the prompt in Priyom's three page states (#148 D4, D3, D13): while the first answer loads, a frequency EiBi lists only for E11 asks nothing; with E11's slot live on 4,909 a hand-tuned listener gets one signal question carrying the slot's start; with a copy 9 days old, E11's EiBi row shows marked unconfirmed and asks nothing; fails_when=loading falls back to EiBi's name, the live slot asks the EiBi question or drops slotStartMs, or a stale copy asks about an unconfirmed row; why_new=review: untested state-matrix cells; seam=useRadio, useSchedule, the Priyom hooks and useSubmitReport mocked, fake timers; no_claim=the server's slot check (reports.test)
    it.each([
      ["loading", () => (priyomCopyState.loading = true)],
      [
        "a copy 9 days old",
        () => ((priyomSchedule.current = []), (priyomCopyState.fetchedAt = Date.now() - 9 * 24 * 3_600_000)),
      ],
    ])("asks nothing about E11's EiBi frequency while Priyom's schedule is %s", (state, set) => {
      schedule.data!.broadcasts = [
        { khz: 12_200, start: 0, end: 1440, days: "", station: "E11 Polish Spy Numbers", lang: "E", target: "" },
      ];
      receiverList.data = { receivers: [listed, backup] };
      set();
      try {
        listeningOn(12_200);
        if (state !== "loading")
          expect(screen.getAllByText(/^E11 · English \(season schedule, not confirmed\)/).length).toBeGreaterThan(0);
        else expect(document.querySelector(".readout-station")).toBeNull();
        act(() => vi.advanceTimersByTime(3 * 60_000));
        expect(line().textContent).toBe("");
      } finally {
        priyomCopyState.loading = false;
        priyomCopyState.fetchedAt = undefined;
        priyomSchedule.current = null;
      }
    });

    it("asks one signal question with the slot's start when E11 is live on the dial", () => {
      schedule.data!.broadcasts = [
        { khz: 5_371, start: 0, end: 1440, days: "", station: "E11 Polish Spy Numbers", lang: "E", target: "" },
      ];
      receiverList.data = { receivers: [listed, backup] };
      const slotStartMs = Date.now() - 60_000;
      priyomSchedule.current = [
        { station: "E11", startMs: slotStartMs, khz: 4_909, mode: "usb", summary: "E11 4909kHz USB" },
      ];
      try {
        listeningOn(4_909);
        act(() => vi.advanceTimersByTime(62_000));
        expect(line().textContent).toMatch(/^Did you hear E11 on the receiver .* on 4,909 kHz\?/);
        fireEvent.click(screen.getByRole("button", { name: "Heard" }));
        expect(submitReport.mock.lastCall![0].tx).toMatchObject({
          kind: "signal",
          name: "e11",
          detail: "4909",
          slotStartMs,
        });
      } finally {
        priyomSchedule.current = null;
      }
    });

    // Value: protects=with Priyom unavailable a frequency E11 shares with a broadcaster asks today's EiBi question about the broadcaster only (D12, D9), while the readout shows E11 marked unconfirmed (D4), and a frequency with only E11's fallback row asks nothing (D5); fails_when=the prompt reads the merged list, names E11 by EiBi's name, or skips the broadcaster; why_new=#148 D5/D12 on the page; seam=useRadio, useSchedule, usePriyomSchedule and useSubmitReport mocked, fake timers; no_claim=the server's refusal (reports.test)
    it("asks about the broadcaster, not E11's unconfirmed row, when Priyom is unavailable", () => {
      priyomSchedule.current = null;
      schedule.data!.broadcasts = [
        { khz: 11_100, start: 0, end: 1440, days: "", station: "E11 Polish Spy Numbers", lang: "E", target: "" },
        { khz: 11_100, start: 0, end: 1440, days: "", station: "Sound of Hope", lang: "M", target: "CHN" },
        { khz: 12_200, start: 0, end: 1440, days: "", station: "E11 Polish Spy Numbers", lang: "E", target: "" },
      ];
      receiverList.data = { receivers: [listed, backup] };
      listeningOn(11_100);
      expect(screen.getAllByText(/^E11 · English \(season schedule, not confirmed\)/).length).toBeGreaterThan(0);
      act(() => vi.advanceTimersByTime(60_000));
      expect(line().textContent).toContain("Did you hear Sound of Hope on the receiver");
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![0].tx).toMatchObject({ kind: "eibi", name: "Sound of Hope", askRule: 3 });
      cleanup();
      sessionStorage.clear();
      listeningOn(12_200);
      act(() => vi.advanceTimersByTime(3 * 60_000));
      expect(line().textContent).toBe("");
    });

    // Value: protects=#61 a map Tune's run is recorded as source "map" (pick version 18), so it can be told from a station page's "station" run, which ranks differently; fails_when=the map Tune reuses "station" or another source; why_new=/review cycle 2 (adversarial: map runs mixed into "station"); seam=useRadio, MapPanel and useSubmitReport mocked; no_claim=the server's checks (reports.test)
    it('sends a map Tune\'s context as source "map"', () => {
      // The map draws a row at the site its schedule row names (the dial names that station there).
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [{ khz: 9_580, start: 0, end: 1440, days: "", station: "KBS World Radio", lang: "E", target: "NAm", site: "K" }],
        sites: { K: { lat: 36.3, lon: 127.4 } },
      };
      mapTuneRow.current = {
        ...mapRow,
        key: "eibi:K|9580|KBS World Radio|E",
        khz: 9_580,
        station: "KBS World Radio",
        listed: "KBS World Radio",
      };
      mapTuneSite.current = {
        key: "eibi:K",
        source: "eibi",
        lat: 36.3,
        lon: 127.4,
        confidence: "known",
        name: "Kimjae",
        label: "Kimjae, South Korea",
        rows: [mapTuneRow.current],
      };
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "map tune" })));
      // The path ranking reads the sun at the real time of day, so play whichever receiver it tried first.
      const { host, port } = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      radio.status = { state: "listening", host, port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![3]).toMatchObject({ pickSource: "map", version: 18, freqKhz: 9_580 });
    });

    // Value: protects=a drawer Pick best run's answer carries its own source, not "beacon" or none (#61); fails_when=the drawer call site passes the wrong source or answerReception drops the context; why_new=only beacon source was tested; seam=useRadio, picker and useSubmitReport mocked; no_claim=the server's checks (reports.test)
    it("sends the drawer's Pick best context with the answer", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_580, mode: "am" }));
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport).toHaveBeenCalledWith(
        expect.objectContaining({ host: listed.host, freqKhz: 9_580 }),
        "heard",
        "",
        expect.objectContaining({ pickSource: "drawer", freqKhz: 9_580 }),
      );
    });

    // Value: protects=hand-picking the receiver that is already playing while the question is up revokes the earlier Pick best context, so the answer is not credited to Pick best; fails_when=answerReception sends the prompt-time snapshot without checking the hook still holds a choice for that receiver; why_new=Codex adversarial (run 4); seam=useRadio, picker and useSubmitReport mocked; no_claim=the server's checks (reports.test)
    it("sends no pick context after the same receiver is picked by hand while the question waits", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_580, mode: "am" }));
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      act(() => fireEvent.click(screen.getByRole("button", { name: "choose listed" })));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport).toHaveBeenLastCalledWith(
        expect.objectContaining({ freqKhz: 9_580 }),
        "heard",
        "",
        undefined,
      );
    });

    // Value: protects=after the listener tunes away by hand and back, the answer carries no pick context (its time would be long before this listening); fails_when=the page never forgets the pick on a dial move, so returning revives it; why_new=final-round review (red team); seam=useRadio, picker and useSubmitReport mocked; no_claim=the server's checks (reports.test)
    it("sends no pick context after the dial left the frequency and came back", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_580, mode: "am" }));
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      const dial = screen.getByRole("slider", { name: "Tuning dial" });
      act(() => fireEvent.keyDown(dial, { key: "ArrowUp" }));
      act(() => fireEvent.keyDown(dial, { key: "ArrowDown" }));
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport).toHaveBeenLastCalledWith(
        expect.objectContaining({ freqKhz: 9_580 }),
        "heard",
        "",
        undefined,
      );
    });

    // Value: protects=the context sent is the one in force when the question appeared, not one from a run started while it waited; fails_when=answerReception reads pickedFor at answer time, so a later run's time and list ride along; why_new=adversarial review (Codex structured P1) A2; seam=useRadio, picker and useSubmitReport mocked; no_claim=the server's checks (reports.test)
    it("sends the context from when the question appeared, not from a run started after it", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_580, mode: "am" }));
      const view = render(<ListenPage />);
      const firstPickAt = Date.now();
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      expect(screen.getByRole("button", { name: "Heard" })).toBeTruthy();
      // Pick best again while the question waits: the same receiver, picked a minute later.
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick).toMatchObject({ pickSource: "drawer", pickedAtMs: firstPickAt });
    });

    // Value: protects=a question left up while a later run picks the same receiver on another frequency sends no context, since that run's choice doesn't vouch for the snapshot; fails_when=answerReception checks only that the hook holds some choice for the receiver, not one on the snapshot's frequency; why_new=edge-case fixes (Codex adversarial, #73 run 5); seam=useRadio, picker and useSubmitReport mocked; no_claim=the server's checks (reports.test)
    it("sends no pick context once a run on another frequency picked the same receiver", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_580, mode: "am" }));
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      expect(screen.getByRole("button", { name: "Heard" })).toBeTruthy();
      // The dial moves and a new run picks the same receiver there, while the question is still up.
      act(() => fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" }));
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport).toHaveBeenLastCalledWith(
        expect.objectContaining({ freqKhz: 9_580 }),
        "heard",
        "",
        undefined,
      );
    });

    // Value: protects=a question left up through a dial move away and back, then a new run that picks the same receiver on the original frequency, sends no context, since the choice it snapshotted was dropped in between; fails_when=answerReception checks only that the live choice matches the receiver and frequency, not that it was never dropped; why_new=round-2 edge cases (Codex structured P2, #74); seam=useRadio, picker and useSubmitReport mocked; no_claim=the server's checks (reports.test)
    it("sends no pick context after the dial left and came back and a new run re-picked the receiver", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_580, mode: "am" }));
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      expect(screen.getByRole("button", { name: "Heard" })).toBeTruthy();
      const dial = screen.getByRole("slider", { name: "Tuning dial" });
      act(() => fireEvent.keyDown(dial, { key: "ArrowUp" }));
      act(() => fireEvent.keyDown(dial, { key: "ArrowDown" }));
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport).toHaveBeenLastCalledWith(
        expect.objectContaining({ freqKhz: 9_580 }),
        "heard",
        "",
        undefined,
      );
    });

    // Value: protects=a blank Listen's run is labelled "listen" on the answer; fails_when=the Listen call site passes another source or none; why_new=#73 proposed test 2; seam=useRadio and useSubmitReport mocked, list hook mocked; no_claim=the link path (same startPickBest(from) call)
    it("labels the context of a blank Listen's run", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_580, mode: "am" }));
      receiverList.data = { receivers: [listed, { ...backup, snr: 10 }] };
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick).toMatchObject({ pickSource: "listen", rankPos: 0, freqKhz: 9_580 });
    });

    // Value: protects=a run started from Find a station's Pick best button is labelled "search" on the answer, so #61 can tell those runs apart (pick context 7); fails_when=StationSearch's onPickBest passes "listen" or another source, the button starts no run while the list is loaded, or the run picks for wherever the dial settled instead of the clicked row (Codex O1); why_new=the station search page test covers only the no-list message, and reports.test only the server accepting "search" (/ship coverage audit); seam=useRadio, useSchedule and useSubmitReport mocked, list hook mocked; no_claim=the search rules (station-search tests)
    it("labels the context of a Find a station Pick best run", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_580, mode: "am" }));
      receiverList.data = { receivers: [listed, { ...backup, snr: 10 }] };
      const view = render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "kbs" } });
      fireEvent.click(screen.getByRole("button", { name: /^9,580 kHz/ }));
      // A refused retune moves the dial back; Pick best still picks for the clicked row.
      radio.settled = { freqKhz: 7_000, mode: "am" };
      view.rerender(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 9,580 kHz" })));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick).toMatchObject({ pickSource: "search", rankPos: 0, freqKhz: 9_580 });
    });

    // Value: protects=until the first audio a few "Scheduled now" stations sit under Listen, a press tunes the station and runs Pick best for it, and they go with the first audio; fails_when=the picks don't render with a schedule, a press tunes nothing or dials no receiver, or they stay once audio plays; why_new=analytics review 2026-12-18 (most visitors never press Listen); seam=useRadio, useSchedule and the list hook mocked; no_claim=which stations are picked (first-picks tests), or the layout (browser check)
    it("offers scheduled-now stations under Listen until the first audio", () => {
      receiverList.data = { receivers: [listed, backup] };
      const kbs = { khz: 9_580, start: 0, end: 1440, days: "", station: "KBS World Radio", lang: "E", target: "NAm" };
      schedule.data = { season: "b26", bundled: false, broadcasts: [kbs] };
      const view = render(<ListenPage />);
      const group = screen.getByRole("group", { name: "Scheduled now" });
      const pick = within(group).getByRole("button", { name: /KBS World Radio/ });
      expect(pick.textContent).toBe("KBS World Radio9,580 kHz");
      act(() => fireEvent.click(pick));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 9_580, mode: "am" }));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      expect(screen.queryByRole("group", { name: "Scheduled now" })).toBeNull();
    });

    // Value: protects=Pick best for a broadcast whose transmitter site the schedule places ranks receivers by the path from it (as signal Listen does), so a better-placed receiver with a lower listed SNR is tried first and the better-receiver offer doesn't then argue with the pick; without a placed site the usual SNR order stays; fails_when=startPickBest ignores the site and ranks by SNR, or path-ranks a broadcast with no site; why_new=owner chose path ranking for broadcasts in pick version 14; seam=useRadio, useSchedule and the list hook mocked; no_claim=whether the path tests predict reception (#61 replay)
    it("ranks a Find a station Pick best by the broadcaster's transmitter site", () => {
      // KBS from Kimjae: Tokyo (listed 10 dB) is about 1,000 km away, Vermont (listed 30 dB) about 11,000.
      const vermont = { ...listed, lat: 44.5, lon: -72.6 };
      const tokyo = { ...backup, snr: 10, lat: 35.7, lon: 139.7 };
      receiverList.data = { receivers: [vermont, tokyo] };
      const kbs = { khz: 9_580, start: 0, end: 1440, days: "", station: "KBS World Radio", lang: "E", target: "NAm" };
      schedule.data = { season: "b26", bundled: false, broadcasts: [kbs] };
      const view = render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "kbs" } });
      fireEvent.click(screen.getByRole("button", { name: /^9,580 kHz/ }));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 9,580 kHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: vermont.host }));
      view.unmount();
      radio.tune.mockClear();
      schedule.data = {
        ...schedule.data,
        broadcasts: [{ ...kbs, site: "KRE-k" }],
        sites: { "KRE-k": { lat: 35.8, lon: 126.8 } },
      };
      render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "kbs" } });
      fireEvent.click(screen.getByRole("button", { name: /^9,580 kHz/ }));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 9,580 kHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: tokyo.host }));
    });

    // Value: protects=Pick best for a broadcast with a placed site, from 10 MHz up, ranks by path without the skip zone, so a nearby stronger receiver is tried first; fails_when=startPickBest drops station.rules, stationOnDial stops setting them, or the run ranks by SNR; why_new=owner chose (2026-12-03) to drop the skip zone for broadcasts; seam=useRadio, useSchedule and the list hook mocked, system time set; no_claim=whether the broadcaster is heard nearby
    it("doesn't mark a nearby receiver down for a broadcast's skip zone in Pick best", () => {
      // Noon over Korea at the equinox: both paths from Kimjae are sunlit.
      vi.setSystemTime(Date.UTC(2026, 2, 20, 3));
      resetServerClock();
      // Seoul (listed 30 dB) is about 200 km from Kimjae, inside the skip zone; Tokyo (listed 10 dB) about 1,160 km;
      // Vermont (listed 40 dB, about 11,000 km) would lead a plain SNR ranking.
      const seoul = { ...listed, lat: 37.57, lon: 126.98 };
      const tokyo = { ...backup, snr: 10, lat: 35.7, lon: 139.7 };
      const vermont = { ...listed, id: "vt", name: "VT", host: "vt.example", snr: 40, lat: 44.5, lon: -72.6 };
      receiverList.data = { receivers: [vermont, tokyo, seoul] };
      const kbs = {
        khz: 11_810,
        start: 0,
        end: 1440,
        days: "",
        station: "KBS World Radio",
        lang: "E",
        target: "NAm",
        site: "KRE-k",
      };
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [kbs],
        sites: { "KRE-k": { lat: 35.8, lon: 126.8 } },
      };
      render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "kbs" } });
      fireEvent.click(screen.getByRole("button", { name: /^11,810 kHz/ }));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 11,810 kHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: seoul.host }));
      resetServerClock();
    });

    // Value: protects=#129 a station page's Listen link (pick=1) opens the page tuned with a "Pick best for X kHz" button and nothing playing; the button runs Pick best for that frequency over a pinned receiver (the pin ends), and the run is labelled "station" on the answer (pick context 12); fails_when=the link starts audio by itself, tunes the pinned receiver instead of picking, or labels the run another source; why_new=#129 Listen; seam=useRadio, useSubmitReport and the list hook mocked; no_claim=autoplay rules in real browsers
    it("offers Pick best from a station page's link, over a pinned receiver", () => {
      savePin({ host: backup.host, port: backup.port, fromList: true });
      receiverList.data = { receivers: [listed, { ...backup, snr: 10 }] };
      window.history.replaceState(null, "", "/?f=9580&m=am&pick=1");
      const view = render(<ListenPage />);
      expect(window.location.search).toBe("");
      expect(radio.tune).not.toHaveBeenCalled();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 9,580 kHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: listed.host, freqKhz: 9_580 }));
      expect(localStorage.getItem("skywave.pin")).toBeNull();
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      expect(screen.queryByRole("button", { name: "Pick best for 9,580 kHz" })).toBeNull();
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick).toMatchObject({ pickSource: "station", rankPos: 0, freqKhz: 9_580 });
    });

    // Value: protects=#129 owner (ship review D3): when the station-page Pick best fails before any sound (the only receiver refuses), the "Pick best for X kHz" offer comes back for another try, hidden only while the attempt runs; fails_when=the offer is cleared when the run starts, leaving only the regular Pick best that honors a saved pin; why_new=Codex structured review [P1]; seam=useRadio and the list hook mocked; no_claim=real refusal timing
    it("keeps the station-page offer after a run that played nothing", () => {
      receiverList.data = { receivers: [listed] };
      window.history.replaceState(null, "", "/?f=9580&m=am&pick=1");
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 9,580 kHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: listed.host, freqKhz: 9_580 }));
      radio.status = { state: "connecting", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      view.rerender(<ListenPage />);
      expect(screen.queryByRole("button", { name: "Pick best for 9,580 kHz" })).toBeNull();
      radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
      radio.tuning = false;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(30_000));
      view.rerender(<ListenPage />);
      expect(screen.getByRole("button", { name: "Pick best for 9,580 kHz" })).toBeTruthy();
    });

    // Value: protects=#129 the station-page offer goes away once the dial moves off its frequency, and a link without pick=1 never offers it; fails_when=a stale "Pick best for 9,580 kHz" lingers on another frequency, or every shared link shows it; why_new=#129 Listen; seam=list hook mocked; no_claim=none
    it("drops the station-page offer when the dial moves", () => {
      window.history.replaceState(null, "", "/?f=9580&m=am&pick=1");
      render(<ListenPage />);
      expect(screen.getByRole("button", { name: "Pick best for 9,580 kHz" })).toBeTruthy();
      act(() => fireEvent.keyDown(screen.getByRole("slider", { name: "Tuning dial" }), { key: "ArrowUp" }));
      expect(screen.queryByRole("button", { name: /^Pick best for / })).toBeNull();
      cleanup();
      window.history.replaceState(null, "", "/?f=9580&m=am");
      render(<ListenPage />);
      expect(screen.queryByRole("button", { name: /^Pick best for / })).toBeNull();
    });

    // Value: protects=a run started from Pick best under a row of the on-now list (nothing typed) is labelled "browse" on the answer, so #61 can tell browsing from searching (pick context 9); fails_when=page.tsx drops StationSearch's source and passes "search"; why_new=#109/#110 eng D9 (owner raised it); seam=useRadio, useSchedule and useSubmitReport mocked, list hook mocked; no_claim=the browse list's rules (station-search tests)
    it("labels the context of a Pick best run from the on-now list", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_580, mode: "am" }));
      receiverList.data = { receivers: [listed, { ...backup, snr: 10 }] };
      const view = render(<ListenPage />);
      fireEvent.click(screen.getByRole("button", { name: /^9,580 kHz/ }));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 9,580 kHz" })));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick).toMatchObject({ pickSource: "browse", rankPos: 0, freqKhz: 9_580 });
    });

    // Value: protects=Find a station offers the area of the listed receiver that is playing, from its list position, and nothing for a playing receiver the list has no position for; fails_when=page.tsx passes the pinned receiver, the dial or nothing as the place, or offers an area with no position; why_new=#109 eng D2, A3; seam=useRadio and useSchedule mocked, list hook mocked; no_claim=the region boxes (eibi-targets tests)
    it("offers the playing receiver's area in Find a station", () => {
      receiverList.data = { receivers: [{ ...listed, lat: 44.3, lon: -72.6 }] };
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      const view = render(<ListenPage />);
      expect(screen.getByRole("button", { name: "Aimed at North America" })).toBeTruthy();
      receiverList.data = { receivers: [listed] };
      view.rerender(<ListenPage />);
      expect(screen.queryByRole("button", { name: /^Aimed at/ })).toBeNull();
    });

    // Value: protects=a run started from a GhostNet row's Listen is labelled "ghostnet" on the answer, so #61 can tell region-ranked runs apart (pick context 8, owner D3/D11); fails_when=listenToGhostNet passes another source to listenAt, or picks for the dial as it was; why_new=plan Section 3 asked for the source (/ship plan audit); seam=useRadio, useSchedule and useSubmitReport mocked, list hook mocked, EiBi listing on 7107 stands in for a station there; no_claim=how often EiBi lists a GhostNet frequency
    it("labels the context of a GhostNet Listen run", () => {
      vi.setSystemTime(Date.UTC(2026, 10, 27, 1, 10, 3));
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [{ khz: 7_107, start: 0, end: 1440, days: "", station: "Test Station", lang: "E", target: "NAm" }],
      };
      receiverList.data = { receivers: [{ ...listed, lat: 44.3, lon: -72.6 }] };
      const view = render(<ListenPage />);
      openSectionStrip("ghostnet");
      act(() =>
        fireEvent.click(screen.getByRole("button", { name: "Listen to North America net, JS8Call on 7.107 MHz USB" })),
      );
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 7_107, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick).toMatchObject({ pickSource: "ghostnet", rankPos: 0, freqKhz: 7_107 });
      resetServerClock();
    });

    // Value: protects=a run started from a NAVTEX frequency button is labelled "navtex" on the answer, so #61 can count pick version 13's runs apart; fails_when=listenToNavtex passes another source to listenAt, or picks for 518 rather than its 516.3 dial; why_new=new pick source (#216); seam=useRadio, useSchedule and useSubmitReport mocked, list hook mocked, an EiBi listing on 516 stands in for a station there; no_claim=server validation (reports.test.ts)
    it("labels the context of a NAVTEX frequency run", () => {
      vi.setSystemTime(Date.UTC(2026, 10, 27, 1, 10, 3));
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [{ khz: 516, start: 0, end: 1440, days: "", station: "Test Station", lang: "E", target: "NAm" }],
      };
      receiverList.data = { receivers: [listed] };
      radio.decodeState = { mode: "navtex", state: "searching", reverse: false };
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "518 kHz" })));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 516.3, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick).toMatchObject({ pickSource: "navtex", rankPos: 0, freqKhz: 516.3 });
      resetServerClock();
    });

    // Value: protects=a NAVTEX frequency button that starts no Pick best run (nothing listed covers the channel) drops the earlier run's pick context, so a reception answer there is saved with no pick, not credited to that run; fails_when=listenAt's no-start forgetPick leaves out the "navtex" source; why_new=#216 coverage audit gap (owner D10); seam=useRadio, useSchedule and useSubmitReport mocked, list hook mocked; no_claim=the GhostNet and signal no-start paths (their own tests)
    it("drops an earlier pick's context when a NAVTEX button starts no run", () => {
      vi.setSystemTime(Date.UTC(2026, 10, 27, 1, 10, 3));
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [{ khz: 516, start: 0, end: 1440, days: "", station: "Test Station", lang: "E", target: "NAm" }],
      };
      // An earlier run from the 518 kHz button chose K1VL.
      receiverList.data = { receivers: [listed] };
      radio.decodeState = { mode: "navtex", state: "searching", reverse: false };
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "518 kHz" })));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 516.3, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      // That session ended; now nothing listed covers 516.3 kHz, so the button can't start a run.
      radio.status = { state: "error", message: "Gone." };
      radio.heardAudio = false;
      receiverList.data = { receivers: [{ ...listed, minKhz: 1_000 }] };
      view.rerender(<ListenPage />);
      radio.tune.mockClear();
      act(() => fireEvent.click(screen.getByRole("button", { name: "518 kHz" })));
      expect(radio.tune).not.toHaveBeenCalled();
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 516.3, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick ?? null).toBeNull();
      resetServerClock();
    });

    // Value: protects=a GhostNet Listen that starts no Pick best run (nothing listed covers the net) drops the playing receiver's earlier pick context, so a reception answer on the net's frequency is saved with no pick, not credited to the earlier run (review D2); fails_when=listenAt keeps the old context on the GhostNet no-start path; why_new=Codex flagged #61 mislabels twice, owner chose to clear; seam=useRadio and useSubmitReport mocked, list hook mocked; no_claim=the beacon no-start rule (its own tests)
    it("drops an earlier pick's context when a GhostNet Listen starts no run", () => {
      vi.setSystemTime(Date.UTC(2026, 10, 27, 1, 10, 3));
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [{ khz: 7_107, start: 0, end: 1440, days: "", station: "Test Station", lang: "E", target: "NAm" }],
      };
      // An earlier Pick best on the net's own frequency chose K1VL.
      receiverList.data = { receivers: [{ ...listed, lat: 44.3, lon: -72.6 }] };
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 7_107, mode: "usb" }));
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 7_107, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      // Now the list has nothing that covers 7,107 kHz, so GhostNet Listen can't start a run.
      receiverList.data = { receivers: [{ ...listed, lat: 44.3, lon: -72.6, maxKhz: 7_000 }] };
      view.rerender(<ListenPage />);
      openSectionStrip("ghostnet");
      radio.tune.mockClear();
      act(() =>
        fireEvent.click(screen.getByRole("button", { name: "Listen to North America net, JS8Call on 7.107 MHz USB" })),
      );
      expect(radio.tune).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick ?? null).toBeNull();
      resetServerClock();
    });

    // Value: protects=a switch to the offered receiver is labelled "better" with that receiver first, so the replay can leave hand-ordered runs out; fails_when=the offer path passes another source; why_new=#73 proposed test 3; seam=useRadio and useSubmitReport mocked, list hook mocked; no_claim=the offer's own rule (better-receiver tests)
    it("labels the context of a switch to a better receiver", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_580, mode: "am" }));
      // K1VL stops short of 9,580 kHz, so Backup is offered.
      receiverList.data = { receivers: [{ ...listed, maxKhz: 9_000 }, backup] };
      savePin({ host: listed.host, port: listed.port, fromList: true, label: "K1VL" });
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 9_580, mode: "am" };
      const view = render(<ListenPage />);
      act(() => vi.advanceTimersByTime(1_500));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Switch to Backup" })));
      radio.status = { state: "listening", host: backup.host, port: backup.port, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick).toMatchObject({ pickSource: "better", rankPos: 0, candidates: [`${backup.host}:${backup.port}`] });
    });

    // Value: protects=a broadcast with a placed site gets a path offer from a too-far receiver; the switch lists the rest by path with no skip zone (nearby stronger first); fails_when=offerStation, the hook or switchToBetter drops the station or its rules, or the prompt shows another reason; why_new=pick version 14 path offers for EiBi broadcasts; seam=useRadio, useSchedule, useSubmitReport and the list hook mocked, system time set; no_claim=the path tests' accuracy (#61)
    it("switches by the broadcaster's transmitter path, with no skip zone", () => {
      // Noon over Korea at the equinox: the paths from Kimjae to Seoul, Busan and Tokyo are sunlit.
      vi.setSystemTime(Date.UTC(2026, 2, 20, 3));
      resetServerClock();
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 11_810, mode: "am" }));
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [
          {
            khz: 11_810,
            start: 0,
            end: 1440,
            days: "",
            station: "KBS World Radio",
            lang: "E",
            target: "NAm",
            site: "KRE-k",
          },
        ],
        sites: { "KRE-k": { lat: 35.8, lon: 126.8 } },
      };
      // K1VL in Vermont is about 11,000 km away; Seoul and Busan sit inside the skip zone, Tokyo just outside it.
      const vermont = { ...listed, lat: 44.5, lon: -72.6 };
      const seoul = {
        ...listed,
        id: "seoul",
        name: "Seoul",
        host: "seoul.example",
        port: 8073,
        lat: 37.57,
        lon: 126.98,
      };
      const busan = {
        ...listed,
        id: "busan",
        name: "Busan",
        host: "busan.example",
        port: 8073,
        snr: 20,
        lat: 35.1,
        lon: 129.04,
      };
      const tokyo = { ...backup, snr: 10, lat: 35.7, lon: 139.7 };
      receiverList.data = { receivers: [vermont, tokyo, busan, seoul] };
      savePin({ host: listed.host, port: listed.port, fromList: true, label: "K1VL" });
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 11_810, mode: "am" };
      const view = render(<ListenPage />);
      act(() => vi.advanceTimersByTime(1_500));
      expect(document.querySelector(".switch-prompt")!.textContent).toContain(
        "from KBS World Radio's transmitter, too far to hear it well.",
      );
      act(() => fireEvent.click(screen.getByRole("button", { name: "Switch to Seoul" })));
      radio.status = { state: "listening", host: seoul.host, port: seoul.port, freqKhz: 11_810, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick).toMatchObject({
        pickSource: "better",
        candidates: [`${seoul.host}:8073`, `${busan.host}:8073`, `${tokyo.host}:${tokyo.port}`],
      });
      resetServerClock();
    });

    // Value: protects=a utility station picked in Find a station on a frequency it shares with another placed station drives a path offer from its own transmitter, with the shorter utility reach, where the same frequency tuned by hand gets none; fails_when=StationSearch stops passing the station, the page drops searchPick before Pick best or the offer reads it, or the utility reach is lost, or the pick outlives a hand tune away and back; why_new=owner chose (2026-12-03) Find a station picks and a 4,000 km utility reach after New York Radio on 6640 kHz gave FREITAL static and no offer; leaving the frequency added by the /ship coverage audit; seam=useRadio, useSchedule and the list hook mocked, system time set; no_claim=whether the station is on the air at that moment (it only speaks when there's traffic)
    it("offers a nearer receiver for New York Radio picked in Find a station on a shared frequency", () => {
      // About 19:30 UTC on 3 December: the path from Barnegat to Freital is dark, so only the reach can fault it.
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 6_500, mode: "usb" }));
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [
          {
            khz: 6_640,
            start: 0,
            end: 1440,
            days: "",
            station: "New York Radio",
            lang: "E",
            target: "NAO",
            site: "USA-bg",
          },
          {
            khz: 6_640,
            start: 0,
            end: 1440,
            days: "",
            station: "San Francisco R. LDOC",
            lang: "E",
            target: "Oc",
            site: "USA-dx",
          },
        ],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 }, "USA-dx": { lat: 38.3794, lon: -121.7639 } },
      };
      // K1VL moved to Freital (about 6,600 km from Barnegat); Backup in Montreal (about 650 km). Same listed SNR.
      receiverList.data = {
        receivers: [
          { ...listed, snr: 20, lat: 51.0, lon: 13.65 },
          { ...backup, snr: 20, lat: 45.5, lon: -73.6 },
        ],
      };
      savePin({ host: listed.host, port: listed.port, fromList: true, label: "K1VL" });
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 6_500, mode: "usb" };
      render(<ListenPage />);
      // Tuned by hand: two stations share it, so nothing says which transmitter to judge by.
      const readout = screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement;
      act(() => readout.focus());
      fireEvent.change(readout, { target: { value: "6640" } });
      fireEvent.submit(readout.form!);
      act(() => vi.advanceTimersByTime(1_500));
      expect(document.querySelector(".switch-prompt")!.textContent).toBe("");
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "new york" } });
      fireEvent.click(screen.getByRole("button", { name: /^6,640 kHz/ }));
      act(() => vi.advanceTimersByTime(1_500));
      expect(document.querySelector(".switch-prompt")!.textContent).toContain(
        "from New York Radio's transmitter, too far to hear it well.",
      );
      expect(screen.getByRole("button", { name: "Switch to Backup" })).toBeTruthy();
      // Leaving the frequency ends the pick: back on 6640 kHz by hand, the shared frequency names no transmitter again.
      for (const value of ["6500", "6640"]) {
        act(() => readout.focus());
        fireEvent.change(readout, { target: { value } });
        fireEvent.submit(readout.form!);
        act(() => vi.advanceTimersByTime(1_500));
      }
      expect(document.querySelector(".switch-prompt")!.textContent).toBe("");
      resetServerClock();
    });

    // Value: protects=Pick best from a Find a station note on a frequency two placed stations share ranks by the picked utility station's path and reach, so a nearer receiver with a lower listed SNR goes first; fails_when=pickBestAt or the note's button drops the station, transmitterAt ignores the pick (SNR order), or startPickBest loses the utility reach; why_new=the offer test covers the better-receiver prompt, not the Pick best ranking a v15 run records (/ship coverage audit); seam=useRadio, useSchedule and the list hook mocked, system time set; no_claim=whether the station is on the air or the path tests predict reception (#61 replay)
    it("ranks a Find a station Pick best by the picked station on a shared frequency", () => {
      // About 19:30 UTC on 3 December: the Barnegat paths to Freital and Montreal are both dark, so only reach differs.
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [
          {
            khz: 6_640,
            start: 0,
            end: 1440,
            days: "",
            station: "New York Radio",
            lang: "E",
            target: "NAO",
            site: "USA-bg",
          },
          {
            khz: 6_640,
            start: 0,
            end: 1440,
            days: "",
            station: "San Francisco R. LDOC",
            lang: "E",
            target: "Oc",
            site: "USA-dx",
          },
        ],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 }, "USA-dx": { lat: 38.3794, lon: -121.7639 } },
      };
      // Freital (listed 30 dB) is about 6,600 km from Barnegat, past the utility reach; Montreal (listed 10 dB) about 650 km.
      const freital = { ...listed, snr: 30, lat: 51.0, lon: 13.65 };
      const montreal = { ...backup, snr: 10, lat: 45.5, lon: -73.6 };
      receiverList.data = { receivers: [freital, montreal] };
      render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "new york" } });
      fireEvent.click(screen.getByRole("button", { name: /^6,640 kHz/ }));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: montreal.host, freqKhz: 6_640 }));
      resetServerClock();
    });

    // Value: protects=#61 v18 a station page's Pick best on a frequency two placed stations share ranks by that page's station (the link's st, resolved to EiBi's name on the air there), so the nearer receiver with a lower listed SNR goes first, the run is still source "station", and its report names the station it ranked by (pickStation); fails_when=the report's context leaves out that station, the link's st is dropped, the slug isn't matched to the on-air row's station name, or pickBestAt isn't given it (SNR order picks Freital); why_new=station-page links named no station, so a shared frequency ranked for whichever broadcaster the dial settled on (v17 ship gap, owner chose the fix 2026-12-05); seam=useRadio, useSchedule, the list hook and useSubmitReport mocked, system time set; no_claim=whether the path tests predict reception (#61 replay)
    it("ranks a station page's Pick best by that page's station on a shared frequency", () => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now()); // A measured clock.
      const both = (station: string, site: string, target: string) =>
        ({ khz: 6_640, start: 0, end: 1440, days: "", station, lang: "E", target, site });
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [both("New York Radio", "USA-bg", "NAO"), both("San Francisco R. LDOC", "USA-dx", "Oc")],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 }, "USA-dx": { lat: 38.3794, lon: -121.7639 } },
      };
      const freital = { ...listed, snr: 30, lat: 51.0, lon: 13.65 };
      const montreal = { ...backup, snr: 10, lat: 45.5, lon: -73.6 };
      receiverList.data = { receivers: [freital, montreal] };
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: montreal.host, freqKhz: 6_640 }));
      radio.status = { state: "listening", host: montreal.host, port: montreal.port, freqKhz: 6_640, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick).toMatchObject({ pickSource: "station", rankPos: 0, freqKhz: 6_640, station: "eibi:New York Radio@USA-bg" });
      resetServerClock();
    });

    // Value: protects=#61 v18 a station page's Pick best ranks its station by the link's own mode (its row's: AM for a broadcaster, so the broadcaster's reach), even when the listener switched the dial to USB before the click, which would rank it with a utility's shorter reach; the tune stays in the listener's mode; fails_when=the click holds the station in the dial's mode (a USB switch reorders receivers by the 4,000 km utility reach) or tunes back to the link's mode; why_new=Codex review of run 20 (the click reused the live mode), owner chose to keep the row's mode for ranking (2026-12-06); seam=useRadio, useSchedule and the list hook mocked, the clock settled with noteResponse; no_claim=which receiver a real broadcaster is heard on
    it("ranks a station page's Pick best by the link's mode, not one the listener switched to", () => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
      const both = (station: string, site: string, target: string) =>
        ({ khz: 6_640, start: 0, end: 1440, days: "", station, lang: "E", target, site });
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [both("New York Radio", "USA-bg", "NAO"), both("San Francisco R. LDOC", "USA-dx", "Oc")],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 }, "USA-dx": { lat: 38.3794, lon: -121.7639 } },
      };
      const freital = { ...listed, snr: 30, lat: 51.0, lon: 13.65 };
      const montreal = { ...backup, snr: 10, lat: 45.5, lon: -73.6 };
      receiverList.data = { receivers: [freital, montreal] };
      const click = (switchTo?: "USB") => {
        cleanup();
        radio.tune.mockClear();
        window.history.replaceState(null, "", "/?f=6640&m=am&pick=1&st=new-york-radio");
        render(<ListenPage />);
        if (switchTo) act(() => fireEvent.click(screen.getByRole("radio", { name: switchTo })));
        act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })));
        return (radio.tune.mock.lastCall as unknown as [{ host: string; mode: string }])[0];
      };
      // In AM, the broadcaster's reach: Freital (6,500 km, stronger) goes first.
      expect(click()).toMatchObject({ host: freital.host, mode: "am" });
      // Switched to USB first: still ranked as the broadcaster (not Montreal by the 4,000 km
      // utility reach), and tuned in the listener's USB.
      expect(click("USB")).toMatchObject({ host: freital.host, mode: "usb" });
      resetServerClock();
    });

    // Value: protects=#61 v18 a station page's link naming its station shows "Pick best for N kHz" at once but disabled (aria-disabled, a click does nothing, the status line and title saying "Preparing the best receiver for this station…" until it works) until the schedule (or its failure), Priyom's copy and the measured server clock are all here (with no Priyom copy, the full 5 s: owner, run 20), so no click can pick who is on the air before the page knows; a failed schedule needs only the clock, and a hung schedule or clock releases it after 5 s at most, for a click that then ranks (a clock never measured isn't waited for again); fails_when=the first wait is explained only by a hover title, or its line stays once the button works, or the button works on a cold load, before Priyom's copy is in, or at once when Priyom has none (a station sharing a numbers station's frequency looks alone there) or before the clock is measured (an early click names the wrong station, or none, and is recorded as v18), it's hidden while waiting, or a failed or hung schedule keeps it disabled (Codex round 2); why_new=/gstack-ship review (Codex P1) found the cold-load race, owner chose to wait (2026-12-05), to show the button disabled meanwhile (Codex design check) to wait for the clock too (Codex round 2 of run 11) and for Priyom's copy (Codex, run 15), all 2026-12-05; seam=useRadio, useSchedule, usePriyomCopy and the list hook mocked, the clock settled with noteResponse; no_claim=real load timing, a clock jump after sleep, or how a disabled link-button looks
    it("keeps a station page's Pick best that names its station disabled until the schedule and clock are read", async () => {
      receiverList.data = { receivers: [listed] };
      resetServerClock(); // A cold load: neither the clock nor the block's schedule is here yet.
      schedule.data = undefined;
      const button = () => screen.getByRole("button", { name: "Pick best for 6,640 kHz" });
      const waits = () => button().getAttribute("aria-disabled") === "true";
      const settle = async () => {
        noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
        await act(async () => {});
      };
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
      const view = render(<ListenPage />);
      expect(waits()).toBe(true);
      expect(button().title).toBe("Preparing the best receiver for this station\u2026");
      // Said on screen too, for screens with no hover.
      expect(document.querySelector(".status")?.textContent).toContain("Preparing the best receiver for this station\u2026");
      const tunes = radio.tune.mock.calls.length;
      act(() => fireEvent.click(button()));
      expect(radio.tune.mock.calls.length).toBe(tunes);
      expect(waits()).toBe(true);
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [{ khz: 6_640, start: 0, end: 1440, days: "", station: "New York Radio", lang: "E", target: "NAO", site: "USA-bg" }],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 } },
      };
      view.rerender(<ListenPage />);
      expect(waits()).toBe(true); // The schedule alone isn't enough: the clock says who's on.
      // Still said while only the clock is left.
      expect(button().title).toBe("Preparing the best receiver for this station\u2026");
      expect(document.querySelector(".status")?.textContent).toContain("Preparing the best receiver for this station\u2026");
      await settle();
      expect(waits()).toBe(false);
      expect(button().title).toBe("");
      expect(document.querySelector(".status")?.textContent).not.toContain("Preparing the best receiver");
      // A clock already measured and the schedule here: it works at once.
      view.unmount();
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
      const warm = render(<ListenPage />);
      expect(waits()).toBe(false);
      // Priyom's copy still on its way: numbers stations aren't on the schedule yet, so it waits
      // for that too (said the same way); here (or failed, the default here) it works.
      warm.unmount();
      priyomCopyState.loading = true;
      try {
        window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
        const pending = render(<ListenPage />);
        expect(waits()).toBe(true);
        expect(document.querySelector(".status")?.textContent).toContain("Preparing the best receiver for this station…");
        priyomCopyState.loading = false;
        pending.rerender(<ListenPage />);
        expect(waits()).toBe(false);
      } finally {
        priyomCopyState.loading = false;
      }
      // No Priyom copy (Priyom down, said at once): it waits the full 5 s all the same, then
      // works (owner, 2026-12-06 run 20).
      cleanup();
      priyomSchedule.current = null;
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
      render(<ListenPage />);
      expect(waits()).toBe(true);
      expect(document.querySelector(".status")?.textContent).toContain("Preparing the best receiver for this station…");
      act(() => vi.advanceTimersByTime(4_900));
      expect(waits()).toBe(true);
      act(() => vi.advanceTimersByTime(200));
      expect(waits()).toBe(false);
      priyomSchedule.current = [];
      // A schedule request (and clock) that hangs: the button works after 5 s, never later.
      cleanup();
      resetServerClock();
      schedule.data = undefined;
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
      const hung = render(<ListenPage />);
      act(() => vi.advanceTimersByTime(4_900));
      expect(waits()).toBe(true);
      act(() => vi.advanceTimersByTime(200));
      await act(async () => {}); // The clock's wait gives up too.
      expect(waits()).toBe(false);
      // A clock never measured isn't waited for again: the click ranks, as v17 did.
      const before = radio.tune.mock.calls.length;
      act(() => fireEvent.click(button()));
      expect(radio.tune.mock.calls.length).toBeGreaterThan(before);
      // A schedule that failed to load: the measured clock is all it waits for, ranking as v17 did.
      hung.unmount();
      resetServerClock();
      schedule.isError = true;
      try {
        window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
        render(<ListenPage />);
        expect(waits()).toBe(true);
        await settle();
        expect(waits()).toBe(false);
      } finally {
        schedule.isError = false;
      }
    });

    // Value: protects=#61 v18 a station page's Pick best clicked after the clock fell back to the computer's (a sleep or a change by hand since it was measured) starts nothing and waits again, disabled, saying why ('Checking the time\u2026' and a status line to click again), until the clock is measured, then works; fails_when=the click ranks from the computer's clock after a wake (a wrong-station pick recorded as v18), the swallowed click says nothing, or the button stays disabled once re-measured; why_new=Codex final review of run 11 (the clock wait latched), owner chose to recheck at the click and to say why 2026-12-05; seam=useRadio, useSchedule and the list hook mocked, setSystemTime moving the wall clock past performance.now as a sleep does, the clock settled with noteResponse; no_claim=how a real browser pauses its clocks in sleep
    it("waits again when a station page's Pick best is clicked after the clock fell back to the computer's", async () => {
      receiverList.data = { receivers: [listed] };
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [{ khz: 6_640, start: 0, end: 1440, days: "", station: "New York Radio", lang: "E", target: "NAO", site: "USA-bg" }],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 } },
      };
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
      render(<ListenPage />);
      const button = () => screen.getByRole("button", { name: "Pick best for 6,640 kHz" });
      expect(button().getAttribute("aria-disabled")).toBeNull();
      vi.setSystemTime(Date.now() + 600_000); // A sleep: the wall clock moved on, the page's didn't.
      const tunes = radio.tune.mock.calls.length;
      act(() => fireEvent.click(button()));
      expect(radio.tune.mock.calls.length).toBe(tunes);
      expect(button().getAttribute("aria-disabled")).toBe("true");
      // It says why the click did nothing.
      expect(button().title).toBe("Checking the time\u2026");
      expect(document.querySelector(".status")?.textContent).toContain("Checking the time after a pause. Click again in a moment.");
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
      await act(async () => {});
      expect(button().getAttribute("aria-disabled")).toBeNull();
      expect(document.querySelector(".status")?.textContent).not.toContain("Checking the time");
      act(() => fireEvent.click(button()));
      expect(radio.tune.mock.calls.length).toBeGreaterThan(tunes);
    });

    // Value: protects=#61 v18 a station page's Pick best waits again (\u201cChecking the time\u2026\u201d) after a sleep also when its first 5 s wait ran out unmeasured and the clock was measured only later, while a round that runs out unmeasured with nothing measured since ranks at the next click rather than waiting again each time; fails_when=the click ranks from the computer's clock after a wake because the wait had run out before a later measurement (Codex run 17), or a re-wait that ran out loops at every click; why_new=Codex structured review of run 17 (linkClockReady only read when the wait ended), owner chose the fix 2026-12-05; seam=useRadio, useSchedule and the list hook mocked, setSystemTime moving the wall clock past performance.now as a sleep does, the clock measured with noteResponse; no_claim=how a real browser pauses its clocks in sleep
    it("waits again after a sleep when the clock was measured only after the wait ran out", async () => {
      receiverList.data = { receivers: [listed] };
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [{ khz: 6_640, start: 0, end: 1440, days: "", station: "New York Radio", lang: "E", target: "NAO", site: "USA-bg" }],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 } },
      };
      const button = () => screen.getByRole("button", { name: "Pick best for 6,640 kHz" });
      resetServerClock();
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
      render(<ListenPage />);
      act(() => vi.advanceTimersByTime(5_100));
      await act(async () => {});
      expect(button().getAttribute("aria-disabled")).toBeNull();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
      vi.setSystemTime(Date.now() + 600_000); // A sleep after the clock was measured.
      const tunes = radio.tune.mock.calls.length;
      act(() => fireEvent.click(button()));
      expect(radio.tune.mock.calls.length).toBe(tunes);
      expect(button().title).toBe("Checking the time\u2026");
      // This round runs out unmeasured: the next click ranks (by listed SNR), not another wait.
      act(() => vi.advanceTimersByTime(5_100));
      await act(async () => {});
      act(() => fireEvent.click(button()));
      expect(radio.tune.mock.calls.length).toBeGreaterThan(tunes);
      resetServerClock();
    });

    // Value: protects=#61 v18 a station page's Pick best holds the on-air row whose slug is the link's st, not merely the first row on that frequency, and its report names that station; fails_when=the click's lookup takes the first on-air row, or matches names loosely, so San Francisco's page ranks and reports for New York Radio; why_new=the shared-frequency test names the first row listed, so a first-row lookup passes it; seam=useRadio, useSchedule, the list hook and useSubmitReport mocked, system time set; no_claim=which receiver the path tests prefer (#61 replay)
    it("holds the station the link names, not the first one on the air there", () => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now()); // A measured clock.
      const both = (station: string, site: string, target: string) =>
        ({ khz: 6_640, start: 0, end: 1440, days: "", station, lang: "E", target, site });
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [both("New York Radio", "USA-bg", "NAO"), both("San Francisco R. LDOC", "USA-dx", "Oc")],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 }, "USA-dx": { lat: 38.3794, lon: -121.7639 } },
      };
      const receivers = [
        { ...listed, snr: 30, lat: 51.0, lon: 13.65 },
        { ...backup, snr: 10, lat: 45.5, lon: -73.6 },
      ];
      receiverList.data = { receivers };
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=san-francisco-r-ldoc");
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })));
      // Whichever receiver ranks first for San Francisco: this test is about the station, not the path.
      const [last] = radio.tune.mock.lastCall as unknown as [{ host: string }];
      const tuned = receivers.find((r) => r.host === last.host)!;
      radio.status = { state: "listening", host: tuned.host, port: tuned.port, freqKhz: 6_640, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick).toMatchObject({ pickSource: "station", freqKhz: 6_640, station: "eibi:San Francisco R. LDOC@USA-dx" });
      resetServerClock();
    });

    // Value: protects=#61 v18 a station page's Pick best run keeps its context when the held spelling's slot ends and another EiBi spelling of the same station (one station page) carries on at that site while another station shares the frequency, so the answer is still saved with the run ranked for that station; fails_when=the page's transmitterFor matches the held station by exact spelling, so at the handover the dial names no station, the run counts as moved to another and its context is dropped; why_new=heldStationRow's page call sites had no coverage: reverting both to exact spelling passed all page tests (ship coverage audit, 2026-12-05); seam=useRadio, useSchedule, the list hook and useSubmitReport mocked, system time set; no_claim=how often EiBi changes a station's spelling between slots
    it("keeps a station page's run when its station's slot hands over to another spelling of it", () => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 59, 0));
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now()); // A measured clock.
      const row = (station: string, site: string, target: string, start: number, end: number) =>
        ({ khz: 6_640, start, end, days: "", station, lang: "E", target, site });
      schedule.data = {
        season: "b26",
        bundled: false,
        // One station page (new-york-radio) for both spellings: the first until 20:00 UTC, the second after.
        broadcasts: [
          row("New York Radio", "USA-bg", "NAO", 0, 1200),
          row("NEW YORK RADIO", "USA-bg", "NAO", 1200, 1440),
          row("San Francisco R. LDOC", "USA-dx", "Oc", 0, 1440),
        ],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 }, "USA-dx": { lat: 38.3794, lon: -121.7639 } },
      };
      const freital = { ...listed, snr: 30, lat: 51.0, lon: 13.65 };
      const montreal = { ...backup, snr: 10, lat: 45.5, lon: -73.6 };
      receiverList.data = { receivers: [freital, montreal] };
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: montreal.host, freqKhz: 6_640 }));
      radio.status = { state: "listening", host: montreal.host, port: montreal.port, freqKhz: 6_640, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(90_000)); // Past 20:00: "NEW YORK RADIO" is on, "New York Radio" is off.
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick).toMatchObject({ pickSource: "station", freqKhz: 6_640, station: "eibi:New York Radio@USA-bg" });
      resetServerClock();
    });

    // Value: protects=#61 v18 a station page's Pick best still runs, by frequency alone as in v17, when its station can't be named: the link's st isn't on the air there (only its DRM listing is, which no KiwiSDR decodes), or the schedule never came and the 5 s wait ran out; past the wait with no Priyom copy, still loading or failed, a station off the air there ranks by listed SNR rather than from the one station left on the dial (numbers stations could be missing, or stand in only as EiBi's season rows); a slug not on the air there reports no station; fails_when=a click whose clock never settled (the wait ran out) names the page's station from the computer's clock, or a slug with no on-air row falls back to another station there, the click names the station's DRM listing, a Priyom-less click ranks from a station that may share the frequency with a numbers station, or the click does nothing without the schedule; why_new=Codex review of run 14 (a hung clock let the computer's clock name the station; owner: by listed SNR then, 2026-12-05); Codex run 16 (owner: by listed SNR without Priyom), Codex run 18 (owner: a failed copy too); a named on-air station still ranks from its site without Priyom's copy (fails if the fallback drops its !named guard, ship coverage audit run 17); the wait test checks only that the button shows, never what its click ranks or reports; seam=useRadio, useSchedule, usePriyomCopy, the list hook and useSubmitReport mocked, system time set; no_claim=real load timing
    it("ranks by frequency alone when the link's station can't be named", async () => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now()); // A measured clock.
      const both = (station: string, site: string, target: string) =>
        ({ khz: 6_640, start: 0, end: 1440, days: "", station, lang: "E", target, site });
      const freital = { ...listed, snr: 30, lat: 51.0, lon: 13.65 };
      const montreal = { ...backup, snr: 10, lat: 45.5, lon: -73.6 };
      receiverList.data = { receivers: [freital, montreal] };
      const heardPick = (view: ReturnType<typeof render>) => {
        act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })));
        expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: freital.host, freqKhz: 6_640 }));
        radio.status = { state: "listening", host: freital.host, port: freital.port, freqKhz: 6_640, mode: "usb" };
        radio.heardAudio = true;
        view.rerender(<ListenPage />);
        act(() => vi.advanceTimersByTime(60_000));
        fireEvent.click(screen.getByRole("button", { name: "Heard" }));
        const [, , , pick] = submitReport.mock.lastCall!;
        expect(pick).toMatchObject({ pickSource: "station", rankPos: 0, freqKhz: 6_640 });
        expect(pick).not.toHaveProperty("station");
      };
      // The page's station isn't on the air there; two others are, so the dial names none.
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [both("New York Radio", "USA-bg", "NAO"), both("San Francisco R. LDOC", "USA-dx", "Oc")],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 }, "USA-dx": { lat: 38.3794, lon: -121.7639 } },
      };
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=bbc");
      heardPick(render(<ListenPage />));
      // Only the station's DRM listing is on there: no KiwiSDR decodes it, so it isn't named either.
      cleanup();
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      radio.tune.mockClear();
      schedule.data = {
        ...schedule.data,
        broadcasts: [both("New York Radio DIGITAL", "USA-bg", "NAO"), both("San Francisco R. LDOC", "USA-dx", "Oc")],
      };
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
      render(<ListenPage />);
      // Ranked from the DRM row's New Jersey site, Montreal would come first; by listed SNR it's Freital.
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: freital.host, freqKhz: 6_640 }));
      // The schedule never comes: after the wait, the click still runs, by listed SNR.
      cleanup();
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      radio.tune.mockClear();
      schedule.data = undefined;
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
      render(<ListenPage />);
      act(() => vi.advanceTimersByTime(5_000));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: freital.host, freqKhz: 6_640 }));
      // The page's station is on the air, but the clock never settles: after the wait who's on
      // can't be known, so by listed SNR, naming no station (from its New Jersey site it'd be Montreal).
      cleanup();
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      radio.tune.mockClear();
      resetServerClock();
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [both("New York Radio", "USA-bg", "NAO")],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 } },
      };
      window.history.replaceState(null, "", "/?f=6640&m=usb&pick=1&st=new-york-radio");
      render(<ListenPage />);
      act(() => vi.advanceTimersByTime(5_000));
      await act(async () => {});
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: freital.host, freqKhz: 6_640 }));
      // The page's station isn't on the air and one other station is, alone: with Priyom's copy
      // in, it's ranked from its New Jersey site (Montreal); past the wait with no Priyom copy, a
      // numbers station sharing the frequency could be missing, so by listed SNR (Freital).
      const alone = (copy: "in" | "loading" | "failed", st = "bbc") => {
        cleanup();
        radio.status = { state: "idle" };
        radio.heardAudio = false;
        radio.tune.mockClear();
        resetServerClock();
        noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
        priyomCopyState.loading = copy === "loading";
        priyomSchedule.current = copy === "failed" ? null : [];
        window.history.replaceState(null, "", `/?f=6640&m=usb&pick=1&st=${st}`);
        render(<ListenPage />);
        act(() => vi.advanceTimersByTime(5_000));
        act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })));
      };
      try {
        alone("in");
        expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: montreal.host, freqKhz: 6_640 }));
        alone("loading");
        expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: freital.host, freqKhz: 6_640 }));
        // Priyom's copy failed: EiBi's season rows stand in, less sure, so by listed SNR too (owner, run 18).
        alone("failed");
        expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: freital.host, freqKhz: 6_640 }));
        // The page's own station on the air there is still held without Priyom's copy: the
        // SNR fallback is only for a station it can't name (ranked from New Jersey: Montreal).
        alone("loading", "new-york-radio");
        expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: montreal.host, freqKhz: 6_640 }));
        alone("failed", "new-york-radio");
        expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: montreal.host, freqKhz: 6_640 }));
      } finally {
        priyomCopyState.loading = false;
        priyomSchedule.current = null;
      }
      resetServerClock();
    });

    // Value: protects=a Find a station pick of another station replacing an earlier one on the same frequency detaches the earlier pick's Pick best run, so the next answer carries no context ranked for the earlier station (#61); fails_when=noteSearchPick only detaches when a signal pick ends, so New York Radio's run context rides on the answer after San Francisco is picked; why_new=/ship final review (native, specialist, 2026-12-03), owner chose the fix; seam=useRadio, useSchedule, the list hook and both submit hooks mocked, system time set; no_claim=the path tests' accuracy (#61)
    it("drops a Find a station Pick best run's context once another station there is picked", () => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [
          {
            khz: 6_640,
            start: 0,
            end: 1440,
            days: "",
            station: "New York Radio",
            lang: "E",
            target: "NAO",
            site: "USA-bg",
          },
          {
            khz: 6_640,
            start: 0,
            end: 1440,
            days: "",
            station: "San Francisco R. LDOC",
            lang: "E",
            target: "Oc",
            site: "USA-dx",
          },
        ],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 }, "USA-dx": { lat: 38.3794, lon: -121.7639 } },
      };
      const freital = { ...listed, snr: 30, lat: 51.0, lon: 13.65 };
      const montreal = { ...backup, snr: 10, lat: 45.5, lon: -73.6 };
      receiverList.data = { receivers: [freital, montreal] };
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      const view = render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "new york" } });
      fireEvent.click(screen.getByRole("button", { name: /^6,640 kHz/ }));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })));
      const { mode } = (radio.tune.mock.lastCall as unknown as [{ mode: "usb" }])[0];
      radio.status = { state: "listening", host: montreal.host, port: montreal.port, freqKhz: 6_640, mode };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(20_000));
      // San Francisco picked by name on the same frequency.
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "san francisco" } });
      fireEvent.click(screen.getByRole("button", { name: /^6,640 kHz/ }));
      act(() => vi.advanceTimersByTime(62_000));
      expect(line().textContent).toMatch(/San Francisco R\. LDOC/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      // The run was ranked for New York Radio alone, so the answer goes without its context (#61).
      expect(submitReport.mock.lastCall![3]).toBeUndefined();
      resetServerClock();
    });

    // New York Radio and San Francisco R. LDOC on 6,640 kHz from `sfStart` (minutes UTC), and `extra` rows.
    const sharedSixSixForty = (sfStart: number, extra: Broadcast[] = []) => {
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [
          { khz: 6_640, start: 0, end: 1440, days: "", station: "New York Radio", lang: "E", target: "NAO", site: "USA-bg" },
          {
            khz: 6_640,
            start: sfStart,
            end: 1440,
            days: "",
            station: "San Francisco R. LDOC",
            lang: "E",
            target: "Oc",
            site: "USA-dx",
          },
          ...extra,
        ],
        sites: { "USA-bg": { lat: 39.75, lon: -74.3917 }, "USA-dx": { lat: 38.3794, lon: -121.7639 } },
      };
      const freital = { ...listed, snr: 30, lat: 51.0, lon: 13.65 };
      const montreal = { ...backup, snr: 10, lat: 45.5, lon: -73.6 };
      receiverList.data = { receivers: [freital, montreal] };
      return montreal;
    };

    // Value: protects=a Find a station Pick best run ranked for New York Radio is detached after a click on a row there that isn't on yet (which clears the pick without a detach) and San Francisco is then picked by name, so the answer carries no context ranked for New York Radio (#61); fails_when=the run doesn't remember its station and only per-click checks detach it (the not-on-yet click leaves no earlier pick to compare); why_new=TODOS P1 "Pick best: remember which station a run was ranked for", sequence 1 from the 0.72.0.0 final review; seam=useRadio, useSchedule, the list hook and both submit hooks mocked, system time set; no_claim=the path tests' accuracy (#61)
    it("drops a Find a station run's context after a not-yet-on row, then another station picked there", () => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      const montreal = sharedSixSixForty(0, [
        { khz: 6_640, start: 1260, end: 1320, days: "", station: "Later Radio", lang: "E", target: "NAO", site: "USA-bg" },
      ]);
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      const view = render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "new york" } });
      fireEvent.click(screen.getByRole("button", { name: /^6,640 kHz/ }));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 6,640 kHz" })));
      const { mode } = (radio.tune.mock.lastCall as unknown as [{ mode: "usb" }])[0];
      radio.status = { state: "listening", host: montreal.host, port: montreal.port, freqKhz: 6_640, mode };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(20_000));
      // A row there that isn't on the air until 21:00: the pick clears.
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "later radio" } });
      fireEvent.click(screen.getByRole("button", { name: /^6,640 kHz/ }));
      // Then San Francisco picked by name on the same frequency.
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "san francisco" } });
      fireEvent.click(screen.getByRole("button", { name: /^6,640 kHz/ }));
      act(() => vi.advanceTimersByTime(62_000));
      expect(line().textContent).toMatch(/San Francisco R\. LDOC/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![3]).toBeUndefined();
      resetServerClock();
    });

    // Value: protects=a plain Pick best ranked for New York Radio, the one station on 6,640 kHz, is detached once San Francisco's slot starts there, so a later answer (San Francisco picked by name) carries no context ranked for New York Radio (#61); fails_when=the run doesn't remember its station, so with no earlier Find a station pick nothing detaches it; why_new=TODOS P1 "Pick best: remember which station a run was ranked for", sequence 2 from the 0.72.0.0 final review; owner chose detaching on a slot change (2026-12-04); seam=useRadio, useSchedule, the list hook and both submit hooks mocked, system time set; no_claim=the path tests' accuracy (#61)
    it("drops a plain Pick best run's context once another station comes on the air there", () => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30, 30));
      resetServerClock();
      // San Francisco comes on at 19:31, half a minute after the run.
      const montreal = sharedSixSixForty(19 * 60 + 31);
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 6_640, mode: "usb" }));
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      radio.status = { state: "listening", host: montreal.host, port: montreal.port, freqKhz: 6_640, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(40_000));
      // San Francisco's slot has started; then it's picked by name.
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "san francisco" } });
      fireEvent.click(screen.getByRole("button", { name: /^6,640 kHz/ }));
      act(() => vi.advanceTimersByTime(62_000));
      expect(line().textContent).toMatch(/San Francisco R\. LDOC/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![3]).toBeUndefined();
      resetServerClock();
    });

    // Value: protects=a blank Listen run ranked by listed SNR before the schedule loaded is detached once the schedule arrives naming New York Radio on the dial, so its answer carries no context (owner 2026-12-04: a late schedule detaches, #61); fails_when=the page's station-change effect skips a change from "nothing named" or misses a schedule update; why_new=the page tests cover a slot start and Find a station picks, not the schedule arriving; seam=useRadio, useSchedule, the list hook and both submit hooks mocked, system time set; no_claim=the path tests' accuracy (#61)
    it("drops a listed-SNR run's context once the schedule arrives naming a station there", () => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      // New York Radio alone on 6,640 kHz now (San Francisco only from 23:59).
      sharedSixSixForty(1439);
      const loaded = schedule.data;
      schedule.data = undefined;
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 6_640, mode: "usb" }));
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      const { host, port } = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      radio.status = { state: "listening", host, port, freqKhz: 6_640, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      // The schedule arrives after the run ranked by listed SNR: it names New York Radio on the dial.
      schedule.data = loaded;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(62_000));
      expect(line().textContent).toMatch(/New York Radio/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![3]).toBeUndefined();
      resetServerClock();
    });

    // Value: protects=a Pick best run ranked for New York Radio keeps its claim through a hand dial move away and back while it still finds audio, so the receiver it moves on to is credited to it (owner 2026-12-04: a dial move keeps the context, #61); fails_when=the station-change effect ignores the frequency, so the move onto a dial naming nothing detaches the run; why_new=stationChangeCounts' unit row can't show the run survives the page's effect; seam=useRadio, useSchedule, the list hook and both submit hooks mocked, system time set; no_claim=the path tests' accuracy (#61)
    it("keeps a run's context through a dial move away and back while it finds audio", () => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      // New York Radio alone on 6,640 kHz now (San Francisco only from 23:59).
      sharedSixSixForty(1439);
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 6_640, mode: "usb" }));
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      const first = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      radio.status = { state: "connecting", host: first.host, port: first.port };
      view.rerender(<ListenPage />);
      // Off New York Radio's frequency by hand and back, while the first receiver still connects.
      const dial = screen.getByRole("slider", { name: "Tuning dial" });
      act(() => fireEvent.keyDown(dial, { key: "ArrowUp" }));
      act(() => fireEvent.keyDown(dial, { key: "ArrowDown" }));
      // The first receiver is full: the run moves on by itself.
      radio.status = { state: "error", code: "busy", message: "full", host: first.host, port: first.port };
      view.rerender(<ListenPage />);
      const next = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      expect(next.host).not.toBe(first.host);
      radio.status = { state: "listening", host: next.host, port: next.port, freqKhz: 6_640, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(62_000));
      expect(line().textContent).toMatch(/New York Radio/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![3]).toMatchObject({ pickSource: "listen", rankPos: 1, freqKhz: 6_640 });
      resetServerClock();
    });

    // Map Tune (nothing playing) on New York Radio's row drawn at its Bargersville site, then playing.
    const mapTuneNewYork = (row: { station: string; listed: string }, site = "USA-bg") => {
      const eibiSite = `eibi:${site}`;
      const r = { ...mapRow, key: `${eibiSite}|6640|${row.station}|E`, khz: 6_640, ...row };
      mapTuneRow.current = r;
      mapTuneSite.current = {
        key: eibiSite,
        source: "eibi",
        ...(site === "USA-bg" ? { lat: 39.75, lon: -74.3917, name: "Bargersville" } : { lat: 38.3794, lon: -121.7639, name: "Dixon" }),
        confidence: "known",
        label: site,
        rows: [r],
      };
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "map tune" })));
      const { host, port, mode } = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number; mode: "am" }])[0];
      radio.status = { state: "listening", host, port, freqKhz: 6_640, mode };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(20_000));
    };

    // Value: protects=a map Tune's run from New York Radio's site (nothing playing) is detached once San Francisco is picked by name on the same frequency, so the answer carries no context ranked for New York Radio (#61); fails_when=neither followStation (the map run's station) nor noteSearchPick's earlier-pick check detaches it; why_new=pre-landing review pass 1 finding 1 (owner 2026-12-04: restore the check), kept once map runs were tracked by station; seam=useRadio, useSchedule, MapPanel, the list hook and both submit hooks mocked, system time set; no_claim=which of the two checks fires first, the path tests' accuracy (#61)
    it("drops a map Tune run's context once another station is picked by name there", () => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      sharedSixSixForty(0);
      mapTuneNewYork({ station: "New York Radio", listed: "New York Radio" });
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "san francisco" } });
      fireEvent.click(screen.getByRole("button", { name: /^6,640 kHz/ }));
      act(() => vi.advanceTimersByTime(62_000));
      expect(line().textContent).toMatch(/San Francisco R\. LDOC/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![3]).toBeUndefined();
      resetServerClock();
    });

    // Value: protects=a map Tune's run from New York Radio's site follows the station on the dial (owner 2026-12-04: track map runs by station), so a click on a row there that isn't on yet (which clears the held pick and leaves no earlier pick to compare) followed by San Francisco picked by name detaches it, and the answer carries no context ranked for New York Radio (#61); fails_when=the map run has no station, so only noteSearchPick's earlier-pick check covers it; why_new=final review (Codex: map-at-site run, not-yet-on row, then another station); seam=useRadio, useSchedule, MapPanel, the list hook and both submit hooks mocked, system time set; no_claim=the path tests' accuracy (#61)
    it("drops a map Tune run's context after a not-yet-on row, then another station picked there", () => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      sharedSixSixForty(0, [
        { khz: 6_640, start: 1260, end: 1320, days: "", station: "Later Radio", lang: "E", target: "NAO", site: "USA-bg" },
      ]);
      mapTuneNewYork({ station: "New York Radio", listed: "New York Radio" });
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "later radio" } });
      fireEvent.click(screen.getByRole("button", { name: /^6,640 kHz/ }));
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "san francisco" } });
      fireEvent.click(screen.getByRole("button", { name: /^6,640 kHz/ }));
      act(() => vi.advanceTimersByTime(62_000));
      expect(line().textContent).toMatch(/San Francisco R\. LDOC/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![3]).toBeUndefined();
      resetServerClock();
    });

    // Value: protects=a map Tune's run on a row that isn't on the air now is ranked from that row's site while the dial can't name it, so its answer goes without context (owner 2026-12-04, #61), while a map Tune on a row that is on the air keeps it; fails_when=the off-air row's run takes the dial's station (another broadcaster's) and its context rides on that answer, or an on-air map run loses its context; why_new=final review fix (map runs tracked by station); seam=useRadio, useSchedule, MapPanel, the list hook and both submit hooks mocked, system time set; no_claim=the path tests' accuracy (#61)
    it.each([
      ["Later Radio", false],
      ["New York Radio", true],
    ])("files a map Tune run's context on %s only when its row is on the air", (station, kept) => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      // New York Radio alone on the air (San Francisco from 23:59); Later Radio from 21:00.
      sharedSixSixForty(1439, [
        { khz: 6_640, start: 1260, end: 1320, days: "", station: "Later Radio", lang: "E", target: "NAO", site: "USA-bg" },
      ]);
      mapTuneNewYork({ station, listed: station });
      act(() => vi.advanceTimersByTime(62_000));
      // The off-air row's run wasn't ranked for New York Radio, so the offer may argue first.
      const notNow = screen.queryByRole("button", { name: "Not now" });
      if (notNow) {
        fireEvent.click(notNow);
        act(() => vi.advanceTimersByTime(62_000));
      }
      expect(line().textContent).toMatch(/New York Radio/);
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      if (kept) expect(submitReport.mock.lastCall![3]).toMatchObject({ pickSource: "map" });
      else expect(submitReport.mock.lastCall![3]).toBeUndefined();
      resetServerClock();
    });

    // Value: protects=a map Tune run keeps its context only when the dial names the clicked row's own station and site: New York Radio's off-air Dixon row (its Bargersville row on the air) or New York Radio on the air from both sites in two languages (the dial names none), or its Dixon row while both sites are on the air in one language (the dial names Bargersville, listed first), goes without context (owner 2026-12-04, #61); fails_when=the run keeps context whenever the station is held by name, so it is filed under another site's station or under none; why_new=pre-landing review pass 1 (Codex structured P1 and adversarial); seam=useRadio, useSchedule, MapPanel, the list hook and both submit hooks mocked, system time set; no_claim=the path tests' accuracy (#61)
    it.each([
      ["its station is on the air only from another site", "USA-dx", 1260, "E"],
      // Two sites in one language merge into the first listed (scheduledBetween); in two, the dial names none.
      ["its station is on the air from two sites in two languages", "USA-bg", 0, "F"],
      // In one language the dial names the first-listed site, so the other site's row goes without (owner 2026-12-04).
      ["it is drawn at the site the dial doesn't name, both on the air in one language", "USA-dx", 0, "E"],
    ])("files no map Tune context when %s", (_case, clicked, dixonStart, dixonLang) => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30));
      resetServerClock();
      sharedSixSixForty(1439, [
        { khz: 6_640, start: dixonStart, end: 1440, days: "", station: "New York Radio", lang: dixonLang, target: "NAO", site: "USA-dx" },
      ]);
      mapTuneNewYork({ station: "New York Radio", listed: "New York Radio" }, clicked);
      act(() => vi.advanceTimersByTime(62_000));
      const notNow = screen.queryByRole("button", { name: "Not now" });
      if (notNow) {
        fireEvent.click(notNow);
        act(() => vi.advanceTimersByTime(62_000));
      }
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      expect(submitReport.mock.lastCall![3]).toBeUndefined();
      resetServerClock();
    });

    // Value: protects=a blank Listen run on 10,000 kHz (WWV, WWVH and EiBi rows share it, so no station is named) is detached when, while listening, a map Tune on WWV's catalog row names WWV in the same render that sets WWV as the signal pick, so the answer carries no listed-SNR context (#61); fails_when=stationChangeCounts lets any signal-pick change, not only a clear, hide the station change; why_new=pre-landing review pass 1 finding 2 (owner 2026-12-04: fix it); seam=useRadio, useSchedule, MapPanel, the list hook and both submit hooks mocked, fake timers; no_claim=which question the page asks (its own tests)
    it("drops a run's context when a map Tune names a catalog station there while listening", () => {
      timeSignals10();
      receiverList.data = { receivers: [listed, backup] };
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 10_000, mode: "am" }));
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      const first = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      radio.status = { state: "listening", host: first.host, port: first.port, freqKhz: 10_000, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(16_000));
      mapTuneRow.current = { ...mapRow, key: "wwv", slug: "wwv", khz: 10_000, mode: "am", station: "WWV", listed: "WWV" };
      mapTuneSite.current = null;
      act(() => fireEvent.click(screen.getByRole("button", { name: "map tune" })));
      act(() => vi.advanceTimersByTime(62_000));
      const heard = screen.getAllByRole("button").find((b) => /^Heard/.test(b.textContent ?? ""));
      fireEvent.click(heard!);
      const calls = [...submitReport.mock.calls, ...submitGroupReport.mock.calls];
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.at(-1)![3]).toBeUndefined();
    });

    // Value: protects=a map Tune on WWV's catalog row with nothing playing, WWV on the air on 10,000 kHz (shared with WWVH and EiBi rows), keeps its "map" context in the answer (#61); fails_when=tuneStation's on-air check treats an on-air catalog row as off the air (the held Find a station pick decides it here), so catalog map Tunes are detached; why_new=the map Tune context tests cover EiBi rows at a site only; seam=useRadio, useSchedule, MapPanel, the list hook and both submit hooks mocked, fake timers; no_claim=which question the page asks (its own tests)
    it("keeps a catalog map Tune run's context when its station is on the air", () => {
      timeSignals10();
      receiverList.data = { receivers: [listed, backup] };
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 10_000, mode: "am" }));
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      mapTuneRow.current = { ...mapRow, key: "wwv", slug: "wwv", khz: 10_000, mode: "am", station: "WWV", listed: "WWV" };
      mapTuneSite.current = null;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "map tune" })));
      const first = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      radio.status = { state: "listening", host: first.host, port: first.port, freqKhz: 10_000, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(62_000));
      const heard = screen.getAllByRole("button").find((b) => /^Heard/.test(b.textContent ?? ""));
      fireEvent.click(heard!);
      const calls = [...submitReport.mock.calls, ...submitGroupReport.mock.calls];
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.at(-1)![3]).toMatchObject({ pickSource: "map", freqKhz: 10_000 });
    });

    // Value: protects=a Pick best from the error link after WWV's Listen, ranked for WWV, keeps its context although starting it clears the WWV pick and leaves WWV and WWVH sharing the dial (owner 2026-12-04, #61); fails_when=the station-change effect stops comparing the signal pick, so the run's own clear detaches it; why_new=stationChangeCounts' unit row can't show the page passes the signal pick; seam=useRadio, the list hook and both submit hooks mocked, fake timers; no_claim=the dwell rules (use-reception-prompt.test)
    it("keeps a Pick best run's context after it clears the WWV Listen pick it was ranked for", () => {
      timeSignals10();
      receiverList.data = { receivers: [listed, backup] };
      window.history.replaceState(null, "", "/?f=10000&m=am&sig=wwv");
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      const first = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      radio.status = { state: "listening", host: first.host, port: first.port, freqKhz: 10_000, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(16_000)); // Past the 15 s watch (WATCH_MS).
      // The receiver drops out; its error offers Pick best, ranked for WWV, the pick still standing.
      radio.status = { state: "error", code: "down", message: "down", host: first.host, port: first.port };
      radio.heardAudio = false;
      view.rerender(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best receiver" })));
      const { host, port } = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      radio.status = { state: "listening", host, port, freqKhz: 10_000, mode: "am" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(62_000));
      // The run cleared the WWV pick, so the question asks which was heard; the run's context stays.
      expect(line().textContent).toMatch(/^Which did you hear on the receiver .* on 10,000 kHz: WWV or WWVH\?/);
      fireEvent.click(screen.getByRole("button", { name: "Heard WWV (a man's voice)" }));
      expect((submitGroupReport.mock.lastCall as unknown[])[3]).toMatchObject({ pickSource: "link" });
    });

    // Value: protects=a GhostNet Listen with no receiver list while a Pick best run is still finding audio on that frequency detaches the run, so the receiver it moves on to is not credited to it in the answer (#61); fails_when=listenAt's no-list branch only forgets the current choice (forgetPick), so the run's next tune records a fresh context; why_new=the no-list tests cover an earlier, finished choice only; seam=useRadio, useSchedule, the list hook and both submit hooks mocked, system time set; no_claim=the GhostNet no-start path with a list (its own test)
    it("drops a running Pick best's context once a GhostNet Listen there finds no list", () => {
      vi.setSystemTime(Date.UTC(2026, 10, 27, 1, 10, 3));
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [{ khz: 7_107, start: 0, end: 1440, days: "", station: "Test Station", lang: "E", target: "NAm" }],
      };
      const list = { receivers: [listed, backup] };
      receiverList.data = list;
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 7_107, mode: "usb" }));
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      const first = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      radio.status = { state: "connecting", host: first.host, port: first.port };
      view.rerender(<ListenPage />);
      // The list goes missing while the run waits on its first receiver; GhostNet Listen on the same frequency.
      receiverList.data = undefined;
      view.rerender(<ListenPage />);
      openSectionStrip("ghostnet");
      act(() =>
        fireEvent.click(screen.getByRole("button", { name: "Listen to North America net, JS8Call on 7.107 MHz USB" })),
      );
      receiverList.data = list;
      view.rerender(<ListenPage />);
      // The first receiver is full: the run moves on by itself.
      radio.status = { state: "error", code: "busy", message: "full", host: first.host, port: first.port };
      view.rerender(<ListenPage />);
      const next = (radio.tune.mock.lastCall as unknown as [{ host: string; port: number }])[0];
      expect(next.host).not.toBe(first.host);
      radio.status = { state: "listening", host: next.host, port: next.port, freqKhz: 7_107, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      const [, , , pick] = submitReport.mock.lastCall!;
      expect(pick ?? null).toBeNull();
      resetServerClock();
    });

    // Value: protects=a switch to the offered receiver while the dial names New York Radio is tracked by that station, so once San Francisco's slot starts there (and it is then picked by name, with no earlier Find a station pick to compare) the answer carries no "better" context, while with New York Radio still the one station named the context is kept (#61, pick version 17); fails_when=switchToBetter stops passing offerStation's slug to pickFrom, so the offer's run is untracked and followStation leaves its context on an answer about another station; why_new=the station-follow page tests cover Listen, Find a station, map Tune and link runs, not the offer's (ship coverage audit); seam=useRadio, useSchedule, the list hook and both submit hooks mocked, system time set; no_claim=the offer before the clock is measured (owner-accepted gap), the path tests' accuracy
    it.each([
      ["San Francisco's slot starts there", 19 * 60 + 31, "san francisco", false],
      ["New York Radio stays the one station there", 1439, "new york", true],
    ])("files a better-receiver switch's context only while the dial names its station: %s", (_case, sfStart, name, kept) => {
      vi.setSystemTime(Date.UTC(2026, 11, 3, 19, 30, 30));
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
      const montreal = sharedSixSixForty(sfStart);
      // K1VL (pinned, playing) stops short of 6,640 kHz, so Backup is offered.
      receiverList.data = { receivers: [{ ...listed, maxKhz: 6_000 }, montreal] };
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 6_640, mode: "usb" }));
      savePin({ host: listed.host, port: listed.port, fromList: true, label: "K1VL" });
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 6_640, mode: "usb" };
      const view = render(<ListenPage />);
      act(() => vi.advanceTimersByTime(1_500));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Switch to Backup" })));
      radio.status = { state: "listening", host: montreal.host, port: montreal.port, freqKhz: 6_640, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(40_000));
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: name } });
      fireEvent.click(screen.getByRole("button", { name: /^6,640 kHz/ }));
      act(() => vi.advanceTimersByTime(62_000));
      fireEvent.click(screen.getByRole("button", { name: "Heard" }));
      if (kept) expect(submitReport.mock.lastCall![3]).toMatchObject({ pickSource: "better", freqKhz: 6_640 });
      else expect(submitReport.mock.lastCall![3]).toBeUndefined();
      resetServerClock();
    });

    // Value: protects=a later pick of another kind (a Signal stations Listen) ends an earlier Find a station pick on the same frequency, so once a run or a hand switch clears the signal pick the offer doesn't fall back to judging the older station; fails_when=listenToSignal stops clearing searchPick, so a WWVH found by name comes back after a WWV Listen and a hand switch; why_new=/ship adversarial review (2026-12-03), owner chose the fix; seam=useRadio, useSchedule, the list hook and the receiver table mocked, system time set; no_claim=the path tests' accuracy (#61)
    it("drops a Find a station pick once a Signal stations Listen picks another station there", () => {
      // 06:00 UTC at the equinox: K1VL in Sydney is about 8,100 km from WWVH, past the reach.
      vi.setSystemTime(Date.UTC(2026, 2, 20, 6));
      resetServerClock();
      timeSignals10();
      const sydney = { ...listed, lat: -33.9, lon: 151.2 };
      const dallas = { ...backup, lat: 32.8, lon: -96.8 };
      const tokyo = { ...listed, id: "tokyo", name: "Tokyo", host: "tokyo.example", port: 8073, lat: 35.7, lon: 139.7 };
      receiverList.data = { receivers: [sydney, dallas, tokyo] };
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 10_000, mode: "am" }));
      savePin({ host: sydney.host, port: sydney.port, fromList: true, label: "K1VL" });
      radio.status = { state: "listening", host: sydney.host, port: sydney.port, freqKhz: 10_000, mode: "am" };
      const view = render(<ListenPage />);
      const offer = () => document.querySelector(".switch-prompt")!.textContent;
      // WWVH found by name: judged alone on the shared frequency.
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "wwvh" } });
      fireEvent.click(screen.getAllByRole("button", { name: /^10,000 kHz/ })[0]!);
      act(() => vi.advanceTimersByTime(1_500));
      expect(offer()).toContain("from WWVH's transmitter, too far to hear it well.");
      // Then WWV's Listen: its run lands on Backup in Dallas.
      openTab("Signal stations");
      act(() => fireEvent.click(screen.getByRole("button", { name: /^Listen to WWV on/ })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: dallas.host, freqKhz: 10_000 }));
      radio.status = { state: "listening", host: dallas.host, port: dallas.port, freqKhz: 10_000, mode: "am" };
      view.rerender(<ListenPage />);
      // Back to K1VL by hand, which ends the signal pick: WWVH mustn't be judged again.
      act(() => fireEvent.click(screen.getByRole("button", { name: "choose listed" })));
      radio.status = { state: "listening", host: sydney.host, port: sydney.port, freqKhz: 10_000, mode: "am" };
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(1_500));
      expect(offer()).toBe("");
      resetServerClock();
    });

    // Value: protects=a station picked in Find a station on a shared frequency wins over an earlier signal-station pick there, so the newest pick is judged; fails_when=transmitterAt checks signalPick before a held searchPick, so WWV picked by link keeps judging after WWVH is picked by name; why_new=/ship adversarial review pass 2 (2026-12-03), owner chose the fix; seam=useRadio, useSchedule and the list hook mocked, system time set; no_claim=the path tests' accuracy (#61)
    it("judges a station picked in Find a station over an earlier signal-station pick there", () => {
      // 06:00 UTC at the equinox: K1VL in Sydney is past the reach of both WWV and WWVH.
      vi.setSystemTime(Date.UTC(2026, 2, 20, 6));
      resetServerClock();
      timeSignals10();
      const sydney = { ...listed, lat: -33.9, lon: 151.2 };
      const dallas = { ...backup, lat: 32.8, lon: -96.8 };
      const tokyo = { ...listed, id: "tokyo", name: "Tokyo", host: "tokyo.example", port: 8073, lat: 35.7, lon: 139.7 };
      receiverList.data = { receivers: [sydney, dallas, tokyo] };
      window.history.replaceState(null, "", "/?f=10000&m=am&sig=wwv");
      savePin({ host: sydney.host, port: sydney.port, fromList: true, label: "K1VL" });
      radio.status = { state: "listening", host: sydney.host, port: sydney.port, freqKhz: 10_000, mode: "am" };
      render(<ListenPage />);
      const offer = () => document.querySelector(".switch-prompt")!.textContent;
      act(() => vi.advanceTimersByTime(1_500));
      expect(offer()).toContain("from WWV's transmitter");
      // WWVH picked by name afterwards: the newer pick is the one judged.
      openTab("Find a station");
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "wwvh" } });
      fireEvent.click(screen.getAllByRole("button", { name: /^10,000 kHz/ })[0]!);
      act(() => vi.advanceTimersByTime(1_500));
      expect(offer()).toContain("from WWVH's transmitter, too far to hear it well.");
      resetServerClock();
    });

    // Value: protects=a Find a station row that isn't on the air at the click holds no pick, so when its slot starts later the offer still judges the WWV picked by link; fails_when=noteSearchPick holds an off-air pick and transmitterAt starts judging it once its slot begins, with no new click; why_new=/ship final review (Codex, red team, native, 2026-12-03), owner chose the fix; seam=useRadio, useSchedule and the list hook mocked, system time set; no_claim=the path tests' accuracy (#61)
    it("keeps judging the signal pick when a later row picked in Find a station comes on the air", () => {
      // 06:00 UTC at the equinox: K1VL in Sydney is past WWV's reach.
      vi.setSystemTime(Date.UTC(2026, 2, 20, 6));
      resetServerClock();
      timeSignals10();
      schedule.data!.broadcasts.push({
        khz: 10_000,
        start: 370,
        end: 430,
        days: "",
        station: "Later Test Radio",
        lang: "E",
        target: "USA",
      });
      const sydney = { ...listed, lat: -33.9, lon: 151.2 };
      const dallas = { ...backup, lat: 32.8, lon: -96.8 };
      const tokyo = { ...listed, id: "tokyo", name: "Tokyo", host: "tokyo.example", port: 8073, lat: 35.7, lon: 139.7 };
      receiverList.data = { receivers: [sydney, dallas, tokyo] };
      window.history.replaceState(null, "", "/?f=10000&m=am&sig=wwv");
      savePin({ host: sydney.host, port: sydney.port, fromList: true, label: "K1VL" });
      radio.status = { state: "listening", host: sydney.host, port: sydney.port, freqKhz: 10_000, mode: "am" };
      render(<ListenPage />);
      const offer = () => document.querySelector(".switch-prompt")?.textContent ?? "";
      act(() => vi.advanceTimersByTime(1_500));
      expect(offer()).toContain("from WWV's transmitter");
      openTab("Find a station");
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "later test" } });
      fireEvent.click(screen.getAllByRole("button", { name: /^10,000 kHz/ })[0]!);
      // Into its slot at 06:10 UTC, with no new click.
      act(() => vi.advanceTimersByTime(12 * 60_000));
      expect(offer()).toContain("from WWV's transmitter");
      resetServerClock();
    });

    // Value: protects=a WWV picked by link on 10 MHz, which four other stations share, still drives a path offer from its transmitter; fails_when=transmitterAt drops the signal-pick branch, so a shared channel gives no station; why_new=ship review: the branch had no test; seam=useRadio, useSchedule and the list hook mocked, system time set; no_claim=the path tests' accuracy (#61)
    it("offers a receiver better placed for a picked WWV on a shared channel", () => {
      // 18:00 UTC at the equinox: the sun is over the central US, so WWV to Dallas is sunlit.
      vi.setSystemTime(Date.UTC(2026, 2, 20, 18));
      resetServerClock();
      timeSignals10();
      // K1VL moved to Sydney (about 13,000 km from Fort Collins); Backup in Dallas (about 1,100 km).
      receiverList.data = {
        receivers: [
          { ...listed, lat: -33.9, lon: 151.2 },
          { ...backup, lat: 32.8, lon: -96.8 },
        ],
      };
      window.history.replaceState(null, "", "/?f=10000&m=am&sig=wwv");
      savePin({ host: listed.host, port: listed.port, fromList: true, label: "K1VL" });
      radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 10_000, mode: "am" };
      render(<ListenPage />);
      act(() => vi.advanceTimersByTime(1_500));
      expect(document.querySelector(".switch-prompt")!.textContent).toContain(
        "from WWV's transmitter, too far to hear it well.",
      );
      expect(screen.getByRole("button", { name: "Switch to Backup" })).toBeTruthy();
      resetServerClock();
    });

    // Value: protects=the page asks only about a receiver on the public list it was served, since the server drops reports about any other; fails_when=the page passes onList as always true, or reads it from something other than the served list; why_new=PR #63 review; seam=receiver list hook mocked; no_claim=the server's own check (reports.test)
    it("asks nothing about a receiver typed in that isn't on the list", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_580, mode: "am" }));
      radio.status = { state: "listening", host: "typed.example", port: 8073, freqKhz: 9_580, mode: "am" };
      radio.heardAudio = true;
      render(<ListenPage />);
      act(() => vi.advanceTimersByTime(120_000));
      expect(line().textContent).toBe("");
    });

    it("asks nothing where nothing is scheduled, and the ✕ closes it without sending", () => {
      const view = listeningOn(6_070);
      act(() => vi.advanceTimersByTime(120_000));
      expect(line().textContent).toBe("");
      view.unmount();

      listeningOn(9_580);
      act(() => vi.advanceTimersByTime(60_000));
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(line().textContent).toBe("");
      expect(submitReport).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(document.querySelector("div.status"));
    });
  });

  describe("band scan", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    function playing(view: ReturnType<typeof render>, host = listed.host, port = listed.port) {
      radio.status = { state: "listening", host, port };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
    }

    // Value: protects=a listener whose last tab was On this receiver gets it before any audio, with its note saying when the scan will run (owner, #242: open it anyway, replacing #237's fold until the first audio); fails_when=the page holds the tab back until audio, or shows Find a station instead; why_new=tabs replace #237's first-audio fold (#242); seam=useRadio mocked; no_claim=real heights
    it("opens On this receiver before the visit's first audio when it was the last tab", () => {
      localStorage.setItem("skywave.tab", "signals");
      render(<ListenPage />);
      expect(screen.getByRole("tab", { name: "On this receiver" }).getAttribute("aria-selected")).toBe("true");
      expect(document.getElementById("listen-panel-signals")!.hidden).toBe(false);
      expect(screen.getByText(/about 10 seconds after a receiver starts playing/)).toBeTruthy();
    });

    // Value: protects=a receiver's scan starts on its own 10 s after it plays, once (eng review D4); fails_when=the trigger fires at once, never, or repeatedly; why_new=no scan; seam=useRadio mocked; no_claim=service behaviour
    it("scans a receiver 10 s after it starts playing, once", () => {
      radio.canScan = true;
      const view = render(<ListenPage />);
      playing(view);
      act(() => vi.advanceTimersByTime(9_999));
      expect(radio.startScan).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(1));
      expect(radio.startScan).toHaveBeenCalledTimes(1);
      radio.scan = { state: "scanning", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(60_000));
      expect(radio.startScan).toHaveBeenCalledTimes(1);
    });

    // Value: protects=a quick switch restarts the 10 s wait, so the new receiver gets its own full wait; fails_when=the timer isn't reset when the playing receiver changes and fires a few seconds into the next one; why_new=only a single receiver was tested; seam=useRadio mocked; no_claim=service behaviour
    it("restarts the wait when the receiver changes before it scans", () => {
      radio.canScan = true;
      const view = render(<ListenPage />);
      playing(view);
      act(() => vi.advanceTimersByTime(6_000));
      playing(view, "other.example", 8073);
      act(() => vi.advanceTimersByTime(9_999));
      expect(radio.startScan).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(1));
      expect(radio.startScan).toHaveBeenCalledTimes(1);
    });

    // Value: protects=no scan while Pick best might still drop the receiver (D14); fails_when=the trigger watches running instead of settled; why_new=Codex O4; seam=useRadio mocked; no_claim=real refusal timing
    it("waits for Pick best's watch to end before scanning", () => {
      radio.canScan = true;
      const view = render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      playing(view);
      act(() => vi.advanceTimersByTime(14_999));
      expect(radio.startScan).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(1)); // the watch ends: settled
      act(() => vi.advanceTimersByTime(9_999));
      expect(radio.startScan).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(1));
      expect(radio.startScan).toHaveBeenCalledTimes(1);
    });

    // Value: protects=an older radio service is never asked to scan, and once it says so the list goes (D13, #237); fails_when=the page ignores canScan or scanOff; why_new=Codex O3; seam=useRadio mocked; no_claim=none beyond protects
    it("leaves an older radio service alone", () => {
      radio.scanOff = true;
      const view = render(<ListenPage />);
      playing(view);
      act(() => vi.advanceTimersByTime(30_000));
      expect(radio.startScan).not.toHaveBeenCalled();
      expect(screen.queryByRole("tab", { name: "On this receiver" })).toBeNull();
    });

    // Value: protects=a listed signal tunes in AM and Scan again asks for a fresh scan; fails_when=clicks keep the current mode or Scan again reuses the cache; why_new=no list; seam=useRadio mocked; no_claim=real retune timing
    it("tunes a listed signal in AM, and Scan again asks for a fresh scan", () => {
      radio.canScan = true;
      radio.scan = {
        state: "done",
        host: listed.host,
        port: listed.port,
        signals: [{ freqKhz: 9_420, snrDb: 31, band: "31m" }],
        hidden: 2,
        bandsDone: 9,
        bandsTotal: 15,
        partial: true,
      };
      savePin({ host: listed.host, port: listed.port, fromList: true });
      const view = render(<ListenPage />);
      openTab("On this receiver");
      playing(view);
      expect(screen.getByText("Scanned 9 of 15 bands.", { exact: false })).toBeTruthy();
      expect(screen.getByText("2 digital or noise signals aren't listed.", { exact: false })).toBeTruthy();
      act(() => fireEvent.click(screen.getByRole("button", { name: /9,420\s*SW 31 m/ })));
      act(() => vi.advanceTimersByTime(200));
      expect(radio.retune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 9_420, mode: "am" }));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Scan again" })));
      expect(radio.startScan).toHaveBeenLastCalledWith(true);
    });
  });
  describe("design pass", () => {
    // Rankable without a tie: equal receivers rank in a per-browser random order.
    beforeEach(() => {
      receiverList.data = { receivers: [listed, { ...backup, snr: 10 }] };
    });
    const message = () => document.querySelector(".status-message")?.textContent ?? null;
    const listen = () => fireEvent.click(screen.getByRole("button", { name: "Listen" }));

    // Value: protects=a blank Receiver field makes Listen run Pick best on the ranked list (design D4) instead of failing validation; fails_when=the blank case falls through to tune("") or validation; why_new=Listen needed a hostname; seam=list hook mocked; no_claim=the ranking itself (kiwi-list tests)
    it("runs Pick best from a blank Listen", () => {
      render(<ListenPage />);
      expect((screen.getByLabelText("Receiver") as HTMLInputElement).required).toBe(false);
      act(listen);
      expect(radio.tune).toHaveBeenCalledWith(expect.objectContaining({ host: listed.host, source: "list" }));
    });

    // Value: protects=a blank Listen before the list has loaded, or after it failed, says why and starts nothing (eng review R2); fails_when=Pick best runs on an empty list ("No listed receiver covers") or nothing is said; why_new=blank Listen is new; seam=list hook mocked; no_claim=real list outage
    it.each([
      ["loading", 0, "The receiver list is still loading. Press Listen again in a moment."],
      ["failed", 1, "Couldn't load the public receiver list. Paste a receiver address, or try again below."],
    ])("explains a blank Listen while the list is %s", (_, errorUpdatedAt, text) => {
      receiverList.data = undefined;
      receiverList.errorUpdatedAt = errorUpdatedAt;
      const view = render(<ListenPage />);
      act(listen);
      expect(radio.tune).not.toHaveBeenCalled();
      expect(message()).toBe(text);
      // The list arriving answers it.
      receiverList.data = { receivers: [listed] };
      view.rerender(<ListenPage />);
      expect(message()).toBeNull();
    });

    // Value: protects=a waterfall click near the bottom of the band can't tune below 10 kHz (Codex structured review); fails_when=onWaterfallClick skips clampKhz; why_new=the 10 kHz floor arrived with this pass; seam=Waterfall mocked; no_claim=the click-to-offset math (Waterfall)
    it("keeps waterfall clicks within the tuning range", () => {
      render(<ListenPage />);
      const input = screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement;
      act(() => input.focus());
      fireEvent.change(input, { target: { value: "12" } });
      fireEvent.submit(input.form!);
      act(() => input.blur());
      act(() => waterfallClick.current!(-6_000));
      expect(input.value).toBe("10.00");
    });

    // Value: protects=the scan note counts Pick best's check when Pick best chose the receiver, and not otherwise (testing review); fails_when=scanDelayMs or checking is wired to the wrong side of pickBest.settled; why_new=only SignalList's own text was tested; seam=radio mocked; no_claim=the scan timer itself
    it("tells the scan wait, counting Pick best's check only when it picked", () => {
      radio.canScan = true;
      const view = render(<ListenPage />);
      act(listen); // blank: Pick best picks
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      // The note shown, not the invisible copy of the longest wording that sizes it (#237).
      const note = () => document.querySelector('.signals-note > [role="status"]')!.textContent;
      expect(note()).toMatch(/once Pick best has finished checking this receiver, about 25 seconds in/);
      cleanup();

      render(<ListenPage />); // a receiver someone else chose: no check to wait for
      expect(note()).toMatch(/about 10 seconds after a receiver starts playing/);
    });

    // Value: protects=a "still loading" explanation turns into the failure text when the list then fails (adversarial review); fails_when=the message text is fixed when Listen is pressed; why_new=the text was frozen at press time; seam=list hook mocked; no_claim=real list outage
    it("updates a blank Listen's explanation when the list then fails", () => {
      receiverList.data = undefined;
      receiverList.errorUpdatedAt = 0;
      const view = render(<ListenPage />);
      act(listen);
      expect(message()).toBe("The receiver list is still loading. Press Listen again in a moment.");
      receiverList.errorUpdatedAt = 1;
      view.rerender(<ListenPage />);
      expect(message()).toBe("Couldn't load the public receiver list. Paste a receiver address, or try again below.");
    });

    // Value: protects=during a run the status row shows Pick best's note, not the bare refusal, and the error link stays hidden until nothing is handling the error (eng review R4/R7, R5); fails_when=the service message wins mid-run or the link ignores pickBest.settled; why_new=the note and link moved into the status row; seam=list hook mocked; no_claim=real refusal timing
    it("shows Pick best's note mid-run and offers Pick best only once it's settled", () => {
      const view = render(<ListenPage />);
      act(listen);
      radio.status = { state: "error", code: "busy", message: "full", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(message()).toBe("K1VL was full; trying Backup…");
      expect(document.querySelector(".status-message")!.getAttribute("data-tone")).toBeNull(); // mid-run: not a failure
      expect(screen.queryByRole("button", { name: "Pick best receiver" })).toBeNull();
      // A typed receiver that fails with nothing else going on.
      act(() => fireEvent.click(screen.getByRole("button", { name: "stop picking" })));
      radio.status = { state: "error", code: "busy", message: "full", host: "typed.example", port: 8073 };
      view.rerender(<ListenPage />);
      expect(message()).toBe("full");
      radio.tune.mockClear();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best receiver" })));
      // K1VL said it was full a moment ago, so the new run starts on Backup.
      expect(radio.tune).toHaveBeenCalledWith(expect.objectContaining({ host: backup.host }));
    });

    // Value: protects=Skywave being full (skywave_full, #146) offers no Pick best link, since every receiver would be refused the same way; fails_when=the link shows for any coded error naming a host; why_new=skywave_full is the one coded error not about the receiver (review finding); seam=list hook mocked; no_claim=the service's side
    it("offers no Pick best link when Skywave is full", () => {
      radio.status = {
        state: "error",
        code: "skywave_full",
        message: "Skywave is full right now.",
        host: "typed.example",
        port: 8073,
      };
      render(<ListenPage />);
      expect(message()).toBe("Skywave is full right now.");
      expect(screen.queryByRole("button", { name: "Pick best receiver" })).toBeNull();
    });

    // Value: protects=after an error, choosing a receiver hides the error link while that tune starts, so Pick best can't override the choice (red-team review); fails_when=the link ignores starting; why_new=review finding; seam=list hook mocked; no_claim=none beyond protects
    it("hides the error link while a chosen receiver connects", () => {
      radio.status = { state: "error", code: "busy", message: "full", host: "typed.example", port: 8073 };
      const view = render(<ListenPage />);
      expect(screen.getByRole("button", { name: "Pick best receiver" })).toBeTruthy();
      radio.tuning = true;
      act(() => fireEvent.click(screen.getByRole("button", { name: "choose listed" })));
      view.rerender(<ListenPage />);
      expect(screen.queryByRole("button", { name: "Pick best receiver" })).toBeNull();
    });

    // Value: protects=the error link ignores the second click of a double-click, so one double-click starts one Pick best run (review finding); fails_when=the e.detail guard is dropped; why_new=the link is new; seam=list hook mocked; no_claim=real mouse timing
    it("starts one run from a double-click on the error link", () => {
      radio.status = { state: "error", code: "busy", message: "full", host: "typed.example", port: 8073 };
      render(<ListenPage />);
      const link = screen.getByRole("button", { name: "Pick best receiver" });
      act(() => {
        fireEvent.click(link, { detail: 1 });
        fireEvent.click(link, { detail: 2 });
      });
      expect(radio.tune).toHaveBeenCalledTimes(1);
    });

    // Value: protects=a run that ends back on a playing receiver shows its note in the neutral tone, not as a failure (eng review R7 tone rule); fails_when=the note's danger tone ignores whether something plays; why_new=only failed-run notes were tested; seam=list hook mocked; no_claim=none beyond protects
    it("shows a run that ended back on a playing receiver without the danger tone", () => {
      const view = render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "typed.example" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "listening", host: "typed.example", port: 8073 };
      view.rerender(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "pick best" })));
      for (const r of [listed, backup]) {
        radio.status = { state: "error", code: "busy", message: "full", host: r.host, port: r.port };
        view.rerender(<ListenPage />);
      }
      // Going back: the lamp says Connecting, and recovering isn't a failure either.
      radio.tuning = true;
      view.rerender(<ListenPage />);
      expect(message()).toMatch(/Going back to typed\.example…$/);
      expect(document.querySelector(".status-message")!.getAttribute("data-tone")).toBeNull();
      radio.tuning = false;
      radio.status = { state: "listening", host: "typed.example", port: 8073 };
      view.rerender(<ListenPage />);
      const note = document.querySelector(".status-message")!;
      expect(note.textContent).toMatch(/Back on typed\.example\.$/);
      expect(note.getAttribute("data-tone")).toBeNull();
    });

    // Value: protects=a late refusal inside Pick best's 15 s watch shows no error link, because Pick best moves on by itself (eng review R5); fails_when=the link shows on any error regardless of Pick best; why_new=plan audit: the watch case was untested; seam=list hook mocked; no_claim=settled vs running (every error the watch leaves unhandled ends it, so the two read the same)
    it("keeps the error link hidden during Pick best's watch", () => {
      const view = render(<ListenPage />);
      act(listen);
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      // A late refusal from the receiver Pick best chose, inside its watch: Pick best moves on by itself.
      radio.status = { state: "error", code: "no_apps", message: "apps only", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(screen.queryByRole("button", { name: "Pick best receiver" })).toBeNull();
    });

    // Value: protects=a browser that blocks storage still gets a working page on the default tuning and the default tab, and saving either fails quietly (design D10, #242); fails_when=loadTuning, saveTuning, loadTab or saveTab lose their try/catch (a tab click then throws an uncaught error); why_new=plan audit: blocked storage was untested; tab case added by the #242 coverage audit; seam=Storage.prototype spied; no_claim=a real private-mode browser
    it("starts on the default tuning when storage is blocked", () => {
      vi.useFakeTimers();
      const blocked = () => {
        throw new Error("storage blocked");
      };
      const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
      const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
      try {
        render(<ListenPage />);
        expect((screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement).value).toBe("10,000.00");
        act(() => fireEvent.click(screen.getByRole("radio", { name: "USB" })));
        act(() => vi.advanceTimersByTime(1_000)); // the save throws inside its try
        expect((screen.getByRole("radio", { name: "USB" }) as HTMLInputElement).checked).toBe(true);
        // A tab opens on Find a station and is chosen as usual; remembering it fails quietly (#242).
        expect(screen.getByRole("tab", { name: "Find a station" }).getAttribute("aria-selected")).toBe("true");
        act(() => fireEvent.click(screen.getByRole("tab", { name: "Saved" })));
        expect(screen.getByRole("tab", { name: "Saved" }).getAttribute("aria-selected")).toBe("true");
      } finally {
        get.mockRestore();
        set.mockRestore();
        vi.useRealTimers();
      }
    });

    // Value: protects=Pick best after a receiver's error never tries that same receiver first, so a no_apps Kiwi isn't redialed to cut the listener off again (adversarial review); fails_when=startPickBest ranks the failed host:port; why_new=the list's copy can be 15 min old; seam=none; no_claim=real refusal timing
    it("leaves out the receiver that just failed when the error link picks", () => {
      receiverList.data = { receivers: [listed, { ...backup, snr: 10 }] };
      radio.status = { state: "error", code: "no_apps", message: "no room", host: "SDR.K1VL.com", port: listed.port };
      render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best receiver" }), { detail: 1 }));
      expect(radio.tune).toHaveBeenCalledTimes(1);
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ host: backup.host }));
    });

    // Value: protects=a saved preset outside 10 to 30,000 kHz (the server accepts up to 32,000) tunes inside the range (Codex adversarial review); fails_when=preset select skips clampKhz; why_new=the range is new on this branch; seam=Presets mocked; no_claim=how presets are stored
    it("keeps a preset inside the tuning range", () => {
      render(<ListenPage />);
      act(() => presetSelect.current!({ freqKhz: 31_000, mode: "am" }));
      expect((screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement).value).toBe("30,000.00");
      act(() => presetSelect.current!({ freqKhz: 5, mode: "am" }));
      expect((screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement).value).toBe("10.00");
    });

    // Value: protects=an error that isn't the receiver's own (service down, audio blocked, the service rejecting a tune) offers no Pick best link, so the typed receiver isn't swapped for a public one (Codex adversarial review); fails_when=the link ignores status.host or status.code; why_new=the link showed on every error; seam=radio mocked; no_claim=the service's own error texts
    it("offers Pick best only for a receiver's own error", () => {
      radio.status = { state: "error", message: "Can't reach the radio service." };
      const view = render(<ListenPage />);
      expect(screen.queryByRole("button", { name: "Pick best receiver" })).toBeNull();
      // The service rejecting a tune still names the receiver, but carries no code.
      radio.status = { state: "error", message: "listener limit", host: "typed.example", port: 8073 };
      view.rerender(<ListenPage />);
      expect(screen.queryByRole("button", { name: "Pick best receiver" })).toBeNull();
      radio.status = { state: "error", code: "busy", message: "full", host: "typed.example", port: 8073 };
      view.rerender(<ListenPage />);
      expect(screen.getByRole("button", { name: "Pick best receiver" })).toBeTruthy();
    });

    // Value: protects=a blank Listen's "still loading" note goes away once the listener tunes a typed or listed receiver instead; fails_when=listen() or tuneReceiver() stop clearing pageMessage, so the stale note sits over the new tune; why_new=only the list arriving was tested as clearing it; seam=list hook mocked; no_claim=real list timing
    it("drops a blank Listen's explanation once a receiver is tuned another way", () => {
      receiverList.data = undefined;
      render(<ListenPage />);
      act(listen);
      expect(message()).toBe("The receiver list is still loading. Press Listen again in a moment.");
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "typed.example" } });
      act(listen);
      expect(radio.tune).toHaveBeenCalledWith(expect.objectContaining({ host: "typed.example" }));
      expect(message()).toBeNull();
      cleanup();

      render(<ListenPage />);
      act(listen);
      expect(message()).toBe("The receiver list is still loading. Press Listen again in a moment.");
      act(() => fireEvent.click(screen.getByRole("button", { name: "choose listed" })));
      expect(message()).toBeNull();
    });

    // Value: protects=pressing the error link moves focus to the status row, since the run hides the link and focus would drop to the page; fails_when=the statusRef focus call is dropped or runs when the link stays (no list); why_new=no test read focus after the link; seam=list hook mocked; no_claim=how a real screen reader announces the row
    it("moves focus to the status row when the error link starts a run, and leaves it when it can't", () => {
      radio.status = { state: "error", code: "busy", message: "full", host: "typed.example", port: 8073 };
      render(<ListenPage />);
      const link = screen.getByRole("button", { name: "Pick best receiver" });
      act(() => link.focus());
      act(() => fireEvent.click(link, { detail: 1 }));
      expect(radio.tune).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(document.querySelector("div.status"));
      cleanup();

      // No list: the link stays to press again, so focus stays on it.
      receiverList.data = undefined;
      render(<ListenPage />);
      const again = screen.getByRole("button", { name: "Pick best receiver" });
      act(() => again.focus());
      act(() => fireEvent.click(again, { detail: 1 }));
      expect(document.activeElement).toBe(again);
      cleanup();

      // A list where nothing covers the frequency: no run starts, so focus stays too (Codex review).
      receiverList.data = { receivers: [{ ...listed, minKhz: 20_000, maxKhz: 30_000 }] };
      render(<ListenPage />);
      const none = screen.getByRole("button", { name: "Pick best receiver" });
      act(() => none.focus());
      act(() => fireEvent.click(none, { detail: 1 }));
      expect(document.activeElement).toBe(none);
    });

    // Value: protects=the error link checks the list like blank Listen does, instead of reporting that nothing covers the frequency (eng review R8); fails_when=the link calls Pick best with no list; why_new=the link is new; seam=list hook mocked; no_claim=none beyond protects
    it.each([
      // Listen would redial the receiver that just failed, so it names the link (adversarial review).
      ["loading", 0, "The receiver list is still loading. Press Pick best receiver again in a moment."],
      ["failed", 1, "Couldn't load the public receiver list. Paste a receiver address, or try again below."],
    ])("explains the error link while the list is %s", (_, errorUpdatedAt, text) => {
      receiverList.data = undefined;
      receiverList.errorUpdatedAt = errorUpdatedAt;
      radio.status = { state: "error", code: "busy", message: "full", host: "typed.example", port: 8073 };
      render(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best receiver" })));
      expect(radio.tune).not.toHaveBeenCalled();
      expect(message()).toBe(text);
    });

    // Value: protects=the newest message wins: a finished run's note gives way to a later service message, and a new press isn't hidden by an older failure (eng review R7); fails_when=fixed precedence returns; why_new=Codex O2; seam=list hook mocked; no_claim=none beyond protects
    it("shows the newest message, whichever said it", () => {
      receiverList.data = { receivers: [] };
      const view = render(<ListenPage />);
      act(listen);
      expect(message()).toBe("No listed receiver covers this frequency.");
      radio.status = {
        state: "error",
        code: "closed",
        message: "The receiver hung up.",
        host: "typed.example",
        port: 8073,
      };
      view.rerender(<ListenPage />);
      expect(message()).toBe("The receiver hung up.");
      receiverList.data = undefined;
      view.rerender(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best receiver" })));
      expect(message()).toBe("The receiver list is still loading. Press Pick best receiver again in a moment.");
    });

    // Value: protects=only failures read in the danger tone: a service error and a finished run that found nothing, not the page's own "still loading" explanation (eng review R7); fails_when=messageTone is dropped, inverted, or applied to every message; why_new=the tone arrived with the merged status row and no test read it; seam=list hook mocked; no_claim=the color itself (CSS, browser check)
    it("marks failures, not explanations, in the danger tone", () => {
      const tone = () => document.querySelector(".status-message")?.getAttribute("data-tone") ?? null;
      receiverList.data = { receivers: [] };
      const view = render(<ListenPage />);
      act(listen);
      expect(message()).toBe("No listed receiver covers this frequency.");
      expect(tone()).toBe("danger");
      radio.status = {
        state: "error",
        code: "closed",
        message: "The receiver hung up.",
        host: "typed.example",
        port: 8073,
      };
      view.rerender(<ListenPage />);
      expect(tone()).toBe("danger");
      receiverList.data = undefined;
      view.rerender(<ListenPage />);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best receiver" })));
      expect(message()).toBe("The receiver list is still loading. Press Pick best receiver again in a moment.");
      expect(tone()).toBeNull();
    });

    // Value: protects=the header strip names where a listed receiver is (then its host), and falls back to the host when the list doesn't know it (design D9, moved up from the status row), and the status live region says where too so a switch is announced; fails_when=the place lookup misses or prints nothing useful; why_new=the strip replaced the status detail; seam=list hook mocked; no_claim=how volunteers write locations (placeName tests)
    it("says where a listed receiver is", () => {
      const strip = () => document.querySelector(".tuned-to-text");
      const view = render(<ListenPage />);
      expect(strip()).toBeNull(); // nothing playing: the strip shows the receiver choice instead
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      view.rerender(<ListenPage />);
      expect(strip()!.textContent).toBe(`Listening via Vermont · ${listed.host}`);
      // The strip isn't a live region; the status row says where too, so a switch is heard.
      expect(document.querySelector('div.status[role="status"]')!.textContent).toContain("Listening via Vermont");
      radio.status = { state: "listening", host: "typed.example", port: 8073 };
      view.rerender(<ListenPage />);
      expect(strip()!.textContent).toBe("Listening via typed.example");
      // A status with no port means the Kiwi default, 8073.
      receiverList.data = {
        receivers: [
          { ...backup, location: "Ohio" },
          { ...listed, host: "quiet.example", location: "" },
        ],
      };
      radio.status = { state: "listening", host: backup.host };
      view.rerender(<ListenPage />);
      expect(strip()!.textContent).toBe(`Listening via Ohio · ${backup.host}`);
      // A listed receiver that gives no location reads like an unlisted one.
      radio.status = { state: "listening", host: "quiet.example", port: listed.port };
      view.rerender(<ListenPage />);
      expect(strip()!.textContent).toBe("Listening via quiet.example");
    });

    // Value: protects=a return visit comes back on the last frequency and mode, a bad stored value falls back, and the default never overwrites the saved value on load (design D10, eng review S6); fails_when=the restore is dropped or either field's check is skipped (each bad row breaks one field); no test can see the tuningRestored guard, since the restore's rerender clears the default's pending save; why_new=frequency wasn't stored; seam=none; no_claim=private-mode storage quirks
    it("remembers the last frequency and mode", () => {
      vi.useFakeTimers();
      try {
        localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_420, mode: "usb" }));
        render(<ListenPage />);
        expect((screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement).value).toBe("9,420.00");
        expect((screen.getByRole("radio", { name: "USB" }) as HTMLInputElement).checked).toBe(true);
        act(() => vi.advanceTimersByTime(1_000));
        expect(JSON.parse(localStorage.getItem("skywave.tuning")!)).toEqual({ freqKhz: 9_420, mode: "usb" });
        act(() => fireEvent.click(screen.getByRole("radio", { name: "LSB" })));
        act(() => vi.advanceTimersByTime(499));
        expect(JSON.parse(localStorage.getItem("skywave.tuning")!).mode).toBe("usb");
        act(() => vi.advanceTimersByTime(1));
        expect(JSON.parse(localStorage.getItem("skywave.tuning")!)).toEqual({ freqKhz: 9_420, mode: "lsb" });
        cleanup();

        // Each bad row breaks one field only, so each check is needed on its own.
        for (const bad of [
          { freqKhz: -5, mode: "usb" },
          { freqKhz: 9_420, mode: "fm" },
          { freqKhz: "9420", mode: "usb" },
          { mode: "usb" },
        ]) {
          localStorage.setItem("skywave.tuning", JSON.stringify(bad));
          render(<ListenPage />);
          expect((screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement).value).toBe("10,000.00");
          expect((screen.getByRole("radio", { name: "AM" }) as HTMLInputElement).checked).toBe(true);
          cleanup();
        }

        // A value that isn't JSON at all still opens on the default rather than breaking the page.
        localStorage.setItem("skywave.tuning", "{not json");
        render(<ListenPage />);
        expect((screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement).value).toBe("10,000.00");
      } finally {
        vi.useRealTimers();
      }
    });

    // Value: protects=the waterfall opens on the visit's first audio and stays open through Stop (design D7); fails_when=it follows heardAudio, which drops on every tune; why_new=the strip is new; seam=Waterfall mocked; no_claim=the strip's height (browser check)
    it("opens the waterfall on first audio and keeps it open", () => {
      const view = render(<ListenPage />);
      expect(screen.getByLabelText("waterfall").textContent).toBe("strip");
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      expect(screen.getByLabelText("waterfall").textContent).toBe("open");
      radio.status = { state: "stopped" };
      radio.heardAudio = false;
      view.rerender(<ListenPage />);
      expect(screen.getByLabelText("waterfall").textContent).toBe("open");
    });
  });

  describe("wide waterfall", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    const width = () => screen.getByRole("group", { name: "Waterfall width" });
    const step = (name: string) => screen.getByRole("button", { name });

    /** A receiver playing, then past the scan's wait, which the wide view shares. */
    function playing(view: ReturnType<typeof render>, host = listed.host, port = listed.port) {
      radio.status = { state: "listening", host, port };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(10_000));
    }

    // Value: protects=the receiver's own waterfall is asked for only once the receiver has played 10 s, as the scan is (owner: same wait as the scan), the picker saying so meanwhile, and a switch starts the wait over; fails_when=the view opens with the first audio (a stream on every receiver Pick best tries or a quick switch leaves), the wait isn't shared, or a new receiver inherits the last one's; why_new=owner decision on review: the wide view skipped the scan's wait; seam=useRadio mocked, fake timers; no_claim=Pick best's own settling (its tests)
    it("waits as long as the scan before asking for the receiver's waterfall", () => {
      radio.canView = true;
      const view = render(<ListenPage />);
      radio.status = { state: "listening", host: listed.host, port: listed.port };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(9_999));
      expect(radio.showView).not.toHaveBeenCalledWith(expect.objectContaining({ zoom: 9 }));
      expect(screen.getByLabelText("waterfall")).toBeTruthy();
      expect(screen.getByText("The receiver's waterfall starts in a few seconds.")).toBeTruthy();
      act(() => vi.advanceTimersByTime(1));
      expect(radio.showView).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 9 }));
      expect(screen.queryByText("The receiver's waterfall starts in a few seconds.")).toBeNull();
      // Another receiver waits its own 10 s, back on the audio waterfall meanwhile.
      radio.status = { state: "listening", host: backup.host, port: backup.port };
      view.rerender(<ListenPage />);
      expect(radio.showView).toHaveBeenLastCalledWith(null);
      expect(screen.getByLabelText("waterfall")).toBeTruthy();
      act(() => vi.advanceTimersByTime(10_000));
      expect(radio.showView).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 9 }));
    });

    // Value: protects=the EiBi schedule names stations in all three owner-chosen places: under the readout for the tuned frequency, on each Strong signals row, and to the wide waterfall for the frequencies around the view (and not ones far outside it); and nothing until the schedule has loaded; fails_when=a spot is left unwired, gets another frequency's name, or the wide view is handed the whole season; why_new=owner decision: names in three places; seam=useRadio, useSchedule and both waterfalls mocked; no_claim=the matching rules (eibi tests)
    it("names scheduled stations under the readout, in the signals and on the wide waterfall", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_650, mode: "am" }));
      const daily = (khz: number, station: string) => ({
        khz,
        start: 0,
        end: 1440,
        days: "",
        station,
        lang: "E",
        target: "Eu",
      });
      radio.canView = true;
      radio.canScan = true;
      radio.scan = {
        state: "done",
        host: listed.host,
        port: listed.port,
        signals: [{ freqKhz: 9_580, snrDb: 31, band: "31m" }],
        hidden: 0,
        bandsDone: 1,
        bandsTotal: 1,
        partial: false,
      };
      const view = render(<ListenPage />);
      openTab("On this receiver");
      expect(document.querySelector(".readout-station")).toBeNull();
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [
          daily(5_000, "Far away"),
          daily(9_580, "KBS World Radio"),
          daily(9_620, "Nearby"),
          daily(9_650, "Radio Here"),
        ],
      };
      playing(view);
      expect(document.querySelector(".readout-station")!.textContent).toBe("Radio Here · English");
      expect(screen.getByRole("button", { name: /9,580\s*SW 31 m/ }).textContent).toContain("KBS World Radio · English");
      expect(wide.current!.stations!.map((x) => [x.khz, x.label])).toEqual([
        // Twice the ~59 kHz view around 9,650: 9,580 is past it.
        [9_620, "Nearby"],
        [9_650, "Radio Here"],
      ]);
    });

    // Value: protects=a Strong signals click tunes the mode of the station the row names (#148, #152 D4): on 11,100, shared by an AM broadcaster and a Priyom E11 slot (USB), E11 leads and tunes USB unless the receiver's region favours the broadcaster (an Asian receiver: AM), and a numbers slot alone on its frequency tunes its own USB; fails_when=the click takes the first mode found among all rows there, always picks USB or AM, ignores Priyom's mode, or ranks by a different region than the readout; why_new=bug review of #148, D4; seam=useRadio, useSchedule, usePriyomSchedule mocked; no_claim=what the receiver actually hears
    it.each([
      ["a receiver with no listed position", {}, "USB", "E11"],
      ["an Asian receiver", { lat: 35.7, lon: 139.7 }, "AM", "Sound of Hope"],
    ])("tunes a strong signal in the named station's mode, on %s", (_, place, mode, named) => {
      receiverList.data = { receivers: [{ ...listed, ...place }, backup] };
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_650, mode: "am" }));
      radio.canView = true;
      radio.canScan = true;
      radio.scan = {
        state: "done",
        host: listed.host,
        port: listed.port,
        signals: [
          { freqKhz: 11_100, snrDb: 31, band: "25m" },
          { freqKhz: 20_167, snrDb: 25, band: "15m" },
        ],
        hidden: 0,
        bandsDone: 1,
        bandsTotal: 1,
        partial: false,
      };
      priyomSchedule.current = [
        { station: "E11", startMs: Date.now() - 60_000, khz: 11_100, mode: "usb", summary: "E11 11100kHz USB" },
        { station: "E11", startMs: Date.now() - 60_000, khz: 20_167, mode: "usb", summary: "E11 20167kHz USB" },
      ];
      try {
        const view = render(<ListenPage />);
        openTab("On this receiver");
        schedule.data = {
          season: "b26",
          bundled: false,
          broadcasts: [
            { khz: 11_100, start: 0, end: 1440, days: "", station: "Sound of Hope", lang: "M", target: "CHN" },
          ],
        };
        playing(view);
        const modeChecked = (m: string) => (screen.getByRole("radio", { name: m }) as HTMLInputElement).checked;
        const row = screen.getByRole("button", { name: /11,100\s*SW/ });
        expect(row.textContent).toContain(named);
        fireEvent.click(row);
        expect(modeChecked(mode)).toBe(true);
        fireEvent.click(screen.getByRole("button", { name: /20,167\s*SW/ }));
        expect(modeChecked("USB")).toBe(true);
      } finally {
        priyomSchedule.current = null;
      }
    });

    // Value: protects=when the schedule query fails, Find a station says so and its Try again refetches the page's schedule query; fails_when=the page passes another flag as loadFailed (a failed load reads "Loading" forever) or wires Try again to nothing or the wrong query; why_new=StationSearch's own test passes these props by hand, so the page's wiring of isError and refetch was untested (/ship coverage audit); seam=useSchedule mocked; no_claim=react-query's error and retry behaviour
    it("lets Find a station retry a failed schedule load", () => {
      const refetch = vi.fn();
      schedule.isError = true;
      schedule.refetch = refetch;
      try {
        render(<ListenPage />);
        expect(document.querySelector(".station-search-status")!.textContent).toBe(
          "Couldn't load the station schedule.",
        );
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        expect(refetch).toHaveBeenCalledTimes(1);
      } finally {
        schedule.isError = undefined;
        schedule.refetch = undefined;
      }
    });

    // Value: protects=Find a station searches the page's schedule with its target names, marks "Strong here" from the playing receiver's finished scan, tunes a row in its own mode, and its Pick best button starts a run with source "search" (with no receiver list it says to press that button again); fails_when=the section is unwired, another receiver's scan marks rows, every row tunes AM, or the no-list message tells a search user to press Listen; why_new=station search D2, D3, D11, design 6B/6bA, eng re-check C5; seam=useRadio, useSchedule and both waterfalls mocked; no_claim=the search rules (station-search tests)
    it("wires Find a station", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_650, mode: "am" }));
      const daily = (khz: number, station: string, target = "Eu") => ({
        khz,
        start: 0,
        end: 1440,
        days: "",
        station,
        lang: "E",
        target,
      });
      radio.canScan = true;
      radio.scan = {
        state: "done",
        host: listed.host,
        port: listed.port,
        signals: [{ freqKhz: 12_095, snrDb: 31, band: "25m" }],
        hidden: 0,
        bandsDone: 1,
        bandsTotal: 1,
        partial: false,
      };
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [daily(12_095, "BBC", "SAs"), daily(9_410, "BBC"), daily(8_957, "Shannon Volmet", "")],
        targetNames: { Eu: "Europe", SAs: "South Asia" },
      };
      const view = render(<ListenPage />);
      playing(view);
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "bbc" } });
      expect(screen.getByRole("button", { name: /^12,095 kHz/ }).getAttribute("aria-label")).toBe(
        "12,095 kHz, BBC, English, on now, to South Asia, strong here, broadcaster, 25 meter band",
      );
      fireEvent.click(screen.getByRole("button", { name: /^12,095 kHz/ }));
      expect((screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement).value).toBe("12,095.00");
      // A scan from another receiver marks nothing.
      radio.scan = { ...radio.scan, host: "other.example" };
      view.rerender(<ListenPage />);
      expect(screen.getByRole("button", { name: /^12,095 kHz/ }).getAttribute("aria-label")).not.toContain(
        "strong here",
      );
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "volmet" } });
      fireEvent.click(screen.getByRole("button", { name: /^8,957 kHz USB/ }));
      expect((screen.getByRole("radio", { name: "USB" }) as HTMLInputElement).checked).toBe(true);
      // Nothing playing and no receiver list: Pick best for the search says to press it again.
      radio.status = { state: "idle" };
      receiverList.data = undefined;
      view.rerender(<ListenPage />);
      fireEvent.click(screen.getByRole("button", { name: /^8,957 kHz USB/ }));
      fireEvent.click(screen.getByRole("button", { name: "Pick best for 8,957 kHz" }));
      expect(
        screen.getByText("The receiver list is still loading. Press Pick best for 8,957 kHz again in a moment."),
      ).toBeTruthy();
    });

    // Value: protects=Find a station on the real page searches the merged schedule (#148): "E11" finds Priyom's slot on 4,909 kHz, not EiBi's season row on 5,371, and a click tunes the slot in Priyom's USB rather than the AM the 60 m band would guess; fails_when=page.tsx passes the raw EiBi query data to StationSearch again, or StationSearch's tune ignores the row's mode; why_new=/ship coverage audit of #148: on-air.test checks findBroadcasts over the merge, not the page's wiring or the click's mode; seam=useRadio, useSchedule and usePriyomSchedule mocked; no_claim=the search rules (station-search, on-air tests)
    it("finds a numbers station in Find a station at Priyom's slot, in its mode", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_650, mode: "am" }));
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [
          { khz: 5_371, start: 0, end: 1440, days: "", station: "E11 Polish Spy Numbers", lang: "E", target: "" },
        ],
        targetNames: {},
      };
      priyomSchedule.current = [
        { station: "E11", startMs: Date.now() - 60_000, khz: 4_909, mode: "usb", summary: "E11 4909kHz USB" },
      ];
      try {
        const view = render(<ListenPage />);
        playing(view);
        fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "E11" } });
        expect(screen.queryByRole("button", { name: /^5,371 kHz/ })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: /^4,909 kHz USB/ }));
        expect((screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement).value).toBe("4,909.00");
        expect((screen.getByRole("radio", { name: "USB" }) as HTMLInputElement).checked).toBe(true);
      } finally {
        priyomSchedule.current = null;
      }
    });

    // Value: protects=Pick best under a row of the on-now list (nothing typed), with no receiver list yet, tells the listener to press that Pick best button again, not Listen; fails_when=the page's "still loading" text handles "search" but not the new "browse" source and names Listen; why_new=#109/#110 eng D9 added "browse" to pageMessage.from; only the "search" wording was tested; seam=useRadio and useSchedule mocked, list hook mocked; no_claim=the browse list's rules (station-search tests)
    it("tells an on-now Pick best to press it again while the list loads", () => {
      receiverList.data = undefined;
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [{ khz: 9_410, start: 0, end: 1440, days: "", station: "BBC", lang: "E", target: "Eu" }],
        targetNames: {},
      };
      render(<ListenPage />);
      fireEvent.click(screen.getByRole("button", { name: /^9,410 kHz/ }));
      fireEvent.click(screen.getByRole("button", { name: "Pick best for 9,410 kHz" }));
      expect(
        screen.getByText("The receiver list is still loading. Press Pick best for 9,410 kHz again in a moment."),
      ).toBeTruthy();
    });

    // Value: protects=Find a station says a clicked row is out of range only for a listed receiver playing that stops short of it, by the list's range, and says nothing for a typed receiver whose range is unknown; fails_when=the page stops passing reaches (no range note), reads it from another receiver or the dial, or passes it for a typed receiver (a false "doesn't reach"); why_new=StationSearch's own test passes reaches by hand; the page's wiring of covers() and playingListed was untested (/ship coverage audit); seam=useRadio and useSchedule mocked, list hook mocked; no_claim=the receiver's real range (the list's minKhz/maxKhz stand in)
    it("tells Find a station whether the receiver playing reaches a row", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_650, mode: "am" }));
      receiverList.data = { receivers: [{ ...listed, maxKhz: 10_000 }, backup] };
      const daily = (khz: number) => ({ khz, start: 0, end: 1440, days: "", station: "BBC", lang: "E", target: "Eu" });
      schedule.data = { season: "b26", bundled: false, broadcasts: [daily(12_095), daily(9_410)], targetNames: {} };
      const view = render(<ListenPage />);
      playing(view);
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "bbc" } });
      fireEvent.click(screen.getByRole("button", { name: /^12,095 kHz/ }));
      expect(screen.getByText("This receiver doesn't reach 12,095 kHz.")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /^9,410 kHz/ }));
      expect(screen.queryByText(/doesn't reach/)).toBeNull();
      // A typed receiver isn't on the list: its range is unknown, so no range note.
      playing(view, "typed.example", 8073);
      fireEvent.click(screen.getByRole("button", { name: /^12,095 kHz/ }));
      expect(screen.queryByText(/doesn't reach/)).toBeNull();
    });

    // Value: protects=when Find a station's Pick best can't start a run (no receiver on the list covers the row), the receiver playing is asked for that frequency, so the dial settles on what really plays instead of showing a frequency nothing is tuned to; fails_when=onPickBest moves the dial and sends nothing when no run starts; why_new=/ship r2 red team edge (owner D4: fix), as beacon Listen's fallback retune; seam=useRadio mocked; no_claim=the service refusing the retune and the dial's settle (settled test)
    it("asks the receiver playing for a search row's frequency when Pick best can't start", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_650, mode: "am" }));
      receiverList.data = {
        receivers: [
          { ...listed, maxKhz: 10_000 },
          { ...backup, maxKhz: 10_000 },
        ],
      };
      schedule.data = {
        season: "b26",
        bundled: false,
        broadcasts: [{ khz: 12_095, start: 0, end: 1440, days: "", station: "BBC", lang: "E", target: "Eu" }],
        targetNames: {},
      };
      savePin({ host: listed.host, port: listed.port, fromList: true, label: "K1VL" });
      const view = render(<ListenPage />);
      playing(view);
      fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "bbc" } });
      fireEvent.click(screen.getByRole("button", { name: /^12,095 kHz/ }));
      act(() => vi.advanceTimersByTime(1_000));
      expect(screen.getByText("This receiver doesn't reach 12,095 kHz.")).toBeTruthy();
      radio.retune.mockClear();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Pick best for 12,095 kHz" })));
      act(() => vi.advanceTimersByTime(1_000));
      expect(radio.retune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 12_095, mode: "am" }));
    });

    // Value: protects=once audio has played on a service that streams it, the receiver's own waterfall opens 60 kHz wide around the dial (owner: open at ~60 kHz) and Audio goes back to the audio one, telling the service each time; fails_when=the default width changes, the view isn't asked for (or is asked for before audio or without the feature), or Audio leaves the wide view up; why_new=wideband waterfall; seam=useRadio and both waterfalls mocked; no_claim=what the service streams (radio tests)
    it("opens 60 kHz wide around the dial once audio plays, and Audio goes back", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_650, mode: "am" }));
      radio.canView = true;
      const view = render(<ListenPage />);
      expect(screen.queryByRole("group", { name: "Waterfall width" })).toBeNull();
      expect(radio.showView).not.toHaveBeenCalledWith(expect.objectContaining({ zoom: 9 }));
      playing(view);
      expect(step("60 kHz").getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByLabelText("wide waterfall").textContent).toContain("9 9650");
      expect(radio.showView).toHaveBeenLastCalledWith({ zoom: 9, cfKhz: 9_650 });
      expect(screen.queryByLabelText("waterfall")).toBeNull();
      fireEvent.click(step("Audio"));
      expect(screen.getByLabelText("waterfall")).toBeTruthy();
      expect(screen.queryByLabelText("wide waterfall")).toBeNull();
      expect(radio.showView).toHaveBeenLastCalledWith(null);
      fireEvent.click(step("230 kHz"));
      expect(radio.showView).toHaveBeenLastCalledWith({ zoom: 7, cfKhz: 9_650 });
    });

    // Value: protects=a service that can't stream the receiver's waterfall leaves only the audio view, the other widths disabled; fails_when=the wide view is asked for or shown without the feature; why_new=wideband waterfall; seam=useRadio mocked; no_claim=none
    it("keeps the audio view on a service that can't stream the receiver's waterfall", () => {
      const view = render(<ListenPage />);
      playing(view);
      expect(width()).toBeTruthy();
      expect((step("60 kHz") as HTMLButtonElement).disabled).toBe(true);
      expect((step("Audio") as HTMLButtonElement).disabled).toBe(false);
      expect(screen.getByLabelText("waterfall")).toBeTruthy();
      expect(radio.showView).not.toHaveBeenCalledWith(expect.objectContaining({ zoom: expect.any(Number) }));
    });

    // Value: protects=a click on the wide waterfall tunes to the nearest channel on the wheel's grid (5 kHz on shortwave AM) and the view holds still while the dial moves inside it, moving only near an edge; fails_when=clicks land between channels, or every tune repoints the receiver's waterfall; why_new=click-to-tune on the wide view; seam=useRadio and WideWaterfall mocked; no_claim=the pixel to frequency maths (WideWaterfall tests)
    it("tunes a click to the nearest channel and moves the view only near its edge", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_650, mode: "am" }));
      radio.canView = true;
      const view = render(<ListenPage />);
      playing(view);
      act(() => wide.current!.onTune(9_662.4));
      expect((screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement).value).toBe("9,660.00");
      expect(radio.showView).toHaveBeenLastCalledWith({ zoom: 9, cfKhz: 9_650 });
      // 60 kHz wide: 9,675 is past 40% of the span from the centre, so the view follows.
      act(() => wide.current!.onTune(9_675));
      expect(radio.showView).toHaveBeenLastCalledWith({ zoom: 9, cfKhz: 9_675 });
    });

    // Value: protects=the band width frames the dial's whole band (31m: 9,400 to 9,900 kHz) and falls back to 60 kHz when the dial leaves every band; fails_when=band picks a zoom that clips it, stays selected out of band, or names the wrong band; why_new=owner decision: a "Band" step for the meter band; seam=useRadio mocked; no_claim=the band table (radio-types)
    it("shows the dial's whole band, and falls back when it leaves the band", () => {
      localStorage.setItem("skywave.tuning", JSON.stringify({ freqKhz: 9_650, mode: "am" }));
      radio.canView = true;
      const view = render(<ListenPage />);
      playing(view);
      fireEvent.click(step("31m band"));
      // 30,000 / 2^5 = 937.5 kHz holds the band's 500; 2^6 (469) wouldn't.
      expect(radio.showView).toHaveBeenLastCalledWith({ zoom: 5, cfKhz: 9_650 });
      act(() => wide.current!.onTune(8_500));
      expect((step("Band") as HTMLButtonElement).disabled).toBe(true);
      expect(step("60 kHz").getAttribute("aria-pressed")).toBe("true");
      expect(radio.showView).toHaveBeenLastCalledWith({ zoom: 9, cfKhz: 8_500 });
    });

    // Value: protects=while a band scan sweeps, the wide view says so and holds still (owner: freeze with "Scanning…"), and a view error reaches it; fails_when=frozen or error isn't passed; why_new=wideband waterfall; seam=useRadio and WideWaterfall mocked; no_claim=the overlay's words (WideWaterfall tests)
    it("freezes for a scan and passes on a view error", () => {
      radio.canView = true;
      const view = render(<ListenPage />);
      playing(view);
      expect(wide.current!.frozen).toBe(false);
      radio.scan = { state: "scanning", host: listed.host, port: listed.port };
      radio.viewError = "Couldn't show this receiver's waterfall: busy";
      view.rerender(<ListenPage />);
      expect(wide.current!.frozen).toBe(true);
      expect(wide.current!.error).toBe("Couldn't show this receiver's waterfall: busy");
    });

    // Value: protects=after Stop or an error the audio waterfall comes back (saying what it waits for) instead of a wide picture that looks live, and a service without the stream shows Audio as the pressed width; fails_when=the wide view outlives listening, or the picker presses a disabled width; why_new=web review; seam=useRadio mocked; no_claim=none
    it("goes back to the audio waterfall when nothing plays", () => {
      radio.canView = true;
      const view = render(<ListenPage />);
      playing(view);
      expect(screen.getByLabelText("wide waterfall")).toBeTruthy();
      radio.status = { state: "error", message: "gone" };
      radio.heardAudio = false;
      view.rerender(<ListenPage />);
      expect(screen.queryByLabelText("wide waterfall")).toBeNull();
      expect(screen.getByLabelText("waterfall")).toBeTruthy();
      radio.canView = false;
      view.rerender(<ListenPage />);
      expect(step("Audio").getAttribute("aria-pressed")).toBe("true");
      expect(step("60 kHz").getAttribute("aria-pressed")).toBe("false");
    });

    // Value: protects=a switch to another receiver starts the wide view over (a blank picture saying it's opening) rather than leaving the last receiver's picture up, looking live, while a retune of the same one keeps it; fails_when=the wide waterfall isn't keyed on the receiver playing, or is keyed on something a retune changes; why_new=web review: the old picture stayed for up to 20 s after a switch; seam=WideWaterfall mocked (mount count); no_claim=the blank canvas itself (WideWaterfall's own mount)
    it("starts a new picture for a new receiver, not for a retune", () => {
      radio.canView = true;
      const view = render(<ListenPage />);
      playing(view);
      const first = wide.current!.mount;
      act(() => wide.current!.onTune(10_005));
      expect(wide.current!.mount).toBe(first);
      playing(view, backup.host, backup.port);
      expect(wide.current!.mount).toBeGreaterThan(first);
    });
  });

  describe("GhostNet strip (#91)", () => {
    // Fri 2026-11-27 01:10:03 UTC: the North America net's JS8Call slot (0100-0130) is on the air.
    const NOW = Date.UTC(2026, 10, 27, 1, 10, 3);
    // A weaker receiver inside North America, and a stronger one in Europe.
    const nyc: Receiver = { ...listed, id: "nyc", name: "New York", host: "nyc.example", snr: 10, lat: 40.7, lon: -74 };
    const london: Receiver = {
      ...listed,
      id: "london",
      name: "London",
      host: "london.example",
      snr: 50,
      lat: 51.5,
      lon: -0.12,
    };
    const NA_JS8 = "Listen to North America net, JS8Call on 7.107 MHz USB";

    beforeEach(() => {
      vi.useFakeTimers({ now: NOW });
      receiverList.data = { receivers: [london, nyc] };
      // The strips are in the Beacons and nets tab (#242), shown as a return visit left it.
      localStorage.setItem("skywave.tab", "beacons");
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      resetServerClock();
    });

    const openGhostNet = () => openSectionStrip("ghostnet");

    // Value: protects=Listen on the RTTY slot turns the RTTY decoder on (and a JS8 Listen doesn't), switching from NAVTEX if that's on, so the strip's "text shows under the waterfall" holds; fails_when=listenToGhostNet stops calling setDecode for RTTY, calls it for other slots, or leaves NAVTEX decoding an RTTY net (#216 review); why_new=RTTY decoding (#92); seam=useRadio mocked, real GhostNetStrip; no_claim=whether the 7.077 dial reading is right (TODOS.md)
    it("turns the decoder on for the RTTY slot only", () => {
      const { rerender } = render(<ListenPage />);
      openGhostNet();
      act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
      expect(radio.setDecode).not.toHaveBeenCalled();
      act(() => vi.setSystemTime(Date.UTC(2026, 10, 27, 2, 5)));
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
      act(() => vi.advanceTimersByTime(1000));
      act(() =>
        fireEvent.click(
          screen.getByRole("button", { name: "Listen to North America net, RTTY on 7.077 MHz, dial 7.0749 USB" }),
        ),
      );
      expect(radio.setDecode).toHaveBeenCalledWith({ mode: "rtty" });
      // The decoder it asked for shows as RTTY in the Decode choice (#179, #216).
      radio.decodeState = { mode: "rtty", state: "searching", reverse: false };
      rerender(<ListenPage />);
      expect((screen.getByRole("radio", { name: "RTTY" }) as HTMLInputElement).checked).toBe(true);
      // RTTY already on: not asked again. NAVTEX on: switched to RTTY (#216).
      radio.setDecode.mockClear();
      act(() =>
        fireEvent.click(
          screen.getByRole("button", { name: "Listen to North America net, RTTY on 7.077 MHz, dial 7.0749 USB" }),
        ),
      );
      expect(radio.setDecode).not.toHaveBeenCalled();
      radio.decodeState = { mode: "navtex", state: "locked", markHz: 1700, reverse: false };
      rerender(<ListenPage />);
      act(() =>
        fireEvent.click(
          screen.getByRole("button", { name: "Listen to North America net, RTTY on 7.077 MHz, dial 7.0749 USB" }),
        ),
      );
      expect(radio.setDecode).toHaveBeenLastCalledWith({ mode: "rtty" });
    });

    // Value: protects=GhostNet Listen hands Pick best the net's dial and mode (7.107 USB), not the dial as it was, and tries the receiver inside the net's region before a stronger one outside it (review A1, owner D2/D5); fails_when=the dial is set only through changeFreq/the next render, or ranking ignores the region; why_new=new Listen through listenAt; seam=MapPanel/picker/radio mocked, real GhostNetStrip and ranking; no_claim=Kiwi audio
    it("tunes the net's frequency on a receiver in its region", () => {
      render(<ListenPage />);
      openGhostNet();
      act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
      expect(radio.tune).toHaveBeenLastCalledWith({
        host: "nyc.example",
        port: 8076,
        freqKhz: 7107,
        mode: "usb",
        source: "list",
      });
      expect(screen.getByRole("button", { name: NA_JS8 }).getAttribute("aria-pressed")).toBe("true");
    });

    // Value: protects=the GhostNet pick (Listen pressed, Connecting… on its row) ends when the listener changes receiver, starts another Pick best, or tunes away, and stays ended on tuning back to the net's dial; fails_when=switchTo or pickFrom stops clearing ghostPick, or the page keeps the pick while the dial is off its slot; why_new=ship coverage audit: the page's three ghostPick clears had no test (the strip's own tuned check hides the first two only when the dial moves); seam=MapPanel/picker/radio/Presets mocked, real GhostNetStrip; no_claim=Kiwi audio
    it.each([
      ["a map Listen", [() => fireEvent.click(screen.getByRole("button", { name: "map listen" }))]],
      ["Pick best", [() => fireEvent.click(screen.getByRole("button", { name: "pick best" }))]],
      [
        "a retune away and back",
        [
          () => presetSelect.current!({ freqKhz: 9_580, mode: "am" }),
          // Each step renders on its own, so the page sees the dial off the slot.
          () =>
            (presetSelect.current! as (p: { freqKhz: number; mode: string }) => void)({ freqKhz: 7_107, mode: "usb" }),
        ],
      ],
    ] as const)("ends the GhostNet pick on %s", (_how, steps) => {
      render(<ListenPage />);
      openGhostNet();
      act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
      expect(screen.getByRole("button", { name: NA_JS8 }).getAttribute("aria-pressed")).toBe("true");
      for (const step of steps) act(() => void step());
      expect(screen.getByRole("button", { name: NA_JS8 }).getAttribute("aria-pressed")).toBe("false");
    });

    // Value: protects=unfolding the GhostNet strip leaves beacon mode and a beacon pick alone (owner D14, D15); fails_when=changeGhostNet toggles beacon mode or ends the pick; why_new=kept from the header link's test when the link went (#175); seam=MapPanel/picker/radio mocked; no_claim=focus (the strip is unfolded from its own summary now)
    it("opens the strip without touching beacons", () => {
      render(<ListenPage />);
      openSectionStrip("beacons");
      act(() => fireEvent.click(screen.getByRole("button", { name: /^Listen to \S+ on 14\.100 MHz$/ })));
      const selected = screen.getByLabelText("map beacons").textContent;
      expect(selected).toMatch(/^on, selected \S+$/);
      openGhostNet();
      expect(document.querySelector<HTMLDetailsElement>("details.ghostnet")!.open).toBe(true);
      expect(screen.getByLabelText("map beacons").textContent).toBe(selected);
    });

    // Value: protects=a GhostNet Listen that can't start a run (nothing listed covers 7.107) still moves what plays to 7.107 USB; fails_when=listenAt's fallback retune is skipped for GhostNet; why_new=new caller of listenAt; seam=radio mocked; no_claim=none beyond protects
    it("retunes what plays when no listed receiver can take the net", () => {
      receiverList.data = { receivers: [{ ...nyc, maxKhz: 5_000 }] };
      const view = render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "other.example" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "listening", host: "other.example", port: 8073, freqKhz: 10_000, mode: "am" };
      view.rerender(<ListenPage />);
      radio.tune.mockClear();
      radio.retune.mockClear();
      openGhostNet();
      act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
      act(() => vi.advanceTimersByTime(200));
      expect(radio.tune).not.toHaveBeenCalled();
      expect(radio.retune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 7107, mode: "usb" }));
    });

    // Value: protects=once a GhostNet net a listener followed with the receiver list down has ended, the status row asks them to free the volunteer's receiver even though the "couldn't load the list" message is still up (#236 review round 5, owner: fix here), yet a newer beacon Listen's own message isn't hidden behind it: its retune ends the finished pick, so it says "try again below" and opens the drawer (Codex, #236 final review); fails_when=a page message outranks the end-of-net prompt, or the end-of-net prompt hides a later Listen's message and keeps the drawer shut; why_new=a GhostNet Listen with no list leaves that message up for as long as the list is down; seam=radio and list hook mocked, real GhostNetStrip, BeaconStrip and server clock; no_claim=the end-of-net prompt's own timing (its tests above), the beacon Listen's brief clock wait (settled clock here)
    it("asks to free the receiver after the net ends, over a list message", () => {
      receiverList.data = undefined;
      receiverList.errorUpdatedAt = 1;
      const view = render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "other.example" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "listening", host: "other.example", port: 8073, freqKhz: 10_000, mode: "am" };
      view.rerender(<ListenPage />);
      openGhostNet();
      act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
      radio.status = { state: "listening", host: "other.example", port: 8073, freqKhz: 7_107, mode: "usb" };
      view.rerender(<ListenPage />);
      const message = () => document.querySelector(".status-message")?.textContent ?? "";
      expect(message()).toMatch(/try again below/);
      act(() => vi.advanceTimersByTime(4 * 60 * 60_000));
      view.rerender(<ListenPage />);
      expect(message()).toMatch(/has ended\. Stop when you're done: the receiver is a volunteer's\./);
      // A newer action's message isn't hidden behind it: a beacon Listen, list still down,
      // says so and opens the drawer (Codex, #236 final review).
      openSectionStrip("beacons");
      const drawer = document.getElementById("receiver-drawer")!;
      act(() => fireEvent.click(screen.getByRole("button", { name: /^Listen to \S+ on 14\.100 MHz$/ })));
      view.rerender(<ListenPage />);
      expect(message()).toMatch(/try again below/);
      expect(drawer.hasAttribute("inert")).toBe(false);
    });

    // Value: protects=a GhostNet Listen with the receiver list failed opens the drawer, where "try again below" points (#236 review, owner: open it); fails_when=the drawer-open message is set for the beacon source only; why_new=GhostNet's strip left the drawer in #236; seam=list hook mocked, real GhostNetStrip; no_claim=the loading-then-failed order (the beacon test)
    it("opens the drawer for a GhostNet Listen once the receiver list has failed", () => {
      receiverList.data = undefined;
      receiverList.errorUpdatedAt = 1;
      render(<ListenPage />);
      openGhostNet();
      const drawer = document.getElementById("receiver-drawer")!;
      expect(drawer.hasAttribute("inert")).toBe(true);
      act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
      expect(screen.getByText(/Paste a receiver address, or try again below\./)).toBeTruthy();
      expect(drawer.hasAttribute("inert")).toBe(false);
    });

    // Value: protects=a GhostNet Listen before the receiver list has loaded says so (the "still loading" message naming Listen) and still moves the dial to the net's frequency and mode; fails_when=listenAt's no-list branch is skipped for GhostNet, leaving a silent no-op; why_new=plan Section 3 asked for the no-list case (/ship plan audit); seam=list hook mocked, radio mocked; no_claim=that the earlier choice is forgotten (beacon no-list test covers forgetPick in listenAt)
    it("says the list is still loading when GhostNet Listen has no list", () => {
      receiverList.data = undefined;
      render(<ListenPage />);
      openGhostNet();
      act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
      expect(screen.getByText(/The receiver list is still loading\. Press Listen/)).toBeTruthy();
      expect(radio.tune).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: NA_JS8 }).getAttribute("aria-pressed")).toBe("true");
    });

    // Value: protects=a beacon Listen still waiting on the clock does nothing once a GhostNet Listen follows before the receiver list has loaded, so the beacon can't drag the dial back (owner D10), whether the strip was opened before or after the beacon Listen; fails_when=listenAt bumps neither the action count nor the beacon ticket without a list (the "before" row: opening the strip after the beacon Listen is itself a listener action that drops it); why_new=outside-voice finding O3/C1, "before" row from the ship coverage audit; seam=MapPanel/picker/radio mocked, real server clock with a fetch answering after a delay; no_claim=real network timing
    it.each([
      ["after", false],
      ["before", true],
    ] as const)(
      "drops a waiting beacon Listen once GhostNet Listen follows with no list (strip opened %s the beacon Listen)",
      async (_when, openFirst) => {
        resetServerClock();
        receiverList.data = undefined;
        vi.stubGlobal(
          "fetch",
          vi.fn(
            () =>
              new Promise<Response>((resolve) =>
                setTimeout(
                  () => resolve(new Response(null, { status: 204, headers: { "x-server-ms": String(Date.now()) } })),
                  500,
                ),
              ),
          ),
        );
        render(<ListenPage />);
        if (openFirst) openGhostNet();
        openSectionStrip("beacons");
        act(() => fireEvent.click(screen.getByRole("button", { name: /^Listen to \S+ on 14\.100 MHz$/ })));
        expect(screen.getByText("Checking the time with the server…")).toBeTruthy();
        if (!openFirst) openGhostNet();
        act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2_000);
        });
        expect(screen.getByLabelText("map beacons").textContent).toBe("on, selected none");
        expect(radio.tune).not.toHaveBeenCalled();
        expect(radio.retune).not.toHaveBeenCalledWith(expect.objectContaining({ mode: "cw" }));
      },
    );

    // Listen on the North America net's JS8 slot, then the receiver plays it.
    const listenToNaNet = () => {
      const view = render(<ListenPage />);
      openGhostNet();
      act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
      radio.status = { state: "listening", host: nyc.host, port: nyc.port, freqKhz: 7107, mode: "usb" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      return view;
    };
    const tuneTo = (khz: number, mode: "LSB" | "USB" | "AM") => {
      const readout = screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement;
      act(() => readout.focus());
      fireEvent.change(readout, { target: { value: String(khz) } });
      fireEvent.submit(readout.form!);
      act(() => fireEvent.click(screen.getByRole("radio", { name: mode })));
    };
    const ended = /North America net has ended\. Stop when you're done: the receiver is a volunteer's\./;
    const statusText = () => document.querySelector(".status-row .status")!.textContent;

    // Value: protects=once the picked net's window is over and its receiver still plays, the always-visible status row asks to free the volunteer's slot, with the GhostNet strip folded and after following the net to its voice slot, and not before the window ends nor once Stop leaves nothing playing (owner D8, D11); fails_when=the line lives only in the open strip, shows with nothing playing, or the pick is dropped when the dial moves to another of the net's frequencies; why_new=review fix-check note and owner D11; seam=MapPanel/picker/radio mocked, fake timers; no_claim=that listeners act on it
    it("says in the status row that the picked net has ended", () => {
      const view = listenToNaNet();
      const details = document.querySelector<HTMLDetailsElement>("details.ghostnet")!;
      details.open = false;
      act(() => fireEvent(details, new Event("toggle")));
      tuneTo(7190, "LSB");
      // 02:59:03 UTC: the voice slot is still on.
      act(() => vi.advanceTimersByTime(6_540_000));
      expect(statusText()).not.toMatch(ended);
      // 03:01:03 UTC: the net is over.
      act(() => vi.advanceTimersByTime(120_000));
      expect(statusText()).toMatch(ended);
      // Stopped: nothing holds the volunteer's receiver, so the line goes (ship coverage audit: the listening check was untested).
      radio.status = { state: "idle" };
      radio.heardAudio = false;
      view.rerender(<ListenPage />);
      expect(statusText()).not.toMatch(ended);
    });

    // Value: protects=the page tells the strip its picked net is connecting or playing, so a second Listen press then starts no new run (no audio cut, D9), and after Stop it listens again; fails_when=page.tsx's connecting/playing props are miswired or dropped; why_new=strip tests pass those props by hand (no_claim=page wiring); seam=MapPanel/picker/radio mocked, real GhostNetStrip; no_claim=Kiwi audio
    it.each([
      ["connecting", false],
      ["playing", false],
      ["stopped", true],
    ] as const)("handles a second GhostNet Listen press while %s", (state, listensAgain) => {
      const view = render(<ListenPage />);
      openGhostNet();
      act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
      radio.status =
        state === "stopped"
          ? { state: "idle" }
          : {
              state: state === "playing" ? "listening" : "connecting",
              host: nyc.host,
              port: nyc.port,
              freqKhz: 7107,
              mode: "usb",
            };
      radio.heardAudio = state === "playing";
      view.rerender(<ListenPage />);
      const tunes = radio.tune.mock.calls.length;
      act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
      act(() => vi.advanceTimersByTime(200));
      expect(radio.tune.mock.calls.length).toBe(listensAgain ? tunes + 1 : tunes);
      expect(radio.stop).not.toHaveBeenCalled();
    });

    // Value: protects=after a GhostNet Listen whose Pick best run fell back to the receiver already playing, the status row's "has ended, Stop" line still shows once the net is over, ahead of the run's leftover "Back on …" note (review D1, owner D11); fails_when=the status row keeps showing the finished run's note over the ended line; why_new=the ended line only showed with no other status message; seam=MapPanel/picker/radio mocked, fake timers; no_claim=real refusal timing
    it("says the net has ended over a finished run's note", () => {
      const view = render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "typed.example" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "listening", host: "typed.example", port: 8073 };
      view.rerender(<ListenPage />);
      openGhostNet();
      act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
      for (const r of [nyc, london]) {
        radio.status = { state: "error", code: "busy", message: "full", host: r.host, port: r.port };
        view.rerender(<ListenPage />);
      }
      radio.status = { state: "listening", host: "typed.example", port: 8073 };
      view.rerender(<ListenPage />);
      expect(statusText()).toMatch(/Back on typed\.example\./);
      // 03:01:03 UTC: the net is over.
      act(() => vi.advanceTimersByTime(6_660_000));
      expect(statusText()).toMatch(ended);
    });

    // Value: protects=while the picked net's receiver plays, Listen on that net's next slot (RTTY, dial 7.074875 USB) only retunes the playing receiver, with no new Pick best run that could switch receivers and cut the audio (review D4, owner D11); fails_when=the next slot's Listen goes through listenAt/Pick best again; why_new=following a net slot to slot restarted Pick best; seam=MapPanel/picker/radio mocked, fake timers; no_claim=Kiwi audio
    it("follows the picked net to its next slot by retuning the receiver playing", () => {
      const view = listenToNaNet();
      const details = document.querySelector<HTMLDetailsElement>("details.ghostnet")!;
      // 02:00:03 UTC: the RTTY slot is on the air.
      act(() => vi.advanceTimersByTime(3_000_000));
      view.rerender(<ListenPage />);
      expect(details.open).toBe(true);
      radio.tune.mockClear();
      radio.retune.mockClear();
      act(() =>
        fireEvent.click(
          screen.getByRole("button", { name: "Listen to North America net, RTTY on 7.077 MHz, dial 7.0749 USB" }),
        ),
      );
      // The retune goes out after its short debounce.
      act(() => vi.advanceTimersByTime(200));
      expect(radio.tune).not.toHaveBeenCalled();
      expect(radio.retune).toHaveBeenCalledWith(expect.objectContaining({ freqKhz: 7074.875, mode: "usb" }));
      // Value: protects=the pick carries on through the retune, so the "has ended, Stop" nudge to free the volunteer's receiver still shows after the net (owner D8, D11); fails_when=the follow branch drops or loses the pick; why_new=only the tuneTo path was checked for the nudge; seam=MapPanel/picker/radio mocked, fake timers; no_claim=Kiwi audio
      // 03:01:03 UTC: the net is over.
      act(() => vi.advanceTimersByTime(3_659_800));
      expect(statusText()).toMatch(ended);
    });

    // Value: protects=a GhostNet pick ends when its net comes round again, so a listener parked on 7.107 doesn't see "has ended" during the next week's live net (review D5); fails_when=the pick keeps its first week's end time forever; why_new=the pick never expired; seam=MapPanel/picker/radio mocked, fake timers; no_claim=none beyond protects
    it("ends the GhostNet pick when its net comes round again", () => {
      listenToNaNet();
      const details = document.querySelector<HTMLDetailsElement>("details.ghostnet")!;
      details.open = false;
      act(() => fireEvent(details, new Event("toggle")));
      // 03:01:03 UTC: the net is over.
      act(() => vi.advanceTimersByTime(6_660_000));
      expect(statusText()).toMatch(ended);
      // Next Friday 01:00:03 UTC: the same net is on the air again.
      act(() => vi.advanceTimersByTime(604_800_000 - 7_260_000));
      expect(statusText()).not.toMatch(ended);
      // A week of the page's timers takes 2 to 4 s on CI, past the 5 s default on a slow runner.
    }, 20_000);

    // Value: protects=tuning away from every one of the net's frequencies ends the pick, so no ended line follows the listener to another station (owner D11); fails_when=the pick outlives a move off the net; why_new=pick lifetime changed to follow the net; seam=MapPanel/picker/radio mocked, fake timers; no_claim=none beyond protects
    it("drops the GhostNet pick when the dial leaves the net", () => {
      listenToNaNet();
      tuneTo(9580, "AM");
      act(() => vi.advanceTimersByTime(6_660_000));
      expect(statusText()).not.toMatch(ended);
    });

    // A fetch for the server's time that answers after half a second: beacon Listen waits on it.
    const slowClock = () => {
      resetServerClock();
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((resolve) =>
              setTimeout(
                () => resolve(new Response(null, { status: 204, headers: { "x-server-ms": String(Date.now()) } })),
                500,
              ),
            ),
        ),
      );
    };

    // Value: protects=with the receiver list loaded, a GhostNet Listen during a beacon Listen's clock wait keeps its own receiver playing, and no late CW tune or retune swaps it out when the clock answers (owner D10; review state-matrix cell, owner D3 fix); fails_when=the with-list path stops bumping the action count or the beacon ticket; why_new=the no-list rows above cover only listenAt's no-list branch; seam=MapPanel/picker/radio mocked, real server clock with a fetch answering after a delay; no_claim=real network timing
    it("keeps the GhostNet receiver when a waiting beacon Listen's clock answers (list loaded)", async () => {
      slowClock();
      render(<ListenPage />);
      // Opened first, so only listenAt's own bumps can drop the wait.
      openGhostNet();
      openSectionStrip("beacons");
      act(() => fireEvent.click(screen.getByRole("button", { name: /^Listen to \S+ on 14\.100 MHz$/ })));
      expect(screen.getByText("Checking the time with the server…")).toBeTruthy();
      act(() => fireEvent.click(screen.getByRole("button", { name: NA_JS8 })));
      expect(radio.tune).toHaveBeenLastCalledWith(
        expect.objectContaining({ host: "nyc.example", freqKhz: 7107, mode: "usb" }),
      );
      const tunes = radio.tune.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(radio.tune.mock.calls.length).toBe(tunes);
      expect(radio.retune).not.toHaveBeenCalledWith(expect.objectContaining({ mode: "cw" }));
    });

    // Value: protects=folding the GhostNet strip is a listener action, so it drops a beacon Listen still waiting on the clock, as opening it does (owner D15; review state-matrix cell, owner D4 fix); fails_when=changeGhostNet(false) stops bumping the action count; why_new=only opening was tested; seam=MapPanel/picker/radio mocked, real server clock with a fetch answering after a delay; no_claim=real network timing
    it("drops a waiting beacon Listen when the GhostNet strip is folded", async () => {
      slowClock();
      render(<ListenPage />);
      openGhostNet();
      openSectionStrip("beacons");
      act(() => fireEvent.click(screen.getByRole("button", { name: /^Listen to \S+ on 14\.100 MHz$/ })));
      expect(screen.getByText("Checking the time with the server…")).toBeTruthy();
      const details = document.querySelector<HTMLDetailsElement>("details.ghostnet")!;
      details.open = false;
      act(() => fireEvent(details, new Event("toggle")));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(screen.getByLabelText("map beacons").textContent).toBe("on, selected none");
      expect(radio.tune).not.toHaveBeenCalled();
      expect(radio.retune).not.toHaveBeenCalledWith(expect.objectContaining({ mode: "cw" }));
    });
  });

  describe("IBP beacon mode", () => {
    // 12:00:03 UTC: 4U1UN (New York) on 14.100, YV5B (Caracas) on 18.110.
    const NOW = Date.UTC(2026, 10, 18, 12, 0, 3);
    // A strong receiver in the beacon's skip zone, and a weaker one an ocean away under a lit midpoint.
    const nearby: Receiver = {
      ...listed,
      id: "nyc",
      name: "Nearby",
      host: "nyc.example",
      snr: 40,
      lat: 40.7,
      lon: -74,
    };
    const london: Receiver = {
      ...listed,
      id: "london",
      name: "London",
      host: "london.example",
      snr: 15,
      lat: 51.5,
      lon: -0.12,
    };

    beforeEach(() => {
      vi.useFakeTimers({ now: NOW });
      receiverList.data = { receivers: [nearby, london] };
      // The strips are in the Beacons and nets tab (#242), shown as a return visit left it.
      localStorage.setItem("skywave.tab", "beacons");
      // The receiver list's own response measures the server's clock in the app; here, the clock is right.
      resetServerClock();
      noteResponse(new Headers({ "x-server-ms": String(Date.now()) }), Date.now(), Date.now());
    });
    afterEach(() => {
      vi.useRealTimers();
      resetServerClock();
    });

    const openStrip = () => {
      const details = document.querySelector<HTMLDetailsElement>("details.beacons")!;
      details.open = true;
      act(() => fireEvent(details, new Event("toggle")));
    };

    // Value: protects=a beacon Listen still waiting on the clock does nothing once the listener has pressed the real Stop meanwhile, including the cases where Stop leaves everything looking as it did at the click (a tune still starting; idle, then a receiver, then Stop), so it can never reopen a volunteer's receiver after Stop; fails_when=the wait compares what's playing rather than counting the listener's actions, or ends in listenToBeaconNow whatever happened; why_new=round 4 review passes 1 and 2 (owner: cancel on any change); seam=MapPanel/picker/radio mocked, real server clock with a fetch answering after a delay; no_claim=the radio service's own Stop handling
    it.each([
      ["a tune still starting", false],
      ["idle, then a receiver started", true],
    ])("drops a beacon Listen waiting on the clock once the listener presses Stop (%s)", async (_label, startOne) => {
      resetServerClock();
      radio.status = { state: "idle" };
      radio.tuning = !startOne;
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((resolve) =>
              setTimeout(
                () => resolve(new Response(null, { status: 204, headers: { "x-server-ms": String(Date.now()) } })),
                500,
              ),
            ),
        ),
      );
      const page = render(<ListenPage />);
      openStrip();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      expect(screen.getByText("Checking the time with the server…")).toBeTruthy();
      if (startOne) {
        // The listener starts something else while it waits; it's connecting.
        act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
        radio.tuning = true;
        page.rerender(<ListenPage />);
      }
      // Stop, the real button: back to idle, as at the click.
      act(() => fireEvent.click(screen.getByRole("button", { name: "Stop" })));
      radio.tuning = false;
      page.rerender(<ListenPage />);
      const tunesAtStop = radio.tune.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(radio.tune.mock.calls.length).toBe(tunesAtStop);
      expect(screen.queryByText("Checking the time with the server…")).toBeNull();
      vi.unstubAllGlobals();
    });

    // Value: protects=leaving the Beacons and nets tab cancels a beacon Listen waiting on the clock (its "Listening for" line would be hidden, so the dial would jump unexplained), (owner, #236 review round 2, kept for tabs in #242); fails_when=choosing another tab stops bumping the wait ticket; why_new=tabs replace the section's fold (#242); seam=MapPanel/picker/radio mocked, real server clock with a fetch answering after a delay; no_claim=a link revealing another tab, real slot timing
    it("cancels a beacon Listen waiting on the clock when another tab is chosen", async () => {
      resetServerClock();
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((resolve) =>
              setTimeout(
                () => resolve(new Response(null, { status: 204, headers: { "x-server-ms": String(Date.now()) } })),
                500,
              ),
            ),
        ),
      );
      render(<ListenPage />);
      openStrip();
      radio.tune.mockClear();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      expect(screen.getByText("Checking the time with the server…")).toBeTruthy();
      openTab("Saved");
      openTab("Beacons and nets"); // back again: doesn't revive the cancelled one
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(radio.tune).not.toHaveBeenCalled();
      expect(screen.queryByText("Checking the time with the server…")).toBeNull();
      vi.unstubAllGlobals();
    });

    // Value: protects=the cancel on leaving Beacons and nets happens in the tab change itself, so when a Saved list link (its hashchange listener, outside any React event) opens Saved and the clock answers before the page re-renders, the Listen is still cancelled and the dial stays put; fails_when=the cancel moves back into an effect that runs after the render; why_new=#242 review (Codex P1, owner: fix); seam=MapPanel/picker/radio mocked, Presets mocked with the real useRevealTab called outside a React event, real server clock with a fetch answering after a delay, the reveal and the answer inside one act so React renders only after both; no_claim=real browser scheduling, the real Presets link parsing (Presets tests)
    it("cancels a beacon Listen even when the clock answers before a link's tab renders", async () => {
      resetServerClock();
      let answer = () => {};
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((resolve) => {
              answer = () =>
                resolve(new Response(null, { status: 204, headers: { "x-server-ms": String(Date.now()) } }));
            }),
        ),
      );
      render(<ListenPage />);
      openStrip();
      radio.tune.mockClear();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      // Outside act, as in a browser: the link's update waits for React's next task (the faked
      // timers hold it), while the clock's answer runs to its end in microtasks before that.
      const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
      const actEnv = env.IS_REACT_ACT_ENVIRONMENT;
      env.IS_REACT_ACT_ENVIRONMENT = false;
      try {
        presetReveal.current!("saved");
        answer();
        for (let i = 0; i < 50; i++) await Promise.resolve();
        // Not rendered yet: the answer really did land in the gap.
        expect(screen.getByRole("tab", { name: /^Beacons and nets/ }).getAttribute("aria-selected")).toBe("true");
      } finally {
        env.IS_REACT_ACT_ENVIRONMENT = actEnv;
      }
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(screen.getByRole("tab", { name: /^Saved/ }).getAttribute("aria-selected")).toBe("true");
      expect(radio.tune).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    });

    // Value: protects=a Saved list link that moves the page off Beacons and nets cancels a beacon Listen waiting on the clock, as choosing another tab does, and opens Saved without saving it; fails_when=the cancel sits only in the tab click handler, so a link's tab change lets the dial jump with its "Listening for" line hidden; why_new=#242 review (owner: fix); seam=MapPanel/picker/radio mocked, Presets mocked with the real useRevealTab, real server clock with a fetch answering after a delay; no_claim=the real Presets link parsing (Presets tests)
    it("cancels a beacon Listen waiting on the clock when a Saved list link opens Saved", async () => {
      resetServerClock();
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((resolve) =>
              setTimeout(
                () => resolve(new Response(null, { status: 204, headers: { "x-server-ms": String(Date.now()) } })),
                500,
              ),
            ),
        ),
      );
      render(<ListenPage />);
      openStrip();
      radio.tune.mockClear();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      expect(screen.getByText("Checking the time with the server…")).toBeTruthy();
      act(() => fireEvent.click(screen.getByRole("button", { name: "presets link" })));
      expect(screen.getByRole("tab", { name: "Saved" }).getAttribute("aria-selected")).toBe("true");
      expect(localStorage.getItem("skywave.tab")).toBe("beacons");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(radio.tune).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    });

    // Value: protects=the tuning bar's receiver button only opens the drawer, so a beacon Listen waiting on the clock still tunes after it (#236: the strips left the drawer, owner: opening or closing it no longer cancels); fails_when=the bar's handler counts as a listener action again; why_new=#236 reverses the D15 rule this test used to check; seam=MapPanel/picker/radio mocked, real server clock with a fetch answering after a delay, IntersectionObserver faked; no_claim=real slot timing
    it("keeps a beacon Listen waiting on the clock when the bar's receiver button is pressed", async () => {
      resetServerClock();
      const report = fakeIntersectionObserver();
      vi.stubGlobal("scrollTo", vi.fn());
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((resolve) =>
              setTimeout(
                () => resolve(new Response(null, { status: 204, headers: { "x-server-ms": String(Date.now()) } })),
                500,
              ),
            ),
        ),
      );
      render(<ListenPage />);
      openStrip();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      expect(screen.getByText("Checking the time with the server…")).toBeTruthy();
      report(false);
      const bar = within(screen.getByRole("region", { name: "Tuning bar" }));
      act(() => fireEvent.click(bar.getByRole("button", { name: /, change receiver$/ })));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 14_100, mode: "cw" }));
      vi.unstubAllGlobals();
    });

    // Value: protects=a beacon Listen waiting on the clock still tunes after the letter of the mode already on, or a held letter, is pressed: neither is a listener action (#89 D4); fails_when=the mode keys call changeMode for the same mode or a key repeat, bumping the action count that drops the wait; why_new=the D4 page test checks only that no retune is sent; seam=MapPanel/picker/radio mocked, real server clock with a fetch answering after a delay; no_claim=what a different letter does to the wait (it is a real mode change, so it cancels, like the radios)
    it("keeps a waiting beacon Listen through the mode already on or a held letter", async () => {
      resetServerClock();
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((resolve) =>
              setTimeout(
                () => resolve(new Response(null, { status: 204, headers: { "x-server-ms": String(Date.now()) } })),
                500,
              ),
            ),
        ),
      );
      render(<ListenPage />);
      openStrip();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      expect(screen.getByText("Checking the time with the server…")).toBeTruthy();
      expect(document.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value).toBe("am");
      // AM is already on; L held down repeats.
      act(() => fireEvent.keyDown(document.body, { key: "a" }));
      act(() => fireEvent.keyDown(document.body, { key: "l", repeat: true }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 14_100, mode: "cw" }));
      vi.unstubAllGlobals();
    });

    // Value: protects=beacon Listen while the page's clock is unsure (here never measured, the computer's clock 8 s fast) says it's checking the time, asks the server, and picks the beacon actually on the air by the server's clock, not the one the computer's clock names; fails_when=Listen picks at once off an unsure clock, latching the wrong beacon; why_new=P4 TODO (owner: beacon Listen waits for a measurement); seam=MapPanel/picker/radio mocked, real server clock with a stubbed fetch; no_claim=how long the real route takes
    it("checks the time with the server before picking a beacon on an unsure clock", async () => {
      resetServerClock();
      vi.setSystemTime(NOW + 8_000);
      const start = performance.now();
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(null, { status: 204, headers: { "x-server-ms": String(NOW + performance.now() - start) } }),
        ),
      );
      render(<ListenPage />);
      openStrip();
      // By the computer's clock the next turn has begun: VE8AT on 14.100.
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to VE8AT on 14.100 MHz" })));
      expect(screen.getByText("Checking the time with the server…")).toBeTruthy();
      expect(radio.tune).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      // By the server's clock it's still 4U1UN's turn on that band.
      expect(screen.getByLabelText("map beacons").textContent).toBe("on, selected 4U1UN");
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 14_100, mode: "cw" }));
      expect(screen.queryByText("Checking the time with the server…")).toBeNull();
      vi.unstubAllGlobals();
    });

    // Value: protects=a beacon Listen's failed-list message opens the drawer, so "try again below" points at the Receiver field and Try again on screen: pressed while the list is still loading it stays shut, and opens when that list then fails; closing it while the message shows leaves it closed; pressed after the failure it opens at once (#236 review rounds 1-2, owner: open it); fails_when=the drawer opens only at press time (missing load-then-fail), opens while the list is only loading, reopens after the listener closes it, or never opens; why_new=the strips left the drawer in #236, so the drawer is no longer open when they're pressed; seam=list hook mocked; no_claim=real list outage
    it("opens the drawer for a beacon Listen once the receiver list has failed", () => {
      receiverList.data = undefined;
      receiverList.errorUpdatedAt = 0;
      const view = render(<ListenPage />);
      openStrip();
      const drawer = document.getElementById("receiver-drawer")!;
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      // Still loading: the message says to press Listen again, and the drawer stays shut.
      expect(drawer.hasAttribute("inert")).toBe(true);
      // The list then fails: the message points at Try again, and the drawer opens.
      receiverList.errorUpdatedAt = 1;
      view.rerender(<ListenPage />);
      expect(screen.getByText(/Paste a receiver address, or try again below\./)).toBeTruthy();
      expect(drawer.hasAttribute("inert")).toBe(false);
      // Closing it while the message shows leaves it closed.
      act(() => fireEvent.click(screen.getByRole("button", { name: "Change receiver" })));
      view.rerender(<ListenPage />);
      expect(drawer.hasAttribute("inert")).toBe(true);
      // Pressed again with the list already failed, it opens at once.
      act(() => fireEvent.click(screen.getByRole("button", { name: /^Listen to \S+ on 14\.100 MHz$/ })));
      expect(drawer.hasAttribute("inert")).toBe(false);
    });

    // Value: protects=a beacon Listen's late drawer open waits on its message being the one the status row shows: if a newer message (a receiver refusal) took the row before the list failed, the drawer stays shut rather than opening with nothing saying why (#236 review round 5, owner: fix); fails_when=the drawer opens whenever the list fails and the ask is set; why_new=the late open is new in #236; seam=list hook and radio mocked; no_claim=which message is newest otherwise (status-row tests)
    it("doesn't open the drawer when another message holds the status row", () => {
      receiverList.data = undefined;
      receiverList.errorUpdatedAt = 0;
      const view = render(<ListenPage />);
      openStrip();
      const drawer = document.getElementById("receiver-drawer")!;
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      radio.status = {
        state: "error",
        code: "busy",
        message: "kiwi.example is full.",
        host: "kiwi.example",
        port: 8073,
      };
      view.rerender(<ListenPage />);
      const message = () => document.querySelector(".status-message")?.textContent ?? "";
      expect(message()).toMatch(/kiwi\.example is full\./);
      receiverList.errorUpdatedAt = 1;
      view.rerender(<ListenPage />);
      expect(message()).toMatch(/kiwi\.example is full\./);
      expect(drawer.hasAttribute("inert")).toBe(true);
    });

    // Value: protects=closing the drawer leaves the status row as it was: a newer service message stays in front of a beacon Listen's older "still loading" message (it would hide, e.g., the GhostNet end-of-net prompt to free a volunteer's receiver) (#236 review round 4, owner: fix); fails_when=dropping the late-open ask touches the page message, so it becomes newest again; why_new=round 3 put the ask in the message; seam=list hook and radio mocked; no_claim=which message is newest otherwise (status-row tests)
    it("keeps a newer message in front when the drawer closes", () => {
      receiverList.data = undefined;
      receiverList.errorUpdatedAt = 0;
      const view = render(<ListenPage />);
      openStrip();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      const message = () => document.querySelector(".status-message")?.textContent ?? "";
      expect(message()).toMatch(/still loading/);
      const change = () => screen.getByRole("button", { name: "Change receiver" });
      act(() => fireEvent.click(change()));
      radio.status = {
        state: "error",
        code: "busy",
        message: "kiwi.example is full.",
        host: "kiwi.example",
        port: 8073,
      };
      view.rerender(<ListenPage />);
      expect(message()).toMatch(/kiwi\.example is full\./);
      act(() => fireEvent.click(change()));
      view.rerender(<ListenPage />);
      expect(message()).toMatch(/kiwi\.example is full\./);
    });

    // Value: protects=closing the drawer while a beacon Listen waits on the server clock counts as closed on purpose: when the wait ends with the list already failed, the drawer stays shut, though the failure message shows (owner, #236 review round 4); fails_when=only closes after the message count, so the drawer reopens; why_new=the late drawer open is new in #236; seam=list hook mocked, real server clock with a fetch answering after a delay; no_claim=real slot timing
    it("keeps the drawer shut when it was closed during the beacon Listen's clock wait", async () => {
      resetServerClock();
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((resolve) =>
              setTimeout(
                () => resolve(new Response(null, { status: 204, headers: { "x-server-ms": String(Date.now()) } })),
                500,
              ),
            ),
        ),
      );
      receiverList.data = undefined;
      receiverList.errorUpdatedAt = 1;
      render(<ListenPage />);
      openStrip();
      const drawer = document.getElementById("receiver-drawer")!;
      const change = () => screen.getByRole("button", { name: "Change receiver" });
      act(() => fireEvent.click(change()));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      expect(screen.getByText("Checking the time with the server…")).toBeTruthy();
      act(() => fireEvent.click(change())); // closed during the wait
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(screen.getByText(/Paste a receiver address, or try again below\./)).toBeTruthy();
      expect(drawer.hasAttribute("inert")).toBe(true);
      vi.unstubAllGlobals();
    });

    // Value: protects=closing the drawer while a beacon Listen's "still loading" message shows means a later failure of that list doesn't reopen it, though the message still turns to the failure text (owner, #236 review round 3); fails_when=the late-open flag survives a deliberate close, or closing clears the message itself; why_new=the late open on load-then-fail is new in #236; seam=list hook mocked; no_claim=real list outage
    it("keeps the drawer closed when it was closed while the list was still loading", () => {
      receiverList.data = undefined;
      receiverList.errorUpdatedAt = 0;
      const view = render(<ListenPage />);
      openStrip();
      const drawer = document.getElementById("receiver-drawer")!;
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      const change = () => screen.getByRole("button", { name: "Change receiver" });
      act(() => fireEvent.click(change())); // open: "still loading"
      expect(drawer.hasAttribute("inert")).toBe(false);
      act(() => fireEvent.click(change())); // and close it on purpose
      expect(drawer.hasAttribute("inert")).toBe(true);
      receiverList.errorUpdatedAt = 1;
      view.rerender(<ListenPage />);
      expect(screen.getByText(/Paste a receiver address, or try again below\./)).toBeTruthy();
      expect(drawer.hasAttribute("inert")).toBe(true);
    });

    // Value: protects=a waiting beacon Listen counts only what the listener does: Pick best moving on to its next receiver by itself doesn't drop it, and neither does opening and closing the drawer (#236, owner); fails_when=every receiver tune counts (tuneReceiver bumps), or "change" counts as a listener action again; why_new=round 4 adversarial review (owner: fix it), drawer rule reversed by #236; seam=MapPanel/picker/radio mocked, real server clock with a fetch that never answers; no_claim=none beyond protects
    it("lets a run's own next receiver pass, and opening and closing the drawer", async () => {
      resetServerClock();
      vi.stubGlobal(
        "fetch",
        vi.fn(() => new Promise<Response>(() => {})),
      );
      const page = render(<ListenPage />);
      openStrip();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen" })));
      const first = (radio.tune.mock.calls as unknown as [{ host: string; port: number }][])[0]![0];
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      // The run moves on by itself while the beacon Listen waits.
      radio.status = { state: "error", code: "busy", message: "full", host: first.host, port: first.port };
      page.rerender(<ListenPage />);
      expect(radio.tune).toHaveBeenCalledTimes(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 14_100, mode: "cw" }));
      // Again, opening and closing the drawer while it waits: the wait still tunes.
      const tunes = radio.tune.mock.calls.length;
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Change receiver" })));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Change receiver" })));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(radio.tune.mock.calls.length).toBe(tunes + 1);
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 14_100, mode: "cw" }));
      vi.unstubAllGlobals();
    });

    // Value: protects=two beacon Listen clicks while the clock check is pending tune only the latest band, once, so an earlier click can't tune a receiver after the later one; fails_when=the ticket guard is dropped and every waiting click tunes when the check ends; why_new=the unsure-clock test clicks once; seam=MapPanel/picker/radio mocked, real server clock with a fetch that never answers; no_claim=how long the real route takes
    it("tunes only the latest beacon Listen clicked while checking the time", async () => {
      resetServerClock();
      vi.setSystemTime(NOW + 8_000);
      vi.stubGlobal(
        "fetch",
        vi.fn(() => new Promise<Response>(() => {})),
      );
      render(<ListenPage />);
      openStrip();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to VE8AT on 14.100 MHz" })));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 18.110 MHz" })));
      expect(radio.tune).not.toHaveBeenCalled();
      // No answer: both waits give up together, and only the second click picks.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(radio.tune).toHaveBeenCalledTimes(1);
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 18_110, mode: "cw" }));
      expect(screen.queryByText("Checking the time with the server…")).toBeNull();
      vi.unstubAllGlobals();
    });

    // Value: protects=a beacon NCDXF lists as off the air is marked in the strip ("Listed off the air" and its note, tied to its Listen for screen readers), the map is told to dim it, and its Listen still tunes it in CW so a listener can report it back on the air (owner); other rows are unmarked; fails_when=the strip ignores the official status, the mark isn't described to the Listen, the map isn't told, or Listen on an OFF beacon is blocked; why_new=issue #69 v1 (owner: ask, marked as off); seam=useBeaconStatus, MapPanel, picker and radio mocked, real BeaconStrip; no_claim=how the dimmed map looks (map style)
    // Value: protects=a beacon RBN didn't spot all yesterday is marked in the strip ("Not spotted by RBN yesterday." and an invitation to report it, tied to its Listen), dimmed on the map with NCDXF's own, and still listenable; a beacon both off and unspotted gets both lines and one invitation; a day older than yesterday is named by date; fails_when=the RBN mark is missing, says "yesterday" for an older day, duplicates the invitation, isn't sent to the map, or blocks Listen; why_new=issue #69 v2 (owner: mark only, like v1); seam=useBeaconStatus/useRbnQuiet, MapPanel, picker and radio mocked, real BeaconStrip; no_claim=RBN's accuracy
    it("marks a beacon RBN didn't spot, and still listens to it", () => {
      beaconsOff.current = new Map([["YV5B", null]]);
      const zero = { spots: 0, usual: null };
      rbnQuiet.current = {
        day: "2026-11-17",
        quiet: new Map([
          ["4U1UN", zero],
          ["YV5B", zero],
        ]),
      };
      const page = render(<ListenPage />);
      openStrip();
      const quiet = screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" });
      expect(quiet.closest("tr")!.getAttribute("data-quiet")).toBe("true");
      expect(document.getElementById(quiet.getAttribute("aria-describedby")!)!.textContent).toBe(
        "Not spotted by RBN yesterday. Heard it anyway? Answer the question after its turn.",
      );
      const both = screen.getByRole("button", { name: "Listen to YV5B on 18.110 MHz" });
      expect(document.getElementById(both.getAttribute("aria-describedby")!)!.textContent).toBe(
        "Listed off the air by NCDXF. Not spotted by RBN yesterday. Heard it anyway? Answer the question after its turn; NCDXF wants to know.",
      );
      expect(screen.getByLabelText("map beacons off").textContent!.split(" ").sort()).toEqual(["4U1UN", "YV5B"]);
      act(() => fireEvent.click(quiet));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 14_100, mode: "cw" }));
      rbnQuiet.current = { day: "2026-11-16", quiet: new Map([["4U1UN", zero]]) };
      page.rerender(<ListenPage />);
      expect(
        screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" }).closest("tr")!.textContent,
      ).toContain("Not spotted by RBN on 16 Nov.");
    });

    // Value: protects=a barely-spotted beacon gets its own line with its count and usual, dimmed and still listenable, and a zero-spot beacon keeps today's line; fails_when=the two cases share wording, the count is missing, or Listen is blocked; why_new=barely-spotted beacons (#218); seam=useRbnQuiet mocked, real BeaconStrip; no_claim=RBN's accuracy
    it("marks a beacon RBN barely spotted with its count and usual, and still listens to it", () => {
      rbnQuiet.current = {
        day: "2026-11-17",
        quiet: new Map([
          ["4U1UN", { spots: 0, usual: 1918 }],
          ["OA4B", { spots: 6, usual: 1650 }],
          ["YV5B", { spots: 1, usual: null }],
        ]),
      };
      render(<ListenPage />);
      openStrip();
      const text = (call: string, mhz: string) => {
        const button = screen.getByRole("button", { name: `Listen to ${call} on ${mhz} MHz` });
        expect(button.closest("tr")!.getAttribute("data-quiet")).toBe("true");
        return document.getElementById(button.getAttribute("aria-describedby")!)!.textContent;
      };
      expect(text("OA4B", "21.150")).toBe(
        "Spotted only 6 times by RBN yesterday (usually about 1,700). Heard it anyway? Answer the question after its turn.",
      );
      expect(text("YV5B", "18.110")).toBe(
        "Spotted only once by RBN yesterday. Heard it anyway? Answer the question after its turn.",
      );
      expect(text("4U1UN", "14.100")).toBe(
        "Not spotted by RBN yesterday. Heard it anyway? Answer the question after its turn.",
      );
      expect(screen.getByLabelText("map beacons off").textContent!.split(" ").sort()).toEqual(["4U1UN", "OA4B", "YV5B"]);
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to OA4B on 21.150 MHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 21_150, mode: "cw" }));
    });

    it("marks a beacon listed off the air, and still listens to it", () => {
      beaconsOff.current = new Map([["YV5B", "The beacon is off the air temporarily."]]);
      render(<ListenPage />);
      openStrip();
      const off = screen.getByRole("button", { name: "Listen to YV5B on 18.110 MHz" }) as HTMLButtonElement;
      expect(off.closest("tr")!.getAttribute("data-off")).toBe("true");
      expect(off.closest("tr")!.textContent).toContain(
        "Listed off the air. The beacon is off the air temporarily. Heard it anyway? Answer the question after its turn; NCDXF wants to know.",
      );
      expect(document.getElementById(off.getAttribute("aria-describedby")!)!.textContent).toContain(
        "Listed off the air",
      );
      expect(screen.getByLabelText("map beacons off").textContent).toBe("YV5B");
      const on = screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" });
      expect(on.closest("tr")!.textContent).not.toContain("off the air");
      expect(on.getAttribute("aria-describedby")).toBeNull();
      act(() => fireEvent.click(off));
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 18_110, mode: "cw" }));
      expect(screen.getByLabelText("map beacons").textContent).toBe("on, selected YV5B");
    });

    // Value: protects=the strip shows the beacon on each band now and turns on the map's beacon layer; Listen tunes the band in CW through Pick best with receivers ranked for that beacon (not the strongest or nearest), and the map gets the pick for its path; fails_when=Listen tunes another frequency or mode, ranks by SNR, bypasses Pick best, or the map isn't told; why_new=beacon mode (#59); seam=MapPanel/picker/radio mocked, real BeaconStrip and ranking; no_claim=what the map draws (ReceiverMap tests)
    it("listens to a beacon through a receiver placed to hear it", () => {
      render(<ListenPage />);
      expect(screen.getByLabelText("map beacons").textContent).toBe("off");
      openStrip();
      expect(screen.getByLabelText("map beacons").textContent).toBe("on, selected none");
      expect(screen.getByText(/next change in 7 s/)).toBeTruthy();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      expect(radio.tune).toHaveBeenLastCalledWith({
        host: "london.example",
        port: 8076,
        freqKhz: 14_100,
        mode: "cw",
        source: "list",
      });
      expect(screen.getByLabelText("map beacons").textContent).toBe("on, selected 4U1UN");

      // At the slot boundary 4U1UN moves up to 18.110 and the rows move with it.
      act(() => vi.advanceTimersByTime(7_100));
      expect(screen.getByRole("button", { name: "Listen to 4U1UN on 18.110 MHz" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Listen to VE8AT on 14.100 MHz" })).toBeTruthy();

      // Closing the strip ends beacon mode and the pick.
      const details = document.querySelector<HTMLDetailsElement>("details.beacons")!;
      details.open = false;
      act(() => fireEvent(details, new Event("toggle")));
      expect(screen.getByLabelText("map beacons").textContent).toBe("off");
    });

    // Value: protects=a beacon Listen while a receiver plays, with nothing in the list able to tune it, still moves what plays to the beacon frequency in CW instead of leaving the dial and the audio apart; fails_when=a failed run leaves the old tuning playing; why_new=beacon mode (#59); seam=radio mocked; no_claim=none
    it("retunes what plays when no listed receiver can take the beacon", () => {
      receiverList.data = { receivers: [{ ...london, maxKhz: 10_000 }] };
      const view = render(<ListenPage />);
      fireEvent.change(screen.getByLabelText("Receiver"), { target: { value: "other.example" } });
      fireEvent.click(screen.getByRole("button", { name: "Listen" }));
      radio.status = { state: "listening", host: "other.example", port: 8073, freqKhz: 10_000, mode: "am" };
      view.rerender(<ListenPage />);
      radio.tune.mockClear();
      radio.retune.mockClear();
      openStrip();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      act(() => vi.advanceTimersByTime(200));
      expect(radio.tune).not.toHaveBeenCalled();
      expect(radio.retune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 14_100, mode: "cw" }));
    });

    // Value: protects=the header strip carries only the receiver and "change", so Listen is the one action in that row (#175); fails_when=a feature link is added back to .tuned-to; why_new=design critique 2026-11-27: three equal amber links beside Listen; seam=none; no_claim=does not measure how many listeners find GhostNet afterwards
    // Value: protects=the beacon and GhostNet strips render outside #receiver-drawer, in the Beacons and nets tab (#242); fails_when=either strip is put back in the drawer or leaves its tab's panel; why_new=D15 is reversed, nothing checks where the strips live; seam=page render with the drawer shut; no_claim=beacon timing or ranking
    it("keeps the header to the receiver and change, with both strips in their own section", () => {
      render(<ListenPage />);
      const strip = document.querySelector<HTMLElement>(".tuned-to")!;
      expect(
        within(strip)
          .getAllByRole("button")
          .map((b) => b.getAttribute("aria-label") ?? b.textContent),
      ).toEqual(["Change receiver"]);
      const drawer = document.getElementById("receiver-drawer")!;
      expect(drawer.hasAttribute("inert")).toBe(true);
      expect(drawer.querySelector("details.beacons, details.ghostnet")).toBeNull();
      // In the Beacons and nets tab's panel, both strips shut.
      const body = document.getElementById("listen-panel-beacons")!;
      const beacons = body.querySelector<HTMLDetailsElement>("details.beacons")!;
      const ghostNet = body.querySelector<HTMLDetailsElement>("details.ghostnet")!;
      expect(body.hidden).toBe(false);
      expect([beacons.open, ghostNet.open]).toEqual([false, false]);

      openSectionStrip("beacons");
      expect(drawer.hasAttribute("inert")).toBe(true);
      expect(screen.getByLabelText("map beacons").textContent).toBe("on, selected none");
      expect(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })).toBeTruthy();
      // Folded, GhostNet's summary still carries its status tail.
      expect(ghostNet.querySelector(".ghostnet-tail")!.textContent).toMatch(/on now|next in/);
      openSectionStrip("ghostnet");
      expect(ghostNet.open).toBe(true);

      // Another tab hides the panel, and this tab then carries the GhostNet tail.
      const tab = screen.getByRole("tab", { name: "Beacons and nets" });
      openTab("Saved");
      expect(body.hidden).toBe(true);
      expect(tab.textContent).toMatch(/^Beacons and nets · (.+ on now|next in .+)/);
      openTab("Beacons and nets");
      expect(body.hidden).toBe(false);
      expect(tab.textContent).toBe("Beacons and nets");
    });

    /** Listens to 4U1UN on 14.100 through London, then waits for its next full turn (12:03:00) to be asked about. */
    function beaconPrompt() {
      // The prompt's gap and close counts, which earlier tests' prompts (at real times) would set.
      sessionStorage.clear();
      const view = render(<ListenPage />);
      openSectionStrip("beacons");
      act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
      radio.status = { state: "listening", host: london.host, port: london.port, freqKhz: 14_100, mode: "cw" };
      radio.heardAudio = true;
      view.rerender(<ListenPage />);
      // Audio from 12:00:03 leaves too little of this turn; the next one ends 12:03:10, asked 1.5 s later.
      act(() => vi.advanceTimersByTime(190_000));
      return view;
    }
    const question = () => screen.getByText(/Did you hear 4U1UN/);
    const statusLine = () => document.querySelector(".switch-prompt")!;

    // Value: protects=a beacon question that appears while the listener is busy (typing in the frequency field, using the volume slider or the dial's SVG slider, or a pointer pressed) doesn't scroll the page then, nor in the same instant they stop (a click or drag would be lost or moved, a Stop included), and scrolls into view once soon after they're free; a slider that keeps focus after use counts as free once left alone for 1.5 s, and a press whose release the page never sees (a context menu, leaving the window) stops counting (owner, #236 review rounds 3-5 and the final review); fails_when=PromptRow scrolls while something busy has focus, a slider is in use or a pointer is down, misses the SVG dial, treats a slider's focus alone as busy, keeps a press stuck after a context menu or window blur, never scrolls later, or scrolls twice; why_new=the scroll into view is new in #236; seam=scrollIntoView stubbed (jsdom has none), pointer, input and key events fired on the document, window blur fired, real prompt hook and BeaconStrip; no_claim=a dropdown (the page's only select can't take focus in this setup; same check as the textarea), a real browser's focus rules on click (Safari doesn't focus range inputs: the pointer check covers that), contenteditable, a real drag's event stream
    it.each<[string, () => { tick?: () => void; release: () => void }]>([
      [
        "typing in the frequency field",
        () => {
          const el = screen.getByLabelText("Frequency in kilohertz") as HTMLInputElement;
          act(() => el.focus());
          return { release: () => act(() => el.blur()) };
        },
      ],
      [
        "using the volume slider, which keeps focus after",
        () => {
          const el = screen.getByLabelText("Volume") as HTMLInputElement;
          act(() => el.focus());
          // Stopping use leaves focus on the slider: it counts as free once left alone.
          return { tick: () => fireEvent.input(el), release: () => {} };
        },
      ],
      [
        "using the tuning dial, which keeps focus after",
        () => {
          const el = screen.getByRole("slider", { name: "Tuning dial" }) as unknown as SVGElement;
          act(() => el.focus());
          expect(document.activeElement).toBe(el);
          // A key the dial ignores: a real arrow would retune and end the beacon pick.
          return { tick: () => fireEvent.keyDown(el, { key: "Shift" }), release: () => {} };
        },
      ],
      [
        "pressing the pointer",
        () => {
          fireEvent.pointerDown(document.body);
          return { release: () => fireEvent.pointerUp(document.body) };
        },
      ],
      [
        "pressing the pointer, released into a context menu",
        () => {
          fireEvent.pointerDown(document.body);
          return { release: () => fireEvent.contextMenu(document.body) };
        },
      ],
      [
        "pressing the pointer, released in another window",
        () => {
          fireEvent.pointerDown(document.body);
          return { release: () => fireEvent.blur(window) };
        },
      ],
    ])("waits to scroll to a beacon question while the listener is %s", (_, busy) => {
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      try {
        sessionStorage.clear();
        const view = render(<ListenPage />);
        openSectionStrip("beacons");
        act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
        radio.status = { state: "listening", host: london.host, port: london.port, freqKhz: 14_100, mode: "cw" };
        radio.heardAudio = true;
        view.rerender(<ListenPage />);
        const { tick, release } = busy();
        // Busy throughout, a second at a time (a slider being moved now and then).
        const busyFor = (ms: number) => {
          for (let t = 0; t < ms; t += 1_000) {
            tick?.();
            act(() => vi.advanceTimersByTime(1_000));
          }
        };
        busyFor(190_000);
        const line = question().closest(".beacons-prompt-line");
        expect(line).not.toBeNull();
        const scrolls = () => scroll.mock.contexts.filter((el) => el === line).length;
        expect(scrolls()).toBe(0);
        busyFor(2_000);
        expect(scrolls()).toBe(0);
        release();
        // Not in the instant they let go (mid-click), but soon after (a slider: 1.5 s after its last use).
        expect(scrolls()).toBe(0);
        act(() => vi.advanceTimersByTime(2_100));
        expect(scrolls()).toBe(1);
        act(() => vi.advanceTimersByTime(5_000));
        expect(scrolls()).toBe(1);
      } finally {
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
        fireEvent.pointerUp(document.body);
      }
    });

    // Value: protects=a beacon question asked in the strip, which sits below the World map (#236), is scrolled into view when it appears, only as far as needed, and not again while it stays (owner, #236 review round 2); fails_when=PromptRow stops scrolling, scrolls something else, uses a block that jumps the page, or rescrolls on every render; why_new=the strip left the drawer near the top of the page; seam=scrollIntoView stubbed (jsdom has none), real prompt hook and BeaconStrip; no_claim=how the browser animates it
    it("scrolls a beacon question in the strip into view when it appears", () => {
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      try {
        beaconPrompt();
        const q = question();
        const line = q.closest(".beacons-prompt-line");
        expect(line).not.toBeNull();
        expect(scroll.mock.contexts.filter((el) => el === line)).toHaveLength(1);
        expect(scroll.mock.calls.find((_, i) => scroll.mock.contexts[i] === line)![0]).toMatchObject({
          block: "nearest",
        });
        act(() => vi.advanceTimersByTime(2_000));
        expect(scroll.mock.contexts.filter((el) => el === line)).toHaveLength(1);
      } finally {
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
    });

    // Value: protects=a beacon question with the strip open is asked inside the strip, in the row right under the band it's about, and not also on the status line; answering it works as before and the thanks and focus stay in the strip, and the beacon Listen's pick context rides along, chosen before the slot asked about (#61); fails_when=the prompt shows in both places, under the wrong row, answers/focus jump back to the status row, the context is dropped or made after the slot, or thanks given in the strip vanish when another tab is shown instead of falling back to the status line (#236, #242); why_new=beacon prompt placement (owner), fold fallback for thanks added in #236; seam=submitReport mocked, real prompt hook and BeaconStrip; no_claim=the prompt's own behaviour (hook and component tests), the server's checks of the context (reports.test)
    it("asks about a beacon under its row in the open strip, not on the status line", () => {
      beaconPrompt();
      const q = question();
      expect(q.closest(".beacons")).not.toBeNull();
      expect(statusLine().textContent).not.toMatch(/Did you hear/);
      const row = q.closest("tr")!.previousElementSibling!;
      expect(row.querySelector("th")!.textContent).toBe("14.100");
      expect(q.closest("[role=status]")).not.toBeNull();

      act(() => fireEvent.click(screen.getByRole("button", { name: "Heard" })));
      expect(submitReport).toHaveBeenLastCalledWith(
        expect.objectContaining({ tx: expect.objectContaining({ kind: "beacon", name: "4U1UN" }) }),
        "heard",
        "",
        // Beacon Listen went through Pick best: how it chose London rides along (#61).
        expect.objectContaining({
          pickSource: "beacon",
          freqKhz: 14_100,
          rankPos: 0,
          candidates: expect.arrayContaining([`${london.host.toLowerCase()}:${london.port}`]),
        }),
      );
      const [prompt, , , pick] = submitReport.mock.lastCall!;
      expect(pick.pickedAtMs).toBeLessThan(prompt.tx.slotStartMs);
      expect(screen.getByText("Thanks for the report.").closest(".beacons")).not.toBeNull();
      expect(statusLine().textContent).not.toMatch(/Thanks/);
      expect(document.activeElement).toBe(document.querySelector("details.beacons > summary"));
      // Another tab hides the strip, so its thanks fall back to the status line (#236, #242), and come back with the tab.
      openTab("Saved");
      expect(statusLine().textContent).toMatch(/Thanks for the report\./);
      openTab("Beacons and nets");
      expect(statusLine().textContent).not.toMatch(/Thanks/);
      expect(screen.getByText("Thanks for the report.").closest(".beacons")).not.toBeNull();
    });

    // Value: protects=a beacon Listen made while the receiver list is missing (so no run starts) drops the earlier beacon's choice on that band, so the next beacon's answer isn't credited to a ranking made for another beacon; fails_when=listenToBeacon leaves the hook's choice when receivers is undefined; why_new=round-2 edge cases (native adversarial, #74); seam=submitReport and the list hook mocked, real prompt hook and BeaconStrip; no_claim=the server's checks (reports.test)
    it("sends no pick context for a beacon Listened to while the list was missing", () => {
      const view = beaconPrompt();
      act(() => fireEvent.click(screen.getByRole("button", { name: "Heard" })));
      // The list goes missing; Listen to whichever beacon is on 14.100 now.
      const list = receiverList.data;
      receiverList.data = undefined;
      view.rerender(<ListenPage />);
      const next = screen.getByRole("button", { name: /^Listen to \S+ on 14\.100 MHz$/ });
      const call = next.getAttribute("aria-label")!.match(/^Listen to (\S+)/)![1]!;
      act(() => fireEvent.click(next));
      // The list comes back (the page asks only about listed receivers).
      receiverList.data = list;
      view.rerender(<ListenPage />);
      // Questions are at least 10 minutes apart (PROMPT_GAP_MS); then its next turn.
      act(() => vi.advanceTimersByTime(10 * 60_000 + 190_000));
      act(() => fireEvent.click(screen.getByRole("button", { name: "Heard" })));
      expect(submitReport).toHaveBeenLastCalledWith(
        expect.objectContaining({ tx: expect.objectContaining({ kind: "beacon", name: call }) }),
        "heard",
        "",
        undefined,
      );
    });

    // Value: protects=the status-line prompts still reach the listener: another tab shown sends the beacon reception prompt to the status line; fails_when=the prompt renders inside a hidden tab panel and nobody sees it; why_new=promptInStrip assumed the drawer, then the fold, now the tab (#242); seam=useReceptionPrompt + tab state; no_claim=when the prompt is asked
    it("keeps a beacon question on the status line while another tab is shown", () => {
      beaconPrompt();
      openTab("Find a station");
      expect(question().closest(".switch-prompt")).not.toBeNull();
      expect(document.querySelector(".beacons")!.textContent).not.toMatch(/Did you hear/);
      // The drawer has no say any more (#236): opening it leaves the question where it is.
      act(() => fireEvent.click(screen.getByRole("button", { name: "Change receiver" })));
      expect(question().closest(".switch-prompt")).not.toBeNull();
      // Back in view, it moves back under its row.
      openTab("Beacons and nets");
      expect(question().closest(".beacons")).not.toBeNull();
      expect(statusLine().textContent).not.toMatch(/Did you hear/);
    });

    describe("following the picked beacon", () => {
      const watchLine = () => document.querySelector(".beacons-watch");
      /** The band row the line (or prompt) sits under. */
      const rowAbove = (el: Element) => el.closest("tr")!.previousElementSibling!.querySelector("th")!.textContent;
      const pickedRow = () => document.querySelector(".beacons-strip tr[data-picked]");
      const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

      // Value: protects=after Listen the strip says, under the picked band's row, when the beacon is on air, that its first turn was missed (receiver connect outlasts the 1.5 s allowance) and when it's back, a countdown to its next turn on the server clock, and then the prompt in that same place; the picked beacon stays marked as it moves up the bands; fails_when=the line is missing, in the wrong row, shows the wrong state or countdown, the mark drops off when the beacon leaves the band, or the prompt shows alongside the line; why_new=beacon watch line (owner); seam=MapPanel/radio mocked, real strip, hook and clock; no_claim=audio timing (latency is a constant)
      it("says when the picked beacon is on, missed and next, then asks in the same place", () => {
        sessionStorage.clear();
        const view = render(<ListenPage />);
        openSectionStrip("beacons");
        act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
        // 12:00:03: its turn is on, but no audio yet, so this turn won't be asked about.
        expect(watchLine()!.textContent).toBe(
          "4U1UN on air now. Listen for the callsign, then four dashes. · no question this time",
        );
        expect(rowAbove(watchLine()!)).toBe("14.100");
        expect(pickedRow()!.querySelector("th")!.textContent).toBe("14.100");

        // Audio arrives at once, too late in the turn to count (12:00:03 + 1.5 s leaves 5.5 s).
        radio.status = { state: "listening", host: london.host, port: london.port, freqKhz: 14_100, mode: "cw" };
        radio.heardAudio = true;
        view.rerender(<ListenPage />);
        advance(7_100);
        // 12:00:10: missed; back at 12:03:00.
        expect(watchLine()!.textContent).toBe("Missed the start; 4U1UN is back in 2:50.");
        expect(rowAbove(watchLine()!)).toBe("14.100");
        // The beacon has moved up to 18.110, still marked; the 14.100 row has moved on.
        expect(pickedRow()!.querySelector("th")!.textContent).toBe("18.110");
        expect(pickedRow()!.textContent).toMatch(/picked/);
        // The countdown runs.
        advance(50_000);
        expect(watchLine()!.textContent).toBe("Missed the start; 4U1UN is back in 2:00.");

        // 12:03:00: on again, and this turn plays in full: the one asked about, so no note.
        advance(120_000);
        expect(watchLine()!.textContent).toBe("4U1UN on air now. Listen for the callsign, then four dashes.");
        // 12:03:10: the turn has ended, and its end hasn't reached the listener yet. The next
        // turn won't be asked about (one question per channel), but a question is on its way,
        // so the line doesn't say "no question this time" for these 1.5 s.
        advance(10_000);
        expect(watchLine()!.textContent).toBe("Listening for 4U1UN: next on 14.100 in 2:50");
        // 1.5 s later the prompt takes the line's place.
        advance(1_500);
        const q = screen.getByText(/Did you hear 4U1UN/);
        expect(rowAbove(q)).toBe("14.100");
        expect(watchLine()).toBeNull();
      });

      /** Listens to 4U1UN through London from 12:00:03 with this tab's prompt counts, and returns at 12:00:10. */
      function listenWithCounts(counts: { lastShownMs: number; dismissals: number }) {
        sessionStorage.setItem("skywave.receptionPrompt", JSON.stringify(counts));
        const view = render(<ListenPage />);
        openSectionStrip("beacons");
        act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
        radio.status = { state: "listening", host: london.host, port: london.port, freqKhz: 14_100, mode: "cw" };
        radio.heardAudio = true;
        view.rerender(<ListenPage />);
        advance(7_100);
      }

      // Value: protects=when the 10-minute gap after an earlier question holds back the beacon's next turn, the line says no question will come rather than counting down as if one will, and drops the note once the turn it shows is the one asked about; fails_when=the countdown implies a question the limits hold back; why_new=owner: say when no question will come; seam=sessionStorage counts, fake clock; no_claim=the gap itself (hook tests)
      it("says no question this time while the prompt gap holds the next turn back", () => {
        // A question answered at 11:58:00: none before 12:08:00, so not about the 12:03:00 turn.
        listenWithCounts({ lastShownMs: NOW - 2 * 60_000 - 3_000, dismissals: 0 });
        expect(watchLine()!.textContent).toBe("Missed the start; 4U1UN is back in 2:50 · no question this time.");
        // 12:06:10: the 12:09:00 turn is the one it will ask about.
        advance(6 * 60_000);
        expect(watchLine()!.textContent).toBe("Listening for 4U1UN: next on 14.100 in 2:50");
      });

      // Value: protects=after two closes in this tab the line says questions are off, on every turn; fails_when=it still counts down as if a question will come; why_new=owner: say when no question will come; seam=sessionStorage counts; no_claim=none
      it("says questions are off after two closes in this tab", () => {
        listenWithCounts({ lastShownMs: 0, dismissals: 2 });
        expect(watchLine()!.textContent).toBe(
          "Missed the start; 4U1UN is back in 2:50 · questions are off in this tab.",
        );
        advance(170_000);
        expect(watchLine()!.textContent).toBe(
          "4U1UN on air now. Listen for the callsign, then four dashes. · questions are off in this tab",
        );
      });

      // Value: protects=while the picked receiver is still connecting (no audio yet) the line says Connecting… instead of "no question this time", which isn't known until audio starts; once audio starts the note is decided as before; fails_when=a connecting receiver reads as "no question", or Connecting… lingers after audio; why_new=owner: connecting state on the first turn; seam=radio mocked (status, heardAudio), real strip, hook and clock; no_claim=the tune itself
      it("says Connecting… instead of no question while the receiver connects", () => {
        sessionStorage.clear();
        const view = render(<ListenPage />);
        openSectionStrip("beacons");
        act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
        radio.status = { state: "connecting", host: london.host, port: london.port, freqKhz: 14_100, mode: "cw" };
        view.rerender(<ListenPage />);
        expect(watchLine()!.textContent).toBe(
          "4U1UN on air now. Listen for the callsign, then four dashes. · Connecting…",
        );
        expect(watchLine()!.textContent).not.toMatch(/no question/);

        // Audio at 12:00:05: this turn won't count (3.5 s), so now it's decided: no question this time.
        advance(2_000);
        radio.status = { state: "listening", host: london.host, port: london.port, freqKhz: 14_100, mode: "cw" };
        radio.heardAudio = true;
        view.rerender(<ListenPage />);
        expect(watchLine()!.textContent).toBe(
          "4U1UN on air now. Listen for the callsign, then four dashes. · no question this time",
        );
      });

      // Value: protects=the pick (and its line and mark) ends when the listener changes receiver themselves, as it does on a retune off the band; fails_when=a stale pick keeps a line or prompt about a beacon the listener walked away from; why_new=beacon watch line (owner: until retune or receiver change); seam=as above; no_claim=none
      it("drops the pick when the listener changes receiver or retunes", () => {
        render(<ListenPage />);
        openSectionStrip("beacons");
        act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
        expect(pickedRow()).not.toBeNull();
        act(() => fireEvent.click(screen.getByRole("button", { name: "map listen" })));
        expect(pickedRow()).toBeNull();
        expect(watchLine()).toBeNull();

        act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to 4U1UN on 14.100 MHz" })));
        expect(pickedRow()).not.toBeNull();
        act(() => fireEvent.click(screen.getByRole("button", { name: "Listen to YV5B on 18.110 MHz" })));
        // Another beacon picked: the first one's mark goes.
        expect(pickedRow()!.textContent).toMatch(/YV5B/);
        // A retune off the band.
        act(() => presetSelect.current!({ freqKhz: 9_580, mode: "am" }));
        expect(pickedRow()).toBeNull();
      });
    });
  });

  // Value: protects=the Decode choice asks for (and turns off) each decoder, and the panel with its text shows only while one is on, titled for its mode; fails_when=a choice isn't wired to setDecode with its mode, or the panel shows with decoding off; why_new=RTTY decoding (#92), one choice for two modes (#216); seam=useRadio mocked; no_claim=the decoder itself (radio tests) or the hook (use-radio tests)
  it("turns decoding on and off from the Decode choice, showing the panel only while on", () => {
    const { rerender } = render(<ListenPage />);
    expect(screen.queryByRole("region", { name: "Decoded RTTY" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "USB" }));
    expect((screen.getByRole("radio", { name: "Off" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "RTTY" }));
    expect(radio.setDecode).toHaveBeenLastCalledWith({ mode: "rtty" });
    radio.decodeState = { mode: "rtty", state: "locked", markHz: 2125, reverse: false };
    radio.decoded = "CQ DE W1AW";
    radio.decodeModes = ["rtty", "navtex"];
    rerender(<ListenPage />);
    expect(screen.getByLabelText("Decoded text").textContent).toBe("CQ DE W1AW");
    fireEvent.click(screen.getByRole("radio", { name: "NAVTEX" }));
    expect(radio.setDecode).toHaveBeenLastCalledWith({ mode: "navtex" });
    radio.decodeState = { mode: "navtex", state: "searching", reverse: false };
    radio.decoded = "";
    rerender(<ListenPage />);
    expect(screen.getByRole("region", { name: "Decoded NAVTEX" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Off" }));
    expect(radio.setDecode).toHaveBeenLastCalledWith(null);
  });

  // Value: protects=#217 the map gets a NAVTEX layer only while the NAVTEX decoder is on, carrying the NAVTEX frequency the dial is on (null off all three), the letter of the last message the type filter shows (final review D13), and the frequency and receiver position that message came in with (review D6/D7), and the decode panel names each message's station from its own origin, even while the decoder shows an error; fails_when=the page passes the dial (516.3) rather than the channel (518), takes the first header's letter, names or rings a message for the dial or receiver now rather than where it came in, renames one when a list refresh drops its receiver (final review D9), rings a message the filter hides, drops names while the decoder errs, or keeps the layer with RTTY on; why_new=ship coverage audit: page.tsx's navtexLayer wiring had no test (MapPanel mocked without navtex); seam=MapPanel and useRadio mocked (decodedOrigins as use-radio gives it); no_claim=the map's drawing (model and adapter tests), where use-radio says text came from (use-radio tests)
  it("hands the map and decode panel the NAVTEX layer while NAVTEX decodes", () => {
    const elsewhere = { host: "far.example", port: 8073 };
    receiverList.data = { receivers: [{ ...listed, lat: 51.5, lon: -0.1 }] };
    radio.status = { state: "listening", host: listed.host, port: listed.port, freqKhz: 7_000, mode: "usb" };
    radio.decodeModes = ["rtty", "navtex"];
    radio.decodeState = { mode: "rtty", state: "locked", markHz: 2125, reverse: false };
    radio.decoded = "ZCZC OA01\nX\nNNNN\nZCZC KE02\nFAIR\n";
    // Neither came in on a NAVTEX frequency: the first unknown, the second on 7000.
    radio.decodedOrigins = [null, { host: listed.host, port: listed.port, freqKhz: 7_000 }];
    const view = render(<ListenPage />);
    const layer = () => screen.getByLabelText("map navtex").textContent;
    const headers = () =>
      [...screen.getByLabelText("Decoded text").querySelectorAll(".navtex-header")].map((e) => e.textContent);
    expect(layer()).toBe("off");
    radio.decodeState = { mode: "navtex", state: "locked", reverse: false };
    view.rerender(<ListenPage />);
    expect(JSON.parse(layer()!)).toEqual({ khz: null, heard: "K", heardKhz: null, place: { lat: 51.5, lon: -0.1 } });
    // Tuning 518 renames nothing already in.
    act(() => fireEvent.click(screen.getByRole("button", { name: "518 kHz" })));
    view.rerender(<ListenPage />);
    expect(JSON.parse(layer()!)).toEqual({ khz: 518, heard: "K", heardKhz: null, place: { lat: 51.5, lon: -0.1 } });
    expect(headers().at(-1)).toBe("Station K · Weather forecast · No. 02");
    // A message the service sent on 518 is 518's: ringed and named for this receiver.
    radio.decoded += "NNNN\nZCZC KE03\nRAIN\n";
    radio.decodedOrigins = [...radio.decodedOrigins, { host: listed.host, port: listed.port, freqKhz: 516.3 }];
    view.rerender(<ListenPage />);
    expect(JSON.parse(layer()!)).toEqual({ khz: 518, heard: "K", heardKhz: 518, place: { lat: 51.5, lon: -0.1 } });
    expect(headers().at(-1)).toBe("Station K (Niton, UK) · Weather forecast · No. 03");
    // The decoder errs: the panel keeps the names; the map layer goes.
    radio.decodeState = { mode: "navtex", state: "error", reverse: false, message: "The decoder stopped." };
    view.rerender(<ListenPage />);
    expect(layer()).toBe("off");
    expect(headers().at(-1)).toBe("Station K (Niton, UK) · Weather forecast · No. 03");
    // A list refresh that drops the receiver renames nothing already in, and the ring stays.
    radio.decodeState = { mode: "navtex", state: "locked", reverse: false };
    receiverList.data = { receivers: [] };
    view.rerender(<ListenPage />);
    expect(headers().at(-1)).toBe("Station K (Niton, UK) · Weather forecast · No. 03");
    expect(JSON.parse(layer()!)).toEqual({ khz: 518, heard: "K", heardKhz: 518, place: { lat: 51.5, lon: -0.1 } });
    // One from a receiver the list doesn't place: candidates, and no place to ring by.
    radio.decoded += "NNNN\nZCZC KE04\nSNOW\n";
    radio.decodedOrigins = [...radio.decodedOrigins, { ...elsewhere, freqKhz: 516.3 }];
    view.rerender(<ListenPage />);
    expect(JSON.parse(layer()!)).toEqual({ khz: 518, heard: "K", heardKhz: 518 });
    expect(headers().at(-1)).toMatch(/^Station K \([^;]+; [^;]+; [^;]+ \+\d+ more\) · Weather forecast · No. 04$/);
    expect(headers().at(-2)).toBe("Station K (Niton, UK) · Weather forecast · No. 03");
    // Forecasts hidden: the map rings the last message the panel shows, from where it came in (final review D13).
    act(() => fireEvent.click(screen.getByRole("checkbox", { name: "Weather forecasts" })));
    expect(headers()).toEqual(["Station O · Navigational warning · No. 01"]);
    expect(JSON.parse(layer()!)).toEqual({ khz: 518, heard: "O", heardKhz: null });
    act(() => fireEvent.click(screen.getByRole("checkbox", { name: "Weather forecasts" })));
    expect(JSON.parse(layer()!)).toEqual({ khz: 518, heard: "K", heardKhz: 518 });
  });

  // Value: protects=the panel offers only the modes the service lists; fails_when=navtex is offered to a service that refuses it, or hidden before any service has said (nothing playing), while it's the decoder on, or from under keyboard focus when the first status says the service lacks it; why_new=one mode before (#216); seam=use-radio status (decodeModes) mocked; no_claim=decode quality
  it("offers NAVTEX only where the service runs it", () => {
    const { rerender } = render(<ListenPage />);
    fireEvent.click(screen.getByRole("radio", { name: "USB" }));
    const navtex = () => screen.queryByRole("radio", { name: "NAVTEX" });
    expect(navtex()).not.toBeNull(); // no service has said yet
    // Focused when the first status says there's no NAVTEX: it stays until focus leaves (#179).
    const focused = navtex()!;
    act(() => focused.focus());
    radio.decodeModes = ["rtty"];
    rerender(<ListenPage />);
    expect(navtex()).toBe(focused);
    act(() => focused.blur());
    expect(navtex()).toBeNull();
    expect(screen.getByRole("radio", { name: "RTTY" })).toBeTruthy();
    radio.decodeModes = ["rtty", "navtex"];
    rerender(<ListenPage />);
    expect(navtex()).not.toBeNull();
    // NAVTEX on, then a receiver whose service lacks it: still shown, checked, so it can be turned off,
    // and the panel says why nothing decodes.
    radio.decodeModes = ["rtty"];
    radio.decodeState = { mode: "navtex", state: "searching", reverse: false };
    radio.status = { state: "listening", host: listed.host, port: listed.port };
    rerender(<ListenPage />);
    expect((navtex() as HTMLInputElement).checked).toBe(true);
    expect(within(screen.getByRole("region", { name: "Decoded NAVTEX" })).getByRole("status").textContent).toBe(
      "This radio service can't decode NAVTEX yet.",
    );
  });

  // Value: protects=a NAVTEX preset tunes the right dial in USB and turns the decoder on: the playing receiver moves there, and with nothing playing Pick best runs for it; fails_when=the dial offset puts the tones outside the passband (518 tuned as 518, or LSB), the decoder isn't turned on, Reverse switches NAVTEX back to RTTY, a playing receiver is switched away by Pick best, or another channel's button keeps the last channel's text in the panel (#216 outside review), clears a playing receiver's before the move (so the old channel's last text lands in it), waits on Pick best with nothing playing (a failed try keeps the old text), asks again on a click back to the frequency the receiver is still on, or the same channel's button wipes it; why_new=new presets (#216); seam=useRadio mocked, real ranking; no_claim=the pick source recorded (its own test in "Did you hear it?"), or propagation
  it("tunes a NAVTEX frequency on its USB dial and turns the decoder on", () => {
    vi.useFakeTimers();
    try {
      receiverList.data = { receivers: [listed, backup] };
      radio.decodeState = { mode: "rtty", state: "locked", markHz: 2125, reverse: false };
      const { rerender } = render(<ListenPage />);
      // RTTY on: a NAVTEX button isn't in its panel.
      expect(screen.queryByRole("button", { name: "518 kHz" })).toBeNull();
      radio.decodeState = { mode: "navtex", state: "searching", reverse: false };
      rerender(<ListenPage />);
      // Reverse keeps NAVTEX (it was RTTY's alone before #216).
      act(() => fireEvent.click(screen.getByRole("button", { name: "Reverse" })));
      expect(radio.setDecode).toHaveBeenLastCalledWith({ mode: "navtex", reverse: true });
      radio.setDecode.mockClear();
      // Nothing playing: Pick best for 516.3 USB.
      act(() => fireEvent.click(screen.getByRole("button", { name: "518 kHz" })));
      expect(radio.setDecode).not.toHaveBeenCalled(); // NAVTEX is already on
      // A new channel with nothing playing: empty at once, so a Pick best try that fails can't keep the old text.
      expect(radio.clearDecoded).toHaveBeenCalledTimes(1);
      expect(radio.clearDecodedOn).not.toHaveBeenCalled();
      expect(radio.tune).toHaveBeenLastCalledWith(expect.objectContaining({ freqKhz: 516.3, mode: "usb" }));
      // The same channel again keeps its text.
      radio.clearDecoded.mockClear();
      act(() => fireEvent.click(screen.getByRole("button", { name: "518 kHz" })));
      expect(radio.clearDecoded).not.toHaveBeenCalled();
      expect(radio.clearDecodedOn).not.toHaveBeenCalled();
      // Playing: the receiver Pick best tuned retunes, no Pick best.
      const { host, port } = (radio.tune.mock.calls as unknown as [{ host: string; port: number }][]).at(-1)![0];
      radio.status = { state: "listening", host, port };
      radio.decodeState = { mode: "navtex", state: "error", message: "It broke.", reverse: false };
      rerender(<ListenPage />);
      act(() => vi.advanceTimersByTime(500));
      radio.tune.mockClear();
      radio.retune.mockClear();
      act(() => fireEvent.click(screen.getByRole("button", { name: "4209.5 kHz" })));
      act(() => vi.advanceTimersByTime(500));
      expect(radio.setDecode).toHaveBeenLastCalledWith({ mode: "navtex" }); // after an error, on again
      expect(radio.tune).not.toHaveBeenCalled();
      expect(radio.retune).toHaveBeenLastCalledWith(expect.objectContaining({ host, freqKhz: 4207.8, mode: "usb" }));
      // Playing, NAVTEX on: another channel empties once the receiver has moved, not now.
      radio.status = { state: "listening", host, port, freqKhz: 4207.8 };
      radio.decodeState = { mode: "navtex", state: "locked", markHz: 1700, reverse: false };
      rerender(<ListenPage />);
      radio.clearDecoded.mockClear();
      radio.clearDecodedOn.mockClear();
      act(() => fireEvent.click(screen.getByRole("button", { name: "490 kHz" })));
      expect(radio.clearDecodedOn).toHaveBeenLastCalledWith(488.3);
      expect(radio.clearDecoded).not.toHaveBeenCalled();
      // A click back before the receiver moved asks for nothing: it's still there.
      radio.clearDecodedOn.mockClear();
      act(() => fireEvent.click(screen.getByRole("button", { name: "4209.5 kHz" })));
      expect(radio.clearDecodedOn).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=the Decode choice shows only in USB and LSB, or while a decoder is on or failed, so it can always be turned off and never clutters AM; fails_when=the choice shows in AM with no decoder, disappears while a decoder is running after a mode change or from under focus right after it's turned off there, or the .decode-slot holding its line unmounts with it (the slot's CSS height is globals.test.ts's); why_new=design critique 2026-11-27: a permanent RTTY switch under the AM button; seam=what the decoder does is DecodePanel's and the radio service's tests; no_claim=does not check that RTTY can or cannot be decoded in AM or CW
  it("shows the Decode choice in USB and LSB, or while a decoder is on or failed", () => {
    const { rerender } = render(<ListenPage />);
    const choice = () => screen.queryByRole("radiogroup", { name: "Decode" });
    const rtty = () => screen.getByRole("radio", { name: "RTTY" }) as HTMLInputElement;
    const off = () => screen.getByRole("radio", { name: "Off" }) as HTMLInputElement;
    expect(choice()).toBeNull(); // AM
    // The line stays, empty, so the panel keeps its height (#179).
    const slot = document.querySelector(".mode-group > .decode-slot");
    expect(slot).not.toBeNull();
    expect(slot!.childElementCount).toBe(0);
    fireEvent.click(screen.getByRole("radio", { name: "CW" }));
    expect(choice()).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "LSB" }));
    expect(choice()).not.toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "USB" }));
    expect(off().checked).toBe(true);
    // A decoder running, then a change to AM: the choice stays, on RTTY, and turns it off.
    radio.decodeState = { mode: "rtty", state: "locked", markHz: 2125, reverse: false };
    rerender(<ListenPage />);
    fireEvent.click(screen.getByRole("radio", { name: "AM" }));
    expect(rtty().checked).toBe(true);
    const offButton = off();
    offButton.focus();
    fireEvent.click(offButton);
    expect(radio.setDecode).toHaveBeenLastCalledWith(null);
    // Off now, in AM: the same choice stays, on Off and focused, until the mode changes (owner D2).
    radio.decodeState = null;
    rerender(<ListenPage />);
    expect(off()).toBe(offButton);
    expect(offButton.checked).toBe(true);
    expect(document.activeElement).toBe(offButton);
    act(() => offButton.blur()); // a real click on a mode moves focus there; jsdom's click doesn't
    fireEvent.click(screen.getByRole("radio", { name: "CW" }));
    expect(choice()).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "AM" }));
    expect(choice()).toBeNull(); // not brought back by returning to the mode it was turned off in
    // A failed decoder in CW: still shown (on Off), so it can be cleared or chosen again.
    radio.decodeState = { mode: "rtty", state: "error", message: "No RTTY found", reverse: false };
    fireEvent.click(screen.getByRole("radio", { name: "CW" }));
    rerender(<ListenPage />);
    expect(off().checked).toBe(true);
    // Cleared in CW: it stays until the next mode change, then goes.
    radio.decodeState = null;
    rerender(<ListenPage />);
    expect(choice()).not.toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "AM" }));
    expect(choice()).toBeNull();
  });

  // Value: protects=a letter key pressed with focus in the Decode choice (no decoder) doesn't unmount it from under focus; it goes once focus leaves, but not while focus moves between its options; fails_when=A or C there leaves focus on <body>, a window switch (blur with the document unfocused) or a move to another option unmounts it, or it stays in AM after focus moves on; why_new=owner D4, review of #179 (reproduced in a browser), radios for #216; seam=none; no_claim=screen-reader announcements (jsdom)
  it("keeps the Decode choice while it holds focus when a letter key changes the mode", () => {
    render(<ListenPage />);
    fireEvent.click(screen.getByRole("radio", { name: "USB" }));
    const sw = screen.getByRole("radio", { name: "RTTY" });
    act(() => sw.focus());
    fireEvent.keyDown(sw, { key: "a" });
    expect((screen.getByRole("radio", { name: "AM" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("radio", { name: "RTTY" })).toBe(sw);
    expect(document.activeElement).toBe(sw);
    // Another window or tab takes focus: blur fires but the option stays the active element, so it
    // stays (owner D5).
    act(() => {
      fireEvent.blur(sw);
    });
    expect(screen.getByRole("radio", { name: "RTTY" })).toBe(sw);
    // Focus moving to another of its options keeps it too.
    const off = screen.getByRole("radio", { name: "Off" });
    act(() => off.focus());
    expect(screen.getByRole("radio", { name: "Off" })).toBe(off);
    act(() => off.blur());
    expect(screen.queryByRole("radiogroup", { name: "Decode" })).toBeNull();
  });

  // Value: protects=Copy link lives in the readout's column, so the controls panel has no row holding one link; fails_when=the button goes back to being a direct child of .controls, or its rule gives it a grid row of its own; why_new=design critique 2026-11-27: Copy link alone at the bottom left of the panel; seam=what the link copies is covered by the Copy link tests at page.test.tsx line 610; no_claim=jsdom has no layout, so this checks DOM structure only, not CSS or the rendered position
  it("puts Copy link in the readout's column, after the readout", () => {
    render(<ListenPage />);
    const copy = screen.getByRole("button", { name: "Copy link" });
    const col = copy.closest(".readout-col")!;
    expect(copy.parentElement!.parentElement).toBe(col);
    expect(col.parentElement!.classList.contains("controls")).toBe(true);
    // Under the readout (and its station line), so Tab reaches it after the frequency.
    const readout = col.querySelector("form.readout")!;
    expect(readout.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(readout.contains(copy)).toBe(false);
  });
});

describe("the update bar's audio hold (#225)", () => {
  afterEach(() => resetReleaseWatch());

  // Value: protects=the update bar waits while anything is starting or playing (a reload would end it) and shows when the player is idle or has errored (D16, DR-D6); fails_when=a busy state lets the bar through, or idle or an error keeps it held; why_new=#225 (D16, one row per state); seam=use-radio mocked; no_claim=the bar's own rendering (UpdateNotice.test.tsx)
  it.each([
    ["idle", { state: "idle" }, false, false, false],
    ["connecting", { state: "connecting" }, false, false, true],
    ["tuning from idle", { state: "idle" }, true, false, true],
    ["listening", { state: "listening" }, false, false, true],
    ["sound paused", { state: "listening" }, false, true, true],
    ["an error", { state: "error", message: "refused" }, false, false, false],
  ] as const)("on %s", (_, status, tuning, suspended, want) => {
    radio.status = status as RadioStatus;
    radio.tuning = tuning;
    radio.audioSuspended = suspended;
    render(<ListenPage />);
    expect(getReleaseState().held).toBe(want);
  });

  // Value: protects=leaving the player mid-Listen (client navigation) lifts the hold, so the bar can show on the next page (D16; eng re-review outside #4); fails_when=busy stays set after the player unmounts and the bar never shows until a full reload; why_new=#225 eng re-review; seam=use-radio mocked; no_claim=Next's client navigation
  it("lifts the hold when the player unmounts", () => {
    radio.status = { state: "listening" };
    const { unmount } = render(<ListenPage />);
    expect(getReleaseState().held).toBe(true);
    unmount();
    expect(getReleaseState().held).toBe(false);
  });
});
