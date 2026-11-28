import { afterEach, describe, expect, it, vi } from "vitest";

// The real getSchedule, wired as production wires it; only the network, the
// database client and the write itself are stand-ins.
const db = { seenStation: {} };
vi.mock("@/server/db", () => ({ db }));
const recordSeenStations = vi.fn(async () => {});
vi.mock("@/server/station-pages", () => ({ recordSeenStations }));

const HEADER = "kHz:75;Time(UTC):93;Days:59;ITU:49;Station:201;Lng:49;Target:62;Remarks:135;P:35;Start:60;Stop:60;";

afterEach(() => vi.unstubAllGlobals());

describe("getSchedule records seen stations (#129)", () => {
  // Value: protects=#129 the production schedule hands every live fetch to recordSeenStations with the real db client, the season and the stations, even outside a request (after() unavailable), so off-air pages exist next season; fails_when=the onFresh wiring on getSchedule is dropped, its dynamic imports break, or a throwing after() skips the write (each only logs, unnoticed until March); why_new=coverage audit G2/G4 and owner note: only scheduleSource with a hand-passed onFresh was tested; seam=fetch stubbed, db and recordSeenStations mocked; no_claim=the Postgres write itself
  it("hands a live fetch to recordSeenStations", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(`${HEADER}\r\n9410;0600-0700;;G;BBC;E;Eu;k;1;;\r\n`)),
    );
    const { getSchedule } = await import("./stations");
    expect((await getSchedule()).bundled).toBe(false);
    await vi.waitFor(() => expect(recordSeenStations).toHaveBeenCalledTimes(1));
    const [client, schedule, at] = recordSeenStations.mock.calls[0] as unknown as [unknown, { season: string; broadcasts: { station: string }[] }, number];
    expect(client).toBe(db);
    expect(schedule.broadcasts.map((b) => b.station)).toEqual(["BBC"]);
    expect(schedule.season).toMatch(/^[ab]\d\d$/);
    expect(typeof at).toBe("number");
  });
});
