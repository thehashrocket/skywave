// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TAB_IDS } from "@/lib/listen-tabs";
import { ListenTabs } from "./ListenTabs";

// createdAt as superjson delivers it: a Date. Shared rows never show it (eng D2, D5).
const shared = [{ id: "s1", name: "WWV", freqKhz: 10_000, mode: "am", createdAt: new Date("2026-11-22T10:00:00Z") }];
const mutate = vi.fn();
// The shared list query as useQuery hands it over; a test can make it pending or failed.
const LOADED = { data: shared as typeof shared | undefined, isPending: false, isError: false };
let query = LOADED;
// The server's time, a Monday; the device clock is left alone so a save that used it would show.
const NOW = Date.parse("2026-11-23T22:14:00Z");
let serverMs = NOW;
// onServerOffset for useServerTick, which gives the stamps their "now".
vi.mock("@/lib/server-clock", () => ({ serverNow: () => serverMs, onServerOffset: () => () => {} }));

vi.mock("@/lib/trpc", () => ({
  useTRPC: () => ({
    presets: {
      list: { queryOptions: () => ({}), queryKey: () => ["presets"] },
      create: { mutationOptions: () => ({ kind: "create" }) },
      delete: { mutationOptions: () => ({ kind: "delete" }) },
    },
  }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => query,
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: (o: { kind: string }) => ({
    mutate: (...a: unknown[]) => mutate(o.kind, ...a),
    isPending: false,
    isError: false,
  }),
}));

const { Presets } = await import("./Presets");

beforeEach(() => {
  query = LOADED;
  localStorage.clear();
  mutate.mockClear();
  serverMs = NOW;
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

/** Inside the tab row with another tab shown, as the page renders it (#242). */
function inTabs(node: ReactNode, onReveal: (id: string) => void = () => {}) {
  return (
    <ListenTabs tabs={TAB_IDS} selected="find" onSelect={() => {}} onReveal={onReveal}>
      {node}
    </ListenTabs>
  );
}

describe("Presets", () => {
  // Value: protects=on a public site saving stays in this browser and the shared list can't be deleted from; fails_when=a public visitor's save or delete reaches the shared database; why_new=going public; seam=react-query mocked; no_claim=the server's own refusal (presets router test)
  it("saves to this browser and keeps shared picks read-only on a public site", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_PUBLIC", "1");
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    expect(screen.queryByRole("button", { name: "Delete WWV" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Radio Australia" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByRole("list", { name: "Yours" }).textContent).toContain("Radio Australia");
    expect(JSON.parse(localStorage.getItem("skywave.presets")!)[0]).toMatchObject({
      name: "Radio Australia",
      freqKhz: 9580,
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete Radio Australia" }));
    expect(localStorage.getItem("skywave.presets")).toBe("[]");
  });

  // Value: protects=a new save records the server's time and shows it as the button's description, not its name, with full date and local time on hover (#107, design DD5, DD13, DD14); fails_when=savedAt is missing or from the device clock, the stamp joins the name, or describedby/title is lost; why_new=#107; seam=server-clock and react-query mocked; no_claim=a real screen reader's output
  it("stamps a new save with the server's time, read as a description", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_PUBLIC", "1");
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Radio Australia" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(JSON.parse(localStorage.getItem("skywave.presets")!)[0].savedAt).toBe(NOW);
    const row = screen.getByRole("button", {
      // jsdom joins the row's spans without spaces; the name must not carry the stamp.
      name: (n) => n.startsWith("9,580") && !n.includes("saved"),
      description: "saved Mon 2214 UTC",
    });
    expect(row.querySelector(".preset-saved")!.getAttribute("title")).toMatch(/^Saved Mon 23 Nov 2026, 2214 UTC · /);
  });

  // Value: protects=entries saved before #107 still load and show with no stamp, and a corrupt savedAt (out of range, text, or before the stamps existed, like 0) drops only the stamp and is not written back (#107, eng O-C1, O-N8); fails_when=loadLocal rejects old entries, keeps a bad savedAt, shows "saved 1 Jan 1970", or formatting 1e20 throws; why_new=#107 old-entry compatibility; seam=react-query mocked; no_claim=export/import (#97)
  it("loads old and corrupt saves without stamps and drops the bad field", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_PUBLIC", "1");
    localStorage.setItem(
      "skywave.presets",
      JSON.stringify([
        { id: "a", name: "Old save", freqKhz: 6070, mode: "am" },
        { id: "b", name: "Bad stamp", freqKhz: 7490, mode: "am", savedAt: 1e20 },
        { id: "c", name: "Text stamp", freqKhz: 9700, mode: "am", savedAt: "yesterday" },
        { id: "d", name: "Week old", freqKhz: 11_780, mode: "am", savedAt: Date.parse("2026-11-08T22:14:00Z") },
        { id: "e", name: "Epoch stamp", freqKhz: 15_400, mode: "am", savedAt: 0 },
      ]),
    );
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    const yours = screen.getByRole("list", { name: "Yours" });
    expect(yours.querySelectorAll("li")).toHaveLength(5);
    expect(yours.querySelectorAll(".preset-saved")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /^6,070/ }).hasAttribute("aria-describedby")).toBe(false);
    expect(screen.getByRole("button", { name: /^11,780/, description: "saved 8 Nov 2214 UTC" })).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "New" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const stored = JSON.parse(localStorage.getItem("skywave.presets")!) as { id: string; savedAt?: unknown }[];
    expect(stored.find((p) => p.id === "b")).not.toHaveProperty("savedAt");
    expect(stored.find((p) => p.id === "c")).not.toHaveProperty("savedAt");
    expect(stored.find((p) => p.id === "e")).not.toHaveProperty("savedAt");
  });

  // Value: protects=an open page's stamp moves from weekday to date by itself once the save is 7 UTC days old (#107), and render never reads the server clock; fails_when=now is read once per render, so the old weekday stays until something else re-renders; why_new=code review; seam=server-clock mocked, fake timers; no_claim=the real clock's corrections
  it("updates a stamp's form as days pass, without a re-render", () => {
    vi.useFakeTimers();
    try {
      vi.stubEnv("NEXT_PUBLIC_SITE_PUBLIC", "1");
      const saved = Date.parse("2026-11-17T23:00:00Z"); // 6 UTC days before NOW
      localStorage.setItem(
        "skywave.presets",
        JSON.stringify([{ id: "a", name: "Kept", freqKhz: 6070, mode: "am", savedAt: saved }]),
      );
      const { container } = render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
      const stamp = () => container.querySelector(".preset-saved")!.textContent;
      expect(stamp()).toBe("saved Tue 2300 UTC");
      serverMs = Date.parse("2026-11-24T00:00:30Z"); // past UTC midnight: 7 days now
      act(() => {
        vi.advanceTimersByTime(61_000);
      });
      expect(stamp()).toBe("saved 17 Nov 2300 UTC");
    } finally {
      vi.useRealTimers();
    }
  });

  // Value: protects=a save made while the clock reads before the stamps existed (an unmeasured device clock years slow) stores and shows no stamp, instead of a 2014 date that vanishes on reload (#107, /review finding); fails_when=savedAt is written without the check loadLocal applies; why_new=/review adversarial finding; seam=server-clock mocked; no_claim=a device clock that is wrong but after 2026
  it("leaves the stamp off a save made on a clock before 2026", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_PUBLIC", "1");
    serverMs = Date.parse("2014-01-03T10:00:00Z");
    const { container } = render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Radio Australia" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(JSON.parse(localStorage.getItem("skywave.presets")!)[0]).not.toHaveProperty("savedAt");
    expect(container.querySelector(".preset-saved")).toBeNull();
  });

  // Value: protects=a full list (200) refuses a new save with a note and keeps the typed name, instead of silently dropping the save that sorts last (/review finding, pre-existing); fails_when=the save is accepted and cut by the 200 limit, or the name clears; why_new=/review core finding (owner chose refuse); seam=react-query mocked; no_claim=lists over 200 from older versions
  it("refuses a save when 200 are saved, with a note", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_PUBLIC", "1");
    const full = Array.from({ length: 200 }, (_, i) => ({ id: `p${i}`, name: `S${i}`, freqKhz: 1000 + i, mode: "am" }));
    localStorage.setItem("skywave.presets", JSON.stringify(full));
    render(<Presets freqKhz={29_000} mode="am" onSelect={() => {}} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Top of the band" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const stored = JSON.parse(localStorage.getItem("skywave.presets")!) as { name: string }[];
    expect(stored).toHaveLength(200);
    expect(stored.some((p) => p.name === "Top of the band")).toBe(false);
    expect(screen.getByText("You have 200 saved frequencies. Delete one to save another.")).toBeTruthy();
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("Top of the band");
  });

  // Value: protects=shared presets show no saved time in either mode, so an owner's add time or a seed time never reads as when someone heard it (eng D2, D5); fails_when=createdAt is rendered as a stamp; why_new=#107 scope; seam=react-query mocked; no_claim=server presets router
  it.each([
    ["public", "1"],
    ["private", ""],
  ])("shows no stamp on the shared list (%s site)", (_mode, flag) => {
    vi.stubEnv("NEXT_PUBLIC_SITE_PUBLIC", flag);
    const { container } = render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    expect(container.querySelector(".preset-saved")).toBeNull();
    expect(screen.getByRole("button", { name: /^10,000/ }).hasAttribute("aria-describedby")).toBe(false);
  });

  // Value: protects=the saved frequency being listened to (same frequency and mode) is current for screen readers too, not only in lamp colour; fails_when=aria-current is missing, or set when only the frequency matches; why_new=station search design review (owner: build now); seam=react-query mocked; no_claim=styling
  it("marks the tuned preset for screen readers", () => {
    const { rerender } = render(<Presets freqKhz={10_000} mode="am" onSelect={() => {}} />);
    const wwv = () => screen.getByRole("button", { name: /^10,000/ });
    expect(wwv().getAttribute("aria-current")).toBe("true");
    rerender(<Presets freqKhz={10_000} mode="usb" onSelect={() => {}} />);
    expect(wwv().getAttribute("aria-current")).toBeNull();
  });

  // Value: protects=on a private site saving and deleting go to the shared list through the server; fails_when=a save or delete stays local, or deletes another preset; why_new=presets before going public (card added during station search review); seam=react-query mocked; no_claim=the server's own handling (presets router test)
  it("saves to and deletes from the shared list on a private site", () => {
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete WWV" }));
    expect(mutate).toHaveBeenCalledWith("delete", { id: "s1" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Radio Australia" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mutate).toHaveBeenCalledWith(
      "create",
      { name: "Radio Australia", freqKhz: 9580, mode: "am" },
      expect.anything(),
    );
  });

  // Value: protects=while another tab is shown the Saved tab says how many frequencies are saved, and says nothing while the saved list is still loading or couldn't load, rather than a false "none saved yet"; fails_when=the summary guesses during loading or after an error; why_new=collapsible sections review, now on the tab (#242); seam=react-query mocked, ListenTabs render; no_claim=none
  it("summarises the saved count on its tab, and stays quiet while loading or failed", () => {
    const view = render(inTabs(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />));
    expect(screen.getByRole("tab", { name: "Saved" }).textContent).toBe("Saved · 1 saved");
    expect(document.getElementById("listen-panel-saved")!.hidden).toBe(true);
    for (const state of [
      { data: undefined, isPending: true, isError: false },
      { data: undefined, isPending: false, isError: true },
    ]) {
      query = state;
      view.rerender(inTabs(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />));
      expect(screen.getByRole("tab", { name: "Saved" }).textContent).toBe("Saved");
    }
  });
});

describe("Presets: export, import and share links (#97)", () => {
  const OURS = [{ id: "a", name: "Radio Australia", freqKhz: 9580, mode: "am", savedAt: NOW }];
  const stored = () => JSON.parse(localStorage.getItem("skywave.presets") ?? "[]") as { name: string; freqKhz: number }[];
  const linkFor = async (list: { name: string; freqKhz: number; mode: "am" | "usb"; savedAt?: number }[]) => {
    const { encodeLink } = await import("@/lib/preset-transfer");
    return new URL((await encodeLink("http://localhost/", list))!).hash;
  };
  const pick = (text: string) => {
    const input = screen.getByLabelText("Import presets file") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([text], "skywave-presets.json", { type: "application/json" })] } });
  };
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SITE_PUBLIC", "1");
    localStorage.setItem("skywave.presets", JSON.stringify(OURS));
  });
  afterEach(() => window.history.replaceState(null, "", "/"));

  // Value: protects=a share link never merges without the listener's yes: it opens a dialog previewing the entries, Cancel adds nothing, and the fragment is cleared at once while a ?f= tuning link survives (#97 acceptance); fails_when=a link merges on load, Cancel merges, the dialog doesn't show, or the fragment is left or the query dropped; why_new=#97; seam=react-query mocked, jsdom has no showModal (the open-attribute fallback); no_claim=the modal's focus trap and backdrop in a real browser
  it("asks before adding a link's presets, and Cancel adds nothing", async () => {
    const hash = await linkFor([
      { name: "WWV", freqKhz: 10_000, mode: "am" },
      { name: "Pacific net", freqKhz: 14_300, mode: "usb" },
    ]);
    window.history.replaceState(null, "", `/?f=7000${hash}`);
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    expect(window.location.hash).toBe("");
    expect(window.location.search).toBe("?f=7000");
    const dialog = await screen.findByRole("dialog", { name: "Add 2 presets?" });
    expect(dialog.textContent).toContain("Pacific net");
    expect(stored()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(stored()).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toBe("Nothing was added from the link.");
  });

  // Value: protects=Add merges a link's presets into the browser's list, skipping one already saved, and says what happened (#97); fails_when=Add drops entries, adds a duplicate, or reports wrong counts; why_new=#97; seam=react-query mocked; no_claim=none
  it("adds a link's presets on Add and reports duplicates", async () => {
    const hash = await linkFor([
      { name: "RA", freqKhz: 9580, mode: "am" },
      { name: "WWV", freqKhz: 10_000, mode: "am" },
    ]);
    window.history.replaceState(null, "", `/${hash}`);
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(stored().map((p) => p.name)).toEqual(["Radio Australia", "WWV"]);
    expect(screen.getByRole("status").textContent).toBe("Added 1 preset · 1 already saved.");
  });

  // Value: protects=a garbled link says it couldn't be read, offers nothing and leaves the list alone (#97 acceptance); fails_when=it throws, opens the dialog, or changes the list; why_new=#97; seam=react-query mocked; no_claim=none
  it("says a broken link couldn't be read", async () => {
    window.history.replaceState(null, "", "/#presets=1.not-deflate");
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    expect(await screen.findByText("That presets link couldn't be read. Nothing was added.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(stored()).toEqual(OURS);
  });

  // Value: protects=a private site ignores a presets link and shows no transfer controls: its list is the shared one (#97 out of scope); fails_when=the dialog opens or the buttons show on a private site; why_new=#97; seam=react-query mocked; no_claim=none
  it("ignores links and shows no transfer controls on a private site", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_PUBLIC", "");
    const hash = await linkFor([{ name: "WWV", freqKhz: 10_000, mode: "am" }]);
    window.history.replaceState(null, "", `/${hash}`);
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Import file" })).toBeNull();
    expect(window.location.hash).toBe(hash);
  });

  // Value: protects=importing a file merges good entries, counts duplicates and bad ones, and importing the same file again adds nothing (#97 acceptance); fails_when=a bad entry gets in, the counts are wrong, or a second import adds entries; why_new=#97; seam=react-query mocked, jsdom File; no_claim=the browser's file picker
  it("imports a file once, and a second import adds nothing", async () => {
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    const file = JSON.stringify({
      version: 1,
      presets: [
        { name: "WWV", freqKhz: 10_000, mode: "am" },
        { name: "RA", freqKhz: 9580, mode: "am" },
        { name: "", freqKhz: 6070, mode: "am" },
      ],
    });
    pick(file);
    await screen.findByText("Added 1 preset · 1 already saved · 1 rejected (not a valid preset).");
    pick(file);
    await screen.findByText("No presets added · 2 already saved · 1 rejected (not a valid preset).");
    expect(stored().map((p) => p.name)).toEqual(["Radio Australia", "WWV"]);
  });

  // Value: protects=a malformed or wrong-version file is refused with a reason and the list is untouched (#97 acceptance); fails_when=it throws or changes the stored list; why_new=#97; seam=react-query mocked, jsdom File; no_claim=each refusal case (the lib test covers them)
  it("refuses a malformed file and keeps the list", async () => {
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    pick("{ not json");
    await screen.findByText(/isn't JSON.*Nothing was added\./);
    pick(JSON.stringify({ version: 9, presets: [] }));
    await screen.findByText(/version this page can't read.*Nothing was added\./);
    expect(stored()).toEqual(OURS);
  });

  // Value: protects=Export downloads skywave-presets.json holding the browser's list as version 1, without ids (#97); fails_when=the file name, version or entries are wrong, or ids leak; why_new=#97; seam=object URLs and the anchor click stubbed; no_claim=a real browser's download
  it("exports the list as skywave-presets.json", async () => {
    let blob: Blob | undefined;
    let downloadName = "";
    const createUrl = URL.createObjectURL;
    const revokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = (b: Blob | MediaSource) => ((blob = b as Blob), "blob:x");
    URL.revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloadName = this.download;
    });
    try {
      render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: "Export file" }));
      expect(click).toHaveBeenCalledOnce();
      expect(downloadName).toBe("skywave-presets.json");
      expect(JSON.parse(await blob!.text())).toEqual({
        version: 1,
        presets: [{ name: "Radio Australia", freqKhz: 9580, mode: "am", savedAt: NOW }],
      });
    } finally {
      URL.createObjectURL = createUrl;
      URL.revokeObjectURL = revokeUrl;
      click.mockRestore();
    }
  });

  // Value: protects=a share link pasted into a tab already on the page (only the fragment changes, so no reload) is offered in the same dialog and cleared, not ignored until a reload (#97 review, owner chose to add it); fails_when=hashchange isn't listened to, or it merges without the dialog; why_new=#97 correctness review; seam=react-query mocked, a synthetic hashchange event; no_claim=a real browser's address bar
  it("offers a link pasted into an open tab", async () => {
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    const hash = await linkFor([{ name: "WWV", freqKhz: 10_000, mode: "am" }]);
    window.history.replaceState(null, "", `/${hash}`);
    act(() => {
      window.dispatchEvent(new Event("hashchange"));
    });
    expect(await screen.findByRole("dialog", { name: "Add 1 preset?" })).toBeTruthy();
    expect(window.location.hash).toBe("");
    expect(stored()).toEqual(OURS);
  });

  // Value: protects=a link whose every entry is bad says it couldn't be read and opens no "Add 0 presets?" dialog (#97); fails_when=the entries.length check goes, so an empty offer is shown; why_new=coverage audit: only an undecodable link was tested; seam=react-query mocked; no_claim=a partly bad link (lib test)
  it("treats a link with no good entries as unreadable", async () => {
    const { packLink } = await import("@/lib/preset-transfer");
    window.history.replaceState(null, "", `/${await packLink([["Bad", -1, "am"], ["", 6070, "am"]])}`);
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    expect(await screen.findByText("That presets link couldn't be read. Nothing was added.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(stored()).toEqual(OURS);
  });

  // Value: protects=Esc on the link dialog (its cancel event) is the same as Cancel: dialog gone, nothing added, notice says so (#97); fails_when=onCancel is lost or merges, so Esc leaves a stale offer or adds the link; why_new=coverage audit: Esc path untested; seam=react-query mocked, synthetic cancel event; no_claim=a real browser's Esc handling
  it("treats Esc on the link dialog as Cancel", async () => {
    window.history.replaceState(null, "", `/${await linkFor([{ name: "WWV", freqKhz: 10_000, mode: "am" }])}`);
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "Add 1 preset?" });
    act(() => {
      dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(stored()).toEqual(OURS);
    expect(screen.getByRole("status").textContent).toBe("Nothing was added from the link.");
  });

  // Value: protects=a share link still gets its dialog while another tab is shown, and opens the Saved tab for this visit (owner, #242); the fragment is already cleared, so a hidden dialog loses the link (#97); fails_when=the dialog moves inside the tab panel, or the link doesn't ask for the Saved tab; why_new=coverage audit: fold case untested; Saved link opens its tab (#242); seam=react-query mocked, ListenTabs render; no_claim=focus and backdrop in a real browser
  it("offers a link while another tab is shown, and opens the Saved tab", async () => {
    window.history.replaceState(null, "", `/${await linkFor([{ name: "WWV", freqKhz: 10_000, mode: "am" }])}`);
    const onReveal = vi.fn();
    render(inTabs(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />, onReveal));
    await screen.findByRole("dialog", { name: "Add 1 preset?" });
    expect(onReveal).toHaveBeenCalledWith("saved");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(stored().map((p) => p.name)).toEqual(["Radio Australia", "WWV"]);
  });

  // Value: protects=a file over 1 MB is refused before it is read, even if it is a valid presets file, and the list is untouched (#97); fails_when=the size check goes or moves after the parse; why_new=coverage audit: size branch untested; seam=react-query mocked, jsdom File; no_claim=memory use of a real large file
  it("refuses a file too big to be a presets file", async () => {
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    const valid = JSON.stringify({ version: 1, presets: [{ name: "WWV", freqKhz: 10_000, mode: "am" }] });
    pick(valid + " ".repeat(1_000_001));
    await screen.findByText("That file is too big to be a Skywave presets file. Nothing was added.");
    expect(stored()).toEqual(OURS);
  });

  // Value: protects=a link's result shows and is announced while another tab is shown, not hidden in the tab panel (#97 review: coverage audit + Codex design); fails_when=the status line moves inside the TabPanel, so "couldn't be read" is never seen on another tab; why_new=/gstack-ship review finding; seam=react-query mocked, ListenTabs render; no_claim=a real screen reader's announcement
  it("shows a link's result while another tab is shown", async () => {
    window.history.replaceState(null, "", "/#presets=1.not-deflate");
    render(inTabs(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />));
    await vi.waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("That presets link couldn't be read. Nothing was added."),
    );
  });

  // Value: protects=while another tab is shown, the Saved list's own message (an import's result, or its warning that this browser couldn't keep it) is hidden rather than cleared, so it doesn't sit under that tab with nothing saying whose it is, yet it's still there back on Saved; a link that couldn't be read shows under any tab with Copy the link, and that button's answer shows there too; fails_when=the message shows under other tabs, is cleared on leaving Saved, or the unread link's line, button or the copy answer is hidden; why_new=#242 review (owner: hide, don't clear; keep the unread-link exception); seam=react-query mocked, ListenTabs render with the selected tab changed by rerender, navigator.clipboard stubbed; no_claim=the page's own tab state, a screen reader's announcement
  it("hides its own message while another tab is shown, but not a link's", async () => {
    const tabs = (selected: "saved" | "find") => (
      <ListenTabs tabs={TAB_IDS} selected={selected} onSelect={() => {}} onReveal={() => {}}>
        <Presets freqKhz={9580} mode="am" onSelect={() => {}} />
      </ListenTabs>
    );
    const status = () => document.querySelector<HTMLElement>(".presets-status")!;
    const page = render(tabs("saved"));
    pick(JSON.stringify({ version: 1, presets: [{ name: "WWV", freqKhz: 10_000, mode: "am" }] }));
    await screen.findByText("Added 1 preset.");
    page.rerender(tabs("find"));
    expect(status().hidden).toBe(true);
    page.rerender(tabs("saved"));
    expect(status().hidden).toBe(false);
    expect(status().textContent).toBe("Added 1 preset.");
    act(() => {
      window.history.replaceState(null, "", "/#presets=1.not-deflate");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    const unread = "That presets link couldn't be read. Nothing was added.";
    await vi.waitFor(() => expect(status().textContent).toBe(unread));
    page.rerender(tabs("find"));
    expect(status().hidden).toBe(false);
    expect(status().textContent).toBe(unread);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.resolve() }, configurable: true });
    try {
      fireEvent.click(screen.getByRole("button", { name: "Copy the link" }));
      await vi.waitFor(() => expect(status().textContent).toBe("Copied the link. Try it in another browser."));
      expect(status().hidden).toBe(false);
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  // Value: protects=an import merges into the list as stored now, so a preset another tab saved after this one loaded survives the import (#97 review: Claude adversarial, owner chose fix); fails_when=addEntries merges into this tab's stale in-memory list and writes it over the other tab's save; why_new=/gstack-ship review finding; seam=react-query mocked, another tab simulated by writing localStorage; no_claim=Save and Delete, which still use this tab's list
  it("keeps another tab's save when importing", async () => {
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    localStorage.setItem(
      "skywave.presets",
      JSON.stringify([...OURS, { id: "t2", name: "Saved in another tab", freqKhz: 6070, mode: "am" }]),
    );
    pick(JSON.stringify({ version: 1, presets: [{ name: "WWV", freqKhz: 10_000, mode: "am" }] }));
    await screen.findByText("Added 1 preset.");
    expect(stored().map((p) => p.name)).toEqual(["Saved in another tab", "Radio Australia", "WWV"]);
  });

  // Value: protects=a page fragment that isn't a presets link (here a near miss: an old heading anchor) stays in the address bar and shows no "couldn't be read" notice or dialog (#97); fails_when=the isPresetsHash guard goes or loosens, so every fragment is cleared and reported as a broken link; why_new=coverage audit pass 2: only presets fragments were tested in the component; seam=react-query mocked; no_claim=other components' own use of the fragment
  it("leaves a fragment that isn't a presets link alone", async () => {
    window.history.replaceState(null, "", "/#presets-heading");
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(window.location.hash).toBe("#presets-heading");
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // Value: protects=an import into a nearly full list stops at 200 and says how many didn't fit, so the listener knows entries were left out (#97, owner: file order + a separate count); fails_when=the overflow part of the report is dropped or miscounted, or the list passes 200 through the component; why_new=coverage audit pass 2: overflow was only tested in mergePresets, not in the report line; seam=react-query mocked, jsdom File; no_claim=which entries are kept (lib test)
  it("says how many imported presets didn't fit", async () => {
    const nearlyFull = Array.from({ length: 199 }, (_, i) => ({ id: `f${i}`, name: `S${i}`, freqKhz: 1000 + i, mode: "am" }));
    localStorage.setItem("skywave.presets", JSON.stringify(nearlyFull));
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    pick(
      JSON.stringify({
        version: 1,
        presets: [20_000, 20_001, 20_002].map((f) => ({ name: `N${f}`, freqKhz: f, mode: "am" })),
      }),
    );
    await screen.findByText("Added 1 preset · 2 didn't fit (200 max).");
    expect(stored()).toHaveLength(200);
  });

  // Value: protects=a link with some bad entries says so in the dialog before Add, and the result line counts them after (#97 acceptance: invalid entries rejected and reported); fails_when=the dialog's rejected note or the report's rejected count is lost, so bad entries vanish silently; why_new=coverage audit pass 2: link rejected count untested in the component; seam=react-query mocked, real CompressionStream; no_claim=which entries count as bad (lib test)
  it("tells the listener how many link entries can't be read", async () => {
    const { packLink } = await import("@/lib/preset-transfer");
    window.history.replaceState(null, "", `/${await packLink([["WWV", 10_000, "am"], ["Bad", -1, "am"]])}`);
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "Add 1 preset?" });
    expect(dialog.textContent).toContain("1 entry in the link can't be read and won't be added.");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("status").textContent).toBe("Added 1 preset · 1 rejected (not a valid preset).");
  });

  // Value: protects=a file the browser can't read (moved, permission lost) says so and leaves the list alone (#97); fails_when=the read's rejection goes uncaught, so the import does nothing and says nothing; why_new=coverage audit pass 2: read-failure branch untested; seam=react-query mocked, the File's text() rejected on the instance; no_claim=which real failures reject text()
  it("says when a file can't be read", async () => {
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    const file = new File(["{}"], "skywave-presets.json", { type: "application/json" });
    Object.defineProperty(file, "text", { value: () => Promise.reject(new Error("NotReadableError")) });
    fireEvent.change(screen.getByLabelText("Import presets file"), { target: { files: [file] } });
    await screen.findByText("Couldn't read that file. Nothing was added.");
    expect(stored()).toEqual(OURS);
  });

  // Value: protects=a save, delete or import in another tab shows in this one (storage event), so this tab's next save can't write its stale list over an import (#97 review: red-team + Codex, owner chose fix); fails_when=Presets ignores the storage event, so the other tab's presets never appear here; why_new=/gstack-ship run 2 review finding; seam=react-query mocked, a synthetic StorageEvent; no_claim=real cross-tab timing
  it("picks up another tab's change to the list", () => {
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    localStorage.setItem(
      "skywave.presets",
      JSON.stringify([...OURS, { id: "t2", name: "Imported in another tab", freqKhz: 6070, mode: "am" }]),
    );
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "skywave.presets" }));
    });
    expect(screen.getByRole("list", { name: "Yours" }).textContent).toContain("Imported in another tab");
  });

  // Value: protects=Export writes the list as stored now, so presets another tab saved after this one loaded are in the file (#97 review: Codex blocking, owner chose fix); fails_when=export uses this tab's load-time list and leaves the other tab's presets out; why_new=/gstack-ship run 2 review finding; seam=object URLs stubbed, another tab simulated by writing localStorage without an event; no_claim=a real download
  it("exports presets another tab saved", async () => {
    let blob: Blob | undefined;
    const createUrl = URL.createObjectURL;
    const revokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = (b: Blob | MediaSource) => ((blob = b as Blob), "blob:x");
    URL.revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
      localStorage.setItem(
        "skywave.presets",
        JSON.stringify([...OURS, { id: "t2", name: "Saved in another tab", freqKhz: 6070, mode: "am" }]),
      );
      fireEvent.click(screen.getByRole("button", { name: "Export file" }));
      const file = JSON.parse(await blob!.text()) as { presets: { name: string }[] };
      expect(file.presets.map((p) => p.name)).toEqual(["Radio Australia", "Saved in another tab"]);
      expect(screen.getByRole("status").textContent).toBe("Exported 2 presets to skywave-presets.json.");
    } finally {
      URL.createObjectURL = createUrl;
      URL.revokeObjectURL = revokeUrl;
      click.mockRestore();
    }
  });

  // Value: protects=where storage is blocked, an import keeps the presets saved this visit (it merges into this tab's list, not an empty read) and says the result can't be kept (#97 review: specialist + Claude, owner chose fix); fails_when=a failed read is treated as an empty list, wiping this visit's saves, or the notice claims a lasting import; why_new=/gstack-ship run 2 review finding; seam=Storage.prototype getItem/setItem stubbed to throw; no_claim=a real browser's private mode
  it("keeps this visit's saves when storage is blocked, and says the import won't last", async () => {
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "Saved this visit" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      pick(JSON.stringify({ version: 1, presets: [{ name: "WWV", freqKhz: 10_000, mode: "am" }] }));
      await screen.findByText(/^Added 1 preset\. They couldn't be kept in this browser/);
      const yours = screen.getByRole("list", { name: "Yours" }).textContent;
      expect(yours).toContain("Radio Australia");
      expect(yours).toContain("Saved this visit");
      expect(yours).toContain("WWV");
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });

  // Value: protects=an unreadable link is still cleared from the address bar at once (before analytics load) yet can be copied from the notice to try elsewhere (#97 review: Codex, owner chose clear-at-once + copy button over keeping it in the URL); fails_when=the fragment stays in the address bar, or the copied link isn't the one that arrived; why_new=/gstack-ship run 2 review finding; seam=react-query mocked, navigator.clipboard stubbed; no_claim=what analytics record
  it("clears an unreadable link at once but offers to copy it", async () => {
    const writeText = vi.fn(async (_t: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    try {
      window.history.replaceState(null, "", "/#presets=1.not-deflate");
      render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
      expect(window.location.hash).toBe("");
      fireEvent.click(await screen.findByRole("button", { name: "Copy the link" }));
      await screen.findByText("Copied the link. Try it in another browser.");
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/#presets=1.not-deflate`);
      expect(screen.queryByRole("button", { name: "Copy the link" })).toBeNull();
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  describe("Copy link", () => {
    const clipboard = (writeText: (t: string) => Promise<void>) =>
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    afterEach(() => {
      Reflect.deleteProperty(navigator, "clipboard");
      vi.restoreAllMocks();
    });

    // Value: protects=Copy link puts a link to this page carrying the browser's list, without save times, in the fragment on the clipboard, and says so (#97); fails_when=the link is wrong (query string, wrong base, doesn't decode to the list, carries a stamp) or the notice is missing; why_new=#97 conventions review (untested branch); seam=navigator.clipboard stubbed, real CompressionStream; no_claim=a real clipboard
    it("copies a link that carries the list", async () => {
      const writeText = vi.fn(async (_t: string) => {});
      clipboard(writeText);
      render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
      await screen.findByText("Copied a link to 1 preset.");
      const url = writeText.mock.calls[0]![0];
      expect(url.startsWith(`${window.location.origin}/#presets=1.`)).toBe(true);
      const { decodeLink } = await import("@/lib/preset-transfer");
      expect((await decodeLink(new URL(url).hash))?.entries).toEqual([
        // The stored stamp (NOW) stays home: a link says nothing about when its sender listens.
        { name: "Radio Australia", freqKhz: 9580, mode: "am" },
      ]);
    });

    // Value: protects=when the clipboard refuses, the link is shown in a prompt to copy by hand, as the page's own Copy link does; fails_when=a refused write loses the link silently; why_new=#97 conventions review (untested branch); seam=navigator.clipboard and window.prompt stubbed; no_claim=a browser without navigator.clipboard (same fallback, separate branch)
    it("falls back to a prompt when the clipboard refuses", async () => {
      clipboard(() => Promise.reject(new Error("denied")));
      const prompt = vi.spyOn(window, "prompt").mockReturnValue(null);
      render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledWith("Copy this link:", expect.stringContaining("#presets=1.")));
    });

    // Value: protects=a browser with no navigator.clipboard (an insecure context, older browsers) still gets the link, in a prompt to copy by hand (#97); fails_when=the !navigator.clipboard guard goes, so writeText throws on undefined and the link is lost silently; why_new=coverage audit pass 2: the no-clipboard branch was named as untested in the clipboard-refuses card; seam=navigator.clipboard removed, window.prompt stubbed; no_claim=a real browser's prompt
    it("shows the link in a prompt when there is no clipboard", async () => {
      Reflect.deleteProperty(navigator, "clipboard");
      expect(navigator.clipboard).toBeUndefined();
      const prompt = vi.spyOn(window, "prompt").mockReturnValue(null);
      render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledWith("Copy this link:", expect.stringContaining("#presets=1.")));
    });

    // Value: protects=a list too long for one link sends the listener to the file instead of copying a link that won't paste (#97 acceptance: fall back to the file); fails_when=an over-long link is copied, or nothing is said; why_new=#97 conventions review (untested branch); seam=navigator.clipboard stubbed, names from a fixed-seed generator so they don't compress; no_claim=where exactly the cap falls (lib test)
    it("says to use the file when the list is too long for a link", async () => {
      const writeText = vi.fn(async (_t: string) => {});
      clipboard(writeText);
      let seed = 97;
      const noise = () => String.fromCharCode(33 + ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) % 90));
      const long = Array.from({ length: 200 }, (_, i) => ({
        id: `n${i}`,
        name: Array.from({ length: 80 }, noise).join(""),
        freqKhz: 1000 + i,
        mode: "am",
      }));
      localStorage.setItem("skywave.presets", JSON.stringify(long));
      render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
      await screen.findByText("Too many presets for one link. Use Export file instead.");
      expect(writeText).not.toHaveBeenCalled();
    });

    // Value: protects=a browser without CompressionStream is told to use the file, and nothing is copied (#97); fails_when=encodeLink's throw goes uncaught, so the button does nothing silently; why_new=coverage audit: no-CompressionStream branch untested; seam=CompressionStream stubbed away, clipboard stubbed; no_claim=which real browsers lack it
    it("says to use the file when the browser can't make a link", async () => {
      const writeText = vi.fn(async (_t: string) => {});
      clipboard(writeText);
      vi.stubGlobal("CompressionStream", undefined);
      try {
        render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
        fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
        await screen.findByText("This browser can't make a link. Use Export file instead.");
        expect(writeText).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});
