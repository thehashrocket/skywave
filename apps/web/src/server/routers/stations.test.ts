import { describe, expect, it, vi } from "vitest";

// The real module opens a Prisma client at import; this router never uses it.
vi.mock("@/server/db", () => ({ db: {} }));

const { forPageSchedule, scheduleSource, siteSource } = await import("./stations");
const { forPage } = await import("@/lib/eibi");
const { MIN_SITES } = await import("@/lib/eibi-sites");

const HEADER = "kHz:75;Time(UTC):93;Days:59;ITU:49;Station:201;Lng:49;Target:62;Remarks:135;P:35;Start:60;Stop:60;";
const file = (station: string) => `${HEADER}\r\n9580;0000-2400;;KOR;${station};E;FE;k;1;;\r\n`;
const HOUR = 60 * 60_000;
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(start = Date.parse("2026-11-10T12:00:00Z")) {
  let clock = start;
  const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(file("Fetched")));
  const defer = vi.fn((_task: Promise<unknown>) => {});
  const get = scheduleSource({
    fetchImpl: fetchImpl as unknown as typeof fetch,
    now: () => clock,
    defer,
    bundled: { season: "b26", csv: file("Bundled") },
  });
  const names = async () => (await get()).broadcasts.map((b) => b.station);
  return { get, names, fetchImpl, defer, advance: (ms: number) => (clock += ms) };
}

describe("scheduleSource", () => {
  // Value: protects=#61 v18 a server that started after a season's turn fetches the season before now's from EiBi, once, for a pick made in it within the pick age limit, and peek then answers from it (owner, 2026-12-06 run 20); never for a pick from this season, one older than the limit, or a season it already holds; one fetch shared by concurrent picks, none again within the retry wait after a failure; the station pages and change log (onFresh) never see last season's copy; fails_when=a cold server refuses every pre-turn pick, fetches an older season a forged pick names, fetches it again per pick or after a failure at once, or records last season's stations as seen; why_new=Codex Step 11 review of run 20 (a cold server after the turn refused real pre-turn picks), owner chose the on-demand fetch; seam=fetch, clock, defer and onFresh injected; no_claim=eibispace.de keeping last season's file at the same address
  it("fetches last season once for a pick made before the turn on a server that started after it", async () => {
    let clock = Date.parse("2026-10-25T01:00:00Z"); // An hour after b26 began.
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("sked-a26") ? new Response(file("Last season")) : new Response(file("Fetched")),
    );
    const onFresh = vi.fn(async () => {});
    const get = scheduleSource({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => clock,
      defer: () => {},
      bundled: { season: "b26", csv: file("Bundled") },
      onFresh,
    });
    await get();
    const before = Date.parse("2026-10-24T23:30:00Z"); // a26, 90 minutes ago.
    expect(get.peek(before, true)).toBeNull();
    // Not for this season's pick, nor one older than the limit.
    expect(get.loadPrevious(clock - HOUR / 2, 3 * HOUR)).toBeNull();
    expect(get.loadPrevious(before, 80 * 60_000)).toBeNull(); // 90 minutes old, past an 80-minute limit.
    const load = get.loadPrevious(before, 3 * HOUR);
    expect(get.loadPrevious(before, 3 * HOUR)).toBe(load); // One fetch for both.
    await load;
    expect(fetchImpl.mock.calls.filter(([url]) => String(url).includes("sked-a26"))).toHaveLength(1);
    expect(get.peek(before, true)!.broadcasts[0]!.station).toBe("Last season");
    expect(get.loadPrevious(before, 3 * HOUR)).toBeNull(); // Held now.
    expect(onFresh).toHaveBeenCalledTimes(1); // This season's only.
    // A failed fetch isn't tried again within the retry wait.
    clock = Date.parse("2027-03-28T01:00:00Z"); // An hour into a27, on a fresh server.
    const failing = vi.fn(async () => new Response("", { status: 503 }));
    const cold = scheduleSource({
      fetchImpl: failing as unknown as typeof fetch,
      now: () => clock,
      defer: () => {},
      bundled: { season: "b26", csv: file("Bundled") },
    });
    const pick = Date.parse("2027-03-27T23:30:00Z"); // b26.
    expect(cold.loadPrevious(clock - 10 * 60_000, 30 * 60_000)).toBeNull(); // This season's, even before a fetch.
    await expect(cold.loadPrevious(pick, 3 * HOUR)).rejects.toThrow();
    expect(cold.loadPrevious(pick, 3 * HOUR)).toBeNull();
    clock += 11 * 60_000;
    await expect(cold.loadPrevious(pick, 3 * HOUR)).rejects.toThrow();
    expect(failing).toHaveBeenCalledTimes(2);
  });

  // Value: protects=getSchedule.peek (a report's pick-station check, #61 v18) reads the live copy this server has for this season, the fetched one, and never starts or schedules a fetch itself; nothing before the first fetch or once the season has turned (owner, run 17: never vouch from the bundled copy or last season's), but the copy for a time in the season it holds (owner, run 18: a pick made before the turn), kept as last season's once a refresh brings the next (owner, run 19); asked fresh, this season's only within its refresh age (an ended season's whatever its age, owner run 20), with refreshing() the refresh under way (owner, run 19); fails_when=peek fetches from eibispace.de (a report adding load on a volunteer site), returns the bundled copy before the first fetch, returns last season's copy for now, refuses it for a time in its own season, drops it when the next season's copy arrives, serves a copy past its refresh age as fresh, refuses an ended season's copy for its age, or hides the refresh under way, or ignores the fetched copy; why_new=run 14 (owner: check a pick's station against the schedule without a fetch, 2026-12-05), run 17 (Codex: a cold server vouched from the bundled copy); seam=fetch, clock and defer injected; no_claim=Vercel instances sharing a copy
  it("peeks at the copy it has without fetching", async () => {
    const { get, fetchImpl, defer, advance } = setup();
    expect(get.peek()).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(defer).not.toHaveBeenCalled();
    await get();
    expect(get.peek()).toMatchObject({ bundled: false });
    expect(get.peek()!.broadcasts[0]!.station).toBe("Fetched");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    // Past its refresh age (a day) in the same season: there, but not fresh, until a refresh
    // lands (owner, run 19); refreshing() is that refresh.
    advance(25 * HOUR);
    expect(get.peek()).toMatchObject({ bundled: false });
    expect(get.peek(undefined, true)).toBeNull();
    expect(get.refreshing()).toBeNull();
    await get();
    const refresh = get.refreshing();
    expect(refresh).not.toBeNull();
    await refresh;
    expect(get.peek(undefined, true)).toMatchObject({ bundled: false });
    expect(get.refreshing()).toBeNull();
    // Past the season's turn (EiBi's seasons run at most seven months), until a fetch; still
    // the copy for a pick made in the season it holds (owner, run 18).
    const fetchedAt = advance(0);
    advance(220 * 24 * 60 * 60_000);
    expect(get.peek()).toBeNull();
    expect(get.peek(fetchedAt)).toMatchObject({ bundled: false });
    // An ended season doesn't change: asked fresh, its copy answers whatever its age (owner, run 20).
    expect(get.peek(fetchedAt, true)).toMatchObject({ bundled: false });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    // A refresh brings the new season; last season's copy still answers for a time in it
    // (owner, run 19: a pick made before the turn).
    const old = get.peek(fetchedAt)!.season;
    await get();
    await settled();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(get.peek()!.season).not.toBe(old);
    expect(get.peek(fetchedAt)!.season).toBe(old);
  });

  // Value: protects=a live season file naming a numbers station the catalog doesn't know (a rename like "E11 Polish Numbers" next season) logs one warning naming it, while known names (E11 Polish Spy Numbers) and ordinary broadcasters stay quiet and the schedule is still served (#148, owner); fails_when=a renamed numbers station brings its season grid back silently, or known names warn; why_new=owner: warn on the live file, the drift test covers only the bundled season; seam=fetch; no_claim=EiBi's naming next season
  it("warns once about numbers stations no catalog station names", async () => {
    const { names, fetchImpl } = setup();
    const row = (station: string) => `9580;0000-2400;;POL;${station};E;Eu;k;1;;\r\n`;
    fetchImpl.mockImplementationOnce(
      async () => new Response(`${HEADER}\r\n${row("E11 Polish Spy Numbers")}${row("E11 Polish Numbers")}${row("E11 Polish Numbers")}${row("BBC")}`),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await names()).toContain("E11 Polish Numbers");
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toMatch(/b26 lists numbers stations .*: E11 Polish Numbers$/);
    } finally {
      warn.mockRestore();
    }
  });

  // Value: protects=the season's file is fetched from EiBi's season URL without following redirects, decoded as Latin-1, and served from cache for a day; fails_when=the wrong season is asked for, accented names come out garbled, or every page load refetches; why_new=owner decision: fetch and cache; seam=fetch; no_claim=eibispace.de's availability
  it("fetches this season's file once a day", async () => {
    const { get, fetchImpl, advance } = setup();
    fetchImpl.mockImplementationOnce(async () => new Response(Buffer.from(file("Rádio Nacional"), "latin1")));
    const first = await get();
    expect(first).toMatchObject({ season: "b26", bundled: false });
    expect(first.broadcasts[0]!.station).toBe("Rádio Nacional");
    expect(fetchImpl.mock.calls[0]![0]).toBe("http://www.eibispace.de/dx/sked-b26.csv");
    expect(fetchImpl.mock.calls[0]![1]).toMatchObject({ redirect: "error" });
    advance(23 * HOUR);
    await get();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  // Value: protects=with nothing fetched, a failed or wrong fetch serves the bundled copy marked as such, and the next try waits ten minutes; fails_when=names vanish (or the query errors) while eibispace.de is down, or a down site is hit on every page load; why_new=owner decision: bundled fallback; seam=fetch; no_claim=the bundled copy is this season's
  it.each([
    ["the site is down", () => Promise.reject(new TypeError("fetch failed"))],
    ["it answers with an error", async () => new Response("oops", { status: 404 })],
    ["the file isn't the schedule", async () => new Response("<html>moved</html>")],
  ])("serves the bundled copy when %s", async (_, failure) => {
    const { get, names, fetchImpl, advance } = setup();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchImpl.mockImplementation(failure);
    expect(await get()).toMatchObject({ bundled: true, season: "b26" });
    expect(await names()).toEqual(["Bundled"]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    advance(10 * 60_000);
    fetchImpl.mockImplementation(async () => new Response(file("Fetched")));
    // The next try runs behind the response (see the test below); the one after has the live copy.
    expect(await names()).toEqual(["Bundled"]);
    await settled();
    expect(await names()).toEqual(["Fetched"]);
  });

  // Value: protects=while EiBi stays down, only an instance's first load waits on it: every later try (one each ten minutes) runs through defer and the bundled copy is answered at once, never recorded as live, until a try succeeds; fails_when=a visitor waits out EiBi's 10 s timeout every ten minutes for a copy the server already holds, a retry is awaited, or peek vouches from the bundled copy meanwhile; why_new=whole-repo review 2026-12-22; seam=fetch that never answers, clock and defer injected; no_claim=EiBi's real response times
  it("retries behind the response once the first load has failed", async () => {
    const { get, names, fetchImpl, defer, advance } = setup();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchImpl.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await names()).toEqual(["Bundled"]);
    expect(defer).not.toHaveBeenCalled();

    advance(10 * 60_000);
    let answer!: (r: Response) => void;
    fetchImpl.mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)));
    // EiBi hasn't answered and never needs to for this response.
    expect(await names()).toEqual(["Bundled"]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(defer).toHaveBeenCalledTimes(1);
    expect(get.peek()).toBeNull();
    expect(await names()).toEqual(["Bundled"]); // the same try is still out: no third request
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    answer(new Response(file("Fetched")));
    await settled();
    expect(await names()).toEqual(["Fetched"]);
    expect(get.peek()).toMatchObject({ bundled: false });
  });

  // Value: protects=after a day the cached copy is served at once while a refresh runs through defer, and a failed refresh keeps it; fails_when=a page waits on eibispace.de, or a failed refresh drops the names; why_new=station names; seam=fetch, defer; no_claim=none
  it("refreshes in the background and keeps its copy through a failure", async () => {
    const { names, fetchImpl, defer, advance } = setup();
    await names();
    advance(25 * HOUR);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchImpl.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await names()).toEqual(["Fetched"]);
    expect(defer).toHaveBeenCalledTimes(1);
    await settled();
    fetchImpl.mockImplementationOnce(async () => new Response(file("Newer")));
    expect(await names()).toEqual(["Fetched"]); // backing off: no new request yet
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    advance(10 * 60_000);
    await names();
    await settled();
    expect(await names()).toEqual(["Newer"]);
  });

  // Value: protects=a new season counts as expired even within the day, so the switch in late October or March fetches the new file; fails_when=the old season's schedule is served for up to a day after the switch; why_new=station names; seam=fetch; no_claim=none
  it("fetches the new season's file at the switch", async () => {
    const { get, fetchImpl, advance } = setup(Date.parse("2027-03-27T23:00:00Z"));
    await get();
    advance(2 * HOUR);
    await get();
    await settled();
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual([
      "http://www.eibispace.de/dx/sked-b26.csv",
      "http://www.eibispace.de/dx/sked-a27.csv",
    ]);
    expect((await get()).season).toBe("a27");
  });
});

describe("scheduleSource onFresh (#129)", () => {
  function withHook(onFresh: (s: { season: string }, nowMs: number) => Promise<void>, fail = false) {
    let clock = Date.parse("2026-11-10T12:00:00Z");
    const fetchImpl = vi.fn(async () => (fail ? new Response("", { status: 503 }) : new Response(file("Fetched"))));
    const tasks: Promise<unknown>[] = [];
    const get = scheduleSource({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => clock,
      defer: (t) => void tasks.push(t),
      bundled: { season: "b26", csv: file("Bundled") },
      onFresh,
    });
    return { get, tasks, advance: (ms: number) => (clock += ms) };
  }

  // Value: protects=#129 each live fetch is handed to onFresh exactly once, after the response (through defer), with its season, and a cached answer doesn't hand it over again; fails_when=the seen list is written on every page load, never, or before the response; why_new=#129 seen stations; seam=fetch, defer; no_claim=the database write
  it("hands each live fetch over once, after the response", async () => {
    const onFresh = vi.fn(async (_s: { season: string }, _nowMs: number) => {});
    const { get, tasks, advance } = withHook(onFresh);
    await get();
    await get();
    expect(tasks).toHaveLength(1);
    await Promise.all(tasks);
    expect(onFresh).toHaveBeenCalledTimes(1);
    expect(onFresh.mock.calls[0]![0]).toMatchObject({ season: "b26" });
    // A day later, the background refresh is a new fetch: handed over once more.
    advance(25 * HOUR);
    await get();
    await Promise.all(tasks);
    await settled();
    expect(onFresh).toHaveBeenCalledTimes(2);
  });

  // Value: protects=#129 a failing or hanging seen-list write never fails, slows or blocks the schedule: get() answers, the failure is logged once; fails_when=a database outage breaks Find a station or the readout's names; why_new=#129 owner: must not slow or break the schedule path; seam=fetch, defer; no_claim=none
  it("serves the schedule when onFresh fails or hangs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const failing = withHook(async () => {
        throw new Error("db down");
      });
      expect((await failing.get()).broadcasts[0]!.station).toBe("Fetched");
      await Promise.all(failing.tasks);
      expect(warn).toHaveBeenCalledWith("stations.seen: not recorded:", expect.any(Error));
      const hanging = withHook(() => new Promise(() => {}));
      expect((await hanging.get()).broadcasts[0]!.station).toBe("Fetched");
    } finally {
      warn.mockRestore();
    }
  });

  // Value: protects=#129 the bundled copy (possibly an old season) is never recorded as seen; fails_when=a server that can't reach eibispace.de marks last season's stations as seen now; why_new=#129 seen stations; seam=fetch; no_claim=none
  it("never hands over the bundled copy", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const onFresh = vi.fn(async () => {});
      const { get, tasks } = withHook(onFresh, true);
      expect((await get()).bundled).toBe(true);
      await Promise.all(tasks);
      expect(onFresh).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

describe("stations.schedule for the page (#72)", () => {
  // Value: protects=the page gets broadcasts with their broadcaster country (#263) but no listed rows, plus the target and country names, and a site key only where the table places it, with one point per site (a group's centre, marked; a group wider than the approx slack left unplaced), while the server keeps the full listing (with an empty country list, a placed site carries no country either); fails_when=the listing leaks to the page, the country is dropped, an unplaced key reaches it, a group isn't averaged and marked, or a wide group is placed; why_new=#72 D7/D13 kept sites server-only; the owner opened placed sites to the page for the better-receiver offer's path tests; #263 opened the country; seam=fetch; no_claim=compressed transfer size
  it("keeps the listing on the server and gives the page countries and placed sites", async () => {
    const { get } = setup();
    const schedule = await get();
    expect(schedule.listed[0]).toMatchObject({ station: "Fetched", country: "KOR", site: "KOR-k" });
    const plain = { khz: 9580, start: 0, end: 1440, days: "", station: "Fetched", lang: "E", target: "FE", country: "KOR" };
    // No table, or one that doesn't place the key: no site at all.
    const bare = forPageSchedule(schedule);
    expect(Object.keys(bare).sort()).toEqual(["broadcasts", "bundled", "countryNames", "season", "sites", "targetNames"]);
    expect(bare.countryNames).toEqual({ KOR: "South Korea" });
    expect(bare.broadcasts[0]).toEqual(plain);
    expect(bare.sites).toEqual({});
    expect(forPageSchedule(schedule, new Map([["KOR-k", { country: "KOR", coords: [] }]])).broadcasts[0]).toEqual(plain);
    // A group of two transmitters: their centre, marked.
    const table = new Map([["KOR-k", { country: "KOR", coords: [[37.0, 127.0], [37.5, 127.5]] as [number, number][] }]]);
    const page = forPageSchedule(schedule, table, {});
    expect(page.broadcasts[0]).toEqual({ ...plain, site: "KOR-k" });
    expect(page.sites).toEqual({ "KOR-k": { lat: 37.25, lon: 127.25, group: true } });
    // A group spread wider than the approximate slack (Townsville to Darwin) isn't placed:
    // its centre could be where no transmitter stands (owner, 2026-12-03).
    const wide = new Map([["KOR-k", { country: "AUS", coords: [[-19.2, 146.8], [-12.4, 131.0]] as [number, number][] }]]);
    const spread = forPageSchedule(schedule, wide);
    expect(spread.broadcasts[0]).toEqual(plain);
    expect(spread.sites).toEqual({});
  });

  // Value: protects=D31 a placed site reaches the page with its place name and its host country's display name (from the bundled README country list, through displayName: "Myanmar (Burma)" reads "Myanmar"; SHORT_COUNTRY's "South Korea", "United Kingdom"), the host's country and not the broadcaster's, while a host code with no listed name leaves `country` out and a nameless site, or one whose name is only an EiBi note, leaves `name` out (no blank strings); fails_when=the map caption gets an ITU code, the broadcaster's country, a blank, "undefined", EiBi's raw note ("Varying site, see …") or an inverted country ("Korea, South") in place of a name, or the cache serves names for a different country table; why_new=D31 world map caption and list headings; seam=none; no_claim=how the page words a site with neither name
  it("names a placed site and its host country", async () => {
    const { get } = setup();
    const schedule = await get();
    const at = [[37.5, 127.0]] as [number, number][];
    const countries = { KOR: "Korea, South", MYA: "Myanmar (Burma)" };
    const named = forPageSchedule(schedule, new Map([["KOR-k", { country: "MYA", coords: at, name: "Kimjae" }]]), countries);
    expect(named.sites).toEqual({ "KOR-k": { lat: 37.5, lon: 127, name: "Kimjae", country: "Myanmar" } });
    // A host code the list doesn't name: no country, and no code in its place.
    const unlisted = forPageSchedule(schedule, new Map([["KOR-k", { country: "XYZ", coords: at, name: "Kimjae" }]]), countries);
    expect(unlisted.sites["KOR-k"]).toEqual({ lat: 37.5, lon: 127, name: "Kimjae" });
    // A site EiBi gives no name: no name key.
    const nameless = forPageSchedule(schedule, new Map([["KOR-k", { country: "KOR", coords: at }]]), countries);
    // EiBi's inverted "Korea, South" gets the map's short name (owner, 2026-12-03).
    expect(nameless.sites["KOR-k"]).toEqual({ lat: 37.5, lon: 127, country: "South Korea" });
    // The same schedule and site table with another country list isn't served from the cache.
    const table = new Map([["KOR-k", { country: "D", coords: at, name: "Kimjae" }]]);
    expect(forPageSchedule(schedule, table, { D: "Germany" }).sites["KOR-k"]!.country).toBe("Germany");
    expect(forPageSchedule(schedule, table, { D: "Deutschland" }).sites["KOR-k"]!.country).toBe("Deutschland");
    // EiBi's notes don't reach the page: only the place, or no name at all (owner, 2026-12-03).
    const noted = (name: string) => forPageSchedule(schedule, new Map([["KOR-k", { country: "G", coords: at, name }]])).sites["KOR-k"];
    expect(noted("one of: Inskip (Lancashire)")).toMatchObject({ name: "Inskip (Lancashire)", country: "United Kingdom" });
    expect(noted("Varying site, see rsgb.org/main/gb2rs/")).toEqual({ lat: 37.5, lon: 127, country: "United Kingdom" });
    // By default the bundled list names it (the real README's spelling).
    expect(forPageSchedule(schedule, new Map([["KOR-k", { country: "D", coords: at, name: "Nauen" }]])).sites["KOR-k"]).toMatchObject({
      name: "Nauen",
      country: "Germany",
    });
  });
  // Value: protects=#263 countryNames covers every broadcaster and transmitter code the rows use, through the same names as the map (SHORT_COUNTRY, displayName), and nothing else: an unused code isn't sent, an unlisted code gets no name; fails_when=a row's code has no name while the list has one, unused names are sent, or a raw code stands in; why_new=new field; seam=forPageSchedule with a small table; no_claim=README name spelling
  it("names the countries the rows use and no others", () => {
    const row = (station: string, country: string, site?: string) => ({
      khz: 9580,
      start: 0,
      end: 1440,
      days: "",
      station,
      lang: "E",
      target: "Eu",
      country,
      ...(site && { site }),
    });
    const listed = [row("BBC", "G", "CYP"), row("BBC", "G"), row("Radio Myanmar", "MYA"), row("Mystery", "XYZ")];
    const schedule = { season: "b26", bundled: false, targetNames: {}, listed, broadcasts: listed.map(forPage) };
    const countries = { G: "United Kingdom of Great Britain", MYA: "Myanmar (Burma)", CYP: "Cyprus", D: "Germany" };
    expect(forPageSchedule(schedule, undefined, countries).countryNames).toEqual({ G: "United Kingdom", CYP: "Cyprus", MYA: "Myanmar" });
  });

});

describe("stations.schedule target names (station search)", () => {
  // Value: protects=the page gets a name for each target code the season uses, from the bundled README lists, prefix codes included, and nothing for a blank or unnamed code, for both a fetched and the bundled schedule; fails_when=names come from the wrong table, the prefix rule is lost, an unnamed code gets a made-up entry, or the bundled fallback has none; why_new=station search re-check D5; seam=fetch; no_claim=EiBi's README wording
  it("names the season's target codes", async () => {
    const rows = ["9580;0000-2400;;KOR;A;E;FE;k;1;;", "6180;0000-2400;;CHN;B;E;WAf;;1;;", "7200;0000-2400;;CHN;C;E;Tas;;1;;", "7300;0000-2400;;CHN;D;E;;;1;;"];
    const csv = `${HEADER}\r\n${rows.join("\r\n")}\r\n`;
    const targets = { areas: { FE: "Far East", Af: "Africa" }, countries: { CHN: "China" }, prefixes: { W: "West" } };
    const fetched = scheduleSource({
      fetchImpl: (async () => new Response(csv)) as unknown as typeof fetch,
      now: () => Date.parse("2026-11-10T12:00:00Z"),
      defer: () => {},
      bundled: { season: "b26", csv },
      targets,
    });
    expect((await fetched()).targetNames).toEqual({ FE: "Far East", WAf: "West Africa" });
    const offline = scheduleSource({
      fetchImpl: (async () => new Response("", { status: 503 })) as unknown as typeof fetch,
      now: () => Date.parse("2026-11-10T12:00:00Z"),
      defer: () => {},
      bundled: { season: "b26", csv },
      targets,
    });
    const bundled = await offline();
    expect(bundled.bundled).toBe(true);
    expect(bundled.targetNames).toEqual({ FE: "Far East", WAf: "West Africa" });
  });
});

/** A README with `n` sites, KOR-k placed at `lat`. */
const readmeFile = (lat: number, n = MIN_SITES) =>
  [
    "   IV) Transmitter site codes.",
    `   KOR: k-Kimjae ${lat}N00-126E50`,
    // Three-character codes, so up to 46,656 fillers stay distinct site codes.
    ...Array.from({ length: n - 1 }, (_, i) => `        ${i.toString(36).padStart(3, "0")}-Filler 10N00-010E00`),
  ].join("\r\n");

describe("siteSource", () => {
  function sites(start = Date.parse("2026-11-10T12:00:00Z")) {
    let clock = start;
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(readmeFile(35)));
    const defer = vi.fn((_task: Promise<unknown>) => {});
    const get = siteSource({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => clock,
      defer,
      bundled: () => new Map([["KOR-k", { country: "KOR", coords: [[1, 1]] }]]),
    });
    const kimjae = () => get().get("KOR-k")!.coords[0]![0];
    return { get, kimjae, fetchImpl, defer, advance: (ms: number) => (clock += ms) };
  }

  // Value: protects=a page load's peek never fetches EiBi's README, yet serves the fresher table once an answer's lookup fetched it; fails_when=peek starts a fetch (every cold server would hit eibispace.de on a visit), or peek keeps the bundled table after a refresh; why_new=owner chose (2026-12-03) that page loads add no EiBi traffic; seam=fetch, defer; no_claim=how often Vercel starts servers
  it("peeks without fetching, and sees what an answer fetched", async () => {
    const { get, fetchImpl, defer } = sites();
    expect(get.peek().get("KOR-k")!.coords[0]![0]).toBe(1);
    get.peek();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(defer).not.toHaveBeenCalled();
    get();
    await defer.mock.calls[0]![0];
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(get.peek().get("KOR-k")!.coords[0]![0]).not.toBe(1);
  });

  // Value: protects=an answer never waits on eibispace.de: the first lookup answers from the bundled table and starts one background fetch of EiBi's README (no redirects), shared by answers while it runs, whose table later lookups use for a day; fails_when=submit awaits the README, the bundled table is ignored, answers during a download start more fetches, or every answer refetches; why_new=#72 D9; seam=fetch, defer; no_claim=eibispace.de's availability
  it("answers from the bundled table and refreshes in the background", async () => {
    const { kimjae, fetchImpl, defer, advance } = sites();
    expect(kimjae()).toBe(1);
    expect(defer).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]![0]).toBe("http://www.eibispace.de/dx/README.TXT");
    expect(fetchImpl.mock.calls[0]![1]).toMatchObject({ redirect: "error" });
    // Answers while the README is still downloading share that one fetch.
    expect(kimjae()).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(defer).toHaveBeenCalledTimes(1);
    await settled();
    expect(kimjae()).toBe(35);
    advance(23 * HOUR);
    kimjae();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    advance(2 * HOUR);
    fetchImpl.mockImplementationOnce(async () => new Response(readmeFile(36)));
    expect(kimjae()).toBe(35); // still the old table while the refresh runs
    await settled();
    expect(kimjae()).toBe(36);
  });

  // Value: protects=a README that fails, errors or is cut short keeps the last good table and is asked for again only after ten minutes; fails_when=a broken file empties the sites, or a down site is hit on every answer; why_new=#72 D6/D11; seam=fetch, defer; no_claim=none
  it.each([
    ["the site is down", () => Promise.reject(new TypeError("fetch failed"))],
    ["it answers with an error", async () => new Response("oops", { status: 404 })],
    ["the file is cut short", async () => new Response(readmeFile(40, 300))],
  ])("keeps the last good table when %s", async (_, failure) => {
    const { kimjae, fetchImpl, advance } = sites();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    kimjae();
    await settled();
    advance(25 * HOUR);
    fetchImpl.mockImplementation(failure);
    kimjae();
    await settled();
    expect(kimjae()).toBe(35);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    advance(9 * 60_000);
    kimjae();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    advance(60_000);
    fetchImpl.mockImplementation(async () => new Response(readmeFile(37)));
    kimjae();
    await settled();
    expect(kimjae()).toBe(37);
  });

  // Value: protects=a refused README is logged with its own site count and the last good table's, and that table is the one checked against; fails_when=a refusal is silent or omits the counts; why_new=owner rule before /ship (#72); seam=fetch, defer, console.warn; no_claim=none beyond protects
  it("logs both counts when it refuses a README", async () => {
    const { kimjae, fetchImpl, advance } = sites();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    kimjae();
    await settled();
    advance(25 * HOUR);
    fetchImpl.mockImplementation(async () => new Response(readmeFile(40, 500)));
    kimjae();
    await settled();
    expect(kimjae()).toBe(35);
    expect(String(warn.mock.calls.at(-1)![1])).toMatch(
      /500 transmitter sites, under 80% of the largest good table's 1000/,
    );
  });

  // Value: protects=the refusal bar is the largest table this server has accepted, so a run of slightly short READMEs can't step it down (2,500 accepted, then 2,000, then 1,600 refused though it is 80% of 2,000); fails_when=a new README is compared with the current table only (or the larger of bundled and current); why_new=#72 follow-up, outside voice OV4 (owner D6); seam=fetch, defer, console.warn; no_claim=a real permanent shrink in EiBi's list (refused until the next deploy, by choice)
  it("never lets the refusal bar step down", async () => {
    const { kimjae, fetchImpl, advance } = sites();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const refreshWith = async (lat: number, n: number) => {
      fetchImpl.mockImplementation(async () => new Response(readmeFile(lat, n)));
      advance(25 * HOUR);
      kimjae();
      await settled();
    };
    kimjae(); // starts the first refresh (1,000 sites)
    await settled();
    await refreshWith(36, 2_500);
    expect(kimjae()).toBe(36);
    await refreshWith(37, 2_000);
    expect(kimjae()).toBe(37);
    await refreshWith(38, 1_600);
    expect(kimjae()).toBe(37);
    expect(String(warn.mock.calls.at(-1)![1])).toMatch(/1600 transmitter sites, under 80% of the largest good table's 2500/);
  });

  // Value: protects=the page's schedule request never fetches the README, so a slow eibispace.de README can't delay a page load; fails_when=the README fetch moves onto the schedule path; why_new=#72 D9; seam=fetch; no_claim=none
  it("isn't fetched with the schedule", async () => {
    const { get, fetchImpl } = setup();
    await get();
    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual(["http://www.eibispace.de/dx/sked-b26.csv"]);
  });
});
