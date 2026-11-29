import { languageNames } from "@/lib/eibi";
import { HFCC_PAGE, type FiledEntry, type PlanEntry, type StationPlan } from "@/lib/hfcc";
import { datesText, khzText, rowKey, seasonName, utcWindow } from "@/lib/station-pages";

/**
 * Next season's filed plans (#130), from HFCC: server-rendered tables in UTC
 * only, with no Listen (the season hasn't started) and no "on now" (nothing
 * here is on the air yet). Kept apart from the live schedule in look and words.
 */

/** "28 March 2027": the day a season starts. */
export function switchDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

const CHANGE_TAG: Record<PlanEntry["change"], string> = {
  same: "",
  "days-dates": "Filed days or dates differ",
  retimed: "Filed times differ",
  "new-time": "Filed at a new time",
  "new-frequency": "Filed on a new frequency",
};

/** What merging made each entry unique by (server/next-season-match.ts), as a React key. */
const entryKey = (e: FiledEntry) => [e.khz, e.start, e.end, e.days, e.from, e.to, e.lang, e.drm, e.broadcaster].join("|");

const whenText =(e: Pick<FiledEntry, "days" | "from" | "to">) => [e.days, datesText(e)].filter(Boolean).join(", ");

function FiledRow({ entry, broadcaster }: { entry: FiledEntry | PlanEntry; broadcaster?: boolean }) {
  const when = whenText(entry);
  const change = "change" in entry ? entry.change : undefined;
  return (
    <tr>
      <td className="signal-freq">
        {khzText(entry.khz)}
        {entry.drm && <span className="station-tag"> DRM</span>}
        {change && change !== "same" && <span className="station-tag"> {CHANGE_TAG[change]}</span>}
      </td>
      <td>
        {utcWindow(entry)}
        {when && <span className="station-days"> {when}</span>}
        {"was" in entry && entry.was?.length ? (
          <span className="station-days"> (now {entry.was.map(utcWindow).join(", ")})</span>
        ) : null}
      </td>
      {broadcaster && <td>{entry.broadcaster}</td>}
      <td>{entry.lang}</td>
      <td>{entry.sites.join(", ")}</td>
    </tr>
  );
}

/** Filed slots as a table: a station's own (with what changes), or the unmatched list (with the broadcaster). */
export function FiledTable({
  entries,
  broadcaster = false,
}: {
  entries: readonly (FiledEntry | PlanEntry)[];
  broadcaster?: boolean;
}) {
  return (
    <div className="station-schedule-wrap">
      <table className="station-schedule">
        <thead>
          <tr>
            <th scope="col">Frequency</th>
            <th scope="col">UTC</th>
            {broadcaster && <th scope="col">Broadcaster</th>}
            <th scope="col">Languages</th>
            <th scope="col">Site</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <FiledRow key={entryKey(e)} entry={e} broadcaster={broadcaster} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The credit for the plans, in a page's "Where this comes from". */
export function HfccCredit() {
  return (
    <>
      Next-season plans: HFCC coordination schedule (
      <a href={HFCC_PAGE} target="_blank" rel="noreferrer">
        hfcc.org
      </a>
      ), as broadcasters filed them.
    </>
  );
}

/** A station page's next-season section. */
export function NextSeasonPlan({ plan }: { plan: StationPlan }) {
  const season = seasonName(plan.planSeason);
  return (
    <section id="station-next-season" aria-labelledby="station-next-season-h">
      <h2 id="station-next-season-h">Next season (filed plans)</h2>
      <p className="signal-note">
        Filed plans, not the live schedule: what this station&rsquo;s broadcaster has filed with HFCC for {season},
        which starts {switchDate(plan.switchMs)}. Plans can change before then, and a filing can ask for more hours than
        go on the air. Times and days are UTC.
      </p>
      {plan.changes === 0 && <p>The filed plans match this season&rsquo;s schedule.</p>}
      <FiledTable entries={plan.entries} />
      {plan.notFiled.length > 0 && (
        <>
          <h3>This season&rsquo;s slots with nothing filed</h3>
          <p className="signal-note">
            Nothing is filed on these frequencies at these times. They may be dropping out, or be filed under a name
            skywave couldn&rsquo;t tie to this station.
          </p>
          <div className="station-schedule-wrap">
            <table className="station-schedule">
              <thead>
                <tr>
                  <th scope="col">Frequency</th>
                  <th scope="col">UTC</th>
                  <th scope="col">Languages</th>
                </tr>
              </thead>
              <tbody>
                {plan.notFiled.map((r) => {
                  const when = whenText(r);
                  return (
                    <tr key={rowKey(r)}>
                      <td className="signal-freq">{khzText(r.khz)}</td>
                      <td>
                        {utcWindow(r)}
                        {when && <span className="station-days"> {when}</span>}
                      </td>
                      <td>{languageNames(r.lang) || r.lang}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
