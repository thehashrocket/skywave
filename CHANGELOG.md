# Changelog

Notable changes to skywave, newest first. Versions come from `VERSION` (four parts, `MAJOR.MINOR.PATCH.MICRO`); /ship bumps it and writes each release's entry here. Before 0.44.0.0 the numbers were assigned afterwards, one per merged PR (minor for a feature, patch for a fix, micro for docs, chores and dependency bumps).

## [0.90.1.0] - 2026-12-31

### Fixed
- **The dial shows that it scrolls on a phone (#292).** At 390px wide the glass stops at about 11 MHz, and nothing said the 16 m to 11 m broadcast bands and the 20 m to 10 m ham bands were off to the right. The edge with more dial now fades out, as the listen tabs' row does, and stops fading at the end it has reached. Where the whole dial fits, nothing changes. The two rows share one helper, `lib/scroll-edges.ts`.

## [0.90.0.0] - 2026-12-31

### Changed
- **Find a station opens on stations meant for you (#293).** A first visit's list held everything on the air, lowest frequency first: stations aimed at other continents, aircraft data and Navy teleprinters. With no filters saved it now opens on voice broadcasts aimed at the broad region of the browser's time zone, or at any area when the zone doesn't say. It doesn't guess a language, which would hide stations a shortwave listener may want. The guess shows in the filters and the status line, is never saved, and ends when a filter is changed or cleared; saved filters always win. It also steps aside while a name is typed, so a search for WWV still finds it.
- **49 m to 19 m lead the on-now list, for everyone (#293).** They're the bands most likely to carry at most hours, and "Scheduled now" already put them first. The other broadcast bands follow, then the rest under "Outside the broadcast bands".

## [0.89.3.0] - 2026-12-31

### Removed
- **Google Analytics, and the cookie bar with it (#294).** On a first visit the bar covered about 15% of a phone's screen, over the mode buttons, until it was answered. Vercel Web Analytics already counts visits and listens without cookies, so Google Tag Manager, the bar, the footer's Cookie settings and `NEXT_PUBLIC_GTM_ID` are gone. Skywave's own code sets no cookies now. A browser that pressed Accept keeps Google's `_ga` cookies until they expire, and nothing on the site reads them.

### Deploy
- Web only. The bar goes when this deploys. `NEXT_PUBLIC_GTM_ID` can then be deleted from Production in Vercel; nothing reads it.

## [0.89.2.0] - 2026-12-28

### Fixed
- **The decode panel no longer says "Decoding" on wide-shift signals.** On the US Navy's 4985 kHz (two tones 850 Hz apart) RTTY and NAVTEX locked onto the sides of one loud tone and said "Decoding" over an empty box. The tone search now takes a pair only if the power falls on both sides of each tone: by 5 dB for RTTY, by 1 dB for NAVTEX, whose tones run closer together (`STANDS_OUT_DB`, `skywave_radio/fsk.py`). A pair already found is kept through fades as before.

## [0.89.1.0] - 2026-12-28

### Fixed
- **Coast stations and coastguards open in USB.** EiBi has no field for the mode, so Find a station, station pages and Listen guess it from the frequency, and most coast stations sit outside the bands that guess gives USB: AM on 1770 kHz (Shetland Coastguard), LSB on 1925 (Humber). A coast station speaking between 1606.5 and 27,500 kHz now opens in USB, the only sideband ITU-R M.1173 allows them. That is about 60 stations in the bundled B26 schedule. Their fax and data rows keep the old rule. The names moved from `lib/signal-kind.ts` to `lib/coast-stations.ts`, which both files read.
- **A station with USB in its name opens in USB.** WJHR on 15,555 kHz, Warsan Radio on 7750 and two French Navy stations on 3909 and 3942 opened in AM.
- **Tune on the world map picks the same mode as Find a station.** It used the dial's plain guess, so aircraft weather and ship stations opened in AM from the map.

## [0.89.0.0] - 2026-12-28

### Added
- **FGKT is a signal station.** EiBi added "FGKT Music and Numbers" (6970 kHz) to its schedule in early December. It now has a page at `/signals/fgkt`, which its old broadcaster page redirects to, and a row in Signal stations, and Listen ranks receivers by the path from Naro-Fominsk, where it is thought to be. Priyom has also logged it on 5400 kHz, moving at no set time. EiBi lists only 6970, so that is the one offered.

### Fixed
- **Listen opens FGKT in USB.** With no catalog entry, the mode came from the frequency, which is outside the ham and mobile bands, so it opened in AM. The entry also ends the `stations.schedule` warning about a numbers station the catalog doesn't name.

## [0.88.0.1] - 2026-12-28

### Security
- **mysql2 is on 3.27.0.** Prisma 7.10.1 pins 3.24.4 for its own tools, which has a high-severity SQL injection advisory (GHSA-f763-mv98-7rv9). Skywave only uses PostgreSQL, so no query went through it. The override in `pnpm-workspace.yaml` can go once Prisma ships a fixed version.

### Changed
- Updated Next.js to 16.5.3, tRPC to 11.37.2, React Query to 5.108.11, `@vercel/functions` to 3.13.0 and superjson to 2.2.7; for development, TypeScript 7.1.2, Vitest 5.1.2, Prettier 3.10.3, tsx 4.23.16, dotenv 18.0.10 and the Node and React types. maplibre-gl stays at 6.12.0, the version the map's tests expect.

## [0.88.0.0] - 2026-12-23

### Added
- **The band and the kind of station in the player.** Beside Copy link, the readout shows the dial's band as Find a station labels it ("SW 60 m", "MW") wherever the dial is. When a station is scheduled there and its kind can be told, its icon follows with its word: Broadcaster, Ham or Utility. On a shared frequency the kind is the first station's, the one the line above names.

### Fixed
- **A long station name no longer runs under the letter-keys checkbox.** The line under the frequency sat in a grid whose automatic column grew to the whole name, so the ellipsis never started ("WWCR 3 Nashville, TN (United States) · English" overran by about 60px on a desktop). The column now stops at the readout's width, "+N more" and "Next season" keep their place after the cut name, and hovering over the name gives the whole listing.

## [0.87.1.0] - 2026-12-23

### Changed
- **Station names get their line back in Find a station.** The broadcaster, ham or utility icon sat before the name, which left search results on a desktop about nine letters of it ("Radio Reb…"). It now leads the line under the name, beside "to …", and stands alone there when a row has no route.
- **The same band labels in On this receiver.** Strong signals now showed the band as a bare "31m" in its own column. It now has Find a station's label under the frequency ("SW 31 m", "MW"), which also leaves the station name more room. No icons there: the scan covers broadcast bands only.

## [0.87.0.0] - 2026-12-23

### Added
- **Each row in Find a station shows its band.** A small label under the frequency reads LW, MW, or SW with the meter band when the frequency is in one ("SW 31 m"). Shortwave stations between the listed meter bands read plain "SW".
- **An icon for broadcaster, ham or utility.** A mast, a Morse key or a run of pulses before the station's name, with a key in words above the list, and both the kind and the band in the row's spoken label. EiBi has no such field and the frequency can't tell (ham and broadcast bands overlap, and coast stations sit at the top of medium wave), so `lib/signal-kind.ts` goes by the language code, words and call signs in the name, a list of coast and aircraft stations named like broadcasters, and whether the station has a programme in a broadcast band. In the bundled B26 schedule that sorts 67% of the rows as broadcast, 30% as utility and 9 rows as ham. The rest, nearly all jammers, get no icon.

## [0.86.2.0] - 2026-12-22

Seven more fixes from the whole-repo review, none of them something a listener sees.

### Fixed
- **Nobody waits on EiBi for a schedule the server already has.** While eibispace.de was down, an instance with no live copy made one visitor every ten minutes wait out the 10-second timeout before serving the bundled schedule. Only an instance's first load waits now; later tries run behind the response.
- **A dead noise store answers at once, and says why.** If the store's SQLite file couldn't be opened, its thread ended with nothing logged and every `GET /noise` waited 5 seconds for its 503. The failure is logged, waiting reads are failed, and later reads fail immediately.
- **Radio deploys ship the commit CI passed.** `Deploy radio` sent the branch name, so the Droplet pulled whatever `main` held by then, which CI might not have run on yet. It now sends CI's commit id; `deploy.sh` takes one only if it is on `main`, and never steps back to an older commit when two runs finish out of order.
- **The daily RBN job stays inside its time limit.** Four slow downloads in a row could take 480 seconds against the route's 300. A run now starts no download after 150 seconds and leaves the rest for the next run.
- **A 10 Hz nudge is still the same station for the one-answer rule.** The 30-minute limit on "Did you hear it?" compared the exact frequency, so moving the dial by 0.01 kHz allowed a second answer. It now covers the 0.5 kHz a station is matched within.
- **A long `receivers=` list can't stall audio.** `/noise` and `/held` checked each pair against a list, quadratic in the number of pairs (about 69 ms for the longest value allowed) on the loop that carries audio. They use a set and stop at the 100-receiver cap.
- **`MAX_SESSIONS` must be at least 1.** A 0 or a negative number started a service that told every listener it was full; it now refuses to start, like the other limits.

### Deploy
- Either order. Merging restarts the radio service (three fixes change it), which drops current listeners once.
- No step by hand on the Droplet. The first deploy after the merge is run by the scripts already on the box, which take the commit id as if it were a branch name (checked against a local copy of those scripts, not on the Droplet). If that deploy fails, the running service is untouched: run Actions → Deploy radio by hand with `main`, or `~/skywave/deploy/deploy.sh main` on the box, once.
- After an automatic deploy `git status` on the box reads "HEAD detached"; that is expected.

## [0.86.1.0] - 2026-12-22

Ten fixes from a whole-repo review. The first three merged in #296 without a version; they are listed here with the seven in this release.

### Fixed
- **A fresh server instance has a receiver list while the list mirror is down.** Each Vercel instance kept the list only in memory, so one that started during a mirror outage answered `receivers.list` with an error (11 timeouts and 5 refused connections in 7 days of production logs) and Listen on Auto had nothing to pick from. Each good fetch is now saved to Vercel Runtime Cache, and an instance with no list reads that copy first: under 15 minutes old it is served with no mirror fetch, older (up to 24 hours) while a refresh runs behind. (#296)
- **Pick best moves on from a receiver that sends garbage.** A `freq_offset` that isn't a number, or a short or non-I/Q audio frame, crashed the session with "Something broke in the radio service", which stops Pick best. Both now end as the receiver's `bad_rate` error, so the next receiver is tried. (#296)
- **A numbers-station answer isn't dropped on a server with no Priyom copy.** "Did you hear it?" for a Priyom-scheduled station was silently refused on a fresh instance while Priyom was unreachable, though the copy shared in the database listed the slot. The shared copy is now used when it is under 24 hours old. (#296)
- **No click after an audio dropout.** When the audio buffer ran dry late in a render block, the fade-out stopped at the block's end and the next block cut to silence. The fade now runs on to silence.
- **Recently listened keeps this visit's listens when the browser's storage is full.** Where storage could be read but not written, each new listen replaced the last and a listen's length stuck at 30 seconds.
- **"Show all" keeps keyboard focus in the list.** In Recently listened and the receiver table, focus fell to the top of the page; it now moves to the first row revealed.
- **The mouse wheel tunes again after a refused frequency.** After a typed entry was refused and something else retuned, the wheel over the frequency scrolled the page instead of tuning.
- **No "+1 more" for a station sharing with itself.** A station listed on two frequencies within 0.5 kHz of the dial (XSV Tianjin Radio on 16,808 and 16,808.5 kHz) was counted twice in the readout and on the waterfall.
- **"Stops in N min." shows beside other status messages.** Any other message hid the warning and left Keep listening with no reason beside it.
- **A share link with `rx=https://host` connects.** It was dialed without TLS on port 443. Links from Copy link were not affected.

### Deploy
- Either order. The radio service change (#296) is independent of the web app.

## [0.86.0.0] - 2026-12-18

### Added
- **"Scheduled now" stations under Listen.** Vercel Analytics shows about 60% of visitors never press Listen, and the first screen only offered 10,000 kHz with no idea what else is on. Until the visit's first audio, up to 3 buttons under the intro now name voice broadcasts the schedule lists right now in the shortwave broadcast bands (120 m to 11 m), one per station: aimed at the region the browser's time zone is in (any area when nothing is), in the browser's language first, then 49 m to 19 m before the other bands. DRM, time signals, Morse, data and Priyom stand-in rows are left out. A press tunes the station and runs Pick best for it, and counts as `listen_press` with `source: "picks"`. The label says "Scheduled now": EiBi is a schedule, not a log.

### Changed
- **The intro says what WWV is.** "Press Listen: the dial is on 10,000 kHz, where the WWV time signal usually is." meant nothing to a visitor who isn't a ham. It now reads "Press Listen for 10,000 kHz, where WWV in Colorado usually ticks off the seconds and reads out the time each minute.", and off the default tuning "Press Listen to hear what's on this frequency."
- **On a phone, Listen comes before the receiver strip.** At 520 px and under, the header goes wordmark and clock, then Listen, then "Auto (best for this frequency) · change", so the button isn't below what reads like a setting to settle first.
- **No letter-keys switch on a phone.** On a narrow touch screen with no hover, "Letter keys change mode (A U L C)" is hidden and the A/U/L/C keys are off, so a single-letter shortcut never runs without its off switch (WCAG 2.1.4). Desktops, tablets and touch laptops keep both.

## [0.85.0.0] - 2026-12-14

### Added
- **A warning before the hour runs out, and Keep listening.** The radio service ends every listen after 60 minutes (`MAX_SESSION_MINUTES`) so a tab left open doesn't hold a volunteer's channel, and until now the listener found out only when the audio stopped, often in the middle of a net. In the last 5 minutes the status row now says "Stops in 4 min. Listens end after an hour so a tab left open doesn't hold a volunteer's receiver." with a **Keep listening** button. A tap gives the same receiver another hour on the same connection, with no gap in the audio. The service takes the request only in the session's last 6 minutes, so nobody can stack hours ahead and an unattended tab still lets go at the hour. Each playing status now carries `endsInMs`; Keep listening sends `{"type": "extend"}` and gets back `{"type": "limit", "endsInMs": …}`. /owners says so.

### Deploy
- Radio first, then web. A page talking to an older radio service gets no `endsInMs`, so it shows no warning and the hour ends as before.

## [0.84.1.0] - 2026-12-14

### Changed
- **A station page puts what's scheduled now on top, one tap from playing.** The line above a broadcaster's table said "On the air now on 9,410 kHz, 3,955 kHz." with nothing to press, and the rows it meant stayed where EiBi lists them, sometimes hundreds of rows down on a big broadcaster. Each frequency in that line is now a Listen link (the first row on it that isn't DRM; a DRM-only frequency stays plain text), and once the page knows the time, the rows scheduled now move to the top of the table. The line now says "Scheduled now on …" and "Nothing scheduled at this minute.": EiBi is a schedule, not a log.

### Added
- **Two analytics fields for where listeners drop off before audio.** `listen_press` counts a Listen press that starts listening, with `source` (header or bar) and `receiver` (auto, pinned or typed), so visitors who never press Listen can be told from those who press and hear nothing. `listen_start` gains `wait`, the time from that press to the first audio, and `pick_best_end` gains `wait`, from the run's start to the receiver it played on answering (or to its end). Both are coarse buckets (<3s, 3-10s, 10-30s, 30s+), never an exact time. A listen with no press before it (a new receiver mid-listen, a station page opening with Pick best) sends `listen_start` with `wait: null`.

## [0.84.0.0] - 2026-12-14

### Fixed
- **A receiver behind kiwisdr.com's proxy no longer sticks as your receiver.** Before 0.83.0.0 about 250 listens a day went to proxied receivers, so many returning listeners had one pinned or saved as the last receiver heard. The radio service now refuses those as `blocked`, but the page only dropped a pin for `no_apps`, so every Listen was refused again until you pressed ✕. Such a pin or saved receiver now loads as Auto with no Back to it. One typed in this visit goes back to Auto once it's refused. Pick best's note says a `blocked` receiver "is off limits to Skywave" instead of "is on a private address": the code also covers proxied receivers and owners who asked Skywave not to use theirs.
- **Pick best doesn't spend a try on a receiver the radio service already knows is full.** Since 0.83.2.0 the service replays a Kiwi's busy, no-apps or password answer for 3 minutes without dialing it. The page counted that replay as one of Pick best's 3 tries, so a run could end on "Tried 3 receivers and none worked" after dialing only one. The service now marks the replay `"backoff": true`, on the error status and on a refused switch, and Pick best moves on without counting it. A run still stops after 6 receivers in all. The receiver log now records a refused switch's replay as `skywave_backoff`, as it already did for a tune.

### Changed
- **On a phone, the status shows under Listen while it works.** Before the first audio, the status row sits about 330 px below the first screen on a phone, so a Pick best run could take 30 seconds showing only Stop. At 860 px and narrower, while Listen connects, tries receivers or has just failed, the intro line is replaced by the status ("Connecting… Kiwi A was full; trying Kiwi B…").

### Deploy
- Radio first, then web. A web page talking to an older radio service never sees `backoff` and counts replays as before.

## [0.83.3.0] - 2026-12-14

### Fixed
- **The tabs under the waterfall stay on one line.** With every tab showing what's inside ("Find a station · 1,147 on now", "Beacons and nets · next in 3d 3h"), the row wrapped: History dropped to a second line on a desktop, and a phone stacked the six tabs in four rows, so the chosen tab floated above the line it should join. Now the summaries get shorter, then drop, until the tabs fit. On a phone, where even the bare names don't fit, the row scrolls sideways, fades at the edge that has more, and keeps the chosen tab in view. The World map link moves to its own line when there's no room beside the tabs.

## [0.83.2.0] - 2026-12-13 ([#283](https://github.com/thehashrocket/skywave/issues/283))

### Changed
- **A Kiwi that just turned a listener away isn't dialed again for anyone for 3 minutes.** Each page's Pick best already skipped such a receiver for 15 minutes, but the radio service didn't, so every new listener knocked on the same full Kiwi. "busy" refusals doubled from about 90 to about 180 a day once proxied Kiwis left the list. Now, after a receiver answers full, no apps or password, the service gives the next listener that same answer for 3 minutes without opening a socket: "… turned a listener away moments ago. Try another receiver, or this one again in 3 minutes." Pick best moves on as before. The receiver log records these as `code=skywave_backoff`, so the daily radio-load post can tell them from the Kiwi's own refusals. /owners says so.

## [0.83.1.0] - 2026-12-13 ([#281](https://github.com/thehashrocket/skywave/issues/281))

### Changed
- **The tabs under the waterfall look like tabs.** They were rounded pills like the mode buttons, so the row didn't read as tabs and Saved (your saved frequencies, since 0.80.0.0) was easy to miss. Now they're folder tabs on a line, the chosen one filled and joined to it, in body-colored text instead of muted.
- **Find a station says what your filters leave out.** With a language or "Aimed at" filter on, the line over the list now ends "877 more on now are hidden by your filters, and a station aimed elsewhere can still be heard." **Clear filters** shows whenever a filter is on, not only once nothing is left. A listener in the US hearing CRI's English service to Europe on 6,100 kHz at 1830 UTC couldn't see it in the list, because a remembered "Aimed at North America" hid it.
## [0.83.0.0] - 2026-12-13 ([#277](https://github.com/thehashrocket/skywave/issues/277), [#278](https://github.com/thehashrocket/skywave/issues/278))

### Changed
- **Receivers reached only through kiwisdr.com's proxy are no longer listed or dialed.** The proxy's operator bans the IP of any app not on his exempt list for 24 hours (KiwiSDR forum, Network abuse, Nov 23), and every try renews the ban. Since 2026-12-09 about 19:00 UTC the proxy refused every connection from the radio service. Listens on proxied receivers fell from about 250 a day to about 1, and about 900 failed tries a day piled up in the receiver log, often 3 per click of Listen. 409 of the 849 receivers on the public list are proxy-only. The list and map now leave them out, and a line under the receiver list says why, linking to the new section on /owners.
- **The radio service refuses any `*.proxy*.kiwisdr.com` receiver before looking it up,** typed or listed, with code `blocked` and "This receiver is only reachable through kiwisdr.com's proxy, which doesn't allow apps like Skywave. Try another receiver." The receiver log records it as `code=blocked detail=kiwisdr_proxy`.
- **/owners explains it:** an owner whose Kiwi is behind the proxy can give it its own public address and port (for example by forwarding 8073) to be listed.
## [0.82.0.0] - 2026-12-13 ([#262](https://github.com/thehashrocket/skywave/issues/262))

### Added
- **The broadcaster index (`/stations`) now opens with what Skywave's listeners tuned to most over the last 7 days.** Up to 20 stations ("BBC (United Kingdom) · 84 listens", each linked to its page) and up to 20 broadcaster countries, from the anonymous listen counts Skywave has kept since #261. A station or country needs at least 5 listens in the window to show, so one listener can't put it there, and no receiver is ever named. Under it: "Counted from the published schedule for the frequency people tuned, so a few listens may be to something else." With too few listens yet, it says so instead.
- **`listens.popular`** returns the same list. Each web server reads the tallies at most once every 10 minutes and serves its last answer, or an empty list, when the database is asleep or failing. No change on the radio service.

## [0.81.2.2] - 2026-12-13 ([#213](https://github.com/thehashrocket/skywave/issues/213))

### Fixed
- **A receiver that refuses a scan because it allows one connection per address isn't asked again for a minute.** Its owner allows one connection per address (`badp=5`, `same_source`), and every Skywave listener shares the radio service's address, so the next listener's scan would get the same answer. The service already kept `busy`, `no_apps`, `password` and `down` refusals for 60 seconds and now keeps this one too, so it dials that volunteer's Kiwi less. Nothing you see or hear changes.

## [0.81.2.1] - 2026-12-12 ([#273](https://github.com/thehashrocket/skywave/issues/273))

### Fixed
- **Contest days' RBN files are no longer refused as too large.** A CQ WW CW day's file is far bigger than the usual 6 MB, and the server refused anything over 40 MB zipped, which is most likely why 2026-11-28 and 29 were never saved, and why `rbn:backfill` failed on them. The server now takes a zip of up to 400 MB and counts the CSV inside a megabyte at a time, so a contest day's file is never held whole in memory. The download may take up to 2 minutes.

## [0.81.2.0] - 2026-12-12 ([#273](https://github.com/thehashrocket/skywave/issues/273))

### Fixed
- **RBN's daily beacon counts are saved every day, whether or not anyone opens the beacon strip.** The server only downloaded a day's Reverse Beacon Network file when a visitor had the beacon strip open in time, and never went back for a missed day. 2026-11-28 and 29 (CQ WW CW weekend) were never saved, so on Nov 29 and 30 the strip showed no RBN marks at all. Now a Vercel cron saves yesterday's file at 01:45 UTC (again at 13:45 if that failed) and fills any missing day of the 7 before, up to 4 files a run. A beacon's usual day (#218) is read again within an hour once a missing day is filled.
- **`pnpm --filter web rbn:backfill FROM TO` saves older missing days by hand,** skipping days already saved.

## [0.81.1.0] - 2026-12-12 ([#218](https://github.com/thehashrocket/skywave/issues/218))

### Changed
- **The beacon strip marks a beacon the Reverse Beacon Network (RBN) barely spotted, not only one it never spotted.** A beacon switched off still picks up a few stray or busted spots: over CQ WW CW 2026, 4U1UN logged 16, 5 and 23 a day against its usual 1,900 to 3,700, and the strip showed it as on the air all three days. Now a beacon with under 25 spots that day, or under 5% of its usual day, is greyed in the strip and dimmed on the map with "Spotted only 16 times by RBN yesterday (usually about 1,900)." A beacon with no spot at all still reads "Not spotted by RBN yesterday." Listen and "Did you hear it?" work on it as before.
- **A beacon's usual day is its 3rd-highest count over the 7 saved days before,** so up to 4 bad days don't drag it down. With fewer than 5 of those days saved, only the 25-spot floor applies. Days RBN itself was down (under 2,000 beacon spots in all) still mark nothing and don't count toward any beacon's usual. The server reads those days once per day it serves, not per request. Reception reports still store the raw count (`rbnSpots`), and the #61 analysis keeps its zero-spot definition.

## [0.81.0.0] - 2026-12-12 ([#258](https://github.com/thehashrocket/skywave/issues/258))

### Added
- **A History tab lists what you've listened to, in this browser only.** Once audio has played for 30 seconds on one receiver and frequency, a row appears: "9,535 kHz AM · Scheduled: Radio Japan (Japan) · from Yamata", the receiver's name and place under it, and when (UTC) and for how long ("Sat 0829 UTC · 4 min"). Sweeping the dial or a Pick best hunt adds nothing; retuning starts a new row once the new frequency passes the same 30 seconds.
- **A station you picked on a shared frequency is logged as that station,** marked "You picked" (Find a station, a station page's Listen, or a signal station's Listen), so a BBC listen on a frequency it shares isn't logged under whichever station the readout names first. Otherwise the row says what the schedule listed when you started. It never says a station was heard.
- **Click a row to tune it, or the receiver's name to switch to that receiver** while it's still on the list. The tab shows the newest 25, with Show all for the rest, keeps the newest 500, and says how many listens it holds while you're on another tab. **Clear history** asks once, then empties it in every open Skywave tab.
- **Nothing leaves the browser.** The history lives in `localStorage` (`skywave.history`): no request, no analytics event, no database row. Where the browser blocks storage, the tab says so and the list lasts until you close the page. The radio service is untouched.

## [0.80.1.0] - 2026-12-12 ([#141](https://github.com/thehashrocket/skywave/issues/141))

### Fixed
- **A phone left paused frees the volunteer's receiver after 5 minutes.** When a phone stopped skywave's sound (the tab went to the background, or a call came in) and the listener never came back, the page stayed connected and held one of a volunteer's receiver channels until the radio service's one-hour limit. Now the page stops the session after 5 minutes with the sound paused. Coming back, you see "Stopped after 5 minutes with the sound paused, so the volunteer's receiver is free for others. Press Listen to start again." A shorter pause still comes back by itself, or with **Tap to resume audio**, as before. The `/owners` page says so.
- **A failed or doubled Listen no longer leaves audio players open in the background** ([#135](https://github.com/thehashrocket/skywave/issues/135)). If the audio player couldn't load (offline, or mid-deploy), each Listen left an unused one open, and a double click on the first Listen built two. Browsers cap how many a page may hold, so enough of these could stop Listen making sound until a reload. Now a failed setup closes its player, and a double click builds one.

## [0.80.0.1] - 2026-12-11

### Fixed
- **The web app's database connection asks for full certificate checks by name.** Neon's pooled `DATABASE_URL` says `sslmode=require`, which node-postgres 8 already treats as `verify-full` while logging a SECURITY WARNING (about 900 lines a week in Vercel's logs) that pg 9 will make it weaker. The app now rewrites `prefer`, `require` and `verify-ca` to `verify-full` before connecting, so the warning stops and pg 9 can't quietly drop the certificate check. A URL with no `sslmode` (local Postgres) is left alone. Nothing you see or hear changes.

## [0.80.0.0] - 2026-12-07 ([#242](https://github.com/thehashrocket/skywave/issues/242))

### Added
- **The tools under the waterfall are one tabbed panel.** On this receiver, Find a station, Signal stations, Beacons and nets, and Saved each have a tab, and one shows at a time, so the page below the waterfall is no longer a long stack to scroll (about 7,400 px on a phone with everything open). With a tab focused, the left and right arrow keys, Home and End move between tabs and never tune the dial.
- **Each tab you're not on says what's inside:** "14 found" or "scanning…" on this receiver, how many stations are on the air now, which signal station is on, which net is on or when the next one starts, how many frequencies you've saved. Screen readers hear it as the tab's description.
- **The page remembers the tab you chose.** A first visit opens Find a station. A link can open a tab for that visit only, without changing the tab you'd chosen. A signal station link opens Signal stations, `&tab=` names any tab, and a Saved list link opens Saved.
- **A "World map ↓" link beside the tabs** takes you to the map, which stays its own foldable section below the panel. If you'd folded the map, the link opens it.

### Changed
- **The band scan waits until you show On this receiver or Find a station,** the two tabs that use it. A scan already running carries on when you switch tabs.
- **Leaving Beacons and nets cancels a beacon Listen still waiting on the server clock,** as folding its section used to, so the dial never jumps with nothing on screen saying why.
- **Saved's status line shows only while Saved is open,** except a share link that couldn't be read: its line and Copy the link show on any tab, since the address bar no longer holds that link. A message waiting while you're on another tab is still there back on Saved.

### Removed
- **The sections that are now tabs no longer fold,** and their old saved folds are ignored. The World map keeps its fold. Bookmarks to the old section headings (such as `#presets-heading`) now land at the top of the page.

## [0.79.0.0] - 2026-12-06 ([#263](https://github.com/thehashrocket/skywave/issues/263))

### Added
- **The station under the readout now says whose station it is and, for a relay, where it's sent from.** "BBC (United Kingdom) · English · from Cyprus" on a frequency the BBC relays through Cyprus; a domestic broadcaster names its country once ("Radio Romania (Romania) · Romanian"). The country is EiBi's broadcaster column, so a relay never reads as the relay country's station. A country EiBi's README doesn't name is left out rather than shown as a code.
- **Find a station rows name the broadcaster's country too,** beside the station ("BBC (United Kingdom) · English"), with the transmitter's country before the target area when it's another one ("from Cyprus to South Asia"). Screen readers hear both. Numbers and time stations take the country their EiBi rows agree on, or none.

### Changed
- **The schedule the page loads carries each row's country,** about 7 KB more gzipped on the bundled b26 snapshot (98.5 to 105.5 KB). No change on the radio service or to saved reception answers.

## [0.78.0.0] - 2026-12-06

### Changed
- **Pick best on a broadcaster's page now picks the receiver for that page's station.** When several stations share the frequency, the Listen link from a station page ranks receivers by where that station transmits from, in the mode its schedule row lists, instead of by whichever station the dial happened to name. A DRM listing is never the one it ranks for, and a station listed under several spellings stays the same station.
- **While it gets ready, the button says so.** For up to 5 seconds after you open such a link, Pick best is greyed out with "Preparing the best receiver for this station…" while the schedule and the server's clock load. If the computer slept, a click checks the time again first ("Checking the time…"). If the schedule or clock never arrive, it ranks by listed signal strength as before.
- **Copy link keeps the page's offer.** While a station page's Pick best offer shows, Copy link copies the same offer, station and mode, so the person you send it to gets the same pick even if you switched modes.

### Fixed
- **Reception answers record which station a Pick best run ranked for,** checked against the schedule on the server, so the receiver-ranking study can tell runs for one station on a shared frequency from another. Nothing you see or hear changes.

## [0.77.3.1] - 2026-12-05

### Changed
- **The developer notes for the receiver-ranking study now name the one case where an answer's receiver choice was made for another station on the same frequency.** A Pick best run that clears the station you picked as it starts keeps its choice even when the dial then names a different station, or the WWV/WWVH question. Nothing you see or hear changes.

## [0.77.3.0] - 2026-12-05

### Fixed
- **A reception answer now records how its receiver was chosen only when that choice was made for the station you were asked about.** If the station on the dial changes after Pick best, a World map Tune or a better-receiver switch (a Find a station pick, a slot starting or ending, or the schedule loading), the answer is still saved, just without that note. Nothing you see or hear changes.

## [0.77.2.0] - 2026-12-04 ([#240](https://github.com/thehashrocket/skywave/issues/240))

### Changed
- **Signal stations uses the full width of the page.** On a wide screen its tables used to stop halfway across, leaving the right half empty; now they span the column like Find a station and Strong signals now. The beacon and GhostNet schedules keep their width, and phones look as before.
- **Station names line up down the whole Signal stations list.** Every group (On now, Up next, Always on, Later, History) gives its frequency the same width, so the names no longer step left and right from one group to the next. A Priyom RTTY slot shows its listed frequency over its dial setting.

## [0.77.1.0] - 2026-12-04

### Changed
- **Before you first listen, the waterfall strip says what will show up there:** "Signals show up here as they're heard, often with station names on them." It used to say a blank receiver picks the best one, but that receiver field is in the drawer, which starts shut. It still doesn't repeat "Press Listen", and "Tuning in…" and the line after Stop are unchanged.

## [0.77.0.0] - 2026-12-04 ([#237](https://github.com/thehashrocket/skywave/issues/237))

### Changed
- **Strong signals now sits right under the waterfall,** after the decode panel and above Saved frequencies, so the strongest stations on the receiver are the first thing to pick from.
- **Strong signals now stays folded until the radio first plays,** then opens on its own unless you folded it before. It's hidden altogether when the radio service can't scan.
- **The strong-signals list keeps one height whatever it holds,** so nothing below it moves when a scan starts, finishes or fails. It shows four rows, filling across from the strongest, with the top of a fifth row cut off when there are more; scroll inside it for the rest, up to 20.

### Removed
- **Show all is gone from Strong signals now.** Scroll the list instead.

## [0.76.0.0] - 2026-12-03

### Added
- **IBP beacons and GhostNet have their own section, Beacons and nets,** after the World map. Both schedules are on the page without opening the receiver drawer, which now holds only the receiver controls. The section folds like the others and is remembered; folded, its heading still shows GhostNet's next net.

### Changed
- **The beacon question follows the section.** It is asked under the beacon's row while Beacons and nets is open, and on the status line while it's folded. When it appears in the strip the page scrolls it into view, but only once you're not typing, dragging the volume or the dial, or pressing anything.
- **Opening or closing the receiver drawer no longer cancels a beacon Listen** that is waiting on the server clock. Folding Beacons and nets does cancel it, since the line saying which beacon you're waiting for would be hidden.
- **A beacon or GhostNet Listen opens the receiver drawer if the receiver list couldn't load,** so "try again below" points at something on screen. If you close it yourself, it stays closed.

### Fixed
- **When a GhostNet net you followed ends, the prompt to free the volunteer's receiver now shows** even while a "couldn't load the receiver list" message is up.

## [0.75.2.0] - 2026-12-03

### Changed
- **Signal stations on the listening page now give frequencies in kHz, as the dial and Find a station do.** UVB-76 reads "4,625 USB" instead of "4.625 USB", The Squeaky Wheel "3,363.5 USB", and a Priyom RTTY slot "11,046 kHz RTTY · dial 11,043.875 USB", with the thousands comma it was missing. A screen reader hears kHz with each number, as in "Listen to UVB-76 on 4,625 kHz USB". Each station's own page still gives Priyom's MHz.

## [0.75.1.0] - 2026-12-03 ([#243](https://github.com/thehashrocket/skywave/issues/243))

### Changed
- **The scan for strong signals waits until you can see it.** With both Strong signals now and Find a station folded, skywave no longer scans the receiver's broadcast bands in the background, which spares the volunteer's receiver a stream nobody is reading. The folded Strong signals heading says "scans when opened". Open either one after the first 10 seconds of listening and the scan starts at once; open it sooner and it still waits those seconds out. Folding them again doesn't stop a scan already running.

### Fixed
- **Switching receivers no longer scans the one you're leaving.** Opening Strong signals or Find a station during a switch waits for the new receiver to settle before scanning.
- **A switch refused because the receiver is full keeps the strong-signals list** of the receiver that plays on, instead of scanning it again.

## [0.74.0.0] - 2026-12-03 ([#241](https://github.com/thehashrocket/skywave/issues/241))

### Changed
- **Small text is a little larger and easier to read.** Hints, labels, notes and other fine print that were 0.85rem are now 0.9rem, and the smallest 0.75rem text is now 0.8rem.
- **Text sizes across skywave now come from seven fixed steps instead of seventeen sizes,** plus the frequency readout and the wordmark, so a heading, a label or a note is the same size wherever it appears. Sizes that sat between two steps moved to the nearer one, so a few lines are slightly smaller or larger than before, and the subheadings on the NAVTEX page and in a station page's Next season section are slightly smaller.
- **A station's schedule and the filed plans on the next-season page are slightly smaller,** with their column headings still a step under the rows.

## [0.73.1.0] - 2026-12-03

### Changed
- **A screen reader now hears what a Tune on the World map actually did.** It says "Tuning to 9,535 kHz, Deutsche Welle" when the dial moves, then "Tuned to …" once the receiver is playing it (and nothing more if the receiver can't tune it), "Finding a receiver for …" when nothing was playing and a search starts, and nothing when nothing could start (the page's own message explains why).
- **On phones, the World map's toolbar keeps room for two rows,** so the map below no longer jumps when the second row of controls comes and goes.

### Fixed
- **A tab left open across an update can get the World map back.** If the map can't start because its drawing code is from an older version of skywave, the box now offers Reload page (stops the radio) beside Retry map, instead of only a Retry that would keep failing.

## [0.73.0.0] - 2026-12-03

### Added
- **A World map on the listening page shows the receivers and where the frequency you're on is broadcast from.** It sits after Saved frequencies, as a flat map or a globe, with night and twilight shaded. A line under it says where the dial's frequency is scheduled from, as in "9,535 kHz: scheduled from Nauen, Germany", and which receiver you're hearing it through; press a place to move the map there. Open the on-air list to see what each transmitter site has on now and Tune to it. The map opens when you scroll to it, once the radio is playing or after a few seconds.
- **Show my location puts you on the map.** Your location stays on the page: skywave doesn't send or save it. Map tiles come from OpenFreeMap.
- **Browse receivers on the map opens the receiver list,** with a Back to map link that takes you back.

## [0.72.0.0] - 2026-12-03

### Added
- **A station you pick in Find a station is the one skywave judges, even on a frequency other stations share.** Pick New York Radio on 6,640 kHz while you're on a receiver in Germany and you're now offered a receiver in North America that's close enough to hear it, and its Pick best ranks receivers by New York Radio's transmitter. Before, a shared frequency fell back to listed signal strength and gave no such offer. The pick lasts while the dial stays on that frequency.

### Changed
- **Aeronautical, VOLMET, ship and other utility stations that Find a station tunes in USB now count as heard out to about 4,000 km,** not the 8,000 km used for broadcasters, so a receiver farther away than that is called too far and a nearer one is offered. Signal stations such as UVB-76 and The Pip keep their own rules.
- **Your newest pick on a frequency is the one skywave goes by.** Picking WWVH in Find a station after listening to WWV from Signal stations makes the offer and Pick best follow WWVH, and "Did you hear it?" asks which of the two you heard. A later Listen in Signal stations takes over in turn. A row that isn't on the air yet isn't picked, though clicking it ends an earlier Find a station pick on that frequency.

## [0.71.0.0] - 2026-12-03

### Added
- **skywave suggests a better receiver when the one you're on is badly placed for the station you're tuned to.** With a signal station, or a shortwave broadcaster whose transmitter site is known, on the dial, skywave checks the receiver playing against the others for distance from the transmitter and daylight or darkness along the path. If another receiver does better, it says why, as in "SYDNEY is 14,523 km from The Buzzer's transmitter, too far to hear it well. Switch to a better receiver?", with a button naming that receiver. It never switches by itself.
- **Picking a broadcast in Find a station asks about a better receiver straight away.** You no longer have to move the dial 1 MHz first: if another receiver is listed much stronger, or is better placed for the broadcaster's transmitter, you get the offer as soon as the dial settles.

### Changed
- **Pick best now ranks receivers by the path from the transmitter** whenever one station with a known transmitter is on the air on your frequency, from Listen, the Pick best receiver link, station search, Find a station or a broadcaster's page. Elsewhere it ranks by listed signal strength as before.
- **Nearby receivers aren't marked down for powerful broadcasters on the higher bands.** For a scheduled broadcaster, a receiver close to the transmitter still counts as well placed on 10 MHz and up, since strong broadcasts are often heard there; signal stations and beacons keep the usual close-in gap.
- **Not now on a "better placed" offer stops further "better placed" offers for that station** from the receiver you're on, until you tune to another station or change receivers. You're still told if the receiver can't tune the frequency at all.

## [0.70.0.0] - 2026-12-03 ([#225](https://github.com/thehashrocket/skywave/issues/225))

### Added
- **An open skywave tab now tells you when a newer version is live.** A bar at the bottom of the window says "skywave has new features" when the new version adds something to What's new, or "skywave has been updated" otherwise, with Reload, What's new and Later. It never reloads by itself, and it stays hidden while you're listening, coming back after Stop until you choose Later. A change that only touches the radio service, the docs or the tests doesn't show it.
- **A What's new page (/whats-new) lists recent changes you can see and hear,** newest first, each with its date and a link to the details. Entries added since your last visit carry a "New" label.
- **The footer has a What's new link,** marked "New" until you've read the newest entry. On the player it opens in a new tab, so listening isn't interrupted.

### Changed
- **The update bar and the cookie bar now stack at the bottom of the window,** and the page leaves room under them so the footer and the last controls can scroll clear.

## [0.69.0.1] - 2026-12-03

### Fixed
- **Decoded text no longer gets cut off at the corners of the decode panel.** Once a NAVTEX or RTTY log filled the box, the box curved into a long oval, and its rounded ends hid the first and last letters of the top and bottom lines, such as a station name at the start of a weather table. The box now has small square corners, so every line reads in full.

## [0.69.0.0] - 2026-12-02 ([#227](https://github.com/thehashrocket/skywave/issues/227))

### Added
- **skywave now has a light mode, and follows your device's light or dark setting by default.** A new Auto / Light / Dark switch at the bottom of every page sets it. Auto shows which mode your device picked, as in "Auto (light)", and changes with it. A Light or Dark choice is remembered in this browser, applies before the page draws so it never flashes the other mode, and carries over to your other open skywave tabs. Where the browser won't save it, the choice still holds for the visit.
- **In light mode the waterfall, audio spectrum, receiver map and S-meter keep their dark faces,** like instrument screens, so signals look the same in either mode.
- **Clicking Auto, Light or Dark leaves the arrow keys tuning,** as the AM / USB / LSB / CW buttons do, so the left and right arrow keys still move the frequency after you click the switch.

### Changed
- **The status dot by "Not listening" is now a plain outline color when idle,** in both modes, and turns the lamp yellow with a ring while connecting and listening, so it reads on a light page too.
- **The map legend's colored dots now sit on small dark chips,** in both modes, so they match the dots on the dark map.
- **The AM button's left corners are rounded again,** like the right end of the CW button. A hidden label had kept the first button from getting its rounded end.

## [0.68.0.0] - 2026-12-02 ([#217](https://github.com/thehashrocket/skywave/issues/217))

### Added
- **Each NAVTEX message now names the station that likely sent it,** as in "Station K (Niton, UK) · Weather forecast · No. 03". Station letters repeat around the world, so skywave names the station with that letter, on the frequency the message came in on, nearest the receiver that heard it. That is a best guess. When the receiver's position is unknown, the header lists up to three candidates and how many more there are. A message that came in off the three NAVTEX frequencies gets no name. Each message keeps the name it got when it arrived, even after you retune, switch receivers or the receiver list refreshes.
- **The map shows NAVTEX stations while the NAVTEX decoder is on.** Stations on the frequency you're tuned to are drawn by letter, the others more faintly, and a red ring marks the likely sender of the last message the panel shows (rings when it could be several). A message type you've hidden is never the one ringed.
- **A new page, NAVTEX stations (/signals/navtex),** lists every station by NAVAREA and frequency with its letter and its 10-minute slot times every 4 hours, plus the stations listed as suspended or planned, which skywave never names. It is linked from Signals under "Maritime safety". The list comes from the IMO's GMDSS Master Plan, read 2 December 2026.

### Changed
- **Text from two frequencies no longer runs together into one message header.** When you move the dial by hand or switch receivers while a line is half decoded, the new text starts on a new line after a `[…]` gap mark, so the end of one station's text and the start of another's can't read as a message neither sent. Nudging the dial a little for better copy (less than 0.5 kHz) doesn't break the line.

## [0.67.0.0] - 2026-12-02 ([#216](https://github.com/thehashrocket/skywave/issues/216))

### Added
- **You can now read NAVTEX, the maritime safety and weather text broadcasts, in the decode panel.** The panel's choice is now Off, RTTY or NAVTEX. With NAVTEX on, three buttons tune 518 kHz (international, in English), 490 kHz (national languages) and 4209.5 kHz (HF). Each tunes USB 1.7 kHz below the listed frequency, so the two tones land mid-passband where the decoder finds them. With nothing playing, a button runs Pick best for that frequency; while you're listening, it retunes the receiver you already have. Moving to another channel empties the panel, so two stations' bulletins don't run together.
- **Each NAVTEX message starts with a header you can read,** such as "Station K · Weather forecast · No. 01", above the text as it was decoded. `*` marks a character neither copy of which came through, and `[…]` marks text lost to a fade or trimmed from the top of a long message, which keeps its header.
- **You can hide the kinds of message you don't want.** Navigational warnings, weather warnings, weather forecasts, search and rescue, ice reports and everything else can each be hidden. The panel says how many messages it hid, and your browser remembers the choice. A message whose type couldn't be read is always shown.
- **"Did you hear it?" knows a NAVTEX pick.** An answer after a NAVTEX button's Pick best is saved with the pick source `navtex`.

### Changed
- **NAVTEX is offered only where the radio service runs it.** Against an older service, the choice shows RTTY only.
- **Listen on a GhostNet RTTY net switches the decoder from NAVTEX to RTTY,** as it turns RTTY on when decoding is off.
- **A decoder error from the radio service now names the mode that failed,** so the page ignores a late error from the decoder it just switched away from instead of turning the new one off.

## [0.66.0.0] - 2026-12-02 ([#215](https://github.com/thehashrocket/skywave/issues/215))

### Added
- **A browser can now ask the radio service to decode NAVTEX while it listens.** Sending `{"type":"decode","mode":"navtex"}` starts the NAVTEX decoder on the audio already playing, with no extra receiver channel. It reports searching, then locked, the same way RTTY does, and its text arrives in batches tagged `navtex`. A retune goes back to searching for the tones. NAVTEX holds back about 1.4 seconds of characters to check them, and those are still sent when you stop, switch decoders or retune, so a message's last words aren't lost. Each batch carries the mode it was decoded in, even across a switch. The site doesn't offer the button yet; the web side comes next.
- **The radio says which decoders it runs.** Every status message now lists `"decodeModes": ["rtty", "navtex"]`, so a page can offer only the modes this service has. A service without the list runs RTTY only, and older pages ignore it.
- **The load test measures decoding too.** `loadtest.py --decode rtty` or `--decode navtex` turns a decoder on for every listener and adds the slowest listener's decoded characters per second to the table. A step where any decoder sent no text or wasn't locked is marked INVALID. On a laptop core, NAVTEX costs about 1.1% of a core per decoding listener at 5 listeners, the same as RTTY. Compare runs on the same machine only.

## [0.65.0.0] - 2026-12-01 ([#214](https://github.com/thehashrocket/skywave/issues/214))

### Added
- **The radio service can decode NAVTEX, the 518 kHz text broadcasts of maritime safety warnings and weather.** A new decoder reads SITOR-B from the same I/Q the radio already gets from a receiver: it finds the two tones, locks onto the 100 baud bits and the 7-bit characters, and uses the two copies every station sends of each character to repair one that came through damaged. A character with neither copy readable prints as `*`, never as a guessed letter, and `[…]` marks text lost to a fade. It isn't on the site yet. Wiring it into the radio and showing it in the browser come next.
- **`apps/radio/scripts/decode_navtex_wav.py` decodes NAVTEX from a recorded I/Q WAV,** the kind `record_iq.py` and `record_window.py` write, and prints each message with the time into the file and the tones it locked on. On three recordings of 518 kHz from 1 December 2026 it read all 19 message headers on the longest one cleanly, and printed nothing when given the wrong polarity. Those recordings were also used to tune the decoder, so they show it works on real stations, not how well it does on new ones.

### Changed
- **The RTTY decoder now shares its tone search, squelch and replay with NAVTEX.** It decodes exactly as before: the same four W1AW recordings give the same text, character for character.

## [0.64.27.0] - 2026-12-01 ([#153](https://github.com/thehashrocket/skywave/issues/153))

### Changed
- **The radio uses less CPU for each listener, so the one-core server can carry more people before audio gets choppy.** Measured with the new load test on one CPU: 13% less at 5 and 10 listeners and 16% less at 15. Two changes did it. The radio no longer compresses what it sends to your browser. Audio doesn't compress, so that cost about 18% of the CPU to save about a tenth of the bytes. Each listener now uses about 4 kB/s more, roughly 44 instead of 40. And the filter that picks out your station's audio does the same sums about twice as fast. What you hear is unchanged. Tests check every mode's audio against the old filter, to within one step of the 16-bit sample.

### Added
- **A load test that measures the radio's CPU per listener on your own machine.** `apps/radio/scripts/loadtest.py` runs the production image on one CPU, as the server has, against a fake receiver that streams in real time. It opens 0, 1, 5, 10 and 15 listeners with audio and the waterfall on and prints the CPU for each step, and per listener above idle. A step where any listener's audio fell behind or ran ahead of real time, or whose waterfall stalled, is marked INVALID, so a slow run can't pass as a cheap one. `--profile 10` also records where the time goes, as a flame graph. It needs Docker. Compare runs on the same machine only; a laptop core isn't the server's.

## [0.64.26.0] - 2026-11-29 ([#200](https://github.com/thehashrocket/skywave/issues/200))

### Fixed
- **The I/Q recording script stops knocking on receivers whose owner won't take it.** `record_window.py` used to redial a receiver every 20 seconds for the whole window when it answered "no free channel without a password" (`badp=1`) or "one connection per address" (`badp=5`). Now it dials such a receiver once, says it's giving up, and suggests starting another in its place. A receiver that is only full right now is still tried again every 20 seconds, as before.
- **A receiver that already sent audio isn't dropped over our own lost connection.** If a recording drops mid-window and the redial gets "one connection per address", that is most likely the receiver still holding our old connection, so the script keeps trying instead of giving up.
- **A failed write no longer leaves a channel open on a volunteer's receiver.** If the recording's file can't be written (a full disk, a missing output folder), the script now closes its connection to the receiver right away instead of leaving it for the receiver to time out.

## [0.64.25.2] - 2026-11-29 ([#129](https://github.com/thehashrocket/skywave/issues/129))

### Changed
- **Checked that the live site remembers every broadcaster, so a station that goes off the air keeps its page.** All 520 stations in this season's schedule were saved by the live site within seconds of the station pages going live in 0.64.23.0, and no save has failed since. Nothing changes on the site itself.

## [0.64.25.1] - 2026-11-28 ([#61](https://github.com/thehashrocket/skywave/issues/61))

### Changed
- **The database notes on how Pick best chose a receiver now cover station pages.** The note on each answer's context version says versions 2 to 12, so it includes the version that started recording Pick best runs from a broadcaster page's Listen. Nothing a listener sees changes.

## [0.64.25.0] - 2026-11-28 ([#130](https://github.com/thehashrocket/skywave/issues/130))

### Added
- **In the four weeks before each season change, a station's page shows what it has filed for next season.** Broadcasters file their plans for each season with the High Frequency Coordination Conference (HFCC) months ahead, while the shortwave schedule Skywave uses only switches once the season starts. A "Next season (filed plans)" section now lists each filed slot with its frequency, UTC times, days and dates, languages and transmitter site, and tags how it differs from this season. A slot can be filed on a new frequency, at a new time, with other times, or on other days or dates. This season's slots with nothing filed are listed too, as maybe dropping out. The section says plainly that these are filed plans, not the live schedule, has no Listen (the season hasn't started), and credits HFCC. The first preview appears on 28 February 2027.
- **Filings Skywave can't tie to a station are listed at `/stations/next-season`,** by frequency, with the broadcaster's name as HFCC gives it. New broadcasters, relays and stations that move every slot show up here. The broadcaster list links to it while plans are in.
- **The station name under the frequency readout gets a "Next season" link while plans are in,** opening that station's plans in a new tab and saying how many slots differ in the filed plans. It sits on the same line, so the readout keeps its height.

## [0.64.24.0] - 2026-11-28 ([#127](https://github.com/thehashrocket/skywave/issues/127))

### Added
- **You can see what changed in the shortwave schedule.** `/stations/changes` lists the last 30 days of changes in EiBi's schedule, newest first: stations that are new or no longer listed, broadcasts that moved to another frequency or time, and broadcasts whose days, language, target area or end time changed, including a switch between analog and digital (DRM). Each station links to its page. A new season (late March and late October) shows as one line with counts instead of thousands of changes.
- **Each station's page shows its own recent changes.** A "Recent changes" section lists what changed for that station in the last 30 days, also on the page of a station that's no longer on the air. If the list can't be read quickly the page shows without it, so the schedule and Listen never wait.
- **The list starts empty.** Skywave can only compare a schedule with one it saw before, so the first refresh after this release stores a starting copy, and changes appear once EiBi next edits its file, usually within a few days. Changes are recorded only by the live site, so a preview's change list stays empty.
- **A short or broken download of the schedule isn't recorded as changes.** If one refresh loses more than a fifth of the stations or broadcasts, Skywave keeps the last good copy and waits; the same file still arriving 48 hours later is taken as EiBi's real edit.

## [0.64.23.0] - 2026-11-28 ([#129](https://github.com/thehashrocket/skywave/issues/129))

### Added
- **Every broadcaster in the shortwave schedule has its own page.** `/stations/bbc`, `/stations/radio-new-zealand-pacific` and so on list the station's frequencies this season with their UTC times, days and date windows, languages and target areas. Once the page knows the time, it marks what's on the air now and adds each window in your own time zone. Each page has a title, description and share card for search engines and link previews, and all of them are in the sitemap.
- **Listen on a station page opens Skywave tuned to that frequency, ready to pick a receiver.** The main page shows a "Pick best for 9,410 kHz" button that picks the best receiver for that frequency, even if you have one pinned. Nothing plays until you press it. If that try plays nothing, the button stays for another try; it goes once sound starts or you move the dial. Digital (DRM) broadcasts are listed but say they can't be heard here, since the receivers can't decode them.
- **An A to Z list of every broadcaster this season at `/stations`.** A time-signal or numbers station that already has a `/signals` page links there instead of getting a second page.
- **Find a station's rows and the station name under the frequency readout link to the station's page** (in a new tab).
- **A station that drops out of the schedule says so instead of disappearing.** Skywave now remembers every station the schedule has listed, from this release on, so a station page that has been live and goes off the air reads "Not on the air this season" with the season it was last listed, rather than "not found". Stations that dropped out before this release still give "not found". Most of these pages will first appear at the season change in late March 2027.

### Changed
- **A Pick best started from a station page is recorded as its own kind of run** for the receiver-ranking research, so those answers can be told apart from searches and browsing. Answers saved from this release on carry the next version of Pick best's context; the research queries need that version added after deploy.

## [0.64.22.0] - 2026-11-28 ([#97](https://github.com/thehashrocket/skywave/issues/97))

### Added
- **You can move your saved frequencies to another browser or device.** On the public site, Saved frequencies has Export file, Import file and Copy link. Export downloads `skywave-presets.json`; Import reads one back, skips frequencies you already have (same frequency and mode), stops at the 200-preset limit and says how many were added, already saved, rejected or didn't fit. A file that isn't a presets file, or is from a version the page can't read, adds nothing. The shared presets stay read-only.
- **A share link carries your list, and nothing is added until you say so.** Opening a link shows "Add N presets?" with the list, and adds them only when you press Add (Cancel or Esc adds nothing). The list rides after the `#` in the address, which browsers never send to Skywave's server, and the page clears it from the address bar as soon as it opens; Vercel Web Analytics is also told to drop it. A link pasted into an open tab works too. A link holds up to 200 presets and about 16,000 characters; past that, Copy link asks you to use the file.
- **Links leave out when each preset was saved; the file keeps it.** A link goes to other people, and the minute you saved each frequency says when you listen.
- **Tabs stay in step.** A save, delete or import in one tab shows in your other Skywave tabs, so an older tab can't write its list over an import, and Export and Copy link include presets another tab saved.
- **A link that can't be read says so and can still be copied.** It's cleared from the address bar like any other, with a Copy the link button to try it in another browser. A crafted link that would expand past 1 MB is dropped before it can freeze the tab.
- **Where the browser blocks storage, an import keeps what you saved this visit** and says the result won't last after a reload, instead of replacing the list or claiming it was kept.

## [0.64.21.0] - 2026-11-28 ([#144](https://github.com/thehashrocket/skywave/issues/144))

### Changed
- **Pick best says when a receiver played before turning you away.** If a receiver refuses in the 15 seconds after it starts playing, the note now reads "… filled up after a few seconds; trying …" instead of the same "was full" note as a receiver that never played. When that refusal ends the run, the "Tried 3 receivers and none worked" message starts with the same sentence, so it no longer reads as if nothing played.
- **A receiver that is full for listeners without a password is called full, not password-protected.** A Kiwi sends the same answer when a password is wrong and when every free channel needs one, and Skywave never sends a password. Those receivers were reported as "requires a password"; they now say "has no free channels without a password", and Pick best calls them full. Since the labels change, the daily load report's `busy` count moves from this release on for that reason alone. About 205 `badp=1` refusals a day move into it from `password` (which drops to about none), and the refusals that now read `same_source` move out of it, so the net change can go either way. Compare `busy` only with reports from after this release.

### Fixed
- **Pick best no longer spends a try on a receiver that only refuses a second Skywave listener.** Some owners allow one connection per address, and every Skywave listener shares the radio service's address. That refusal used to read as "full" and use up one of Pick best's 3 tries; it now has its own reason, "turned away a second listener from Skywave's address", costs no try, and isn't held against the receiver for 15 minutes, since it clears as soon as the other listener leaves. A tab opened before this release still gets the old "full" answer. The receiver log records the new reason either way.
- **The page for receiver owners lists this refusal among the ones the server's log keeps.**

## [0.64.20.0] - 2026-11-28 ([#146](https://github.com/thehashrocket/skywave/issues/146))

### Changed
- **When Skywave is at its listener limit, the page says so plainly.** The message now reads "Skywave is full right now. Each listener uses a channel on a volunteer's receiver, so Skywave keeps the number small. Try again in a few minutes." Pick best stops at once instead of trying other receivers that would be refused the same way, and the "Pick best receiver" link isn't offered after it. While Skywave is full, that is the answer even for a receiver another Skywave listener already has, since no other receiver would help. A tab opened before this release keeps the old behaviour until it reloads.
- **Every "Skywave is full" refusal is counted, apart from receiver failures.** The radio service writes each one to its receiver log as `skywave_full` (one line per connection every 10 seconds, with the repeats added up), so the daily load report shows how often listeners were turned away. Before, these refusals weren't logged at all.
- **Analytics count Skywave being full as `radio_refused` (code `skywave_full`), not as a `radio_error` "service" failure,** and a Pick best run that ends on it reports the outcome `full` instead of `service`. Both "service" counts drop after this release for that reason alone, so to compare with earlier numbers, add the `skywave_full` refusals back in or use the receiver log's count.

## [0.64.19.0] - 2026-11-28 ([#153](https://github.com/thehashrocket/skywave/issues/153))

### Fixed
- **The radio's CPU profile summary shows the work the radio actually does, not threads sitting idle.** The live profiler can't tell a waiting thread from a busy one without pausing the radio, so the first profile on the server, on 2026-11-28, was about 95% samples of idle threads, and its tables ranked "waiting on a queue" and "event loop sleeping" as the top costs. `deploy/profile.sh` now sorts every sample into three rows: waiting (threads blocked on a queue, lock, join, socket wait or a stuck address lookup), the event loop's own C code, and Python work. Its top-function tables rank only the Python work, which is also saved as `radio-work.raw` for a flame graph.
- **The summary checks itself against the radio's measured CPU.** It prints Python work as a share of one core next to the CPU Docker measured over the same window, and the gap between them, which is the event loop's own C work (socket reads and writes, timers) that the tables can't show. It says how many CPU readings the gap rests on, and warns when they cover under half the window, when Python work passes one core (which one process can't do, so some of it is threads blocked in C), and when the run was cut short, so a skewed run doesn't send you to a profiler mode that pauses the radio.

## [0.64.18.0] - 2026-11-28 ([#155](https://github.com/thehashrocket/skywave/issues/155))

### Fixed
- **The daily load report counts a whole day of listening sessions again.** Every open page asks the radio service which receivers already have a Skywave listener once a minute, and the service logged each of those requests with up to 100 receivers in it. On the server those lines were 99% of its 50 MB log, which filled in about six hours and pushed out the session lines the report counts. The service no longer logs successful polls of that list, of the noise levels or of its health check; failed ones are still logged.
- **The report's host CPU section covers the same 24 hours as the rest of the report.** It used to show only the current UTC day so far, and GitHub starts the daily run hours late (around 00:30 UTC instead of 17:07), so it usually showed one row and none of the busy hours. It now reads both days' sysstat files by date and says when one is missing or left over from another date, or how many whole hours have no samples, instead of showing those hours as idle or counting old numbers.
- **The report no longer counts connections refused at the handshake as sessions.** One from the wrong site or without the token no longer counts. A connection refused for opening too many sockets from one address still counts, because the service accepts it before closing it.

### Changed
- **The report says exactly which 24 hours it covers, and labels its partial hours.** A new `window=` line gives the start and end, since late runs mean two neighbouring reports can overlap or leave a gap. In the per-hour tables (sessions, most listeners, host CPU), the first and last hours read "(from HH:MM)" and "(so far, to HH:MM)" so a partial hour doesn't look quiet, and an empty table says so instead of going blank. These change what the numbers mean, so compare only reports from after this release is deployed.

## [0.64.17.0] - 2026-11-28 ([#174](https://github.com/thehashrocket/skywave/issues/174))

### Changed
- Pick best receiver, Stop and the presets Save button draw their text in a brighter brass, so it reads at WCAG AA on the raised panels (5.3:1, was 4.3:1), hovered too (#174).
- Text fields, selects, the Languages button, the reception prompt's comment box and the idle mode, tuning-bar and span segments have a brighter border (`--rule-strong`) that meets the 3:1 a control's edge needs (WCAG 1.4.11). Dividers, table lines and the map keep `--rule` (#174).
- An invalid call sign marks its field with a 2px yellow edge, since a 1px yellow border was hard to tell from the brighter resting border (#174).
- A pressed mode or span segment covers the border of the segment beside it, and a keyboard-focused segment shows its whole focus ring next to the pressed one (#174).

## [0.64.15.0] - 2026-11-28 ([#169](https://github.com/thehashrocket/skywave/issues/169))

### Added
- **The receiver-ranking research counts a "WWV or WWVH?" answer once.** Since the page started asking which of the two stations sharing a frequency you heard, each answer is stored as one row per station. The research's queries counted rows, so every such answer counted twice, its Pick best details twice, and a "Didn't open" twice, doubling receiver failures. A new shared set of views, used by every research query, gives one row per answer for answer counts, picks and outcomes, naming the stations it asked about. For counts by station it marks a station that wasn't heard while the other one was as "not heard over the other", apart from a plain "not heard", since a station drowned out by the other may still have been on the air. That is the same rule the app's weekly report already uses, and a test keeps the two in step.

## [0.64.14.0] - 2026-11-28 ([#178](https://github.com/thehashrocket/skywave/issues/178))

### Fixed
- **After Stop, the open waterfall says nothing is playing instead of promising to fill in.** It used to read "The waterfall fills in once you're listening." over a picture that had already filled, in faint text that was hard to read on it. It now reads "Nothing is playing. Press Listen to resume." (true after Stop and after an error alike), or "Tuning in…" while a receiver connects, on the same dark chip as the wide waterfall's notes. The short strip before your first Listen is unchanged.
- **Decoded RTTY text is readable.** The decode panel's "RTTY" title and the decoded text were dark ink on the page's dark teal, about 1.1:1. They now use the page's normal light text.

## [0.64.13.0] - 2026-11-28 ([#61](https://github.com/thehashrocket/skywave/issues/61))

### Changed
- **The broadcast coverage check for the receiver-ranking research is stricter about when it decides.** This is the offline script that asks whether WSPR spots cover enough broadcast "Did you hear it?" answers to be worth a second study. It now gives its build-or-stop answer only for a 3-minute spot window, the shortest one, so a pass there holds for any longer window chosen later. Any other window prints its numbers as exploratory, with no verdict. It also gives no verdict until at least 50 answers it could check come from 10 or more different stations and 10 or more different receivers, so one well-covered path can't decide it. Stations are counted by name and receivers by address, from new columns in the answer export, so a receiver whose listed position moved still counts once, and a question that named two or three stations counts once. An export made before those columns says to download it again.
- **The coverage check refuses an export the database couldn't have produced.** A repeated answer, a repeated column, a receiver that isn't an address or a question naming more than three stations stops it, so a doubled download can't pad its minimum. It also shows the largest single receiver's and station's share of the answers, so a lopsided sample is visible, and it exits with status 3 when it gives no verdict.
- **The coverage check waits until wspr.live has caught up.** Spots reach wspr.live late, so it gives no verdict while any answer's window ended less than 24 hours ago, whether that window had spots or none yet. It usually prints when to run it again; if every recent window is still empty, it says no band had a spot.
- **The research scripts' tests run with every other radio service test, in CI and in `pnpm test:radio`.** Before, they ran only when someone typed their command by hand.

## [0.64.12.0] - 2026-11-28 ([#176](https://github.com/thehashrocket/skywave/issues/176))

### Changed
- **The Back link names the receiver you left by its place, on one line.** After a receiver change, the status row used to offer the receiver's full list name, which can run to 90 characters or more ("Back to 2-30MHZ SDR #1, VK5ARG Remote Receiver Site | Near Tarlee, South Australia"), louder than the "Listening" beside it. It now reads the way the header strip names a receiver: "Back to Near Tarlee, South Australia", or "Back to <host>" for a receiver the list doesn't know or gives no place. When the receiver playing is in that same place, Back names the other one by its host, so the two can be told apart. The link stays on one line and ends in "…" if it's still too long. Screen readers and voice control still get the full name ("Back to Near Tarlee, South Australia, 2-30MHZ SDR #1, …"), taken from the receiver list when Back comes from your saved receiver or a shared link, and Back tunes the same receiver it did before.

## [0.64.11.0] - 2026-11-28 ([#177](https://github.com/thehashrocket/skywave/issues/177))

### Added
- **The first screen says what skywave is and what Listen will play.** Until the first sound of a visit, a line under the header reads "Shortwave and ham radio through volunteer receivers around the world." With the dial on 10,000 kHz AM, where it starts, it adds "Press Listen: the dial is on 10,000 kHz, where the WWV time signal usually is." On any other frequency or mode it says "Press Listen to hear this frequency." It shows on every visit, not only the first, and goes away once audio arrives; Stop doesn't bring it back. Screen readers read it in place, and it isn't announced as you tune. Its height stays the same whichever sentence shows, so on a phone the dial doesn't move when you tune off 10,000 kHz or when your saved frequency loads.

### Changed
- **The waterfall strip no longer repeats "Press Listen".** Before the first sound it now reads just "A blank receiver picks the best one." "Tuning in…" while a receiver connects is unchanged.

## [0.64.9.0] - 2026-11-27 ([#175](https://github.com/thehashrocket/skywave/issues/175))

### Changed
- **The header shows where you're listening, "change" and Listen, and nothing else.** IBP beacons and GhostNet no longer sit in the header as links beside Listen. Both are still in the receiver drawer under the map, folded, as before: press **change**, then their heading to open them, with the mouse or the keyboard. GhostNet's heading still says what's on ("· North America net on now", "· next in 2d 16h") while folded. On a phone the header is one row shorter, so the dial comes up higher.

## [0.64.6.0] - 2026-11-27 ([#179](https://github.com/thehashrocket/skywave/issues/179))

### Changed
- **Copy link sits under the frequency, and the tuning panel is one row tall again.** It copies what the readout shows, so it now sits on its own line under the station name, in small text, instead of alone on a second row at the bottom left of the panel. A station name arriving, or its "+N more" list opening, only pushes it down, and "Link copied" never moves the digits. On touch screens of any size it's 44px tall, so it's easy to tap.
- **Decode RTTY shows where RTTY is tuned.** The switch appears in USB and LSB. In AM and CW it shows only while a decoder is on or has just failed, so you can always turn a decoder off after changing mode, and its line stays reserved so the panel doesn't change height when it comes and goes. A GhostNet RTTY slot's Listen still turns the decoder on and ticks the switch.

### Fixed
- **The Decode RTTY switch never disappears from under keyboard focus.** Unticked in AM or CW, it stays until you change mode. With focus on it, a letter key (A, C) that changes the mode, or a switch to another window, no longer makes it vanish and drop focus to the top of the page.

## [0.64.5.0] - 2026-11-27 ([#180](https://github.com/thehashrocket/skywave/issues/180))

### Changed
- **Find a station shows more of each station's name when you filter by one language.** With English picked, every row used to end in "· English", so the ellipsis cut the station name instead ("WJHR Milton, FL (USB) · Engli…"). Now a row in just the picked language shows the station alone ("WBCQ The Planet"). Rows that say something else keep it: another language, a row in several languages ("RFI · French, English"), and non-voice kinds such as "WWV · Time signal" or "NSS US Navy · Digital data". With no language picked, or with two or more, every row names its language as before. A screen reader still hears the language on every row, and the note after you click a later broadcast still names it ("BBC · English starts at 18:00 UTC").

## [0.64.3.0] - 2026-11-27 ([#173](https://github.com/thehashrocket/skywave/issues/173))

### Fixed
- **Listen/Stop stays where you pressed it while a receiver connects.** When the header changed from the Auto chip to "Listening via <place> · <host>", a long place and host (such as "Near Tarlee, South Australia · kiwisdr.areg.org.au") pushed Stop down under the wordmark, and it jumped back up when Pick best moved to a receiver with a shorter name. The button now has a place of its own at the right end of the header's first row, and a long line is cut with "…" or wraps its links beside it instead. On a narrow window or a small tablet (720px wide or less at normal text size) the "Listening via" line takes its own row under the wordmark, with the button still top right. With a larger default text size that switch comes sooner, so the links never slide under the button. Phones (520px wide or less) keep today's stacked header.

## [0.64.2.0] - 2026-11-27 ([#168](https://github.com/thehashrocket/skywave/issues/168))

### Fixed
- **The Signal stations panel names the same frequency as the dial for The Pip and The Squeaky Wheel.** Both switch between a day and a night frequency. The dial already took the switch times from EiBi's schedule, which lists them for each stretch of months, but the panel guessed them from the sun at the transmitter, so for a while around dawn and dusk the two could disagree and the panel's Listen could tune the frequency that was off the air. On 25 November, for example, the panel said 5,448 kHz for The Pip at 05:00 UTC while EiBi has it on 3,756 until 05:30. The panel now follows EiBi's hours, and the sun only when EiBi has nothing for the station or the schedule can't be loaded. For the moment after the page opens, before the schedule arrives, those two rows show no frequency and no Listen rather than the sun's guess. The Squeaky Wheel still tunes 3,363.5 kHz at night, Priyom's figure, which EiBi lists as 3,364.
- **A day/night station's own page follows EiBi too.** The Pip's and The Squeaky Wheel's pages fetch just those two stations' hours from the server, not the whole schedule, and show no Listen until they arrive, so the page never offers the sun's guess for a moment first. If the hours can't be had, the page follows the sun as before. Its schedule line now says the switch follows EiBi's listed times, not just day and night at the transmitter.

## [0.64.1.0] - 2026-11-27 ([#155](https://github.com/thehashrocket/skywave/issues/155))

### Changed
- **Receiver owners are told that anyone can see whether a skywave listener is on their receiver.** The page for owners now says skywave's server answers, for any receiver it is asked about (listed, or reached by typing its address), whether a skywave listener is on it right now, much as the Kiwi's own user list shows, and that it says nothing about who is listening.

### Fixed
- **The receiver you just left stops reading as taken within seconds.** After Stop or a switch, the page asks again 5 seconds later, once the service has usually freed your old slot, instead of waiting up to a minute. Moving the dial in the meantime no longer cancels that second ask. Switching while a band scan is still running on a slow receiver can still take until the next minute's refresh.

## [0.64.0.0] - 2026-11-26 ([#150](https://github.com/thehashrocket/skywave/issues/150))

### Added
- **Say which time station you heard when WWV and WWVH share the dial.** Tuned by hand to 2.5, 5, 10 or 15 MHz, where both are on the air, "Did you hear it?" now asks which one: Heard WWV (a man's voice), Heard WWVH (a woman's voice), Heard both, Heard nothing, Something else / can't tell, or Didn't open. Before, those frequencies asked about whichever EiBi station ranked first there (often PPE or BPM), so the answer couldn't be credited to either time station. Any catalog stations that come to share a frequency later get the same question.
- **One answer is filed for each station it names.** "Heard WWV" records WWV heard and WWVH not heard, both share one id so analysis knows they came from one question, and "can't tell" records nothing, so a listener hearing BPM isn't pushed into crediting either. The server checks every station is on the air there and counts the answer once against your 10 an hour. The cap on any one receiver still counts each station's row, so a flood of fake answers can't add more to a receiver than before.

### Changed
- **A listener who chose WWV with Listen is still asked about WWV alone on the frequency that Listen tuned,** and 20 MHz, where only WWV transmits, keeps its single question. Tuned by hand from there to a frequency WWVH shares, they're asked which one they heard.
- **The weekly signal-stations report doesn't count a station as missing just because the other was louder.** A "not heard" filed beside a "heard" in the same answer never counts toward "possibly off the air", so WWVH isn't flagged in places where WWV drowns it out. It still shows WWVH was answered about. "Heard nothing" counts against both.
- **Reception data for #61:** EiBi answers now carry `askRule` 3, so an EiBi answer on a WWV/WWVH frequency with `askRule` 2 or older came from a tab opened before this release. Shared-frequency answers are stored one row per station, linked by the new `askGroup` column: count each group as one answer (issue #169 adds a shared view for that).

## [0.63.1.0] - 2026-11-26 ([#149](https://github.com/thehashrocket/skywave/issues/149))

### Fixed
- **The Pip and The Squeaky Wheel are named on one frequency at a time.** EiBi lists their winter and summer hours as one row per stretch of months (November to February, March to April, and so on), and skywave only read the end of each stretch. So in November the March–April hours counted too, and for about three hours a day the dial named The Pip on both 3,756 and 5,448 kHz, one of them dead air. The same went for The Squeaky Wheel on 3,364 and 5,367 kHz. Every schedule row with a start and an end date now counts only between them. In this winter's schedule that takes 292 rows off the air outside their months, most of them numbers stations that EiBi lists month by month (E06, E07, E11). One row comes on: VFF Iqaluit Radio on 2,514 kHz, 13:20–14:00 UTC, now shows from 7 January, as EiBi's dates say (probably a slip for July).
- **A station that runs the season out stays named all season.** When a row's end date is the season's last day, its start date is taken as when the station began, not as the start of a window, so a station that began in January isn't hidden until then.
- **On 29 February in a leap year, The Pip is still named.** A window that EiBi ends on 28 February now covers the 29th too, so the day doesn't fall between The Pip's November–February and March–April hours and leave both frequencies unnamed.

## [0.63.0.0] - 2026-11-26 ([#155](https://github.com/thehashrocket/skywave/issues/155), [#144](https://github.com/thehashrocket/skywave/issues/144))

### Added
- **Pick best tries receivers another Skywave listener is already on last.** Skywave lets one of its listeners onto each volunteer receiver, and most of its refusals were people landing on a receiver someone else from Skywave was already using. The page now asks the radio service which of the receivers it would pick from are taken (about once a minute while the tab is open, and again when you change receiver), and Pick best puts those at the back of its run instead of spending its tries on them. They are still tried if nothing else works, because the answer can be a minute old. The receiver you're listening to is never pushed back for your own listening.
- **The receiver table says when another Skywave listener is on a receiver.** Rows near the top of the list for your frequency read "Another Skywave listener is on it", and "Switch to a better receiver?" no longer offers one, since that switch would be refused. If the radio service can't answer, nothing is marked and everything works as before.

### Fixed
- **The daily load report counts every refusal, not just the ones the service wrote down.** When a burst of refusals hits the same receiver, the service writes one line every 10 seconds and adds how many it held back to the next one. The report counted lines, so it showed fewer refusals than really happened. It now adds those held-back ones in. The refusal numbers in reports from this release on read higher than before for the same traffic, so compare them only with reports from after it.

## [0.62.0.0] - 2026-11-26 ([#147](https://github.com/thehashrocket/skywave/issues/147))

### Added
- **Each signal station page says when its details were last checked.** Under "Read more", a line like "Details checked Nov 2026" tells you how recently someone confirmed the station's frequencies, schedule and status against the sources listed there. Every station in the catalog carries that date, defunct ones included.
- **A weekly report lists the signal stations that need a look.** Every Monday a GitHub Action asks the live site what's out of date and keeps one open issue labelled `signal-stations` and `freshness`: it opens the issue when something needs a look, rewrites it the next week, and closes it once nothing is left. The issue lists, as a to-do with links to each station's sources:
  - stations not checked in 180 days;
  - always-on stations (time signals and markers) that at least 5 listeners' answers, from at least 3 different listeners, said weren't heard in 60 days, with nobody saying they were;
  - Priyom trouble: its schedule not loading, the site's copy over a day old, change tracking not saving, no change seen in 45 days, or a catalog numbers station missing from Priyom's week.

  Stations nobody answered about in 60 days are listed for information only. Nothing is hidden or edited automatically. A person checks the sources, fixes the entry and bumps its date. The report is read through a private, secret-protected address, so the Action never holds database credentials. A run that can't reach the site, or is refused, fails without closing the issue.
- **skywave now remembers when Priyom last changed its numbers-station schedule.** Each time any server fetches Priyom's schedule it saves the copy, notes whether a station's frequencies or times differ from the last one, and keeps that across restarts. The weekly report reads that date. Known limit: the comparison can miss changes Priyom adds at the far end of its week, so the "no change in 45 days" line can be a false alarm. #162 fixes it before it can first appear, around 2027-01-11.

## [0.61.3.0] - 2026-11-26 ([#153](https://github.com/thehashrocket/skywave/issues/153))

### Added
- **See where the radio service spends its CPU on the live server.** `deploy/profile.sh`, run as root on the Droplet during a moderately busy hour, measures host CPU (including steal, the time a shared plan takes away), both containers' CPU and the listener count for a minute, then profiles the running radio service with py-spy for 30 to 300 seconds while measuring the same things again. It writes a summary with the functions that use the most time and a file you can open as a flame graph. py-spy reads the service without ever pausing it, so listeners' audio isn't frozen. It isn't started at all when the box is already busy, short on memory or can't be checked, and it is stopped within seconds if the service stops answering its health check. The summary also says how far to trust close results. A function needs to clearly lead before it is worth fixing. Setup and reading the output are in `deploy/README.md`.

## [0.61.2.0] - 2026-11-26 ([#155](https://github.com/thehashrocket/skywave/issues/155), [#153](https://github.com/thehashrocket/skywave/issues/153))

### Fixed
- **The daily load report now shows why receivers refuse and how busy each hour was.** In production the receiver log lives in a file on the data volume, and the report only looked in the container's own logs, so every day it said there were no receiver-log lines. It now reads that file and its rotated copies, plus any receiver lines the service wrote to its own logs, and counts the last 24 hours: refusals by reason and the most listeners seen each hour.
- **A day cut short by a deploy says so.** Sessions per hour come from the container's logs, which a deploy that replaces the container wipes. The report now notes "since <time>; earlier hours were in the previous container" on those days. A crash restart that keeps the logs gets no note. When a heavy day has made Docker, or the receiver log's own size limit, drop lines from inside the 24 hours, the report says how far back that log reaches.
- **One failed read no longer cuts the report short or passes for a quiet day.** If Docker can't read something (the container is restarting, say), that section says it couldn't read it and the rest of the report still prints. The receiver section only says "no receiver-log lines" when it actually read both places they can be, a missing receiver log file or one that rotates while it is being read counts as a failed read, and a host without IPv6 no longer stops the socket count.

## [0.61.1.0] - 2026-11-26 ([#152](https://github.com/thehashrocket/skywave/issues/152))

### Changed
- **A frequency several stations share names the Signal stations one first.** With nothing to decide between them, 10,000 kHz now reads "WWV · Time signal +4 more" instead of naming PPE, Brazil's time signal, with WWV hidden in the list. The same goes for a numbers station during a slot Priyom confirms: E11 is named first on 11,100 kHz, not the all-day jammer beside it. Where your receiver is, or the region Find a station is set to, still comes first, so in Europe 10 MHz names ItalCable and in Latin America PPE. The waterfall's labels follow the readout, and clicking a strong signal tunes the named station's mode, so 11,100 tunes USB while E11 is on. Rows standing in for Priyom's schedule ("season schedule, not confirmed") stay behind.
- **"Did you hear it?" asks about the same station as before.** On a frequency several stations share, the question still names the station EiBi lists first, so on 10 MHz the readout can say WWV while the question asks about PPE.

## [0.61.0.0] - 2026-11-26 ([#144](https://github.com/thehashrocket/skywave/issues/144), [#146](https://github.com/thehashrocket/skywave/issues/146))

### Added
- **The radio service keeps a log of why receivers refuse.** Every Listen that ends on an error, every refusal the service makes itself, and every receiver that starts playing writes one line: the receiver, the error, the receiver's own reason (for example "full, 4 listeners max" or "HTTP 503"), how many seconds of audio played first, and how many listeners the service had at that moment. In production it lives in a rotating file on the data volume, so a redeploy doesn't wipe it the way it wipes the container's logs, and it never holds up anyone's audio while it writes. It is how we will find out why Pick best was giving up under load (#144) and whether the service itself falls behind when busy (#146). Listener names and addresses are never written, and the page for receiver owners now says what the log keeps.
- **Analytics now say how each Pick best run ended:** played, gave up, stopped or failed, with the refusals it met on the way. A receiver turned down for Skywave's own one-listener limit is counted as its own event, `radio_refused` (once per switch, or once per Pick best run with how many receivers it met), so the `radio_error` count still means only receivers that failed and can be compared with earlier weeks as it is.

### Changed
- **A receiver that already has a Skywave listener no longer uses up one of Pick best's three tries.** Skywave allows one of its listeners per volunteer receiver, and that refusal used to look like a full receiver ("busy"). It now has its own reason, Pick best skips past it for free, and it no longer contributes to "Tried 3 receivers and none worked". Tabs left open from before the update keep the old behaviour until reloaded.
- **Switching to a receiver that already has a Skywave listener keeps your current station playing.** Before, the station you were hearing stopped first and then the switch was refused, leaving you with nothing. Now the switch is refused straight away, the dial and receiver field go back to the station still playing, and the status line says why.

### Fixed
- **Pick best always finishes going back.** When a run gave up and went back to the station you were hearing, a receiver whose address has capital letters could leave the button on "checking" for good. It now says "Back on …" once that station plays, or "Couldn't get back to …" if it refuses.

## [0.60.0.0] - 2026-11-26 ([#148](https://github.com/thehashrocket/skywave/issues/148))

### Added
- **E06 and F06 have their own pages.** Two more Russian numbers stations join Signal stations: E06 (a man's voice reading numbers in English) and F06 (its operator's digital data bursts). Their times and frequencies come from Priyom's schedule, like E11 and E07.
- **F06's data bursts are tunable.** Priyom lists F06 in RTTY. skywave tunes it in USB 2.125 kHz below Priyom's frequency so you hear the bursts, and shows both numbers: "17532 kHz RTTY · dial 17529.875 USB". On a phone the panel puts the dial on a second line instead of widening the table. The RTTY decoder stays off; turn it on yourself if you want to try it.
- **Tuned by hand, you can still be asked.** When the dial sits on a frequency where the only station on the air is one from Signal stations (WWV on 20 MHz, UVB-76, E11 during a Priyom slot), "Did you hear it?" now asks about that station, even if you didn't press Listen. A frequency several stations share asks about the broadcasts there as before.

### Changed
- **One answer to "what's on this frequency".** The frequency readout, the waterfall's labels, Strong signals, Find a station and "Did you hear it?" now read one list built from EiBi, Priyom and Signal stations, so they agree with each other and with the Signal stations panel. A numbers station is named only where and when Priyom's schedule has it, not on every frequency EiBi lists for the season. Time signals and markers use Signal stations' names and frequencies, such as "UVB-76" and "WWV"; searching "The Buzzer" or EiBi's other names still finds them.
- **A clear mark when Priyom's schedule can't be had.** If Priyom is unreachable, numbers stations fall back to EiBi's season times and say so: "season schedule, not confirmed" on the readout and in Find a station, "(unconfirmed)" on the waterfall. They're never asked about while unconfirmed. Until Priyom's schedule first arrives, they show nothing.
- **Every "on now" uses the same clock.** Station names, Find a station and the greyline now follow the server's corrected time, the clock the Signal stations panel uses, so a phone a few minutes off no longer names a station the panel says hasn't started.
- **Half a kilohertz off still counts.** An answer about a Signal stations station is taken within 0.5 kHz of its frequency, so The Squeaky Wheel on 3364 kHz (how EiBi and most lists print its 3363.5) can be asked about. Answers are filed under the station's own frequency.
- **Strong signals tunes the named station's mode.** Clicking a strong signal now tunes the mode of the station named on it, such as USB for a numbers station, instead of always AM.

### Fixed
- **The readout no longer names a numbers station on a frequency it isn't using.** For example, on Thursday at 13:00 the readout named E11 on 5371 kHz, one of EiBi's candidate frequencies for the season, while Priyom had it on 4909. Now 5371 shows nothing for E11 and 4909 names it once.
- **One question per frequency.** A frequency listed by both EiBi and Signal stations could ask "Did you hear it?" twice, once for each. It now asks once.
- **An old shared link no longer sends Listen into dead air.** A link naming a numbers station on last month's frequency used to rank receivers for that frequency whenever the station was on the air anywhere. Listen now checks that the station is on the air on the dial's frequency, and otherwise picks a receiver the usual way.

## [0.58.2.1] - 2026-11-25 ([#104](https://github.com/thehashrocket/skywave/issues/104))

### Fixed
- **CHU's page gives the right closing date.** Canada's CHU time signal went off the air on 22 June 2026, after more than a century of broadcasts. Its page and the Signal stations history said October 2023, which was when a different time signal, the one CBC radio carried, ended. It now says "Off the air since 2026-06".
- **The Pip and The Squeaky Wheel link Priyom.** Their pages now list Priyom's station page first under Read more. Priyom confirms the frequencies skywave already used: The Pip on 5448 kHz by day and 3756 kHz by night, The Squeaky Wheel on 5367 kHz by day and 3363.5 kHz by night.

## [0.58.2.0] - 2026-11-25 ([#137](https://github.com/thehashrocket/skywave/issues/137))

### Fixed
- **Sound comes back when you return to the listening tab on a phone.** On iPhones especially, opening a link in a new tab (a station's page, Priyom, a receiver) could leave skywave silent when you came back, until you pressed Listen again. Now the sound starts again by itself when you return. If the phone won't allow that without a tap, the status line shows **Tap to resume audio** instead of a silent player, and screen readers hear "Sound paused". This also covers an iPhone pausing the sound for a call.
- **Resumed sound plays live, not seconds behind.** Audio that arrived while the phone had the sound stopped is thrown away, so you hear what the receiver is picking up now. More generally, if the player ever falls more than a second behind (a burst of delayed audio arriving at once), it jumps to the current audio instead of taking minutes to catch up.

## [0.58.1.1] - 2026-11-25 ([#139](https://github.com/thehashrocket/skywave/issues/139))

### Fixed
- **Radio service updates reach the live service again, whatever the time of day.** One of skywave's automatic checks read the real clock and asked whether a 20 MHz numbers station's path was in daylight, so it failed at some hours of the day and passed at others. While it failed, changes to the radio service merged but were never put live, with no warning. The check now runs at a fixed midday time, so it gives the same answer at any hour. Nothing changes on the site itself.

## [0.58.1.0] - 2026-11-25 ([#133](https://github.com/thehashrocket/skywave/issues/133))

### Fixed
- **Leaving the listening page mid-Listen no longer keeps a receiver busy.** If skywave moved off the listening page while a Listen was still starting its audio, the Listen could finish anyway: it connected to the receiver and held one of its volunteer's listener slots, with nothing on screen to stop it until the tab closed. Now a Listen that hasn't connected yet is dropped when the page goes away, and the audio it was setting up is shut. Today every link on the listening page opens a new tab, so this guards against future same-tab links.

## [0.58.0.0] - 2026-11-25 ([#103](https://github.com/thehashrocket/skywave/issues/103))

### Added
- **A page for every signal station.** Each station in Signal stations now has its own page, such as `/signals/uvb-76`. It covers what the station is and its other names, where it's sent from, its schedule in plain words, and links to where you can read more.
- **Tune it from the page.** Each frequency on a station's page has a "Tune it" link that opens skywave tuned there with the station named, so Listen picks a receiver placed to hear it. A live line says whether the station is on the air now (with Listen) or when it's next on, in UTC and your own time, and when listeners last heard it.
- **Numbers stations point to Priyom.** Their pages link Priyom's schedule (with its licence) instead of a fixed frequency, and say "on the air now" even before Priyom lists the frequency. Stations off the air for good get their history and nothing to tune.
- **All stations on one page.** `/signals` lists every station, grouped like the panel, with the ones off the air last.
- **Share a station.** A shared station link shows that station's own preview card, such as "UVB-76 · The Buzzer".
- **Station names link to their pages.** In Signal stations, a station's name opens its page in a new tab, so what you're listening to keeps playing.
- **Easier to find in search.** The site now has a sitemap and a robots.txt, both on www.skywavehf.com.

## [0.57.0.0] - 2026-11-25 ([#102](https://github.com/thehashrocket/skywave/issues/102))

### Added
- **See when a signal station was last heard.** Each station in Signal stations now says when a listener last answered "Heard" about it, such as "heard 40 min ago", from the "Did you hear it?" answers. A station nobody has heard in the last week shows nothing, and stations off the air for good never do.
- **WWV or WWVH heard.** The two share 2.5, 5, 10 and 15 MHz, so a "Heard" on one of those frequencies shows on both rows as "WWV or WWVH heard …". WWV's own 20 MHz answers stay WWV's.
- **Rows stay put.** The "heard" line has its own space in every row from the start, and reports never reorder the stations, so a badge arriving can't move another station's Listen under your finger.
- **Updated every 10 minutes**, so the database can sleep between reads; a new "heard" can take up to about 20 minutes to appear.

## [0.56.0.0] - 2026-11-25 ([#101](https://github.com/thehashrocket/skywave/issues/101))

### Added
- **Tell us whether you heard a signal station.** After you press Listen on a signal station and a minute of its audio has played, "Did you hear it?" asks about that station: Heard, Not heard or Didn't open, with an optional comment. It asks only after a Listen, never for a station a shared link named or a frequency you tuned by hand, and never about a station that went off the air before the minute was up.
- **WWV or WWVH?** The two share 2.5, 5, 10 and 15 MHz, so their questions name the voice that tells them apart: "Did you hear WWV (a man's voice)…?" or "WWVH (a woman's voice)".
- **Answers are checked before they're kept.** The server accepts an answer only about a station in the catalog that was on the air on that frequency, and a numbers-station answer only when Priyom's schedule lists that transmission. WWV and WWVH on one frequency count separately, and a signal answer doesn't stop you answering about a broadcast there later.

### Fixed
- **Numbers stations that started just before midnight or noon UTC stay listed.** A transmission that began a few minutes before 00:00 or 12:00 UTC could drop out of "On now" when the schedule refreshed just after; the server now keeps the 12 hours before as well.

## [0.55.0.0] - 2026-11-25

### Added
- **Fold the sections you don't need.** Saved frequencies, Find a station, Signal stations and Strong signals now each fold under their heading, so there's less to scroll past on the main page. Click a heading (it has a small arrow) to fold or open it.
- **Folded sections stay useful.** A folded section's heading shows what's inside in one muted line, such as "12 saved", "1,240 on now in English", "E11 on now" or "14 found". Find a station keeps its filters while folded, and Signal stations keeps announcing the station you picked to screen readers.
- **Remembered.** Everything starts open on a first visit. A section you fold stays folded on your next visit in the same browser. A link to a signal station opens Signal stations for that visit without changing what you folded.

## [0.54.1.0] - 2026-11-25

### Fixed
- **The Signal stations section no longer talks over you.** Screen readers used to hear every numbers station starting and ending ("E11 on the air now", "E11 ended") for the whole visit, which with Priyom's schedule could be every few minutes, even while you were listening to something else. Now the section speaks only about the station you pressed Listen on: connecting, playing, and its own slot starting or ending on the frequency you're tuned to. If a connection fails and you press Listen again, you hear "Connecting…" again, and picking a new station never repeats a "Playing." left over from the one before. Other stations' times are still in the tables.

## [0.54.0.0] - 2026-11-25 ([#99](https://github.com/thehashrocket/skywave/issues/99), [#100](https://github.com/thehashrocket/skywave/issues/100))

### Added
- **Signal stations.** A new section after Find a station lists the shortwave oddities people go looking for: time signals (WWV, WWVH, RWM), markers (UVB-76 "The Buzzer", The Pip, The Squeaky Wheel) and numbers stations (E07, E11, S06, S11a, V07, M12). It groups them as:
  - **On now**, with the time left.
  - **Up next**, within 6 hours, with UTC and local times.
  - **Always on.**
  - **Later**, for numbers stations with nothing in the next 6 hours, with a link to Priyom when no time is known.
  - **History**, folded, for stations off the air for good.

  Numbers-station times and frequencies come from Priyom's schedule and are credited to Priyom.
- **Listen on a signal station** tunes it and picks a receiver by the path from the transmitter. Below 8 MHz it prefers a receiver with a dark path, or one within 800 km by day. From 10 MHz up it prefers a daylit path, like the IBP beacons. Listen shows only when there's something on the air to tune, so it doesn't land in dead air.
- **Share a station:** a link with `&sig=` (for example `?sig=uvb-76`) opens the page tuned to the station and scrolled to the panel, and Listen then picks by its path. Copy link keeps it.

## [0.53.0.0] - 2026-11-25 ([#98](https://github.com/thehashrocket/skywave/issues/98))

### Added
- **The signal stations catalog**, the groundwork for a Signal stations panel (#100). Nothing shows on the page yet. It lists:
  - time signals: WWV, WWVH and RWM
  - markers: UVB-76 "The Buzzer", The Pip and The Squeaky Wheel
  - numbers stations: E07, E11, S06, S11a, V07 and M12
  - stations now off the air: CHU, Lincolnshire Poacher and Cherry Ripe

  Each entry has its frequencies, mode, transmitter site and sources, and the catalog can tell which stations are on the air at any moment. The Pip and The Squeaky Wheel change frequency between day and night; the catalog follows the sun at the transmitter to pick which.
- **Numbers-station times from Priyom.** The server reads [Priyom's schedule](https://priyom.org/number-stations/station-schedule) for the coming week, at most every six hours, and logs which stations' times or frequencies changed between reads. If Priyom can't be reached, it keeps the last good copy. Numbers-station details come from Priyom (CC BY-NC-SA 4.0) and are credited to it.

## [0.52.0.0] - 2026-11-25 ([#108](https://github.com/thehashrocket/skywave/issues/108))

### Added
- **Show up by name on receivers.** An optional "Your call sign or name" field in the receiver drawer. When set, the receiver's user list shows you as "skywave N0CALL" instead of the plain Skywave name, so other listeners on that Kiwi can see who's there. The field previews exactly what most receivers will show (many cut names at 16 characters), and notes that the receiver's owner and its other listeners can see it. Letters, digits, `/`, `-`, `_` and spaces, up to 24 characters; anything else falls back to the default. It applies from your next Listen, even on the receiver already playing. Your name stays out of the radio service's logs.
- The page for receiver owners (`/owners`) now explains that a listener who sets a name shows as "skywave" followed by it, such as "skywave N0CALL".

### Security
- `effect`, which Prisma uses, is pinned to 3.22.5 to fix a high-severity bug where a crafted string could make one of its regular expressions very slow ([GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw)).

## [0.51.0.0] - 2026-11-25

### Added
- **Google Tag Manager, with consent.** Where `NEXT_PUBLIC_GTM_ID` is set (Production only), a slim bar at the bottom asks whether skywave may use Google Analytics cookies to count visits. Tag Manager loads only after Accept, with Google's ad storage left off (the bar asks about analytics only); Decline loads nothing, and the answer is remembered and applies in every open tab. On a first visit the bar never takes focus, and the page leaves room under it, so the dial, controls and footer stay usable while it's up.
- "Cookie settings" in the footer reopens the bar. It takes focus, so screen readers land on it. Withdrawing consent switches off Google Analytics on the page and deletes Google's analytics and ads cookies without reloading it, so whatever's playing keeps playing; accepting again on the same page turns analytics back on.

## [0.49.0.0] - 2026-11-25 ([#92](https://github.com/thehashrocket/skywave/issues/92))

### Added
- **RTTY decoding.** Turn on "Decode RTTY" under the mode buttons and text from 45.45-baud, 170 Hz-shift RTTY shows in a panel under the waterfall. It finds the two tones itself, has a Reverse switch for stations sending the other way round, and decodes on the receiver channel you're already using, so it takes no extra slot on the volunteer's Kiwi. Listen on the GhostNet strip's RTTY row turns it on.
- The decoder prints only while a real RTTY signal is there: noise, a lone carrier, two unrelated carriers and other data modes (PSK31, MFSK16) stay quiet or nearly so. When stations take turns on the same tones, each one's text shows from its first word, and a short fade never prints words twice. If the decoder ever fails, even while starting up, it turns itself off and the audio keeps playing; Turn off closes the panel and it stays closed.
- Two tools for the radio service: `scripts/record_window.py` records I/Q from up to three receivers at a set UTC time (reconnecting after a drop, giving up on a receiver that refuses apps), and `scripts/decode_rtty_wav.py` decodes RTTY from a recording.

## [0.48.2.0] - 2026-11-24 ([#116](https://github.com/thehashrocket/skywave/issues/116), [#117](https://github.com/thehashrocket/skywave/issues/117))

### Fixed
- Find a station's status line no longer says "in English" over non-voice rows: with a language picked and non-voice included, it reads "in English (plus non-voice)" (#116).
- Rows in the on-now list stop repeating "on now" (the status line says it), so station names get the width; screen readers still hear "on now", and name-search rows still show it (#116).
- "Aimed at" and the rows' "to …" line show tidy names: no EiBi footnote asterisk ("Taiwan", not "Taiwan *"), no bracketed note it hid ("Ogasawara"), and "Bangladesh" not "Bangla Desh". In the "Aimed at" list only, "Tas" reads "Tas (unnamed in EiBi)" and compass headings read like "West-northwest (beam heading)". Codes and filtering are unchanged (#117).

## [0.48.1.0] - 2026-11-24 ([#115](https://github.com/thehashrocket/skywave/issues/115))

### Fixed
- **A shared frequency names the station you're most likely hearing.** When several broadcasts share a frequency, the readout, the waterfall labels and "Did you hear it?" now lead with the one aimed at where the receiver playing is. On 5,935 kHz through a North American receiver, that's WWCR 2 instead of Xizang RTV. With nothing playing, Find a station's "Aimed at" region decides; with neither, the order is EiBi's, as before.
- "Did you hear it?" goes by the receiver's own listed location only, never your Find a station filter, so an answer is saved under the station the receiver could actually pick up.

### Changed
- Each "Did you hear it?" answer about a scheduled station also records which rule chose the station and the region it ranked by, so the receiver-ranking study (#61) can tell answers from before and after this change apart.

## [0.48.0.1] - 2026-11-23

### Changed
- The README describes the UTC clock, the UTC time in the tuning bar, and when saved frequencies say they were saved.

## [0.48.0.0] - 2026-11-23 ([#106](https://github.com/thehashrocket/skywave/issues/106), [#107](https://github.com/thehashrocket/skywave/issues/107))

### Added
- **A UTC clock in the header.** Next to the wordmark, the UTC weekday and date sit over a 24-hour clock that ticks each second ("Mon 23 Nov" over "14:05:09 UTC"), so you can read any schedule without checking another clock. It follows the server's time, so it agrees with the beacon slots and GhostNet countdowns even when your device's clock is off.
- On wider screens the sticky tuning bar shows the time too ("14:05 UTC"), so it stays in view while you scroll down to the schedules.
- **Saved frequencies say when you saved them.** A station you save in your browser shows "saved Sat 2214 UTC" under its name, or the date ("saved 8 Nov 2214 UTC") once it's a week old, and the year once it's from another year. Hover for the full date and your local time. Stations saved before this release show no time.

### Fixed
- **A full list says so instead of losing your save.** A browser keeps up to 200 saved frequencies. Saving another used to drop one without a word; now the save is refused with "You have 200 saved frequencies. Delete one to save another." and the name you typed stays in the box.
- Local times (GhostNet's "Thu 5:00 pm PST" and the saved-time hover) follow a time-zone change made during a visit, such as after travel, without a reload.

## [0.47.1.0] - 2026-11-23 ([#110](https://github.com/thehashrocket/skywave/issues/110))

### Fixed
- **Typing in the Languages filter puts the closest matches first.** Names that start with what you typed come first, then names with a later word that does, then names that only contain it. Typing "hin" lists Hindi above Chinese, so Tab lands on Hindi. Your picks still stay at the top.

## [0.47.0.0] - 2026-11-23 ([#109](https://github.com/thehashrocket/skywave/issues/109), [#110](https://github.com/thehashrocket/skywave/issues/110))

### Added
- **Browse what's on the air now.** With nothing typed, Find a station lists every broadcast the schedule has on now, the shortwave broadcast bands first and everything else under "Outside the broadcast bands". Typing a name still finds one station.
- **Filter by where a broadcast is aimed.** Aimed at narrows the list to a broad region (North America, Europe, Asia, Africa, Middle East, Oceania, Latin America) or one of the schedule's area and country codes. A broadcast aimed at "the Americas" or at Russia counts for each region it covers.
- **Filter by language.** Pick one or more languages from a searchable list of the languages on the schedule, your picks listed first; a broadcast in "French, English" counts for English. Include non-voice keeps or hides time signals, Morse and data.
- Your filters are remembered in the browser. A language you saved that the new season doesn't carry stays picked and says so, so you can untick it.
- While a receiver with a known location is playing, Find a station offers its region with one click ("Aimed at North America (where this receiver is)?"). It's never applied on its own.
- When the filters hide everything, the line under the box says what they hid ("BBC has 3 broadcasts in the next 24 hours, none in Spanish to Asia.") and Clear filters puts them back.

### Fixed
- A station's "to …" line lists only where it's aimed at that time, so a weekend target no longer shows on its weekday broadcast.

## [0.46.0.0] - 2026-11-23 ([#91](https://github.com/thehashrocket/skywave/issues/91))

### Added
- **See when GhostNet is on the air.** A folded GhostNet strip under the IBP beacons shows S2 Underground's weekly volunteer HF nets and bridges: what's on now with time left and the next slot, and when each one opens next, in UTC and your local time.
- **Listen to a net in one press.** From 15 minutes before a window opens, Listen tunes the net's frequency and mode and picks a receiver in the net's own region first. The RTTY slot tunes the right dial for its tones.
- A **GhostNet** button in the header opens the strip and moves focus to it, without leaving beacon mode.
- A tuned on-air row says what you'll hear: JS8Call and RTTY tones that Skywave can't decode yet, or an emergency voice channel that's usually silent.
- Once the net you picked is over and the receiver is still playing, the status row says so and asks you to stop when you're done, since the receiver is a volunteer's.

### Changed
- Following a net to its next slot with Listen keeps the receiver that's playing and just moves its dial, so the audio isn't cut.
- The IBP beacon strip and the GhostNet strip share one look, and on phones each GhostNet row stacks its details beside the frequency.

## [0.45.0.0] - 2026-11-22 ([#90](https://github.com/thehashrocket/skywave/issues/90))

### Added
- **Keep tuning without scrolling back up.** Once you scroll past the tuning controls, a bar pins to the top of the window with the frequency, the four modes, the receiver and Listen/Stop. It goes away when the controls come back into view, and on a phone it takes two rows.
- **Change receiver from anywhere.** Press the receiver name in the bar to jump to the receiver drawer, opened and ready.
- If a Listen from the bar can't start, or the receiver refuses it, the status line that says why comes into focus.

### Changed
- The bar's modes, receiver and Listen/Stop work like the ones they mirror: pressing the mode already on changes nothing, the arrow and letter keys still tune with the bar focused, and keyboard focus never lands hidden under the bar.

## [0.44.0.0] - 2026-11-22 ([#89](https://github.com/thehashrocket/skywave/issues/89))

### Added
- **Tune with the arrow keys from anywhere on the page.** The left and right arrow keys move 1 kHz (Shift for 10) without clicking the dial first, so you can click a saved frequency and fine-tune right away. Text fields, the volume, the mode buttons and the receiver map keep their own arrow keys, and the up and down arrows, Page Up and Page Down still scroll the page.
- **Switch mode from the keyboard.** A, U, L and C pick AM, USB, LSB and CW from anywhere outside a text field. A **Letter keys change mode** switch under the mode buttons turns them off, and the choice is remembered.

### Changed
- **Saved frequencies sit higher on the page,** right under the waterfall and above Find a station and Strong signals now, so changing stations doesn't mean scrolling to the bottom.
- After you click a mode button with the mouse, the left and right arrow keys tune instead of switching to the next mode.

## [0.43.0.0] - 2026-11-22 ([#88](https://github.com/thehashrocket/skywave/pull/88))

### Added
- **Find a station by name.** Type part of a station's name above Strong signals to see its broadcasts that are on the air now or start in the next 24 hours, one row per frequency, time and language. Click a row to tune there.
- Matching ignores accents, case and word order, and understands EiBi's short forms, so "R." matches Radio and "VoA" matches Voice of America.
- Each row says where the broadcast is aimed, and a row the current receiver's band scan heard says "Strong here". When nothing is playing, or the receiver can't reach a row, a note offers Pick best for it.
- A click picks the row's mode: AM for broadcasters, USB for aeronautical and maritime voice, and CW for Morse listings.

## [0.42.1.1] - 2026-11-21 ([#87](https://github.com/thehashrocket/skywave/pull/87))

### Changed
- Documented the two parts of the "Did you hear it?" work that were never built (a per-receiver heard-rate view and automatic CW detection), to start once there are enough answers per receiver.

## [0.42.1.0] - 2026-11-21 ([#86](https://github.com/thehashrocket/skywave/pull/86))

### Added
- A hand-run probe for the receiver-ranking study in #61 counts broadcast answers with a WSPR spot near both the transmitter and the receiver.

### Fixed
- The twice-daily RBN skimmer snapshot now refuses pages cut off at a row boundary, keeps the 630 m band, reads HTML entities and caps how many refused pages it keeps. A good list whose save failed is always kept.

## [0.42.0.0] - 2026-11-21 ([#85](https://github.com/thehashrocket/skywave/pull/85))

### Added
- **Count which answered receivers are spotters themselves.** A hand-run script for #61 matches the receivers listeners answered about against RBN skimmers and WSPR reporters by grid square. A source it can't trust reads as missing, never as zero matches.

## [0.41.0.0] - 2026-11-20 ([#84](https://github.com/thehashrocket/skywave/pull/84))

### Added
- **A daily record of where RBN's skimmers are.** A Vercel cron fetches the Reverse Beacon Network's skimmer list, with each skimmer's grid, at 01:30 and 13:30 UTC and saves one copy per UTC day, original page included. RBN keeps no history, and the #61 beacon replay needs to know where each skimmer was.
- A page that isn't the list, stops partway through a row, or holds under 80% of the last saved day's skimmers is set aside instead of saved as that day.

## [0.40.0.0] - 2026-11-20 ([#83](https://github.com/thehashrocket/skywave/pull/83))

### Changed
- **Safer transmitter-site updates.** The twice-yearly EiBi refresh gives up on a download after 30 seconds or 3 MB, and its PR shows the transmitter-site count before and after.
- The server's site table can no longer shrink a little at a time through slightly short downloads, and each site keeps at most 20 coordinates.

## [0.39.0.0] - 2026-11-19 ([#82](https://github.com/thehashrocket/skywave/pull/82))

### Added
- **Answers record where a broadcast was sent from.** Each "Did you hear it?" answer about a broadcast now saves the station's possible transmitter sites from EiBi's site list, or the country when EiBi doesn't say. The page doesn't change, and a lookup problem never loses the answer.
- The site list ships with the app and refreshes in the background at most once a day. A new list with under 80% of the last good one's sites is refused. The seasonal snapshot job bundles it too.

## [0.38.0.0] - 2026-11-19 ([#81](https://github.com/thehashrocket/skywave/pull/81))

### Added
- **Beacons RBN didn't hear yesterday are marked.** A beacon the Reverse Beacon Network's skimmers didn't spot all of the previous UTC day reads "Not spotted by RBN yesterday." in the band strip and is dimmed on the map, often days before NCDXF's list catches up. Listen and the question still work.
- One server downloads RBN's daily file once a day after 01:00 UTC and saves each beacon's spot count for every server to read. No page waits on the download.

## [0.37.0.0] - 2026-11-19 ([#80](https://github.com/thehashrocket/skywave/pull/80))

### Added
- **An invitation under beacons listed off the air.** After NCDXF's note, the band strip adds "Heard it anyway? Answer the question after its turn; NCDXF wants to know."

## [0.36.0.0] - 2026-11-19 ([#79](https://github.com/thehashrocket/skywave/pull/79))

### Added
- **See which beacons NCDXF lists as off the air.** Their rows in the band strip are greyed with NCDXF's note, and they are drawn dimmer on the map. Listen and the question still work, since NCDXF asks to hear when one comes back.
- Each beacon answer records the beacon's listed status, so a "heard" answer on a beacon listed off is a back-on-the-air report.
- The status list refreshes every 3 hours and keeps the last good copy when a fetch fails.

## [0.35.5.0] - 2026-11-19 ([#78](https://github.com/thehashrocket/skywave/pull/78))

### Fixed
- The page now knows the server's time to the millisecond and checks it again every 5 minutes, when the tab comes back into view and after a sleep, so beacon Listen and "Did you hear it?" stay on the right beacon all visit.
- A beacon Listen waiting on the clock can no longer reopen a volunteer's receiver after Stop.

## [0.35.4.0] - 2026-11-19 ([#77](https://github.com/thehashrocket/skywave/pull/77))

### Added
- Reports note how many of their ranked receivers were really on the public list.

### Fixed
- After a laptop sleep or a change to the computer's clock, the page asks the server for its time again, so the beacon strip, the beacon question and a report's Pick best time stay right.

## [0.35.3.0] - 2026-11-19 ([#76](https://github.com/thehashrocket/skywave/pull/76))

### Fixed
- The beacon strip and "Did you hear it?" keep the server's time when someone sets their computer's clock back, and are right again as soon as a laptop wakes from sleep.

## [0.35.2.0] - 2026-11-19 ([#75](https://github.com/thehashrocket/skywave/pull/75))

### Fixed
- A "Did you hear it?" answer keeps how Pick best chose its receiver only when that choice held from the moment the question appeared, so it no longer borrows a choice that was dropped and made again. The server accepts receiver addresses only in the spelling the page writes.

## [0.35.1.0] - 2026-11-19 ([#74](https://github.com/thehashrocket/skywave/pull/74))

### Fixed
- Closed a few rare ways an answer could carry the wrong Pick best context. Each answer now records which version of the rules wrote it, so the #61 study can tell old answers from fixed ones.

## [0.35.0.0] - 2026-11-19 ([#73](https://github.com/thehashrocket/skywave/pull/73))

### Added
- **Answers keep how Pick best chose the receiver.** When Pick best did the choosing, each "Did you hear it?" answer now stores what started the run (a beacon, Listen, a link, the drawer or the better-receiver offer), the receiver's place in the ranking, the top ten candidates, and the receiver's position, signal and listener count. #61 uses this to test whether another receiver order would have picked receivers people heard.
- Malformed or mismatched context is dropped, and the answer is still kept.

## [0.34.0.0] - 2026-11-18 ([#71](https://github.com/thehashrocket/skywave/pull/71))

### Added
- **Pick best prefers a receiver that's quieter than usual.** The radio service measures each receiver's noise floor from waterfall frames it already pulls (band scans and the wide view), never opening a connection just to measure. Receivers with enough measurements trade places in 3 dB steps by how far below their own usual level they are this hour.
- The radio service keeps 30 days of hourly levels per receiver and band in SQLite on a Docker volume that survives redeploys, and serves them to the web app at `/noise`.

## [0.33.0.0] - 2026-11-18 ([#70](https://github.com/thehashrocket/skywave/pull/70))

### Added
- **The picked beacon stays marked in the beacon strip** as it moves up the bands, and a line under its row says it's on air now during its turn, or counts down to its next one.
- If the first turn after Listen didn't play long enough to ask about, the strip says "Missed the start" and when the beacon is back.

## [0.32.0.0] - 2026-11-18 ([#68](https://github.com/thehashrocket/skywave/pull/68))

### Added
- **An IBP beacons button in the header.** It sits beside **change**, opens the receiver drawer with the beacon strip expanded, and moves focus there.

### Changed
- While the drawer and the beacon strip are open, "Did you hear it?" for a beacon appears directly under that band's row instead of on the status line.

## [0.31.0.0] - 2026-11-18 ([#66](https://github.com/thehashrocket/skywave/pull/66))

### Added
- **IBP beacon mode.** A band strip under the map shows which of the 18 International Beacon Project beacons is on each of the 5 bands right now, with a countdown to the next change. Listen tunes the band in CW and runs Pick best with receivers ranked for that beacon: 1,000 to 8,000 km away, with a sunlit path from 14 MHz up.
- The map shows all 18 beacons, fills and labels the five on the air, and draws a path from the picked beacon to the receiver.
- Beacon timing follows the server's clock, so a wrong computer clock doesn't name the wrong beacon.
- "Did you hear it?" asks about the beacon you picked once at least 7 seconds of its turn have played.

## [0.30.2.0] - 2026-11-18 ([#65](https://github.com/thehashrocket/skywave/pull/65))

### Fixed
- Updated `@vercel/functions` to 3.11.3, which drops a copy of zod that could exhaust memory validating oversized collections (Dependabot alert #1).

## [0.30.1.0] - 2026-11-18 ([#64](https://github.com/thehashrocket/skywave/pull/64))

### Fixed
- Updated Next.js to 16.4.5, the November 2026 security release, which closes an information disclosure advisory (Dependabot alert #6). Builds on 16.4.2 had started failing on the known vulnerability.

## [0.30.0.0] - 2026-11-18 ([#63](https://github.com/thehashrocket/skywave/pull/63))

### Added
- **"Did you hear it?"** After a minute of audio on a frequency where EiBi lists a station, a line under the status row asks whether you heard it, with Heard, Not heard, Didn't open and an optional comment. It never stops or retunes anything, asks at most once every 10 minutes, and stops asking after you close it twice.
- Answers are saved without IPs, names or callsigns, under a random ID kept in the browser, and are limited per listener and per receiver each hour.

## [0.29.2.0] - 2026-11-15 ([#58](https://github.com/thehashrocket/skywave/pull/58))

### Fixed
- Audio now plays on an iPhone set to silent, in Safari and Chrome. As with any media app, starting skywave pauses audio from other apps.

## [0.29.1.0] - 2026-11-15 ([#57](https://github.com/thehashrocket/skywave/pull/57))

### Fixed
- When the radio service can't be reached, the page now says a VPN, ad blocker or firewall may be blocking it, instead of telling listeners to start it with a developer command.
- A connection that never opened no longer adds "The connection to the radio service was lost too." After a real drop the page says "Press Listen to reconnect."

## [0.29.0.0] - 2026-11-15 ([#56](https://github.com/thehashrocket/skywave/pull/56))

### Added
- **Listening shows up in analytics.** A `listen_start` event fires when a receiver's first audio plays, with mode and frequency, and a `radio_error` event fires on each error with its code, so the Vercel dashboard shows whether visitors actually hear a receiver.

## [0.28.0.0] - 2026-11-13 ([#55](https://github.com/thehashrocket/skywave/pull/55))

### Added
- **An audio spectrum under the S-meter,** like a rig's AF display, showing what's coming out of the speaker up to about 6 kHz. It is taken ahead of the volume, so turning down doesn't flatten it, and it appears with the waterfall at the first audio.

## [0.27.0.0] - 2026-11-13 ([#54](https://github.com/thehashrocket/skywave/pull/54))

### Added
- **A spectrum trace over both waterfalls.** A line along the top shows the spectrum right now on the waterfall's own levels, so a spike on the trace is the bright line under it.
- The passband shading is darker where it crosses the trace, and a small red pointer marks the tuned frequency. Station names on the wide view move below the trace.

## [0.26.1.0] - 2026-11-13 ([#53](https://github.com/thehashrocket/skywave/pull/53))

### Fixed
- The receiver drawer now starts shut, so a first visit shows the frequency readout instead of a map and receiver table. Listen on Auto already picks a receiver. A listener on r/shortwave couldn't find where to enter a frequency.

## [0.26.0.0] - 2026-11-13 ([#52](https://github.com/thehashrocket/skywave/pull/52))

### Added
- **A credit footer** on the listening page and `/owners`, with links to jasonshultz.com, the source on GitHub and the page for Kiwi owners. On the listening page each link opens a new tab, so the audio keeps playing.

## [0.25.0.0] - 2026-11-12 ([#51](https://github.com/thehashrocket/skywave/pull/51))

### Added
- **A page for KiwiSDR owners** at `/owners`. It explains what skywave does on their receiver, the limits it keeps, and two ways to opt out, one of them a GitHub issue form. The main page links to it in a new tab.

### Changed
- skywave's production radio service now names itself `skywavehf.com` in each Kiwi's user list. Self-hosted copies keep the default `skywave`.

## [0.24.0.0] - 2026-11-12 ([#50](https://github.com/thehashrocket/skywave/pull/50))

### Added
- **KiwiSDR owners can opt out.** Receivers named in `BLOCKED_RECEIVERS` (a host, or a host and port) are refused by the radio service, so Pick best moves on, and hidden from the web app's list and map.

## [0.23.1.0] - 2026-11-12 ([#49](https://github.com/thehashrocket/skywave/pull/49))

### Changed
- Merged Vercel's generated Web Analytics setup. The same analytics had already shipped in 0.23.0.0, so this merge changed no files.

## [0.23.0.0] - 2026-11-12 ([#48](https://github.com/thehashrocket/skywave/pull/48))

### Added
- **Share links.** A link like `/?f=9580&m=am&rx=host:port` opens skywave tuned there with that receiver pinned, ready for Listen. A Copy link button makes one.
- Link previews with a real title, description and a generated card image.
- Vercel Web Analytics.
- A public-site setting: on a public deployment the shared saved frequencies are read-only, and each browser keeps its own.

## [0.22.0.0] - 2026-11-12 ([#46](https://github.com/thehashrocket/skywave/pull/46))

### Added
- **Fairer use of volunteers' receivers.** By default only one skywave listener can use a given Kiwi at a time, and one address can hold at most two listeners. A full receiver is refused as busy, so Pick best moves on.

### Changed
- The listener-limit message now says why the limit exists.

### Fixed
- A late dial move after a session ended no longer opens a new channel on the receiver.

## [0.21.2.1] - 2026-11-11 ([#45](https://github.com/thehashrocket/skywave/pull/45))

### Changed
- The radio service now runs on a DigitalOcean Droplet behind Caddy with automatic TLS, and GitHub Actions redeploys it after CI passes on `main`.

## [0.21.2.0] - 2026-11-10 ([#43](https://github.com/thehashrocket/skywave/pull/43))

### Fixed
- Station names on the waterfall are no longer cut at about 12 characters. They show the station with a count of others on the frequency, like "Voice of Turkey +1".
- In Strong signals, the "+N more" count stays visible when a long station name is cut short.

## [0.21.1.1] - 2026-11-10 ([#42](https://github.com/thehashrocket/skywave/pull/42))

### Changed
- Updated fast-uri to 3.1.9 for its URI parsing security fixes.

## [0.21.1.0] - 2026-11-10 ([#44](https://github.com/thehashrocket/skywave/pull/44))

### Fixed
- Pick best now moves on when a receiver says it's full, refuses apps or wants a password within 15 seconds of starting to play, instead of leaving the page on "Problem".

## [0.21.0.1] - 2026-11-10 ([#41](https://github.com/thehashrocket/skywave/pull/41))

### Added
- A GitHub workflow refreshes the bundled EiBi schedule on 1 April and 1 November and opens a PR with the new copy.

## [0.21.0.0] - 2026-11-10 ([#40](https://github.com/thehashrocket/skywave/pull/40))

### Added
- **Station names from the EiBi schedule.** The station scheduled on your frequency shows under the readout ("KBS World Radio · English"), with "+N more" on a shared frequency.
- Strong signals rows name the station, and the wide waterfall marks each scheduled station in view.
- The schedule refreshes daily, with a bundled copy for when EiBi's site can't be reached.

## [0.20.0.0] - 2026-11-10 ([#39](https://github.com/thehashrocket/skywave/pull/39))

### Added
- **A wide waterfall from the receiver itself.** Choose Audio, 15 kHz, 60 kHz (the default), 230 kHz or the whole band. Click a signal to tune it, snapped to the channel step. The view follows the dial near its edges.
- It uses the waterfall stream the band scan already shares with the audio, so it takes no extra slot on the volunteer's Kiwi. It starts once the receiver has played for 10 seconds.

## [0.19.0.0] - 2026-11-10 ([#38](https://github.com/thehashrocket/skywave/pull/38))

### Added
- **Fine tuning on the readout.** With the pointer resting on the number, or the box focused, the mouse wheel and the Up and Down arrows step by the channel spacing: 9 or 10 kHz on medium wave depending on the receiver's region, 5 kHz for shortwave AM, 100 Hz for SSB and 10 Hz for CW. Shift steps ten at once.

### Changed
- A header strip shows "Listening via" and the receiver's place, with **change** and Listen/Stop. The receiver fields, list and map move into a drawer that closes once you choose a receiver.
- The dial switches to a shorter layout once audio plays, leaving room for the waterfall.

## [0.18.0.0] - 2026-11-10 ([#37](https://github.com/thehashrocket/skywave/pull/37))

### Added
- **Auto receiver by default.** Listen runs Pick best for the dial's frequency.
- **Pin a receiver** by choosing it from the table or map or typing an address. The ✕ goes back to Auto.
- **Switch receivers while listening,** without pressing Stop.
- **"Switch to a better receiver?"** When the playing receiver can't tune the frequency, or the dial has moved 1 MHz or more and another receiver is 12 dB stronger, skywave offers a switch. It never switches by itself.

## [0.17.0.0] - 2026-11-09 ([#36](https://github.com/thehashrocket/skywave/pull/36))

### Changed
- **Easier to read.** Ham band labels on the dial are darker, and the band row labels sit beside the dial where the needle can't run through them.
- On phones the readout fits its digits. Strong signals fills each column top to bottom, and the "Blank picks the best receiver" hint stays beside the Receiver label instead of vanishing with the placeholder.

## [0.16.1.1] - 2026-10-28 ([#34](https://github.com/thehashrocket/skywave/pull/34))

### Changed
- Documented why the ham-band scan was shelved, and two ideas for later, quick-tune buttons for the ham bands and live DX cluster spots.

## [0.16.1.0] - 2026-10-28 ([#35](https://github.com/thehashrocket/skywave/pull/35))

### Fixed
- Vercel builds no longer fail when a build cache is restored, because the build now generates the Prisma client itself.

## [0.16.0.0] - 2026-10-28 ([#32](https://github.com/thehashrocket/skywave/pull/32))

### Added
- **The web app runs on Vercel** with Neon Postgres. Each deploy applies database migrations first, so a failed migration leaves the previous deploy serving.
- A Vercel build refuses to put the radio token in public JavaScript when no site password is set. The README covers the setup.

## [0.15.2.0] - 2026-10-26 ([#31](https://github.com/thehashrocket/skywave/pull/31))

### Fixed
- When the radio service refuses or fails a retune, the dial and mode move back to what's actually playing.

## [0.15.1.2] - 2026-10-26 ([#30](https://github.com/thehashrocket/skywave/pull/30))

### Fixed
- A refused request now leaves the station playing, and the radio service checks tune input more strictly (ports, hosts, modes, deeply nested JSON) instead of dropping the socket and its audio.

## [0.15.1.1] - 2026-10-26 ([#29](https://github.com/thehashrocket/skywave/pull/29))

### Changed
- CI now runs the radio tests on Python 3.12 as well as 3.13, and radio service shutdown waits on every cleanup still closing a Kiwi within one deadline.

## [0.15.1.0] - 2026-10-25 ([#28](https://github.com/thehashrocket/skywave/pull/28))

### Fixed
- Stop, a receiver switch or the time limit no longer shows "Something broke" when cleanup hits an error, and a volunteer's Kiwi channel is never left open after its slot frees.
- On shutdown the radio service waits up to 5 seconds for sockets still closing their Kiwis.

## [0.15.0.0] - 2026-10-25 ([#27](https://github.com/thehashrocket/skywave/pull/27))

### Added
- **Idle browser sockets close.** A socket with nothing playing and no message for 10 minutes (`IDLE_SOCKET_MINUTES`) is closed quietly, and a Listen that crosses the hang-up is sent again on a new socket.
- **One address can hold at most 8 sockets** (`MAX_SOCKETS_PER_IP`), and the page explains when that limit is hit, mentioning that the network may be shared.

## [0.14.3.0] - 2026-10-25 ([#26](https://github.com/thehashrocket/skywave/pull/26))

### Fixed
- The "Stopped" or error status now goes out only after the Kiwi channel has closed and the slot is free, so reconnecting on it can't be refused or go over a volunteer's limit.
- The session time limit now fires even when a receiver goes quiet. A `MAX_SESSION_MINUTES` below 1 now stops the service at startup.

## [0.14.2.0] - 2026-10-23 ([#25](https://github.com/thehashrocket/skywave/pull/25))

### Fixed
- A listener slot now frees only after every socket on that Kiwi channel has closed, including after a cancelled switch and a band scan's waterfall, so another listener can't take it while the old channel is still open.

## [0.14.1.0] - 2026-10-23 ([#24](https://github.com/thehashrocket/skywave/pull/24))

### Fixed
- Fixed a flaky radio service test that tuned a second listener before the first one's slot was free. A new test checks the slot stays held until the Kiwi connection closes.

## [0.14.0.0] - 2026-10-23 ([#23](https://github.com/thehashrocket/skywave/pull/23))

### Added
- **A blank Listen runs Pick best,** and skywave remembers your last frequency and mode.
- Pick best leaves out receivers that refused (full, no apps, needs a password) for 15 minutes.

### Changed
- A design pass over the whole page brings a new order (dial, controls, waterfall, strong signals, presets, receivers), a status row that says where you're listening, and 44 px tap targets in the receiver list.
- The readout accepts kHz and MHz units and flags bad input with "Enter 10 to 30,000 kHz".

## [0.13.1.0] - 2026-10-22 ([#22](https://github.com/thehashrocket/skywave/pull/22))

### Fixed
- Coming back to a receiver within 30 seconds no longer shows the old scan answer. The scan waits out the 30-second limit and runs fresh, and the limit now counts per address and receiver across all connections.

## [0.13.0.0] - 2026-10-22 ([#21](https://github.com/thehashrocket/skywave/pull/21))

### Added
- **Strong signals now.** About 10 seconds after a receiver starts playing, skywave scans its medium wave and 14 shortwave broadcast bands and lists the strongest carriers. Click one to tune it in AM.
- The scan shares the audio's channel on the Kiwi, so it takes no extra slot and never ends the audio. Results are shared for 10 minutes, and each listener gets at most one scan every 30 seconds.

## [0.12.1.3] - 2026-10-22 ([#20](https://github.com/thehashrocket/skywave/pull/20))

### Changed
- Documented how to run the web app when port 3000 is already taken.

## [0.12.1.2] - 2026-10-22 ([#19](https://github.com/thehashrocket/skywave/pull/19))

### Changed
- Documented the phone controls that still have tap targets under 44 px.

## [0.12.1.1] - 2026-10-22 ([#18](https://github.com/thehashrocket/skywave/pull/18))

### Added
- Added DESIGN.md, which records the web app's existing colors, type, layout and components.

## [0.12.1.0] - 2026-10-22 ([#17](https://github.com/thehashrocket/skywave/pull/17))

### Fixed
- A dial move made while switching receivers is no longer lost when the connection drops, so the dial and the audio stay on the same frequency.

## [0.12.0.0] - 2026-10-22 ([#16](https://github.com/thehashrocket/skywave/pull/16))

### Changed
- **Bigger tap targets on phones.** Inline buttons such as Retry map, Browse receivers, Reload page and Try again now have 44 px tap targets.
- The map credits start folded on narrow screens instead of covering the map.

## [0.11.0.1] - 2026-10-22 ([#15](https://github.com/thehashrocket/skywave/pull/15))

### Changed
- Documented two phone problems to fix, small inline tap targets and map credits that cover the map.

## [0.11.0.0] - 2026-10-22 ([#14](https://github.com/thehashrocket/skywave/pull/14))

### Added
- **Pick best moves on after a late refusal.** If a receiver plays and then refuses apps within 15 seconds, Pick best tries the next one.
- After a deploy, the map offers "Reload page" when its code can't load.

### Fixed
- Receiver list ages now come from the server, so a wrong computer clock doesn't skew them, and Try again shows "Trying again…" while it works.

## [0.10.0.0] - 2026-10-21 ([#13](https://github.com/thehashrocket/skywave/pull/13))

### Added
- **A greyline receiver map.** Every listed receiver with a position appears on a map shaded for night and twilight and redrawn each minute. Dots show night, full, out-of-range, connecting and listening receivers. Click one to see a card, then Listen to switch.
- If the map can't load or draw, it says why and offers Retry map and Browse receivers.

## [0.9.0.0] - 2026-10-21 ([#12](https://github.com/thehashrocket/skywave/pull/12))

### Changed
- **The receiver table holds still.** When the list refreshes, rows stay put and a "List updated. Show it" line offers the new copy.

### Fixed
- Back offers the last receiver that played unless it's already on screen, and Pick best's way back keeps the old receiver's https and list settings.
- An unknown error no longer leaves the page on "Connecting…", and a radio service that never opens is reported as unreachable after 10 seconds.
- With no list loaded yet, the picker tries again every 15 seconds instead of every 15 minutes.

## [0.8.0.0] - 2026-10-21 ([#11](https://github.com/thehashrocket/skywave/pull/11))

### Added
- **A Night column** in the receiver table says whether the sun has set at each receiver right now, and sorts night first.
- **Back to the previous receiver:** a link beside the status line returns to the last receiver that played.

### Changed
- A tune from idle reads "Connecting…" with a Stop button, and the table rings the receiver being tuned until it plays.
- The page now reads radio first, then a Receivers section with Pick best and the folded table.

## [0.7.2.0] - 2026-10-21 ([#10](https://github.com/thehashrocket/skywave/pull/10))

### Fixed
- Receivers whose owners allow only the Kiwi's own web page (about 1 in 6) are dropped from the list, so Pick best stops offering them. When one refuses anyway, the message says so and Pick best names the reason.
- A saved receiver that refuses apps is forgotten, and a "full" message now gives the receiver's listener limit.

## [0.7.1.0] - 2026-10-21 ([#9](https://github.com/thehashrocket/skywave/pull/9))

### Fixed
- Receivers sending just enough audio are no longer dropped for a frame they sent in time.

## [0.7.0.0] - 2026-10-21 ([#8](https://github.com/thehashrocket/skywave/pull/8))

### Fixed
- **A broken receiver can't hold a listener slot.** A receiver that sends only status messages, empty blocks or a trickle of audio now times out, and a Kiwi that stops reading is let go.
- A slow browser tab is no longer blamed on a healthy receiver.
- A corrupt frame can no longer stall audio or blank the waterfall, because oversized audio frames and spectrum rows with impossible values are skipped.

## [0.6.0.0] - 2026-10-21 ([#7](https://github.com/thehashrocket/skywave/pull/7))

### Changed
- **The stream uses less than half the data.** Audio and waterfall frames are now sent in a compact format, cutting each listener's stream from 556 to 237 kbit/s.

### Fixed
- A receiver block with no samples no longer crashes the session.

## [0.5.1.0] - 2026-10-20 ([#6](https://github.com/thehashrocket/skywave/pull/6))

### Added
- Dependabot checks the pnpm dependencies weekly.

### Fixed
- About a third of public receivers connected and then sent nothing. They now play, because skywave dials the path current KiwiSDR firmware answers on.

## [0.5.0.0] - 2026-10-20 ([#5](https://github.com/thehashrocket/skywave/pull/5))

### Changed
- **The receiver list keeps only entries on KiwiSDR ports** (80 and 8070 to 8079, plus 443 for https), and the parser refuses odd entries, more private address ranges and overlong fields.
- Receivers of equal rank are shuffled per visitor instead of following the mirror's order, and IPv6 addresses show in brackets, so a copied address pastes back.
- A pasted URL without a port gets the right default port.

## [0.4.0.0] - 2026-10-20 ([#4](https://github.com/thehashrocket/skywave/pull/4))

### Changed
- **Pick best says plainly where it's going back to:** "Going back to X…", then "Back on X" or "Couldn't get back to X". A receiver that was still connecting counts as one to go back to.
- Only a receiver that actually plays is saved, and bad saved data starts fresh instead of crashing the page.

### Fixed
- When the public list stops answering, the last copy is still shown with its age, and a failed refresh over a usable list no longer shows an error.

## [0.3.0.0] - 2026-10-20 ([#3](https://github.com/thehashrocket/skywave/pull/3))

### Added
- **Receivers that use https now work,** from the list or a pasted `https://` address.

### Changed
- Each listener gets their own address-lookup limit, and a busy lookup asks Pick best to retry the same receiver once.

### Fixed
- A browser tab that stops reading no longer leaves the stream on a silent "Listening": the session ends after 15 seconds.

## [0.2.0.1] - 2026-10-20 ([#2](https://github.com/thehashrocket/skywave/pull/2))

### Added
- CI runs the typecheck and both test suites on every push.

## [0.2.0.0] - 2026-10-20 ([#1](https://github.com/thehashrocket/skywave/pull/1))

### Added
- **Pick best receiver.** One click tunes the strongest public receiver that covers your frequency, moves on if one fails, and goes back to what was playing if nothing works.
- **Browse the public receiver list.** Search, filter (covers this frequency, has a free slot) and sort it, and switch receivers mid-listen. Pasted receiver URLs work too.
- The list comes from a public KiwiSDR mirror, is cached for 15 minutes, and leaves out entries skywave can't dial.

## [0.1.0.0] - 2026-10-19

### Added
- **Listen to public KiwiSDR receivers in the browser.** Paste a receiver's address, press Listen and hear AM, USB, LSB or CW, demodulated by skywave's own radio service.
- A dial that switches to the usual sideband in ham bands, a frequency readout you can type into, an S-meter, a waterfall you can click to tune, and saved frequencies.
- An optional site password (`APP_PASSWORD`).
- The radio service dials only public addresses, needs a token when served beyond localhost, and caps how many listeners it serves and for how long.
