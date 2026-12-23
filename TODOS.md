# TODOS

## Radio service

### Lift the opentelemetry-api pin

**What:** Remove `"opentelemetry-api<1.46"` from `apps/radio/pyproject.toml` once a FastAPI release calls opentelemetry-api 1.46's `get_logger()` correctly, then run `pnpm test:radio` against the newest of both.

**Why:** opentelemetry-api 1.46.0 (2026-12-04) changed `get_logger()` to one argument, and FastAPI 0.165.1's telemetry (`fastapi/telemetry/_asgi.py`) still passes four, so every request raised a TypeError (#253). The pin holds the service back from later opentelemetry fixes, and nothing else will flag when it can go.

**Context:** `apps/radio/pyproject.toml` (the pin and its comment), `apps/radio/Dockerfile` (unpinned `pip install .`, so production follows the pin). Check FastAPI's release notes for the telemetry change.

**Effort:** XS
**Priority:** P3
**Depends on:** A FastAPI release that supports opentelemetry-api 1.46

### Echo a tune id so the dial settles on the newest answer

**What:** Have the service echo an id the page puts on each tune, so the page can settle the dial on the answer to its newest tune exactly: today it counts answers, and a dial move sent while the receiver was still connecting (not counted, since the service may or may not answer it) can be answered late and settle the dial on that older tuning until the next move (fix/web-dial-revert review; owner D4). The other half of this item, dial retunes carrying `"retune": true` so they never open a Kiwi channel, shipped in feat/listener-caps.

**Why:** A late answer leaves the dial showing an older tuning than what plays, until the next move.

**Context:** `apps/radio/skywave_radio/session.py` (`_tune`, `_status_payload`), `apps/web/src/lib/use-radio.ts` (`owedRef`, `settled`), README protocol. Deploy the radio service first.

**Effort:** S
**Priority:** P3
**Depends on:** None

### Dial revert: small known gaps

**What:** (1) A refused retune's uncoded error status clears the band-scan list while the station keeps playing (the service's sweep goes on and its replies are then ignored). (2) If the service settles while a dial move is queued and that move is then dropped (playback ended or a switch started), the dial keeps the unsent value. (3) In the one render between a refusal's error and its follow-up status, a dial move updates the dial but isn't sent. (4) `use-radio` accepts 10–30,000 kHz from a status, the service up to 32,000: a settle outside the page's range moves the mode back but not the dial (the page never sends such values).

**Why:** Each leaves the dial or scan list out of step with what plays, briefly or until the next move; none cuts audio or holds a receiver. Owner D5 (fix/web-dial-revert review, 2026-10-26): record, fix later.

**Context:** `apps/web/src/lib/use-radio.ts` (status handler, `settled`), `apps/web/src/app/page.tsx` (`sendRetune`, the settled effect).

**Effort:** S
**Priority:** P4
**Depends on:** None

### Restore the receiver after a refused switch

**What:** When the service refuses a switch to another receiver (for example a bad list entry) and the old station keeps playing, put the page's tuned receiver (`host`/`port`/`fromList`/`secure`, where dial retunes go) back to the receiver still playing, and decide whether the pin and the Receiver field (`pin`, `draft`) follow it or keep naming the receiver the listener chose.

**Why:** Today the tuned receiver stays on the refused one, so every dial move goes there and is refused while the old station plays on. Already true before the dial revert. Since Auto/pins (feat/auto-receiver), a refused table, map or typed choice also leaves the chip naming a receiver that never played (it isn't saved: pins are saved only once they play). The better-receiver offer isn't affected: it switches through Pick best, which goes back on failure. Owner D6 (fix/web-dial-revert review, 2026-10-26): its own fix.

**Context:** `apps/web/src/app/page.tsx` (`tuneReceiver`, `pinTo`, `tuning`, `pin`, `draft`), `apps/web/src/lib/use-radio.ts` (uncoded error handling).

**Owner decisions (feat/144-receiver-log, 2026-11-26):** done for a switch onto a receiver at Skywave's own cap, from a page that knows `skywave_cap`: the service refuses it before anything stops with one `{"type":"refused", host, port, code, message, stillOn}` message (an error status followed by a listening one was merged into one render and hung Pick best, owner D8). The page points its dial back at `stillOn` from the tuning the switch replaced (keeping its scheme and list tag), puts the pin and Receiver field back to how the page last set them, with the reason (owner D7, D1, D2), matches hosts whatever their case, and forgets the saved click once the switch is answered. Still open: the same for other refused switches (an uncoded refusal such as a bad list entry, an owner opt-out).

**Effort:** S
**Priority:** P3
**Depends on:** None

### Pick best: spread listeners on one frequency across the top receivers (#144 cause 2)

**What:** If the receiver log still shows `busy` (`too_busy=N`) and `same_source` as a large share after the badp remap, spread runs on the same frequency over the best few receivers (near-ties first) instead of always walking the ranked list from the top.

**Why:** #144's "herding" cause: everyone on a popular frequency gets the same ranked list. Deferred by the owner (2026-11-27) until the data shows it still matters. `skywave_cap` (one Skywave listener per receiver) and trying held receivers last (v0.63) already cover most of it; what's left is the up-to-a-minute-old `/held` answer.

**Context:** `apps/web/src/lib/use-pick-best.ts` (`start`, candidate order). Changing the order a run walks needs `PICK_CONTEXT_VERSION` 16 in `apps/web/src/lib/pick-context.ts` (14 is the better-receiver offer's transmitter-path runs, 15 the Find a station pick and utility reach) and a note for #61's queries, which group versions 6 to 15 as one rule set.

**Effort:** S
**Priority:** P3
**Depends on:** A few daily load reports after the badp remap ships. Compare only reports from after that deploy: `badp=1` (about 205 a day) moves from `password` into `busy` then, and `badp=5` moves out of `busy` into `same_source`, so `busy` changes from the labels alone (`deploy/README.md`, Receiver log).

### record_window.py: follow-ups from the #200 reviews

**What:** In `apps/radio/scripts/record_window.py`:
- Give up on the other answers that never clear within a window instead of retrying them every `RETRY_S`: `redirect` (`kiwi.py`, "redirected to … use that address instead"), `invalid` (an address we can't dial) and `bad_rate` (an unsupported sample rate).
- Bound `same_source` (`badp=5`) retries instead of the window-wide `connected` latch. Today a receiver that dropped us after the handshake but before any audio gives up on its first `badp=5`, which may be our own dead connection. One that has sent audio retries every 20 s until the window ends, even against a real second listener on our address. For example, give up after 3 in a row.
- Stop the run on a local write failure (full disk, missing `--out-dir`) instead of treating the `OSError` as a network drop and redialing every receiver every 20 s. Also keep a cleanup `OSError` in `record_segment`'s `finally` from hiding the `KiwiError` that was already being raised.

**Why:** The #200 reviews (Red Team, Claude adversarial and Codex) found these edge cases. None leaves a channel open, and all end with the window. The owner chose to ship #200 with them noted and follow up here (2026-11-29).

**Context:** `refused(e, connected)` and `record_segment(..., on_connect)` in the script; `tests/test_record_window.py` has the `dial` and `segment` fixtures to extend.

**Effort:** S
**Priority:** P3
**Depends on:** None

### Receiver log: review notes from #144

**What:** Notes the #144 reviews left open, all about the log or analytics, none about audio:
- Kiwi errors (a fast `unreachable`) and `listening` lines aren't throttled, and the refusal throttle is per connection, so a page looping tunes or reconnecting can rotate the 25 MB history out. Since #146 that includes `skywave_full`: while Skywave is full, every open connection can write one line per 10 s. A service-wide limit per (host, port, code) would close it.
- `close()` skips `flush_refused_counts()` if `stop()` raises: wrap it in `try`/`finally`.
- Once the file is attached, a failing disk prints a traceback per line from the writer thread and the lines go nowhere; shutdown can wait on a stalled disk while the queue drains.
- A `skywave_cap` met on Pick best's way back isn't counted in `radio_refused` (a `skywave_full` there is, since #146); a run restored from the back-forward cache never reports its real end (pagehide already reported it).
- `page.tsx`: `draftRef` is now unused, and `otherThan`'s doc comment sits on `sameReceiver`.
- `hostguard.py:195`: the resolver's `HOSTNAME_RE.match` should be `fullmatch` like the log's (a trailing newline only fails the lookup today).
- A tab opened before a release gets `busy` for Skywave's own cap (`for_page` in `session.py`), and the receiver log writes that same `code=busy` (with `detail=skywave_cap=N`), so `stats.sh`, which counts by code, puts those refusals under `busy` until old tabs close. Pre-existing since #157; logging the real code while the old tab still gets `busy` would keep the counts honest (owner, 2026-11-27: note it here).
- `config.py`'s `receiver_log` comment and `server.py`'s `attach_receiver_log` docstring still say the file is written "also" and stdout is used "only" when unset; the file replaces stdout once attached.

**Why:** The log exists to tell the causes of `busy`/`unreachable` apart (#144); history a client can wash out, or counts that miss a path, weaken that.

**Context:** `apps/radio/skywave_radio/session.py` (`_log_refused`, `close`), `apps/radio/skywave_radio/server.py` (`attach_receiver_log`, `close_receiver_logs`), `apps/web/src/lib/use-pick-best.ts`, `apps/web/src/app/page.tsx`, `apps/radio/skywave_radio/hostguard.py`.

**Effort:** S
**Priority:** P3
**Depends on:** None

### Tighten the socket cap's IPv6 grouping and the lookup limit

**What:** Decide how coarsely to group IPv6 for `MAX_SOCKETS_PER_IP` (/64 today; /56 or /48 would stop rotation inside one home or hosting allocation), whether to add an overall socket ceiling, and key hostguard's one-lookup-at-a-time limit (`ListenSession.lookup_owner`) by the same owner as the socket cap.

**Why:** A client with a /56 or /48 can open 8 sockets in each of its /64s, and nothing caps the total. The lookup limit still keys on the exact address, so several addresses in one /64 can run parallel slow lookups and delay receiver resolution for everyone (`MAX_PENDING_LOOKUPS`).

**Context:** Raised by the Claude and Codex adversarial reviews of feat/idle-socket-timeout (2026-10-25); owner chose a TODO (D7). Both predate that PR. Coarser grouping can lump separate customers some ISPs place in one /56. `apps/radio/skywave_radio/server.py` (`socket_owner`), `session.py` (`lookup_owner`), `hostguard.py`.

**Effort:** S
**Priority:** P3
**Depends on:** Owner's choice of grouping and ceiling

### Retry the old Kiwi path only for a Kiwi that needs it

**What:** Add a single retry on `/<ts>/SND` when `/kiwi/<ts>/SND` gets no reply, but only after a receiver proves it needs one.

**Why:** PR #6 moved to `/kiwi/<ts>/SND` because current firmware ignores the bare path. Every receiver tested on 2026-10-20 answered `/kiwi/`, so there is no fallback. A blind retry would make every dead receiver take 20 s to fail instead of 10 s.

**Context:** Trigger: a live Kiwi fails with "connected but never answered" **and** a probe shows it answers `/<ts>/SND` but not `/kiwi/<ts>/SND`. Without that proof, don't add the retry. The path is built in `KiwiClient.url`, and `connect` raises the timeout (`apps/radio/skywave_radio/kiwi.py`). Note: a leftover host `uvicorn` on `127.0.0.1:8765` once made fixed receivers look broken; check `lsof -nP -iTCP:8765 -sTCP:LISTEN` before blaming the Kiwi.

**Effort:** S
**Priority:** P4
**Depends on:** A receiver that reproduces the failure

### Count listener slots across processes if the service ever scales out

**What:** Move the listener count out of process memory (or document a single-worker requirement) before running more than one radio service process.

**Why:** `Slots` lives in `app.state` and `/healthz` reports that process's count, so with several workers or replicas `MAX_SESSIONS` stops being a global cap and volunteers' receivers can be overbooked.

**Context:** Raised by Codex in the fix/slot-freed-flake /ship adversarial review (2026-10-23). Today the Dockerfile runs one uvicorn worker (`apps/radio/Dockerfile`), so nothing is wrong yet.

**Effort:** M
**Priority:** P4
**Depends on:** Running more than one radio service process

### Tell a listener with two radios playing to stop one, even while Skywave is full

**What:** In `Slots.refusal` (`apps/radio/skywave_radio/session.py`), check the per-address limit (`MAX_SESSIONS_PER_IP`) before the overall limit: owner, then full, then receiver.

**Why:** Since #146, "full" is checked first. A listener who already has two radios playing and opens a third while Skywave is full is told "Skywave is full… try again in a few minutes", when stopping one of their own tabs would let them listen. That refusal is also counted as `skywave_full`, though the listener is already being served.

**Context:** Raised by the native adversarial reviewer in the #146 /gstack-ship run (2026-11-28); the owner chose to ship and defer it. Rare: it needs both limits at once, and it changes only the message and one count, never audio. Add a `test_listener_caps.py` case next to `test_slots_full_beats_the_receiver_and_owner_caps`.

**Effort:** S
**Priority:** P3
**Depends on:** Nothing

### Decide what happens to a crashed decoder's last text (#215 follow-up)

**What:** Decide whether text a decoder found just before it crashed goes out only at the next Stop or flush, or is dropped when the listener turns decoding back on, and make `ListenSession` (`apps/radio/skywave_radio/session.py`) do that one thing.

**Why:** After a crash (`_feed_decoder`'s except branch, and the `kind == "decode"` branch of the generic handler), `_decode` becomes None but the pending text stays. If the listener's next action is turning decoding on again, `_set_decode` flushes it into the new session, the case `_decode_off` was added to prevent. The text keeps its own mode tag, and audio is never affected.

**Context:** Raised by the native adversarial reviewer in the #215 /gstack-ship final round (2026-12-02); the owner chose to note it and add this TODO. `test_text_flushed_after_a_decoder_breaks_keeps_its_mode` currently expects the crashed decoder's text to be sent at the next Stop, so whichever way is chosen, update that test with it.

**Effort:** S
**Priority:** P3
**Depends on:** Nothing

## Web app

### Open a first visit's receiver list for an off-air signal station link

**What:** On a first visit, count a `&sig=` link as tuning (and so keep the receiver list closed) only when it actually tunes: the station is on the air now. An off-air or defunct station's link tunes nothing, so it should leave the first visit's list open, as a `&tab=`-only link now does (#242).

**Why:** Today such a link lands a new listener with no receivers showing and nothing playing. It predates #242 (main's first-visit check was `!shared`); #242's review raised it and the owner chose a TODO (Codex, owner: Note + TODO).

**Context:** `apps/web/src/app/page.tsx` (the mount effect's `tunes` and `firstVisit`; the `onStation` / defunct check just below decides whether the link tunes), `page.test.tsx` ("keeps a first visit's list open for a link that only names a tab").

**Effort:** XS
**Priority:** P3
**Depends on:** None

### Pick context version 17: the gaps the station-follow release left open (#61)

**What:** Decide, case by case, whether each known v17 gap needs a fix or only a line in the #61 query notes. Context dropped (the answer is saved without it): a slot flip or the schedule loading under a prompt already on screen; a "Switch to …" before the clock is measured, including one whose run never starts; a station page holding two picks when one clears; a stale station-change effect resetting the own-clear flag; a schedule (or the Priyom copy) arriving just after an early click; a null-to-null station change on the dial. These are kept but read loosely. A run that clears its own signal pick keeps context ranked for that pick while the dial names another station or the WWV/WWVH group question (the v17 docblock names this exception); a World map Tune on a row with no transmitter goes through the same exception; a same-receiver rerun under an open prompt keeps the older ranking for the same station; AM/USB mode isn't part of a run's identity. (Station-page "Pick best for N kHz" links carrying no station was fixed in pick version 18, owner 2026-12-05.)

**Why:** The 0.77.3.0 ship (2026-12-04 and 12-05) left them open. The owner ruled the ones reviewers marked blocking (prompt on screen, pre-clock switch, null-to-null change, mode, station-page links, same-receiver rerun) as notes under the owner's rule that only a reachable wrong-station case gets a fix; the rest were non-blocking review notes. The #61 replay needs to know which v17 rows can lack context, and which carry context for one station of a shared frequency.

**Context:** `apps/web/src/lib/use-pick-best.ts` (`stationChangeCounts`, `followStation`, `tuneCandidate`), `apps/web/src/app/page.tsx` (`switchToBetter`, `keptPick`, map Tune, station-change effect), `apps/web/src/lib/station-pages.ts` (`pick=1` links), `apps/web/src/lib/pick-context.ts` (v17 docblock).

**Effort:** S
**Priority:** P2

### Keep a map Tune's context across a held station's spelling handover (#61)

**What:** In `apps/web/src/app/page.tsx` (the World map Tune's `own`/`onDial` check, near the `detachPick()` call), compare the row's station with the dial's by `heldStationRow` (or `stationSlug` plus site) rather than the exact `eibi:<name>@<site>` string, so a Find a station hold of one EiBi spelling, with only another spelling of that station on the air there, keeps the run's context.

**Why:** #61 v18 review (run 13, adversarial; #61 stop rule: data loss is a note + TODO): v18's spelling fold makes `stationOnDial` key the run by the held spelling while the map Tune keys its row by the listed one, so the two differ, the run detaches, and its context is lost. The answer itself is kept. Needs a held spelling and a slot handover to another spelling on the same frequency.

**Context:** `stationOnDial` in `apps/web/src/lib/better-receiver.ts`; `heldStationRow` in `apps/web/src/lib/station-pages.ts`.

**Effort:** XS
**Priority:** P3

### Pick context version 18: the notes the station-link release left open (#61)

**What:** Decide, case by case, whether each note the 0.78.0.0 reviews left needs a fix or only a line in the #61 query notes. A hand-made EiBi key with a NUL at either end of the name passes EIBI_KEY and fails that forged report's insert (fix: tighten the name's two end characters). A server idle for a whole season can overwrite last season's copy with an older one when both loads land, refusing a pre-turn pick. A hand-made station link without `m` ranks in the mode the page restored. A server keeps last season's copy in memory after the pick window. The pick-station lookups run before `pickChecks`, so a context that will be dropped can still start them. How the replay reads `pickStation`, the refused key and `pickStationAnswered` is in the completed v18 item below and on #61.

**Why:** The 0.78.0.0 ship (2026-12-06) left them open. The owner ruled the NUL key a note in run 21; the rest are notes under the owner's stop rule that new stored-station-data findings are notes unless they lose answers, break a test or production, or touch audio or Kiwi.

**Context:** `apps/web/src/server/routers/reports.ts` (`EIBI_KEY`, `pickListed`, `pickColumns`), `apps/web/src/server/routers/stations.ts` (`loadPrevious`, `startRefresh`, `previous`), `apps/web/src/lib/share-link.ts` (`st`).

**Effort:** S
**Priority:** P3

### Strong signals now: size the finished note for a 3-digit hidden count (#237 follow-up)

**What:** In `apps/web/src/components/SignalList.tsx`, the second `.signals-sizer` copy reads "20 digital or noise signals aren't listed." The radio service doesn't cap `hidden` (`apps/radio/skywave_radio/scan.py` `summarize`), so a noisy or jammed receiver can report 100 or more. That finished note is then a character longer than its size copy, and at some widths its last line is cut by `contain: size; overflow: hidden` with no tooltip. Use a 3-digit count in the sizer (for example "999 …"), and correct the comment over `.signals-note > [role="status"]` in `globals.css`, which says long counts get a title (only the error note has one).

**Why:** Found by three readers in #237's final review (red-team, adversarial, Codex); the owner shipped it as a PR note with this follow-up (2026-12-04). A cut note hides that the list leaves signals out, and the section keeps its height, so the fix can't move the page.

**Context:** Check that the sizer still matches the longest real note at 320px and with large text. Screen readers already hear the whole note.

**Effort:** S
**Priority:** P3
**Depends on:** None

### Next-season preview: confirm HFCC's A27 zip address (#130 follow-up)

**What:** When HFCC opens its A27 data page (`https://new.hfcc.org/data/a27/index.phtml`, likely early December 2026, as A26's opened on 8 Dec 2025), check the zip's real name against `hfccZipUrl` in `apps/web/src/lib/hfcc.ts` (`https://new.hfcc.org/data/a27/a27allx2.zip`) and that it holds `A27all00.TXT`, `site.txt`, `broadcas.txt` and `language.txt`. After the window opens on 28 February 2027, look for `stations.nextSeason: no a27 zip at` warnings in the Vercel logs, and open a few station pages (BBC's, VOA's) several times to see how often the section shows. Each server keeps its own copy and waits at most 3 s for HFCC when it has none (owner, #130), so a cold server behind a slow HFCC renders without it; the readout's "Next season" link, served by a warm server, can then land on a page with no section (#130 review, accepted). If either happens often, move the plans to a store all servers share (runtime cache or database).

**Why:** The address is inferred from the A26 and B26 zips; A27's wasn't published when #130 was built. A wrong address shows no preview for the four weeks it exists. A 404 in the window logs a warning naming the address, not an info line, but nobody reads logs unprompted.

**Context:** The preview only runs in the 28 days before a season change (`previewWindow` in `apps/web/src/lib/eibi.ts`), so a broken address can't show before then.

**Effort:** S
**Priority:** P2
**Depends on:** HFCC opening A27 data

### Next-season preview: part-season filings can be credited to the wrong station (#130 follow-up)

**What:** In the A27 window (from 28 February 2027), look on a few relay sites' station pages (WRMI, Nauen, Issoudun, Tashkent) for filings tagged "Filed days or dates differ" that run only part of the season. Where one turns out to be another broadcaster's, decide how to tell them apart: for example, a part-season filing teaches a station its code only when the station's own slot is dated too.

**Why:** A station learns its HFCC code from filings on its frequency, site, hours and a shared weekday (`matchNextSeason` in `apps/web/src/server/next-season-match.ts`). Dates aren't checked, because HFCC's are next season's and EiBi's are this season's. So another broadcaster's filing for the same airtime in part of next season (a summer lease) can still teach a station a code that isn't its own and show that broadcaster's filings on the station's page (#130 final review, Codex; owner: PR note plus this TODO).

**Context:** Days were fixed in #130: the same hours on other days no longer count.

A second check belongs to the same visit. A small station can hide a big broadcaster's new filings. A station with one to four slots learns a code from a single matching filing. If it matches a big broadcaster's code (a relay lease filed under the BBC's, say), the code becomes shared and the big station keeps only the filings matching its slots now. Its new frequencies and times drop to `/stations/next-season`, and its page can read "filed as this season" when its plans change (#130 final review, native adversarial; owner: PR note plus this TODO). Look for big stations (BBC, NHK, RFI) whose pages show few changes while `/stations/next-season` lists their code's filings. If any do, let a learner with much weaker evidence keep only its own rows without making the code shared, keeping USAGM's split between VOA, Radio Martí and Radio Farda, and recalibrate on A27 data.

A third check, the reverse. A station that alone learned a code takes all of it once half the code's filings are on its frequencies now (`OWN_CODE_SHARE`). With a code of two filings where the station matches one, the other, perhaps another broadcaster's frequency, shows on its page as a "new frequency" (#130 final review, Codex; owner: PR note plus this TODO). Look for stations whose page shows a new frequency under a code with only a few filings. If any are wrong, require a code to have several filings (three, say) before a station takes it whole.

A fourth check, on sites. Matching ties HFCC's sites to EiBi's by coordinates from the site table (`getSites` in `apps/web/src/server/routers/stations.ts`), which serves the copy bundled with the app until its background refresh lands, and through an EiBi outage. A site EiBi added or moved since that copy can leave a station without its plan until then (#130 final review, Codex; owner: PR note plus this TODO). If a station's plan is missing on a fresh server and appears later, give the site source a bundled flag and show no preview until the live table is in, as the schedule already does.

Three more heuristic edges from the final review (Codex; owner: PR note plus this TODO), to retune with the rest on A27 data:
- Evidence slots are keyed on frequency, times and site, not days or dates (`next-season-match.ts`, the `slot` key), so two EiBi slots that differ only in days count as one, which lowers the evidence a station needs.
- A station that alone learned a code takes every row of that code on its frequencies at any time or site (`onFreqNow`), so a relay's other customers' hours on that frequency show as its own. Restrict those rows to the station's times and sites.
- A dated EiBi slot isn't compared on dates (`seasonLong` gates the weekday and dates checks), so a December-only slot against a filing for January only reads "same".

**Effort:** S
**Priority:** P3
**Depends on:** HFCC's A27 data

### Signal stations: verify the seed catalog before the panel ships (#98 follow-up)

**What:** Check these entries in `apps/web/src/lib/signal-stations.ts` against Priyom (priyom.org) or the operators, and fix any that are wrong. Done in v0.58.2.1: CHU's end date (2026-06-22, not 2023-10-09, which was CBC's time signal), The Pip's and Squeaky Wheel's mode (USB on Priyom) and Squeaky Wheel's channels (Priyom confirms 5367/3363.5; VE3SUN's 3829.18/3830.45 is stale). Still open: (3) their day/night switch times: since v0.64.2.0 `dayNight` follows EiBi's month-window hours (#168), and the sun at the transmitter only when EiBi has none, so check a dawn and a dusk on a live Kiwi against EiBi's times; (5) the credit line the panel shows for Priyom (CC BY-NC-SA 4.0), which the numbers-station entries come from; (6) how long numbers-station transmissions last: `PRIYOM_ON_AIR_MS` in `apps/web/src/lib/priyom-schedule.ts` counts a transmission as on air for 10 minutes after its listed start, an estimate, since Priyom gives no end time (its pages bound it only from above: E07, V07 and M12 repeat every 20 minutes). Listen by ear to a few E11, E07, S06 and M12 slots on a Kiwi, note when each ends, and set the window to the shortest typical length so Listen never lands after a message has ended.

**Why:** #104's rule is that Listen must never land in dead air. A wrong frequency or mode is silence, and a live station marked defunct loses its Listen.

**Context:** Built in PR #123 from operator pages (NIST) and Wikipedia; the numbers stations (E07, E11, S06, S11a, V07, M12) come from Priyom's station pages and list no frequencies, because Priyom's change monthly or by season. The VE3SUN and Priyom asks are drafted in the Notion Bot Inbox; their answers may also add UVB-76's night channel, Swedish Rhapsody, and a feed of Priyom's schedule calendar (listed in the file's header). VE3SUN's transmitter list is undated, merges other people's data and still lists CHU, so treat it as leads to verify, never as a source. HD2IOA stays out until a recent reception report turns up (none found newer than 2011).

**Effort:** S
**Priority:** P2
**Depends on:** #100 starting

### GhostNet and F06: confirm the RTTY dial on a live slot (#91 follow-up, #148)

**What:** During a GhostNet RTTY slot (Thu 1900Z Europe, Thu 0800Z Australia, Fri 0200Z North America), watch a Kiwi waterfall around 7.073-7.081 MHz. If the two tones sit at 7.077 and 7.07683 MHz (mark on 7.077), keep the dial at 7.074875 USB. If they sit 1-2.5 kHz above 7.077, move the dial to 7.077 USB.

**Why:** The GhostNet guide (v1.5) says only "RTTY 7.077 MHz, 45.45 Baud" and tells stations to use their radio's RTTY preset. It doesn't say whether 7.077 is the mark or a USB dial. If we guessed wrong, the strip's RTTY row is silent.

**Context:** Owner D8 in the #91 eng review (2026-11-22) chose the mark reading, from radio RTTY-preset convention and #92's default `markHz` of 2125. RTTY goes out only in short blind bursts, so a slot can be empty. The #93 recording session (Fri 2026-11-27 0100Z) can stay on through 0200-0230Z. The dial lives in `apps/web/src/lib/ghostnet.ts`, and a test pins it.

F06 (#148, owner 2026-11-25): Priyom lists its slots as RTTY ("F06a 17532kHz RTTY"), and #148 tunes them the same way, USB 2.125 kHz below the listed frequency (`RTTY_MARK_OFFSET_KHZ`), so the same question applies: is Priyom's listed frequency the mark tone or the centre? Check on a live F06 slot from Priyom's schedule, the same way. F06's baud and shift are also unknown; the decoder (45.45 baud, 170 Hz, `apps/radio/skywave_radio/rtty.py`) stays off unless the listener turns it on.

**Effort:** S
**Priority:** P2
**Depends on:** #91 merged, or the #93 recording session; for F06, #148 merged

### NAVTEX: confirm which tone is mark on a live 518 kHz signal (#216 follow-up)

**What:** Tune a NAVTEX frequency from the decode panel (518 kHz, dial 516.3 USB) on a Kiwi near a coast, during a station's slot, and see whether the decoder locks and prints clean text with Reverse off. If it only decodes with Reverse on, make reversed the default for NAVTEX (the `{ mode: "navtex" }` requests in `apps/web/src/app/page.tsx`, or the radio decoder's default for that mode).

**Why:** Issue #216 asked to confirm which tone is mark and set `reverse` to match. That needs a live signal, so it couldn't be done in the PR. The decoder treats the higher tone as mark, and the 4-of-7 check fails on every character when that's wrong, so a wrong default shows as a panel that never prints text unless the listener finds Reverse.

**Context:** Owner (#216): the dial sits 1.7 kHz below the listed frequency (`NAVTEX_DIAL_OFFSET_KHZ`, `apps/web/src/lib/navtex.ts`), so the tones are at about 1615 and 1785 Hz. USB keeps RF order, so the higher RF tone is the higher audio tone. Stations send every 4 hours in fixed slots, so check the slot times for a nearby station first.

**Effort:** S
**Priority:** P2
**Depends on:** #216 deployed, with #215 live on the radio service

### NAVTEX panel: text it keeps or empties in rare sequences (#216 follow-up)

**What:** Close the panel-text edge cases the #216 reviews left, each with a test:
1. A coded status error (an ending with a `code`) doesn't drop a channel clear already armed, nor does a "listening" at another frequency, so a later Listen on that dial empties the panel (`apps/web/src/lib/use-radio.ts`, the status handler's `clearAtRef` branch; the service sends coded endings from `apps/radio/skywave_radio/session.py` after the pump stops). Drop it on any `error`.
2. A NAVTEX button while already on that dial in LSB, CW or AM switches to USB without a clear, so text decoded in the wrong mode stays (`listenToNavtex` in `apps/web/src/app/page.tsx` compares frequency only). Count a mode change as another channel.
3. Tuning the dial by hand onto another NAVTEX channel's dial clears nothing, and that channel's button then reads "already there". Decide whether only the buttons clear.
4. The service can send a few characters of the old channel after the "listening" status the panel clears on: during `_flush_decoded`'s sends the old decoder (attached until `_start_decoder`) keeps adding text to the new batch (`_tune`'s same-receiver path in `session.py`).
5. A message that lost its NNNN, followed by a header too garbled to match, keeps absorbing later text in `splitMessages` (`apps/web/src/lib/navtex.ts`), and hiding its type hides that text too. Consider ending an open message at a long gap.
6. Smaller ones noted in the #216 PR: an uncoded refusal for an earlier tune still in flight drops a later NAVTEX click's clear (reviewer confidence 5/10); a late old-channel flush during an in-flight receiver switch can land after an immediate clear (owner D12 kept the immediate clear); a quick click back to the first channel lets a little of the second's text in; arrowing through the Decode radios sends a decode request per step and empties the panel each time; hidden-type messages still count toward the 4000-character cap; `saveHiddenGroups`' catch has no test.

**Why:** Owner D16 (2026-12-03) shipped #216 with these as notes: none touch audio, Kiwi channels or report data, and each needs an unusual sequence. They decide only which NAVTEX text the panel shows.

**Context:** The clear logic is `clearDecodedOn`/`clearAskRef`/`clearAtRef`/`dropClear` in `use-radio.ts` and `listenToNavtex` in `page.tsx`; the trim is `trimToMessage` in `navtex.ts`. Each review round on this logic found new cases, so fix them together and review once.

**Effort:** M
**Priority:** P3
**Depends on:** #216 deployed

### NAVTEX stations: re-export the GISIS list yearly (#217 follow-up)

**What:** Once a year, export IMO GISIS's GMDSS Master Plan "7: NAVTEX service" page again (a free public account), regenerate `NAVTEX_STATIONS` in `apps/web/src/lib/navtex-stations.ts`, and bump `NAVTEX_SOURCE.read`. First read 2026-12-02.

**Why:** The weekly freshness report (`apps/web/src/lib/signal-freshness.ts`) checks only the signal stations catalog's `checked` dates, not this table, so nothing flags it when it goes stale. Stations change letter, move to 4209.5 kHz or are suspended (Guam and Honolulu moved, Ferndale and Pass Lake were suspended in 2026).

**Context:** The table is generated from the PDF the GISIS page prints: one row per site, positions from "Position of Antenna". The file's header lists what was left out (486 and 424 kHz stations, Surt with no position, Kuwait's mistyped Hamala) and the two spellings corrected; check those again on each export. Adding `read` to the freshness report is the alternative if a yearly reminder isn't enough. Also drop the country the GISIS name already carries: "Kook Island (Nuuk), Greenland" and "Simiutaq, Greenland" read "…, Greenland, Greenland (Denmark)" on /signals/navtex and in the decode header (#217 final review, owner D19: note it, fix later).

**Effort:** S
**Priority:** P3
**Depends on:** #217 deployed

### NAVTEX buttons: same channel after a dial nudge (#217 follow-up)

**What:** Have the decode panel's 518/490/4209.5 kHz buttons judge "the channel you're on" with `channelAtDial` (less than 0.5 kHz off) instead of exact dial equality: the `another` check in `listenToNavtex` (`apps/web/src/app/page.tsx`) and `aria-pressed` in `NavtexTools` (`apps/web/src/components/DecodePanel.tsx`).

**Why:** #217's final review (Codex; owner, D17: note it, fix later): nudge 516.3 to 516.31 for better copy, then press "518 kHz", and the panel empties as if you changed channel; after a nudge no button reads as pressed, which screen readers announce. Both checks date from #216, but since #217 the rest of the page counts a nudge as the same channel.

**Context:** Keep #216's rule that a real channel change empties the panel once the receiver is listening there. Update the page and DecodePanel tests that pin the exact dial.

**Effort:** S
**Priority:** P3
**Depends on:** #217 deployed

### NAVTEX: a refused tune adds stray gap marks (#217 follow-up)

**What:** Keep the decoded text's origin (`onAirRef` in `apps/web/src/lib/use-radio.ts`) through a refused tune, so the playing receiver's text doesn't read as coming from somewhere else.

**Why:** #217's final review (owner, D18: note it, fix later): a refusal's status clears the origin while the old receiver keeps playing, so a half-finished line gets a `[…]` gap mark and line break, and another when the playing status returns. No text is lost; a header split across it gets no station name.

**Context:** The gap mark comes from `appendTagged` (`apps/web/src/lib/navtex.ts`) when a chunk's origin differs from the last one's (D13). Test it in use-radio.test.ts with a rejected status between two chunks of one line.

**Effort:** S
**Priority:** P3
**Depends on:** #217 deployed

### Signal stations with several transmitter sites (#148 follow-up)

**What:** Give stations that transmit from several sites either a lower transmitter confidence or support for more than one site in the catalog (`Transmitter` in `apps/web/src/lib/signal-stations.ts`), so receiver ranking for Listen uses a site the slot could really come from.

**Why:** E06 and F06 (added in #148) use one point, Moscow (`approx`), as S06, E07 and M12 already do. Priyom lists E06 from Moscow, Orenburg, Smolensk and Chita, and F06 also from Havana. For a listener in the Americas, a Havana-sent F06 burst ranked as if from Moscow picks the wrong receiver. Raised by the owner at the #148 ship review; not a blocker.

**Context:** Ranking measures distance to `tx` with slack per confidence (`apps/web/src/lib/signal-rank.ts`, `SLACK_KM`: approx 300 km, country 1,500 km in coarse steps). Priyom's calendar doesn't say which site a slot uses, so per-slot sites need another source; a set of sites with "nearest of them" ranking is the likely shape. The station page shows the one label (`apps/web/src/app/signals/[slug]/page.tsx`).

**Effort:** M
**Priority:** P3
**Depends on:** None

### GhostNet: tighten "follow the net" and the ended line (#91 follow-up)

**What:** In `listenToGhostNet` (`apps/web/src/app/page.tsx`), take the follow-the-net retune only when (1) the receiver playing covers the new slot's dial, (2) the pick is this week's window (`serverNow() < ghostPick.endMs`), and (3) the receiver is the one the GhostNet run chose; otherwise go through `listenAt`/Pick best and set a fresh pick. Also let the status row's "has ended, Stop" line win over a stale "receiver list is still loading" page message, the way it already wins over a finished Pick best note.

**Why:** Today the shortcut retunes whatever plays. The na-au and eu-au bridges move from 14.107 to 3.575 MHz, so a receiver that can't tune that low goes quiet with no fallback. If the run fell back to the listener's earlier receiver, the rest of the net stays on it. A pick left from last week catches next week's Listen and is then cleared mid-net, so the next slot runs Pick best and can cut the audio. A GhostNet Listen in the list's first second of loading leaves a page message that can hide the nudge to free the volunteer's receiver.

**Context:** Owner D2 and D3 in the #91 read-only /ship review (2026-11-23) ruled these notes for a later PR. Each case is rare (nearly every KiwiSDR covers 0-30 MHz; week-long sessions; a failed run; a Listen in the list's first second). Follow-the-net itself is owner D4 from the earlier round; keep its no-Pick-best behavior when the checks pass.

**Effort:** S
**Priority:** P2
**Depends on:** #91 merged

### Beacons and nets: review notes left from #236 (#236 follow-up)

**What:** Small rough edges the #236 reviews noted. (1) Folding Beacons and nets (or closing the IBP beacons strip) while a beacon question shows moves the question between the strip and the status line, which remounts it and drops a half-typed comment (`promptInStrip` in `apps/web/src/app/page.tsx`); fix by fixing where it shows when it appears, or lifting its draft into the page. (2) Folded, the section's heading tail names only GhostNet's next net (`ghostNetTail` in `BeaconsSection.tsx`), even with a beacon pick live. (3) A beacon or GhostNet Listen's drawer open after a failed list doesn't scroll to the drawer, so it can open above a listener reading Beacons and nets. (4) The question's scroll into view can cut into a wheel or touch scroll already moving (`listenerBusy` in `BeaconStrip.tsx` doesn't count recent wheel or scroll events). (5) A press whose release no event reports (a click on the page's own scrollbar in some browsers) still holds the scroll until the next press. (6) Once a followed GhostNet net has ended, its prompt covers a newer page message that doesn't retune: a beacon Listen's brief "Checking the time…", or a blank Listen or Pick best that stays on the net's frequency with the list loading or down (the drawer opens, but the row keeps the net-ended text). Fix: let the prompt cover only a page message already up when the net ended (owner: note, #236). (7) `ghostNetTail` has no unit test of its own. (8) Opening the drawer no longer cancels a beacon Listen's clock wait (owner, #236), so a receiver address typed during that wait (at most 2 s) is cleared when Auto starts (`clearPin` in `page.tsx`); typing in the Receiver or Port field could cancel the wait (Codex rated it High; owner: note). (9) A beacon or GhostNet Listen pressed while the list loads loses its "try again below" message if a brief receiver error takes the status row and clears before the list fails: the row goes blank and the drawer doesn't open by itself (`source` in `page.tsx` doesn't fall back to the older page message; owner: note). (10) Focus left in a text field or dropdown (the frequency, receiver or ident field, the mode menu) counts as busy for as long as it stays there, so the beacon question doesn't scroll into view until the listener moves focus; give text fields and dropdowns the sliders' 1.5 s quiet window (`listenerBusy` in `BeaconStrip.tsx`; Codex rated it High; owner: note). (11) A beacon or GhostNet Listen pressed while the list loads, with a receiver already playing, retunes it and plays the beacon or net, yet if the list then fails the drawer opens by itself and the status line says the list couldn't load; clear `drawerAsk` when the fallback retune plays it (`listenAt` in `page.tsx`; Codex rated it Medium; owner: note).

**Why:** A lost comment is a lost #61 note; a tail that ignores beacons can hide that beacon mode is on; the others make the question or a message easy to miss.

**Context:** Raised in the #236 /gstack-ship reviews (2026-12-03 and 2026-12-04) as Blocks: no; the owner's stop rule after round 5 sent non-blocking findings to notes. Closing the drawer did the same remount as (1) before #236.

**Effort:** S
**Priority:** P4
**Depends on:** #236 merged

### Live spot feed for receiver ranking (#61)

**What:** Feed live RBN and/or WSPR spots to Pick best as a re-order after today's order, the way `rankByNoise` works (`apps/web/src/lib/noise-rank.ts`).

**Why:** If the #61 replay shows that spots near a receiver predict "heard" better than today's order, the ranking still needs spots live. The replay alone ships nothing.

**Context:** Owner D7 in the #61 eng review (2026-11-18). Start only after the #61 replay passes its pre-registered bar (D1, D4); a pass also says which source earns the work. The re-review (2026-11-20) tightened that bar and added a fork:
- **Pass means a lift of at least 0.03 AUC** (D10), not only a lower bound above 0. A smaller real lift is written up as too small to build on, and this item stays closed.
- **Live or daily** (D11, revised by the 2026-11-27 eng review, D15): the replay also scores yesterday's spots at the same time of day. Build this as a daily batch from RBN's daily file (`RBN_DAY_URL` in `apps/web/src/lib/rbn.ts`, no login) if that stale score passes D10 on its own, unless fresh spots beat stale with a paired lower bound above 0 (then live). If only the fresh score passes, build live. With a daily batch, #69's login stops being a dependency.
- **Which source** (2026-11-27 eng review, D17): radius, window and source (RBN, WSPR or both) are chosen on the training 70% only; the test set judges exactly one score.
- **Kiwi-own reports** (D12): if the Step 1 freeze adds a score from Kiwis that report spots themselves (same 6-character grid), wspr.live may be the source instead of RBN.

RBN live goes through #69's single connection in the radio service once its login question is settled. wspr.live (https://wspr.live/) is a free, non-commercial research service with no availability promise: use it only as a cached, rate-limited poll, and fall back to today's order when it's down or slow. A WSPR spot counts only when both ends match: transmitter near the station or beacon, receiver near the Kiwi.

**Effort:** M
**Priority:** P3
**Depends on:** #61 replay passing (D10's 0.03 floor); #69 login (RBN live half only, not needed for the daily-batch path)

### Signal-station answers in the #61 broadcast half (#61)

**What:** Bring "Did you hear it?" answers about signal stations (txKind `signal`, #101) into #61's broadcast half: count them in Step 0 and let the D4 WSPR probe and the secondary join use them.

**Why:** Signal stations sit at known transmitter positions (`apps/web/src/lib/signal-stations.ts`, e.g. WWV at Fort Collins), unlike the ~25% of EiBi answers with no site, so they suit the WSPR both-ends join better.

**Context:** #61 eng review 2026-11-27, owner D1 and D19: deferred so this freeze stays on the beacon verdict. Single-station answers (`askGroup` null) can be used any time. Only shared-dial answers (WWV/WWVH "which did you hear?", `askGroup` set) need #169's count-once view, which also treats "not heard over the other" apart.

**Effort:** S
**Priority:** P3
**Depends on:** #61 Step 1 freeze (not this one); #169 for grouped rows only

### Broadcast probe: edges left after PR #182's final review (#61)

**What:** Close the remaining edges in `apps/radio/spikes/spots/broadcast_wspr_probe.py` found by the PR #182 final reviews (2026-11-27), none reachable from a real block 10 export except where noted:
- **Station key (owner's D2):** a joined question counts as its own key, so overlapping groups ("A", "A / B", "A / B / C") make more keys than real stations, and the largest-station share is split across them. Consider counting distinct names for the floor and keeping the group key only for de-duplication.
- **Spots with no distance:** a wspr.live reply with a positive spot count but no distance (rows without coordinates) counts as a scored miss.
- **Hand-edited exports:** a receiver with an uppercase host or a leading-zero port, or a tx_name repeating one station four times, still loads (block 10 lowercases hosts and stores ports as integers; the page refuses a 4-entry question).
- **Messages:** a wspr.live outage message hides a missing-column message; exit 3 lumps "retry later" (outage, unsettled windows) with "won't change" (thin data, exploratory window); exit 2 covers both a bad file and a bad command line.
- **Reporting:** no listener or geographic share is shown (block 10 has no listener ids by design); a bad identity cell on a row that would be set aside still stops the run.
- **CI:** collecting `apps/radio/spikes` relies on pytest's default import mode (`spikes/spots` has no `__init__.py`; the probe imports its sibling).
- **From the run 4 review:** a receiver host may itself contain a colon (`bad:host0:8073` loads as host `bad:host0`); a pick time with milliseconds is floored to the second, so the window and the 24 h wait can be up to a second off; `picked_ms` isn't range-checked (a future value waits forever, a huge one gives an error with no line number); the waiting message doesn't say the floor is also short; a repeated column name is printed unescaped; an export with only one of tx_name and receiver hides the share it could show.
- **From the run 5 review (owner shipped with these open):** a receiver host with a user part (`label@rx.example:8073`) passes the address check; when every fresh answer is quiet, the probe says no band had a spot instead of printing the rerun time (still no verdict, exit 3), and a failed query in another batch hides it too; exploratory and missing-column runs print fresh-window shares with no "may still change" note; a local clock running ahead can cache an unsettled reply that later runs trust; the cache (strict) and the verdict (inclusive) disagree at the exact 24 h second.

**Why:** Each can make the D4 verdict or its message less clear than it should be, but none blocks the first real run now that the probe waits for settled windows.

**Context:** PR #182 review records (2026-11-27 runs 2 and 3). The owner's rule for optional-data work: once queued fixes land, fix only blockers and file the rest here so collection starts.

**Effort:** S
**Priority:** P3
**Depends on:** None; read the probe's first real D4 run first, which may show which edges matter.

### Randomised exploration in Pick best for #61 (#61)

**What:** On 10–20% of beacon-Listen runs, pick at random among ranks 0–2 instead of rank 0, and flag it in the pick context (bump `PICK_CONTEXT_VERSION`).

**Why:** Only the picked receiver gets an answer, so the replay can't show that a re-rank would choose receivers that are heard more often. Random picks among the top 3 are the only way to label runners-up.

**Context:** #61 eng review 2026-11-27 (outside voice), owner D20: deferred. Revisit at the Step 1 freeze if the within-request pair count from D8 (same beacon, band and 30–60 min bucket, opposite outcomes) is too thin to judge ranking skill. Listener-visible: those listeners get a lower-ranked receiver, so it needs its own decision.

**Effort:** M
**Priority:** P3
**Depends on:** D8's pair count at the #61 freeze

### "Band looks shut" hint from RBN beacon spots

**What:** Show a "band looks shut right now" hint next to the dial, from how many RBN skimmers anywhere heard the NCDXF beacons on that band.

**Why:** Band openness is the same for every receiver, so it can't re-rank them, but it explains silence to a listener. It doesn't depend on #61 passing.

**Context:** #61 eng review 2026-11-27 (outside voice), owner D22. `apps/web/src/lib/rbn.ts` already parses RBN's daily file and counts spots per beacon (`quietBeacons`). Band openness is a baseline feature in the #61 replay; read its secondary numbers first to see whether it tracks "heard". A daily file lags the live band, so this may want the live or daily feed above. Needs a design pass (listener-visible).

**Effort:** M
**Priority:** P3
**Depends on:** #61 RESULTS (band-openness numbers)

### Read the question rule in the #61 broadcast probe (#115)

**What:** Have `apps/radio/spikes/spots/broadcast_wspr_probe.py` read block 10's optional `ask_rule` and `ask_region` columns (blank = null, so older exports still load) and report results per question rule.

**Why:** Since #115, a frequency with 4+ stations asks about the one aimed at the receiver's region instead of EiBi's first. Each row's geometry already uses the station actually asked (`tx_sites`), but without these columns the replay pools both rules and can't report them apart.

**Context:** #115 eng review (2026-11-24), owner D5: defer until there are rows to read, so collection starts on deploy. `askRule`/`askRegion` are on `ReceptionReport` (schema docblock); block 10 of `.local-data/61-step0.sql` already exports them. On the b26 snapshot, 2% of on-air channel-hours have 4+ stations, and ranking changes the asked station on about a third of those.

**Effort:** S
**Priority:** P3
**Depends on:** #115 deployed and answers collected

### Rank receivers for a broadcaster by transmitter site (#72)

**What:** Order Pick best's receivers for an EiBi broadcast by where they sit relative to its transmitter site, the way `rankForBeacon` does for beacons (`apps/web/src/lib/beacon-rank.ts:67`): past the skip zone, within one or two hops, sunlit midpoint.

**Why:** #72 gives each broadcast a transmitter site, but only the server used it (to save `txSites` on answers), so broadcast listening picked receivers by listed SNR alone.

**Context:** Named as a later use in issue #72. The #72 eng review (2026-11-19, D7 and D13) kept sites off the page. Broadcast sites are often a group or unknown (about 25% of b26 listings have no coordinates; see D8 and D12), so receivers for those stations keep today's order. The gate was the #61 replay verdict; the owner chose to go ahead without it (2026-12-03), with the better-receiver offer.

**Effort:** M
**Priority:** P3
**Depends on:** #72 shipped
**Completed:** pick version 14 (branch worktree-suggest_stronger_wiki, 2026-12-03). The page gets placed sites (`forPageSchedule` in `apps/web/src/server/routers/stations.ts`); `startPickBest` in `apps/web/src/app/page.tsx` ranks a frequency with one station whose transmitter is known by `rankForSignal` (signal-rank's rules, not `rankForBeacon`'s) for every Pick best for the dial (`listen`, `link`, `search`, `browse`, `station`; the owner confirmed that reach, plain Listen included, on 2026-12-03), through `stationOnDial` in `apps/web/src/lib/better-receiver.ts`. A broadcaster from the schedule drops the skip zone (`PathRules` `skipZone: false`): its high power is often heard inside it, so a nearby receiver isn't marked down on 10 MHz and up; the 8,000 km limit and the daylight test still count, and signal stations keep all three (owner, 2026-12-03). The drawer's Pick best keeps its table's order. Whether the rules predict "heard" is still the #61 replay's question.

### Receiver notes view: heard rate per receiver and band (#60)

**What:** A read-only page (or a section of the receiver card) showing, per receiver and band, how many "Did you hear it?" answers said heard, not heard and didn't open, from `ReceptionReport`. Beacon answers listed off the air (`beaconStatus` OFF) or not spotted by RBN that day are left out, as in #61's analysis set.

**Why:** It's the last unbuilt part of #60, and the use Peter's Receiver Notes page showed demand for. The prompt, the table and the hourly limits shipped in #63 and #66.

**Context:** Triage of open issues (2026-11-20, owner D1): #60 closed and this moved here. Rates from a few days of answers would mostly be noise, so start once #61's Step 0 count (first real read ~2026-11-26) shows enough answers per receiver and band to show. Also from #60, still open: automatic heard/not-heard from a CW energy check on the beacon's 1 s dashes (v2; human answers stay the ground truth).

**Effort:** M
**Priority:** P3
**Depends on:** #61 Step 0 showing enough answers per receiver

### Make the EiBi site-table checks smarter than a count (#72 follow-up)

**What:** Notes from the hardening PR's review, none blocking: (1) `parseSites` reads every line after section IV, so a README with a new section after the site list, or two versions glued together, can inflate the count, and that inflated table then becomes the server's high-water mark until the instance restarts (stop at the next section header, or raise the mark only within a ceiling such as 1.5x the bundled table); (2) a README refused for its size is fetched again every 10 minutes per instance for good (back off on the 24 h TTL after a size refusal, keep the 10-minute retry for network errors); (3) the count is the only check, so a coordinate-format change that leaves every site with no coordinates still passes (also refuse a table whose share of placed sites drops sharply); (4) the documented recovery dead-ends if EiBi falls under the 1,000-site first-parse floor, and fails near a season change if the new schedule isn't posted yet; (5) the snapshot workflow's early exit (file unchanged) leaves an open snapshot PR's body as it was.

**Why:** Each lets a bad or changed EiBi file quietly keep stale or empty site data in the answers #61's replay counts.

**Context:** Hardening PR /ship review (2026-11-19), adversarial passes; owner rule "cap review rounds for optional data" (notes plus one TODO). The per-instance mark (D6), the 20-coordinate cap (D5) and the manual recovery (D11) are owner decisions, not part of this TODO.

**Effort:** S
**Priority:** P3
**Depends on:** None

### RBN skimmer list: a clean cut at a row boundary (#61 follow-up)

**What:** A page that stops cleanly right after a `</tr>` still parses as the whole list when it keeps at least 80% of the last saved day's skimmers. RBN sends no `Content-Length`, so a dropped connection there looks like a normal end. Possible check: RBN's rows are sorted by last-seen time, newest first, and the list covers 7 days, so a cut always loses the oldest rows. When rows are in that order, refuse a page whose oldest row is under N days old.

**Why:** A cut list saved as the day can't be fixed later. RBN keeps no history, and only refused pages are kept for re-parsing.

**Context:** Last open item (7) from the skimmer-snapshot /ship review notes (2026-11-20). Items 1 to 6 and a trailing-text check for item 7 shipped on `fix/rbn-snapshot-edges`. On the live page of 2026-11-21 (350 rows, rows in age order), the oldest row was 7.4 days old, with 22 rows at least 4 days old and 5 at least 6 days old. The test pages all use one last-seen age, so they would need varied ages. Not done yet because a bad N refuses real days (pages are kept, but the day stays unsaved until re-parsed), which makes it the owner's call.

**Effort:** S
**Priority:** P2
**Depends on:** The owner picking N, or deciding against the rule

### RBN skimmer refusals: keep "Not saved" rows out of the other-refusals count (#61 follow-up)

**What:** In `apps/web/src/server/routers/beacons.ts`, `skimmerDbStore.refusals(day, false)` counts every non-80%-rule refusal, including "Not saved: " rows, which `keep()` always stores. Count only the rows that are capped (exclude `NOT_SAVED_REASON` as well as `SHORT_REASON`), with a test where 10 failed saves are followed by a broken page that is still kept.

**Why:** After 10 failed saves in one UTC day, later parser refusals that day aren't kept, so the pages that would explain the bad day are lost for debugging. No saved list is lost.

**Context:** Codex outside voice on PR #86's last review round (2026-11-21); owner D7 ruled it a disclosed note plus this TODO. The same review's other ruled note (the day-before read now runs before parsing, so a database read failure there is an outage, not a refusal) needs no work.

**Effort:** S
**Priority:** P3
**Depends on:** None

### Server clock: a backward change then a short sleep (#61)

**What:** Left from the scheduled-clock /ship (owner, 2026-11-19). Set the computer's clock back by hand, then sleep for less than that change before the next measurement: the drift never reads as a forward jump, so the clock sits off by up to the sleep, reading settled, until the next scheduled measurement (5 min, or the tab shown again). Re-measure on any drift past `JUMP_MS` in either direction. Also: the Codex outside review couldn't run on that branch (the session blocked sending code out), so a Codex pass on `server-clock.ts` is still owed.

**Why:** A beacon Listen in that window could name the neighbouring beacon. It needs a change by hand plus a sleep within 5 minutes; no audio impact.

**Effort:** S
**Priority:** P4
**Depends on:** nothing

### Pick best follow-ups from the design-pass review

**What:** Finish the refused-receiver memory and the Pick best edges the design-pass /ship reviews listed but didn't fix.

**Why:** Pick best now skips receivers that refused (full, no apps, needs a password) for 15 minutes, which stops it redialing a volunteer's Kiwi that just said no. That memory has gaps that can still knock on the same receiver, and a few nearby edges can take a listener off their station.

**Context:** Approved as follow-ups on 2026-10-23 (branch `feat/design-pass`). In `apps/web/src/lib/use-pick-best.ts` unless noted:
- The memory is a `useRef` in the tab: a reload or another listener redials a receiver that just refused. Persist it (`sessionStorage`), or better, keep a per-receiver refusal memory in the radio service so every listener benefits.
- During a list-mirror outage the page keeps an old copy (can be hours); after `REFUSED_MS` a refused receiver drops out while the stale copy still ranks it first. Keep entries until a fresher list arrives.
- The error link (`app/page.tsx`) shows for any coded error, but only busy/no_apps/password are remembered, so after `dns`/`down` it can redial the same failing receiver first. Decide the retry policy per code.
- `goBack` can redial a fallback receiver that refused while the run was starting; skip one refused within `REFUSED_MS`.
- `start()` failing while a Go Back reconnect is in flight drops its tracking, so a failed go-back never says "Couldn't get back".
- A quick tap to stop a momentum page scroll on the dial retunes the live receiver (`components/Dial.tsx`); consider ignoring taps during or just after a scroll.
- `app/page.tsx` and `ReceiverPicker` both mount `useReceiverList`, so TanStack polls the list twice per cycle; let one observer poll.
- Tests: an `it.each` over every error code asserting only busy/no_apps/password are remembered; `start()` returning false when all refused; the remaining status×action cells.

**Effort:** M
**Priority:** P2
**Depends on:** None

### Receiver map follow-ups from PR 2b review

**What:**
- **Audio that never arrives:** admission waits for first audio while the radio is busy; a service that holds "listening" with no frames keeps the map waiting. Consider a hard cap (say 20 s), which changes the agreed radio-first rule.
- **Worker cache key:** the worker URL is keyed on the maplibre-gl version; a patched or rebuilt package of the same version would pair a cached worker with new page code. Key on a content hash if packages are ever patched.
- **Tile-loading colour:** before tiles arrive the frame is land colour (the design says sea); OpenMapTiles has no land layer, so this needs a land polygon source or a sea background with land drawn from tiles.
- **"Zoom into this area"** doesn't switch follow to stay, so the next listening change pulls the camera away; decide whether it counts as a user move.
- **Stale worker after a MapLibre upgrade:** moved to its own P2 entry, "World map: offer Reload when the map's worker is gone after an upgrade".
- **Slow links:** the worker's shared chunk (~150 KB gzipped) is a second download inside the 30 s budget, alongside live audio; check it's served compressed.

**Why:** Found by the PR 2b /ship review rounds (2026-10-21) and left for after merge; none blocks using the map.

**Context:** `apps/web/src/components/ReceiverMap.tsx`, `MapPanel.tsx`, `apps/web/src/lib/use-map-admission.ts`, `apps/web/src/app/vendor/maplibre/`.

**Effort:** M
**Priority:** P3
**Depends on:** None

### Make repeat list polls cheap

**What:** Let the receiver table's background polls skip the full list when nothing changed: a small `receivers.version` query (fetchedAt/stale only), or `receivers.list` accepting the client's `fetchedAt` and answering `{ unchanged: true }`.

**Why:** Each poll re-downloads the whole list (about 700 receivers) even when the server's copy is the same, which during a mirror outage means a full transfer a minute per open tab.

**Context:** Split from "Keep table rows still while the list refreshes" (PR 2a, 2026-10-21), which shipped the steady rows and skew-proof timing. Polls already back off to the server's retry pace (`LIST_RETRY_MS`), so this is cost, not correctness.

**Effort:** S
**Priority:** P3
**Depends on:** None

### Decide what Preset.receiverHost / receiverPort become

**What:** Wire up the unused `receiverHost`/`receiverPort` columns on `Preset` once there's a button to pin a preset to a receiver.

**Why:** The schema implies presets can be pinned to a receiver, but the UI never sends these fields (`Presets.tsx`), even though the API accepts them (`presets.ts`). Kept as-is on 2026-10-20; the receiver map design settled that `host:port` is a receiver's identity, so no `Receiver` table is coming.

**Context:** `apps/web/prisma/schema.prisma:16-17`. The columns already hold what a pin needs (host and port). Add the pin button, send them from `Presets.tsx`, and tune that receiver when the preset is chosen.

**Effort:** S
**Priority:** P3
**Depends on:** A pin-to-receiver button (not planned yet)

### Cap Saved frequencies if long lists push Find a station down

**What:** Show the first 24 saved frequencies plus the one now tuned, with a "Show all N" button, in `apps/web/src/components/Presets.tsx`.

**Why:** Issue #89 moved Saved frequencies above Find a station, with every row shown (owner, eng review D5, 2026-11-22); since #237 Strong signals now sits above it, under the waterfall. A browser can keep 200 (`LOCAL_MAX`, `Presets.tsx:23`), each with two buttons, so a long list pushes search far down the page and adds hundreds of tab stops.

**Pros:** The World map and Find a station stay near the top whatever the list size.

**Cons:** Hides saved stations behind a click; adds state and tests to Presets.

**Context:** Trigger: a listener reports a long list. Nobody has measured list sizes yet. Reuse StationSearch's "Show 20 more" pattern. Keep the tuned preset visible past the cap so `aria-current` still shows.

**Effort:** S
**Priority:** P3
**Depends on:** Issue #89 landing

### Saved frequencies: keep unkept saves, and keep share links out of GTM (#97 follow-up)

**What:** In `apps/web/src/components/Presets.tsx`, remember a save that `saveLocal` couldn't write and prefer this tab's list while one exists (in `currentList`, import, export, Copy link and the `storage` listener), and say "couldn't be kept" on a plain Save too. Narrow the "never goes to analytics" comments in `Presets.tsx` and `SiteAnalytics.tsx` to Vercel Web Analytics, and check the GTM container for history-change triggers that would record a `#presets=` fragment.

**Why:** #97's final review (owner chose to note both, 2026-11-28). Where storage can be read but not written (full storage, older Safari private mode), a preset saved this visit is dropped by a later import, export or tab sync, silently. Vercel strips share links in `beforeSend`, but GTM/GA4 is protected only by timing on first load: a link pasted into an open tab fires popstate before the page clears it, so a GTM history-change trigger could record the preset list.

**Context:** `readLocal()` returns null only when `getItem` throws; a failing `setItem` with a working `getItem` isn't caught. The specialist's test stub: stub `setItem` to throw, save, import, expect the save still listed. For GTM, filter `gtm.newUrlFragment` starting `presets=` in the container (outside this repo), or clear a presets fragment before a history-change event can fire.

**Effort:** S
**Priority:** P3
**Depends on:** None

### Drop the browser's float32 frame decoding

**What:** Remove the `0x01`/`0x02` branches from `handleBinary` (`apps/web/src/lib/use-radio.ts`) and their test.

**Why:** They exist only so the web app could deploy before the radio service during the switch to compact frames. Once every running radio service sends `0x03`/`0x04`, they are dead code.

**Context:** Added with the int16/uint8 frame change (feat/compact-stream). Safe to remove once no radio service from before that change is deployed anywhere this web app points.

**Effort:** S
**Priority:** P4
**Depends on:** Every radio service deployment on the compact frames

### Keep one audio frame from overrunning the player's buffer

**What:** Make sure no single audio frame is bigger than the browser player's ring buffer: either split large blocks on the radio side, or size `MAX_AUDIO_SAMPLES` to the ring.

**Why:** `MAX_AUDIO_SAMPLES` is 2**18 so the browser accepts anything the radio service can send (a 1 MiB Kiwi frame), but the worklet's ring is 4 s at the Kiwi's own input rate (`rate * CAPACITY_SECONDS` in `apps/web/public/worklets/radio-player.js`), about 48,000 samples at 12 kHz. One maximum-size frame is about 5 times the ring, so it overwrites everything queued several times over: an audible jump, not a held slot. Real frames are about 512 samples.

**Context:** Raised by the Codex adversarial review of feat/stream-hardening. Before that branch there was no cap at all. Splitting on the radio side (`ListenSession._run`, `apps/radio/skywave_radio/session.py`) keeps the two caps in step; keep the comments on `MAX_FRAME_BYTES` and `MAX_AUDIO_SAMPLES` true.

**Effort:** S
**Priority:** P4
**Depends on:** None

### Check the EiBi snapshot workflow each March and October

**What:** In late March and late October, before the 1 April and 1 November runs, open the Actions tab and make sure "Refresh EiBi snapshot" is still enabled; re-enable it if GitHub turned it off. If a run was missed or failed, run it by hand (with the season, like `a27`), or run `pnpm --filter web eibi:snapshot` locally and commit `apps/web/src/server/eibi-snapshot.json`. If the snapshot PRs say the transmitter sites were refused as under 80% for two seasons in a row, EiBi has probably dropped sites for good, and only a hand step brings the new list in. Do it locally, never through the workflow. Delete the `sites` key from the bundled file, run `pnpm --filter web eibi:snapshot`, check the new count, and commit only if the script saved new sites. If it fails, restore the file with `git checkout` (README, Station names).

**Why:** skywave is a public repo, and GitHub disables scheduled workflows in public repos after 60 days without activity, silently: no run and no failure email. A quiet winter would let 1 April pass and leave the server's fallback schedule a season out of date.

**Context:** `.github/workflows/eibi-snapshot.yml` (see Completed: "Refresh the bundled EiBi schedule each season"). It only runs once merged to `main`. Next dates: check around 21 March 2027 (season `a27` from 28 March), then around 24 October 2027 (`b27` from 31 October).

**Effort:** S (twice a year)
**Priority:** P2
**Depends on:** None

### Fall back to the receiver's own DX labels for station names

**What:** Where the EiBi schedule lists nothing on a frequency, name it from the Kiwi owner's DX labels.

**Why:** EiBi covers broadcasters well, but local medium wave stations, utilities and pirates are often only in the owner's labels.

**Context:** EiBi names shipped (see Completed). Kiwis expose owner DX labels: MSG keys `load_dxcfg` and `request_dx_update` arrive on the waterfall connection, `apps/radio/skywave_radio/waterfall.py`. They'd need a new message to the browser, and `stationLine` in `apps/web/src/lib/eibi.ts` would take them as a second source.

**Effort:** M
**Priority:** P3
**Depends on:** None

### Quick-tune buttons for the ham bands

**What:** Static band-plan shortcuts in the web app, for example "20m voice 14.200 USB", "40m voice 7.150 LSB" and "FT8 14.074 USB". Each tunes a frequency and mode with no scanning.

**Why:** A cheap way into amateur radio after the ham scan was shelved. The mode and dial are always right and nothing is added to the scan time. It doesn't find active stations, though on a busy band it lands near them.

**Context:** Pick dials from the US and Region 1 band plans; mind that 40m voice differs by region. Tuning goes through `changeFreq(khz, mode)` (`apps/web/src/app/page.tsx`). See "Amateur-band scan: shelved after the spike" under Completed.

**Effort:** S
**Priority:** P4
**Depends on:** None


### Show live DX cluster spots for the ham bands

**What:** List recent spots (SSB, CW, FT8) from a public DX cluster feed, which are frequencies hams typed in for stations they heard, with a button that tunes the receiver to each.

**Why:** Gives real stations with correct dials, which the shelved ham scan couldn't. The catch is that someone else heard the station, not necessarily this receiver.

**Context:** Needs an outside feed (a telnet cluster or a web API) and a server-side proxy with caching. Filter spots by mode and by distance or path to the receiver if possible. See "Amateur-band scan: shelved after the spike" under Completed.

**Effort:** M
**Priority:** P4
**Depends on:** Picking a feed and checking its terms of use


### Decide whether links keep the lamp color

**What:** Decide whether links and link buttons stay `--lamp` or move to `--glass` or `--text` with an underline, so that lamp marks only what is live or current: the readout, the listening lamp, the tuned row, the current preset.

**Why:** DESIGN.md gives lamp the meaning "this is live / this is the one", but it is also the link color. The design critique of 2026-11-27 counted about ten lamp things on the idle listening page with nothing live: three header links, the readout, Copy link, Back and four footer links. The 9px listening lamp loses to all of them. Owner 2026-11-27: hold. Ship the header-links (#175) and Back-label (#176) issues from that critique first, since they remove the four loudest lamp links from the idle screen, then look at the page again and decide.

**Context:** The link color is two rules in `apps/web/src/app/globals.css`: `a` and `.link-button` (hover is already `--text`). Changing them restyles every page at once: the listening page, `/owners`, `/signals` and each station page. Check `.signals-page-link` and `.tuned-to-place`, which already opt out of lamp, and the focus outline, which is lamp and should stay. DESIGN.md's Colors table, the Link button entry and the lamp "Do" would all need the new rule.

**Effort:** S to change (two rules); the work is judging it on every page
**Priority:** P3
**Depends on:** #175 and #176 shipping first

### EiBi change log: harden the stored copy's version and widen what it notices (#127 follow-up)

**What:** (1) Make a copy of an older format never overwrite a newer one: store `COPY_VERSION` (`apps/web/src/lib/eibi-changes.ts`) beside the copy and have `recordScheduleChanges` skip, not replace, a copy whose version is higher than its own, so old and new servers overlapping during a deploy can't swap the copy back and forth. Bump `COPY_VERSION` whenever `toCopy`, `stationSlug`, `groupName` or `groupStations` would build a different copy from the same file. (2) Hold a refresh that rewrites more than a fifth of all broadcasts in place (retimed, moved or edited), not only one that drops them, so a mangled file (every start time shifted by a format or parser change) isn't published as thousands of changes. (3) Mention an analog/DRM switch on a broadcast that also moved frequency or time ("Moved from 9500 kHz AM to 9510 kHz DRM"); today only a switch on the same frequency and time reads "AM → DRM".

**Why:** #127 ship review (owner: ship with notes and this one TODO). A deploy that changes how stations are grouped or slugged, a mangled EiBi file, or a combined DRM move would otherwise show the public change log changes EiBi never made, or understate one it did.

**Context:** `apps/web/src/lib/eibi-changes.ts` (`COPY_VERSION`, `toCopy`, `looksTruncated`, `slotChanges`, `slotChangeText`), `apps/web/src/server/eibi-changes.ts` (`recordScheduleChanges`, `parseCopy` path). The rest of the #127 review notes are in the PR body.

**Effort:** S
**Priority:** P3
**Depends on:** None

### World map: say "Tuned to" only once the retune is accepted

**What:** A map Tune while listening says "Tuned to 9,535 kHz, Deutsche Welle" at once, but `changeFreq` only queues the retune; if the playing receiver can't cover the frequency, the service refuses it and the dial snaps back (`page.tsx`, the rollback on a refused retune), so the line was wrong. Say "Tuning to …" first and "Tuned to …" once the service accepts the retune (nothing, or the page's own message, on a refusal).

**Why:** Codex structured review (P1) in the map-p2-followups /gstack-ship final pass. No audio is affected; the owner kept "Tuned to" for this release and chose this TODO (2026-12-03).

**Completed:** v0.73.1.0 (2026-12-03). The owner chose to fix it in this release instead (Step 16 review, "Fix it now instead"). A map Tune says "Tuning to …" until the receiver says it plays the Tune's frequency (a connecting receiver starting, or the service answering every retune), then "Tuned to …"; at once when it already plays it in that mode; cleared when it stops or the dial leaves the frequency (a refused retune puts it back). Tests in MapPanel and page tests.

**Context:** `apps/web/src/app/page.tsx` (`tuneStation`, `changeFreq`, the refused-retune rollback), `apps/web/src/components/MapPanel.tsx` (`MapTuneResult`, the status line).

**Effort:** S
**Priority:** P3
**Depends on:** None

### World map: refresh the EiBi site table on a schedule, never from page loads

**What:** The page schedule reads transmitter sites with `getSites.peek()` (`stations.ts`), which never starts a fetch, so the World map's station marks and path ranking use whatever copy the server has: the bundled snapshot, or what a report submission last fetched. Keep page loads fetch-free (owner, 2026-12-03), but refresh the table on a timer (for example from an existing Vercel cron) so a new EiBi season or README change reaches the map. Ask the owner before adding any EiBi fetch (volunteer-load rule).

**Why:** Codex rated it High in the World map /gstack-ship final review: with sites now drawn on the map, a stale table is visible to every listener. It predates that branch; the owner kept the peek-only read and chose this TODO.

**Context:** `apps/web/src/server/routers/stations.ts` (`peek`, `get`, `sitesOrNone`), `apps/web/src/lib/eibi-sites.ts`. See also "Harden the EiBi site table refresh (#72 follow-up)".

**Effort:** S
**Priority:** P3
**Depends on:** Owner OK for the fetch cadence

### World map: keep the on-air list still while the dial moves

**What:** With the World map's on-air list open, every dial step rebuilds every site's rows: `listRows` depends on `freqKhz` and `MapStationRows` isn't memoized. Memoize `MapStationRows`, pass a stable per-site Tune, and let only the on-the-dial mark depend on the frequency. Check a dial drag on a mid-range phone with the list open (and after Show all) before and after.

**Why:** A few hundred sites times their rows on each dial step may stutter on phones (not measured). Found by the World map /gstack-ship final review; the owner chose a TODO.

**Context:** `apps/web/src/components/MapPanel.tsx` (`listRows`), `apps/web/src/components/MapStationRows.tsx`.

**Effort:** S
**Priority:** P3
**Depends on:** None

### World map: name the map region by its heading

**What:** The World map section is named `aria-label="World map"` (`page.tsx`) while its heading reads "World map · 9,535 kHz". The neighbouring sections with headings (Saved frequencies, the signal lists, Receivers) use `aria-labelledby` on their heading. Do the same here so a screen reader names the region with the dial frequency.

**Why:** Consistency with the sections around it and a fuller region name. Found by the World map /gstack-ship final review; the owner chose a TODO.

**Context:** `apps/web/src/app/page.tsx` (the World map `<section>`), `apps/web/src/components/SectionHeading.tsx` (the heading's id).

**Effort:** XS
**Priority:** P3
**Depends on:** None

### World map: open the map's code gate on commit, and on unmount

**What:** The map's lazy loader waits while `busyRef.current` is true, but `busyRef` is written during render. If React throws away a render taken while a tune starts, the gate opens only at MapPanel's next commit (at least every minute, when the greyline clock ticks), so the map can open up to about a minute late. Read `busy` from a ref set in an effect (committed state), and resolve the wait when MapPanel unmounts so the promise isn't left hanging.

**Why:** Rare, but a late map and a small leak. Found by the World map /gstack-ship Step 11 and final reviews; the owner chose a TODO.

**Context:** `apps/web/src/components/MapPanel.tsx` (the X2 gate: `busyRef`, `gate`, the lazy `ReceiverMap`), `apps/web/src/lib/use-solar-clock.ts` (the minute tick that rescues it today).

**Effort:** S
**Priority:** P3
**Depends on:** None

### Tests: put the catalog-station map Tune test's Value card back on it

**What:** In `apps/web/src/app/page.test.tsx`, the `// Value:` card for "ranks a map Tune on a catalog station by its path" (protects=D17 …, UVB-76) sits above the EiBi-row test, which so carries two cards while the catalog test has none. Move it down to sit directly above its own `it(`.

**Why:** CLAUDE.md asks every test to carry its own Value card. The move was made and undone during the World map /gstack-ship so the shipped code matched the reviewed tree; the owner chose to fix it later.

**Context:** `apps/web/src/app/page.test.tsx` (the map Tune ranking tests).

**Effort:** XS
**Priority:** P3
**Depends on:** None

### World map: revisit how much one map card holds

**What:** Look again at whether a World map card should do one job. Today one card can hold receiver choices with Listen, station rows with Tune (DD18), and the older "Zoom into this area" link, all at once where marks overlap. Options: keep it as is, split receivers and stations into separate cards, or move the zoom link out of mixed cards.

**Why:** Codex's design read during the World map /gstack-ship called mixed cards too many decisions inside a cramped overlay. The owner kept DD18 for this release and asked for this entry so it is decided with listener use in view, not on a guess.

**Context:** `apps/web/src/components/ReceiverMap.tsx` (card rendering; "Zoom into this area" predates the World map), DESIGN.md's World map card section, DD18 in the World map eng-review plan. Splitting means a second tap to reach Tune or Listen where marks overlap; weigh that against the card's density on a 320px phone.

**Effort:** M
**Priority:** P3
**Depends on:** The World map deploy, and some listener use of the map cards

### Update bar: live check on the next listener release (#225 follow-up)

**What:** Before merging the first listener release after #225, open the live site in a tab (on the build that has the update bar) with nothing playing. Merge, wait for the deploy, then go back to that tab. Within a few seconds of the tab becoming visible, or 10 minutes at most, the bar should appear and read "skywave has new features. Reload to get them." If it never appears, check Vercel Skew Protection (it pins an old tab's requests to its own deployment) and whether `x-skywave-build` reaches the browser on a HEAD to `/api/trpc/clock`. Also note `x-skywave-build` before and after the next radio- or docs-only merge: it should not change, and no bar should show (the build id hashes the web app's source, `webBuildId` in `apps/web/next.config.ts`).

**Why:** Owner D8 (2026-12-02). No unit test reaches Vercel: Skew Protection, caching or a header stripped at the edge would hide every new build, and nobody would notice, because a missing bar looks like no deploy.

**Context:** `apps/web/src/lib/release-watch.ts` (doc comment states the Skew Protection assumption), `apps/web/src/app/api/trpc/[trpc]/route.ts` (stamps the headers), `apps/web/src/components/UpdateNotice.tsx` (own HEAD check on mount, on becoming visible, every 10 minutes while visible).

**Effort:** S
**Priority:** P2
**Depends on:** #225 deployed, then the next listener-facing release

### Update bar: small edges left after the #225 reviews (#225 follow-up)

**What:** Close the low-severity edges the #225 /gstack-ship reviews noted, each with a test:
1. The build id leaves out `pnpm-lock.yaml`, so a lockfile-only dependency bump inside a caret range (for example `@trpc/client`, `superjson`) changes the shipped client without a prompt (`webBuildId` in `apps/web/next.config.ts`, documented there). Decide whether wire-format drift is worth hashing the root lockfile.
2. A build run from a folder without `src` (a moved Vercel Root Directory) now gets no build id, which silently turns the bar off. Consider a build warning, or failing the Vercel build, so the misconfiguration shows.
3. After storage refused a write, `readSeen` keeps returning this tab's in-memory copy, even when another tab later stores a different value (`unsaved` in `apps/web/src/lib/release-watch.ts`). Clear it on the storage event, or prefer the stored value when it is newer.
4. If `<main>.focus()` quietly fails after Later (for example `<main>` hidden), the tabindex Later added stays until `<main>` next loses focus (`later` in `apps/web/src/components/UpdateNotice.tsx`).

**Why:** Reviewers rated each Low with Blocks: no. Owner D3 (2026-12-02) kept item 1 as a note. Items 2–4 came from the round that checked the fixes, and the owner's standing rule caps later rounds at blockers. None touch audio or Kiwi channels: each only decides whether the bar or the "New" marker shows.

**Effort:** S
**Priority:** P3
**Depends on:** #225 deployed

### Measure the band scans saved by waiting for an open section (#243 follow-up)

**What:** Since #243 the band scan starts only while Strong signals now or Find a station is open, so a listener who folds both never opens a scan stream on the volunteer's Kiwi. Compare `deploy/stats.sh` from the days before and after the deploy. `kiwi_sockets` counts scan streams together with audio and waterfalls, so expect a small drop at most. It may not show at all if few listeners fold both sections.

**Why:** #243's case was fewer streams on volunteer receivers. Without a before-and-after reading, the saving is only assumed. Readers of `stats.sh` should also know a lower socket count after that deploy may come from this change, not from fewer listeners.

**Context:** `scanSeen` and the scan effect in `apps/web/src/app/page.tsx`. The radio service's scan cache is unchanged. Since #242 (0.80.0.0) the condition is the tab: the scan waits until On this receiver or Find a station is shown, so a listener whose remembered tab is another one opens no scan stream, and folds no longer count. Read the 0.80.0.0 deploy as a second before-and-after point.

**Effort:** S
**Priority:** P3
**Depends on:** #243 deployed

### Keep the playing receiver's scan in the switch cases #243 left open (#243 follow-up)

**What:** Since #243, a switch the service refuses gives the receiver that plays on its scan back, so the page doesn't scan that receiver again. Three cases are still open:
- **A second Listen before the first switch is answered** (A→B, then A or C again) drops A's set-aside scan, so a refusal leads to one more scan of A.
- **A tune whose host differs only in letter case** counts as a switch. The `asked.host !== t.host` check in `tune()` is case-sensitive, but the service lowercases hosts.
- **Missing tests:** no test restores a scan that is still running when the refusal comes, and none checks that the set-aside copy is dropped on Stop and on a lost connection.

**Why:** #243's final review found these, and the owner ruled them notes plus this TODO on 2026-12-03. Each costs at most one extra scan request. The service answers it from the sweep still running or from its 10-minute cache, so a fresh sweep on the volunteer's Kiwi happens only when the last scan finished more than 10 minutes earlier. No channel is held.

**Context:** `setAsideRef`, `tune()` and the `refused` branch in `apps/web/src/lib/use-radio.ts`; tests in the "band scan" block of `use-radio.test.ts`.

**Effort:** S
**Priority:** P3
**Depends on:** none

## Completed

### Share the last good receiver list across Vercel instances

**What:** Keep the last good receiver list in Vercel Runtime Cache as well as in memory, so a Function instance that starts while the list mirror is down serves that list instead of "list failed", and instances don't each fetch the mirror on their own.

**Why:** On Vercel each instance starts with an empty `receiverSource()` cache. An open page keeps its list through a failed refresh, so only a fresh page load on a cold instance during a mirror outage sees the error. Owner D5 (feat/vercel-deploy eng review, 2026-10-27): defer; revisit if logs show repeated mirror fetches or cold-instance list failures.

**Context:** `apps/web/src/server/routers/receivers.ts` (`receiverSource`), `@vercel/functions` `getCache`.

**Effort:** S
**Priority:** P3
**Depends on:** None
**Completed:** 2026-12-22. Production logged cold-instance list failures (11 timeouts and 5 refused connections to the mirror over 7 days), the trigger D5 named. `receiverSource` saves each good fetch to Runtime Cache and an instance with no list reads it first: a copy under 15 minutes old is served with no mirror fetch, an older one (up to 24 hours, `SHARED_MAX_AGE_MS`, the implementer's choice, not an owner ruling) while a refresh runs behind. No migration.

### Pick best: remember which station a run was ranked for (#61)

**What:** Have a Pick best run remember, in the browser only, the station it was ranked for (the `transmitterAt` result's slug, or null for a listed-SNR run), and detach the run (`detach` in `apps/web/src/lib/use-pick-best.ts`) whenever the station the question or offer now goes by differs from it, instead of the earlier-pick check in `noteSearchPick` (`apps/web/src/app/page.tsx`).

**Why:** A "Did you hear it?" answer can still carry a context ranked for a different station on the same frequency. Two sequences found in the 0.72.0.0 final review: Pick best for New York Radio, a click on a row that isn't on yet (the pick clears without a detach), then San Francisco picked by name; and a plain Pick best on 6,640 kHz while only New York Radio is on, then San Francisco comes on and is picked by name. Each per-click patch in that review exposed a neighbouring case, because the run never knows its station.

**Context:** Owner chose to ship 0.72.0.0 with this as a follow-up (2026-12-03). No database change: the station stays out of the stored context (owner: "Don't store it"). Cover both sequences above with page tests asserting the answer goes without context. The no-list `listenAt` path called `forgetPick`; it now detaches too.

**Effort:** S
**Priority:** P1
**Depends on:** None
**Completed:** 2026-12-04. Runs ranked through `transmitterAt` (and a World map Tune with nothing playing, which asks the same rule for the row it picks, `transmitterFor`) remember its slug; `followStation` detaches on a mismatch when the station on the dial changes on the same frequency (`stationChangeCounts`), unless the change is the starting run clearing the signal pick it was ranked for. Owner (2026-12-04): a slot, a Find a station or map pick or a late schedule detaches; a dial move and a run clearing the signal pick it ranked for keep their context; a map Tune keeps none unless the dial names its row's own station and site (not on the air, its station on the air only from another site, from several sites in different languages, or drawn at a site the dial doesn't name when two sites in one language merge into the first listed); an offer switch before the clock is measured keeps its listed-SNR order and goes without context when the dial names a station; `noteSearchPick` keeps its earlier-pick check for runs that aren't tracked. `PICK_CONTEXT_VERSION` is 17. Page tests cover both sequences and the map Tune ones.

### Flaky test: station changes page sometimes sees a third refresh section

**What:** `apps/web/src/app/stations/[slug]/page.test.tsx:347`, "schedule changes (#127) > lists the changes by refresh, and renders without them when the log can't be read", failed once on branch `worktree-issue_200` (2026-11-29):

```
AssertionError: expected [ <section …(1)>…(2)</section>, …(2) ] to have a length of 2 but got 3
 ❯ src/app/stations/[slug]/page.test.tsx:347:22
    expect(sections).toHaveLength(2);
```

It failed 1 of 4 full `pnpm test:web` runs, the one that ran while the radio suite was also running. It passed 3 of 3 runs of the file alone and 2 of 2 later full runs. Suspected cause, not proven: the test before it (around line 334) leaves a read that never settles on purpose, and a late render from it may leave a third `region` in the DOM.

**Why:** An intermittent red web lane fails CI or /ship on PRs that never touched the web app.

**Context:** Look at whether the line-334 test's pending read or a late render survives `cleanup()` and `vi.resetModules()`. Check by running the file under load (`--sequence.shuffle`, or alongside `pnpm test:radio`).

**Effort:** S
**Priority:** P0
**Depends on:** None
**Completed:** 2026-12-04. Not the never-settling read: the test's change-log fixture called `Date.now()` once per row, so a millisecond tick between the two rows of one refresh (likelier under load) gave them different `at`s and `byRefresh` (keyed by `at|refreshHash`) split it into three sections. Reproduced every time with a clock that ticks on each read; the fixture now takes one reading per read, as the real write gives one refresh one `at`.

### After the utility-reach deploy: count pick version 15 in #61 (#61)

**What:** Once the Find a station pick and utility reach deploy, record the web app's deploy time (Vercel "Deployment has completed") on #61, add 15 to the `"pickVersion" IN (...)` filter in the `step0_base` view and a version 15 cutoff to block 1's `server_rules` CASE in `.local-data/61-step0.sql`, and update the #61 query notes to group versions 6 to 15, splitting at 14 and at 15 anything that reads the ranked order: from 15 a path ranking on a shared frequency can follow the station picked in Find a station, and an EiBi row Find a station tunes in USB (`clickMode`) is judged with a 4,000 km reach (`UTILITY_MAX_KM`) instead of 8,000. The `apps/web/prisma/schema.prisma` comments already say "2 to 15".

Which station a version 15 run was judged by isn't stored, and unlike 14 a shared-frequency pick can't be inferred from the schedule: the replay can still infer the reach (USB-tuned row or not) for a frequency with one placed station, but should treat a v15 run on a shared frequency whose candidates follow neither station's path order as unknown. Only the ranked order tells a v15 path-ranked run from one ranked by listed SNR, and until the next item lands a few v15 answers on a shared frequency can carry a run ranked for another station there, so treat v15 shared-frequency rows with care.

**Why:** Every Pick best answer from a current tab carries version 15 after the deploy; a filter that stops at 14 drops them all, and without the cutoff they're labelled by the wrong rules.

**Context:** `apps/web/src/lib/pick-context.ts` (`PICK_CONTEXT_VERSION` docblock), README's pickVersion paragraph, `stationOnDial` in `apps/web/src/lib/better-receiver.ts`. The SQL file is local analysis data, outside this worktree.

**Effort:** XS
**Priority:** P1
**Depends on:** The utility-reach deploy
**Completed:** 2026-12-03. v15 live 2026-12-03 22:38:48 UTC (d54ac17, PR #234), posted on #61 with v16; the SQL IN list and block 1 cutoff were applied with v16's (see "After the World map deploy" below). Moved here 2026-12-04.

### After the World map deploy: count pick version 16 in #61 (#61)

**What:** Once the World map deploys, record the web app's deploy time (Vercel "Deployment has completed") on #61, add 16 to the `"pickVersion" IN (...)` filter in the `step0_base` view and a version 16 cutoff to block 1's `server_rules` CASE in `.local-data/61-step0.sql`, and update the #61 query notes to group versions 6 to 16. Version 16 adds source `map` (a World map station's Tune with nothing playing, ranked by the path from the row's transmitter or map site, which for a catalog station may be a country's centre); read a `map` run's ranked order by its source. The `apps/web/prisma/schema.prisma` comments already say "2 to 16" and "map".

**Why:** Every Pick best answer from a current tab carries version 16 after the deploy, whatever button started the run; a filter that stops at 15 silently drops them all, and without the cutoff they're labelled by the wrong rules (v8 and v9 were each nearly missed this way).

**Context:** `apps/web/src/lib/pick-context.ts` (`PICK_CONTEXT_VERSION` docblock), README's pickVersion paragraph. The SQL file is local analysis data, outside this worktree.

**Effort:** XS
**Priority:** P1
**Depends on:** The World map deploy
**Completed:** 2026-12-03. v16 live 2026-12-04 03:01:08 UTC per Vercel "Deployment has completed" for e707ca6 (PR #235); v15 (missed earlier) live 2026-12-03 22:38:48 UTC for d54ac17 (PR #234). Both posted on #61; SQL IN list and block 1 cutoffs updated.

### After the station-follow deploy: count pick version 17 in #61 (#61)

**What:** Once this release deploys, record the web app's deploy time (Vercel "Deployment has completed") on #61, add 17 to the `"pickVersion" IN (...)` filter in the `step0_base` view and a version 17 cutoff to block 1's `server_rules` CASE in `.local-data/61-step0.sql`, and update the #61 query notes to group versions 6 to 17. Version 17 ranks as 16 does; it changes when a choice is kept: a run ranked for one station (Listen, link, search, browse, station page, a World map Tune, the better-receiver offer) loses its context once the station on the dial becomes another, and a map Tune keeps none unless the dial names its row's own station and site, so a v17 answer's context was ranked for the station on the dial when it was asked (except a run that clears its own signal pick as it starts: see "Pick context version 17: the gaps the station-follow release left open" above), while a v16 answer on a shared frequency may carry a run ranked for another station there. The `apps/web/prisma/schema.prisma` comments already say "2 to 17".

**Why:** Every Pick best answer from a current tab carries version 17 after the deploy; a filter that stops at 16 silently drops them all. The bump (owner, 2026-12-04) is what lets the replay tell pre-fix v16 answers from post-fix ones without leaning on the deploy time alone.

**Context:** `apps/web/src/lib/pick-context.ts` (`PICK_CONTEXT_VERSION` docblock), README's pickVersion paragraph. The SQL file is local analysis data, outside this worktree.

**Effort:** XS
**Priority:** P1
**Completed:** 2026-12-05. v17 live 2026-12-05 08:01:38 UTC per Vercel "Deployment has completed" for 89737b3 (PR #255), posted on #61; the SQL IN list and block 1 cutoff were applied the same day.

### After the station-link deploy: count pick version 18 in #61 (#61)

**What:** Once this release deploys, record the web app's deploy time (Vercel "Deployment has completed") on #61, add 18 to the `"pickVersion" IN (...)` filter in the `step0_base` view and a version 18 cutoff to block 1's `server_rules` CASE in `.local-data/61-step0.sql`, and update the #61 query notes to group versions 6 to 18. Version 18 changes mainly "station" runs: a broadcaster page's Pick best on a frequency several stations share is judged by the page's station (when on the air there), where 17 judged whichever station the dial named. It also holds a picked station across its EiBi spellings for every source, so two spellings of one station on that frequency from two sites at once rank by listed SNR (pickStation null) where 17 ranked by the picked spelling's site. From 18 every run's report also stores `pickStation`, the station whose transmitter it ranked by (null when it ranked by listed SNR), so the replay can read which station a run was judged for instead of inferring it (new column, migration `20261205000001_pick_station`). One station can be stored under several spellings (`eibi:New York Radio@USA-bg`, `eibi:NEW YORK RADIO@USA-bg`): group `pickStation` by the station's slug (`stationSlug` in `apps/web/src/lib/station-pages.ts`) and site, never by the exact string (owner, 2026-12-05: a note, not a fix). The server refuses a station on a pre-18 context and keeps one only when its schedule has it on the air there at `pickedAtMs` (a catalog station by the signal question's own rule, a numbers station by that server's Priyom copy, or an EiBi listing from that site under that spelling or another, with none of that station's listings there then from another site and never a DRM listing), so a forged key must name a real slot (owner, 2026-12-05 runs 13 to 15). On a frequency several stations share, the server doesn't ask that the stored one was the only one on the air: a held Listen or Find a station pick lets the page name one of them (WWV over WWVH), which the server can't see, so there a forged station can't be told from a real one (owner, run 15: a note). An EiBi station is checked only against the live schedule for the season the pick was made in, which a server without one loads as a page load does, the answer waiting a second at most, never the bundled copy (owner, runs 17 and 18): a server keeps last season's copy once the next arrives, for picks made before the turn (owner, run 19), and one that started after the turn fetches it once for such a pick (owner, run 20), started beside this season's load so both share the one-second wait (owner, run 21), but one still holding last season's refuses new-season picks until its refresh lands, and one whose load took longer refuses too, as does a copy past its one-day refresh age until its refresh lands (owner, run 19), each with its key kept; so during an EiBi outage longer than a day every EiBi pick station is refused, and a numbers station is refused when the newest Priyom copy starts after the pick (its slices start at the 00:00/12:00 UTC before its fetch). The replay should re-check refused keys rather than count them as off the air (run 20 notes). A "station" run's pickStation is the station its link asked for: anyone can share a link naming any station page's station (owner, run 19: signing links can't tell them apart, since every station page's links are public), so read it as the station the run was ranked for, not proof of where the listener came from. The server can't see what the page ranked by, so a forged report can name another station on the air there: each kept station is marked `pickStationAnswered` (owner, run 20: mark, don't refuse), true when it is one of the stations the answer is about, false otherwise. A false is also real (a held BPM Xian, PPE or HLA pick on a WWV/WWVH frequency gets the group question; a fourth station the EiBi question doesn't name; version 17's kept context), so read false as unconfirmed, not forged, and add `pickStationAnswered` to the query notes beside `pickStationRefused`. Run 21 notes (owner: notes, not fixes): a hand-made report whose EiBi key has a control character such as NUL at either end of the name passes EIBI_KEY, and Postgres then refuses the NUL in `pickStationRefusedKey`, so only that forged report fails (fix later by tightening the name's two end characters); a server idle for a whole season can overwrite last season's copy with an older one when both loads land, refusing (never wrongly keeping) a pre-turn pick; a hand-made station link without `m` ranks in the mode the page restored; a server keeps last season's copy in memory after the pick window. A forged report that names the same on-air station as both its pick station and its answer is stored with `pickStationAnswered` true, so a true mark is not proof either (owner, run 21: a note under the run 15, 19 and 20 rulings). Also notes (owner, run 16): a server on an older copy can wrongly accept a station as well as refuse one; a kept refused key can hold invisible or text-direction characters (print it escaped); and a station can be refused near a slot's edge, since the page names it at the click and the server checks it at pickedAtMs. Any other station is stored as `pickStation` null with `pickStationRefused` true, the rest of the context kept, and its key in `pickStationRefusedKey` when well formed: read a null station as listed SNR only where `pickStationRefused` is null, and re-check refused keys against the season's schedule and Priyom's record: a refusal can mean only that the server that took the answer had an older copy than the page's (the copy bundled with the app on an instance that hadn't fetched yet) or (for a numbers station) no Priyom copy fetched within the last day, there or in the shared database record (the newer decides) (whether the site is placed isn't asked, since the server's site table can be older than the page's: owner, run 15), not that the station was off the air (owner, run 14: a note).

**Why:** Every Pick best answer from a current tab carries version 18 after the deploy; a filter that stops at 17 silently drops them all, and without the cutoff they're labelled by the wrong rules.

**Context:** `apps/web/src/lib/pick-context.ts` (`PICK_CONTEXT_VERSION` docblock), README's pickVersion paragraph, `stationListenHref` in `apps/web/src/lib/station-pages.ts`. The SQL file is local analysis data, outside this worktree.

**Effort:** XS
**Priority:** P1
**Completed:** 2026-12-06. v18 live 2026-12-06 11:21:24 UTC per Vercel's "Deployment completed" for 203ed60 (PR #264), posted on #61; the SQL IN list, block 1 cutoff and a new block 11 on `pickStation` were applied the same day.

### World map: offer Reload when the map's worker is gone after an upgrade

**What:** the worker URL carries the maplibre-gl version and the route 404s any other version. A page open across a deploy that upgrades maplibre-gl, with its map code already loaded, never starts the worker; the map fails through `onFail`, which offers Retry only, and Retry asks for the same 404. Have the route answer 410 for an old version and let ReceiverMap report that as code gone, so the overlay offers Reload page (`gstack-shortcut(dec-3318f2fa)` in `MapPanel.tsx`). Found by the feat/web-follow-ups /ship red team.

**Why:** The World map now loads for most visitors (D13/D33), so a deploy that bumps maplibre-gl would strand more open tabs on "Retry map". Codex rated it High in the World map /gstack-ship final review; it predates that branch (commit 6263b49). The owner raised it from P3 to P2 rather than fixing it there.

**Context:** `apps/web/src/components/MapPanel.tsx` (`onFail`, `MapBoundary`, `gstack-shortcut(dec-3318f2fa)`), `apps/web/src/components/ReceiverMap.tsx`, `apps/web/src/app/vendor/maplibre/`. Do it before (or with) the next maplibre-gl upgrade.

**Effort:** S
**Priority:** P2
**Depends on:** None
**Completed:** v0.73.1.0 (2026-12-03). The worker route answers 410 (uncached) for another maplibre-gl version, with HEAD beside GET; after a failed start ReceiverMap hands MapPanel one HEAD check of the worker URL (`workerGone`) with its failure report; on 410 MapPanel adds Reload page to that same failure, unless Retry or a newer failure came first. Retry always stays (owner, Step 11 final pass, 2026-12-03: "Never hide Retry", since the browser may still hold the old worker, which the server can't see). HEAD answers 404 like GET when the file is missing. A missing chunk, which may be a flaky link, still gets both (owner: "Keep both", 2026-12-03). The `gstack-shortcut(dec-3318f2fa)` marker is gone.

### World map: hold the toolbar's second row on phones

**What:** At ≤520px, hold two 44px toolbar rows plus the gap (`.map-tools`), as DD3 asked, so the map never moves when the toolbar wraps. Today `.map-tools` holds only `min-height: 44px` with no phone rule, so where Flat/Globe and Show my location fit on one row but Center doesn't, Center's arrival (once a receiver plays) adds a row and pushes the map down about 52px mid-listen. Check in a browser at 320, 375, 414 and 520px which widths wrap before and after Center appears, then hold the second row (or keep Center's slot from the start). Add a CSS test beside `globals.test.ts`, and put DESIGN.md's "Map height" line back to "two held rows".

**Why:** DD3 (owner-approved) says both rows are reserved at ≤520px so nothing jumps; the shipped CSS doesn't, and DESIGN.md's "Do reserve space for content that arrives late" rule is broken mid-listen on some phones. Found during the World map /gstack-ship; the owner chose to fix it later.

**Context:** `apps/web/src/app/globals.css` (`.map-tools`, `.map-tools-end`), `apps/web/src/components/MapPanel.tsx` (Center renders only while `playing`), DESIGN.md "Map height". Holding two rows leaves ~52px of empty space on phones where everything fits on one row; weigh that against the jump.

**Effort:** S
**Priority:** P2
**Depends on:** None
**Completed:** v0.73.1.0 (2026-12-03). At ≤520px `.map-tools` holds `calc(2 * 44px + 8px)`; the owner accepted the empty band on phones where everything fits on one row. DESIGN.md "Map height" says so. Not yet checked in a browser at 320 to 520px.

### World map: say "Tuned to" only once something is tuned

**What:** The map's hidden polite status line says "Tuned to 9,535 kHz, Deutsche Welle" as soon as a row's Tune is pressed (`MapPanel.tsx`, `tune`), before `onTune` runs. With no receiver list yet nothing is tuned (the drawer opens and says the list is still loading), and a Pick best run can fail to start, but a screen reader has already heard "Tuned to". Word it by outcome: "Tuning to …" while a run starts, or let `onTune` report whether anything started and say nothing (or the page's own message) when it didn't. Add a test for the no-list case.

**Why:** A false confirmation for screen-reader users. DD11 approved the "Tuned to" line; the no-list case wasn't covered. Found by the World map /gstack-ship final review; the owner chose a TODO.

**Context:** `apps/web/src/components/MapPanel.tsx` (`tune`, the `tuned` status line), `apps/web/src/app/page.tsx` (`tuneStation`), DD11.

**Effort:** S
**Priority:** P2
**Depends on:** None
**Completed:** v0.73.1.0 (2026-12-03). `onTune` returns what it started (`MapTuneResult`): "Tuning to …" when the dial moved, then "Tuned to …" once the receiver says it plays it (owner, Step 11 and Step 16 reviews, 2026-12-03; see "say Tuned to only once the retune is accepted"), "Finding a receiver for …" when Pick best started, and nothing when nothing started (no receiver list: the page's status row speaks). Tests for each in MapPanel and page tests.

### Check the seen-stations list fills after the #129 deploy

**What:** A day after the #129 deploy, check that the `SeenStation` table has rows (about one per broadcaster in EiBi's schedule, about 520; the live b26 schedule lists 533, less those with a /signals page) with this season in `lastSeason`.

**Why:** The off-air pages depend on every live schedule refresh saving the listed stations, and a failed save only logs a warning (`stations.seen: not recorded:`). The wiring is tested with the database mocked, so this is the first check against the real database; a failure would otherwise surface only at the March 2027 season change, as 404s.

**Context:** `apps/web/src/server/station-pages.ts` (`recordSeenStations`), `apps/web/src/server/routers/stations.ts` (`getSchedule`'s `onFresh`).

**Effort:** XS
**Priority:** P2
**Depends on:** The #129 deploy
**Completed:** 2026-11-29. Production saved all 520 rows: one batch, `lastSeason` b26, `firstSeenAt` 2026-11-29 01:58:38.226 UTC, 4 s after the #129 production deploy went live (01:58:34) and during its first requests; no preview was built near then (last #129 preview 01:28). No `stations.seen: not recorded` warning in production logs since the deploy. A row's time is the only way to tell which deploy wrote it, since previews share the database and a row changes only when its season does. The next real test is the March 2027 season change (a27).

### After the path-offer deploy: count pick version 14 in #61 (#61)

**What:** Once the better-receiver offer's transmitter-path version deploys, record the web app's deploy time (Vercel "Deployment has completed") on #61, add 14 to the `"pickVersion" IN (...)` filter in the `step0_base` view and a version 14 cutoff to block 1's `server_rules` CASE in `.local-data/61-step0.sql`, and update the #61 query notes to group versions 6 to 14, split at 14 for anything that reads the ranked order: from 14 a `better` run can come from a station's transmitter path (a signal station's, or an EiBi broadcaster's placed site), its `ranked` list the offered receiver then the rest by that path (rankForSignal), and Pick best from `listen`, `link`, `search`, `browse` and `station` on a frequency with such a station ranks by that path instead of listed SNR and noise. The `apps/web/prisma/schema.prisma` comments already say "2 to 14".

Which rule ranked a version 14 run isn't stored (owner, 2026-12-03: infer it rather than add a column, which would migrate production on push). The replay works it out from the answer's time and frequency: path when exactly one station with a known transmitter was on the air there (a catalog station with a transmitter, a picked signal station on the air, or an EiBi broadcaster whose site the page placed: a single site, or a group within 300 km of its centre, read from the site table as it stood), else listed SNR and noise. A page that hadn't loaded the schedule or the sites yet ranked by SNR; that case isn't recorded, so treat a v14 run whose candidates don't follow the inferred order as unknown rather than forcing it.

**Why:** Every Pick best answer from a current tab carries version 14 after the deploy, whatever button started it; a filter that stops at 13 drops them all, and without the cutoff they're labelled by the wrong rules.

**Context:** `apps/web/src/lib/pick-context.ts` (`PICK_CONTEXT_VERSION` docblock), README's pickVersion paragraph. The SQL file is local analysis data, outside this worktree, so it wasn't changed ahead of the deploy.

**Effort:** S
**Priority:** P1
**Depends on:** The path-offer deploy
**Completed:** 2026-12-03. v14 live 2026-12-03 19:05:25 UTC per Vercel "Deployment has completed" for 8c61586 (PR #232); posted on #61; SQL IN list and block 1 cutoff updated.

### After the #216 deploy: count pick version 13 in #61 (#61)

**What:** Once NAVTEX in the decode panel deploys, record the web app's deploy time (Vercel "Deployment has completed") on #61, add 13 to the `"pickVersion" IN (...)` filter in the `step0_base` view and a version 13 cutoff to block 1's `server_rules` CASE in `.local-data/61-step0.sql`, and update the #61 query notes to group versions 6 to 13, with `navtex` (a Pick best started from a NAVTEX frequency in the decode panel with nothing playing, ranked by frequency) new in 13. The `apps/web/prisma/schema.prisma` comments already say "2 to 13" and list `navtex`.

**Why:** Every Pick best answer from a current tab carries version 13 after the deploy, whatever button started it; a filter that stops at 12 drops them all, and without the cutoff they're labelled by the wrong rules.

**Context:** `apps/web/src/lib/pick-context.ts` (`PICK_CONTEXT_VERSION` docblock), README's pickVersion paragraph. The SQL file is local analysis data, not in the repo; the #216 session couldn't edit it (outside its worktree), so the IN list wasn't changed ahead of the deploy as 12's was.

**Effort:** XS
**Priority:** P1
**Depends on:** The #216 deploy
**Completed:** 2026-12-03. v13 live 2026-12-03 02:49:24 UTC per Vercel "Deployment has completed" for 6afc266; posted on #61; SQL IN list and cutoff updated.

### After the #129 deploy: count pick version 12 in #61 (#61)

**What:** Once the broadcaster station pages deploy, record the web app's deploy time (Vercel "Deployment has completed") on #61, add the version 12 cutoff to the `server_rules` CASE in `.local-data/61-step0.sql`, and update the #61 query notes to group versions 6 to 12, with `station` (a Pick best started from a broadcaster page's Listen, ranked by frequency) new in 12. The `"pickVersion" IN (...)` filter already includes 12 (added 2026-11-28, before deploy). Also change the `pickVersion` comment in `apps/web/prisma/schema.prisma` from "2 to 11" to "2 to 12" (left after #129's final review, since a schema edit would have needed another review round).

**Why:** Every Pick best answer from a current tab carries version 12 after the deploy; without the cutoff those answers are labelled by the wrong rules.

**Context:** `apps/web/src/lib/pick-context.ts` (`PICK_CONTEXT_VERSION` docblock), README's pickVersion paragraph. The SQL file is local analysis data, not in the repo.

**Effort:** XS
**Priority:** P1
**Depends on:** The #129 deploy
**Completed:** v0.64.25.1 (2026-11-28). v12 live 2026-11-29 01:58:34 UTC per Vercel "Deployment has completed" for d314634; posted on #61; SQL cutoff updated.

### /owners: tell receiver owners that /held shows where Skywave plays (#155 follow-up)

**What:** Add one line to `apps/web/src/app/owners/page.tsx` under "What it does on your Kiwi", as the /held PR's docs audit proposed: "skywave's server answers, for any listed receiver, whether a skywave listener is on it now, much as your Kiwi's own user list shows." Update its page test.

**Why:** `GET /held` is public (owner D3), so anyone can see which listed receivers Skywave is on right now. Nothing on /owners is false without it, but the page exists to tell volunteers what Skywave does with their receiver.

**Context:** Owner chose to ship the /held PR without it and add it next (D8, 2026-11-26).

**Effort:** S
**Priority:** P2
**Depends on:** None
**Completed:** v0.64.1.0 (2026-11-27)

### /held: ask again a few seconds after this page's receiver changes (#155 follow-up)

**What:** `useHeld` (`apps/web/src/lib/use-held.ts`) asks `/held` again as soon as this page's receiver changes or stops, but the radio service frees the old slot only once the session's pump has closed its Kiwi (the lease is released in a done callback in `session.py`). That first answer usually still lists the receiver just left, so for up to `HELD_REFRESH_MS` (60 s) its row reads "Another Skywave listener is on it", and a Stop-then-Listen in Auto on the same frequency tries it last. Ask a second time about 3 s after `playing` changes (or keep the key just left out of the set until a later answer), with a use-held test where the first answer after Stop still lists the old receiver.

**Why:** A wrong "taken" label and a worse pick for up to a minute after Stop or a switch. Cosmetic, and never worse than before `/held`: audio is never cut and no Kiwi channel is held.

**Context:** Found by the read-only final review of the `/held` PR (red team, 6/10); owner chose to ship with this as a TODO (D6, 2026-11-26).

**Effort:** S
**Priority:** P3
**Depends on:** None
**Completed:** v0.64.1.0 (2026-11-27)

### Find a station: list start-of-name language matches first (#110 follow-up)

**What:** In the Languages panel's filter, rank names that start with the typed text (or with a word starting with it) before names that only contain it, so typing "hin" puts Hindi above Chinese, Chin-Asho and Kachin.

**Why:** The filter matches anywhere in a name and keeps the common-first order (design 4A), so a keyboard user typing "hin" and pressing Tab lands on Chinese (browser QA in the #109/#110 /ship; owner accepted the risk for that release).

**Context:** `apps/web/src/components/LanguagePicker.tsx` (`shown`), its tests in `StationSearch.test.tsx` ("picks languages from a filterable panel").

**Effort:** XS
**Priority:** P2
**Depends on:** None
**Completed:** v0.47.1.0 (2026-11-23), fix/station-filters-polish: `LanguagePicker.tsx` ranks matches (start of name, then start of a later word, then anywhere), each group in the usual order; test "lists start-of-name language matches first".

### Find a station: clear the filter row's design-lint findings (#109/#110 follow-up)

**What:** Fix what gstack-design-lint flags on the lines the filters added. Two are at its top severity: a disabled "Aimed at" select or Languages button is shown by opacity alone (`globals.css` `.field select:disabled, .select-button:disabled`; add a fill and text change and `cursor: not-allowed`), and the "Outside the broadcast bands" heading is uppercase and letter-spaced (`.station-outside`; use sentence case at body size, untracked). Five are minor: `.language-panel` sets no text colour, the Languages button has no `:active` style, and three spacings are off the 4px scale (`.field select, .select-button` right padding, `.language-panel` padding, `.station-outside` margin).

**Why:** A faded control alone is easy to miss for low-vision users, and the tracked uppercase heading breaks the type rules the rest of the page follows. Found by the lint run after PR #111 was posted; owner chose a TODO over another fix round.

**Context:** `apps/web/src/app/globals.css` (filter row and `.language-panel` rules), `apps/web/src/components/LanguagePicker.tsx`. Rerun `gstack-design-lint` on those files and compare only the branch's lines; most of the file's other findings predate it.

**Effort:** XS
**Priority:** P2
**Depends on:** None
**Completed:** v0.47.1.0 (2026-11-23), no code change (owner D1 on fix/station-filters-polish): checked against DESIGN.md, all seven follow the design system. Disabled controls dim to opacity 0.45 with `cursor: default` (DESIGN.md's Do list), the uppercase heading is design 5A/9A, 6, 10 and 12px are on DESIGN.md's spacing scale (30px is the chevron's room), the panel inherits `--text`, and no control on the page has an `:active` style.

### After the #99/#100 deploy: count pick version 10 in #61 (#61)

**What:** Once the Signal stations panel deploys, record the deploy time on #61, add 10 to both `"pickVersion" IN (...)` filters in `.local-data/61-step0.sql`, add the version 10 deploy cutoff to its `server_rules` CASE, and update the #61 query notes to group versions 6 to 10, with `signal` (a Pick best started from a signal station's Listen, ranked by the path from its transmitter) new in 10.

**Why:** Every Pick best answer from a current tab carries version 10 after the deploy; the Step 0 query would drop them all without an error.

**Context:** `apps/web/src/lib/pick-context.ts` (`PICK_CONTEXT_VERSION` docblock), README's pickVersion paragraph. The SQL file is local analysis data, not in the repo. Do the version 9 item below first if it's still open.

**Effort:** XS
**Priority:** P1
**Depends on:** The #99/#100 deploy

### After the #109/#110 deploy: count pick version 9 in #61 (#61)

**What:** Once the Find a station filters deploy, record the deploy time on #61, change both `"pickVersion" IN (5, 6, 7, 8)` filters in `.local-data/61-step0.sql` (lines 113 and 128) to include 9, add the version 8 (#91) and version 9 deploy cutoffs to its `server_rules` CASE, and update the #61 query notes to group versions 6 to 9, with `browse` (a Pick best started from Find a station's on-now list) new in 9.

**Why:** Every Pick best answer from a current tab carries version 9 after the deploy; the Step 0 query would drop them all without an error. Deferred from plan: ~/.gstack/projects/skywave/feat-ghostnet-strip-eng-review-20261123-152437.md (T7), plus the /ship red-team finding.

**Context:** `apps/web/src/lib/pick-context.ts` (`PICK_CONTEXT_VERSION` docblock), README's pickVersion paragraph. The SQL file is local analysis data, not in the repo.

**Effort:** XS
**Priority:** P1
**Depends on:** The #109/#110 deploy
**Completed:** 2026-11-24, after PR #111 reached production (02:05:55 UTC). The cutoffs for versions 7, 8 and 9 are posted on #61; the local Step 0 query counts versions 5 to 9 and has the 8 and 9 cutoffs.

### Harden the #61 grid probe's input checks

**What:** Make `apps/radio/spikes/spots/kiwi_grid_probe.py` refuse (exit 2) every malformed input PR #85's /ship review found, instead of skipping, crashing or reading it as a short count: bad or negative `answers`, an all-unusable file, a JSON list without callsigns, unclosed or stray quotes, `--wspr-days` under 1, cache I/O under a non-UTF-8 locale, a cache name without the query, an unmarked RBN-only `--list`, and a capped block 9 download.

**Why:** The probe's D12 count goes to the #61 Step 1 freeze; a bad export could skew or stop it.

**Context:** Owner D1 in PR #85's second /ship run (2026-11-20).

**Effort:** S
**Priority:** P3
**Depends on:** Before running the probe for the #61 Step 1 freeze
**Completed:** fix/rbn-snapshot-edges, PR #86 (2026-11-21), with `--expect-rows` against new SQL block 9b.

### Tighten the RBN skimmer snapshot edges (#61 follow-up)

**What:** Seven notes from the skimmer-snapshot PR's review: (1) the agree rule read the day before's refusal even after that day was saved; (2) a `lastShortTotal` error was stored as a refusal; (3) a stale `SkimmerStore` comment; (4) two simultaneous runs could store a false "Not saved"; (5) `472kHz` bands dropped and HTML entities not decoded; (6) refusal rows unbounded per day; (7) a cut at a row boundary passed the cut-row check.

**Why:** Each could leave a wrong or misleading day in the skimmer history the #61 replay joins spots to.

**Context:** Skimmer-snapshot /ship review (2026-11-20).

**Effort:** S
**Priority:** P2
**Depends on:** None
**Completed:** fix/rbn-snapshot-edges, PR #86 (2026-11-21): items 1 to 6, plus a trailing-text check for item 7 (closing tags and comments allowed). Refusals are capped at 10 a day, 80%-rule refusals at 2, and "Not saved" pages are always kept. The rest of item 7 is open above as "RBN skimmer list: a clean cut at a row boundary".

### Move the RBN skimmer cron from Cron Jobs to Vercel Schedules

**What:** Replace the two `crons` entries in `apps/web/vercel.json` (`/api/cron/rbn-skimmers` at 01:30 and 13:30 UTC) with Vercel Schedules, following Vercel's migration guide (linked from the Cron Jobs page). Keep the route's `Authorization: Bearer $CRON_SECRET` check working, or change it to whatever Schedules sends.

**Why:** Vercel's dashboard marks Cron Jobs "Legacy" and deprecated (seen 2026-11-22). Schedules adds execution history, which the snapshot needs: today the Cron Jobs page shows only invocation counts, so whether a run saved, kept or failed is visible only in the runtime logs. A day with no snapshot is lost for good (RBN keeps no location history), so the job must not stop when the old system is retired.

**Pros:** Run history in the dashboard; off a deprecated feature before Vercel removes it.

**Cons:** One more migration on a job that works; the auth header and the 60 s `maxDuration` must be checked again under Schedules.

**Context:** Route: `apps/web/src/app/api/cron/rbn-skimmers/route.ts` (401 without the secret, 200 "saved"/"kept", 502 with a reason). Decision D14 / PR #84. First, confirm the current cron runs (Invocations reach 1 after 01:30 UTC on 2026-11-23) so the move starts from a known-good job. Check Vercel's docs for a removal date before picking the priority.

**Effort:** S
**Priority:** P2
**Depends on:** The post-deploy cron check (eng review task T7, 2026-11-22)

### Harden the EiBi site table refresh (#72 follow-up)

**What:** Four small fixes from #72's /ship review, noted rather than fixed in that PR: (1) give `scripts/eibi-snapshot.ts`'s fetches a timeout (an `AbortSignal`, like the server's `fetchLatin1`) so a stalled README can't hang the seasonal job until GitHub's 6-hour limit; (2) when the seasonal job reruns with its PR still open, update the PR body (`gh pr edit`) so the "sites refreshed / NOT refreshed" line matches the commit it just pushed; (3) cap coordinates per site in `parseSites` (today's README has at most 6) so a malformed README can't bloat every `txSites` row; (4) fix the stale `onAirBetween` comment ("one per transmitter site").

**Why:** None of these breaks anything today, but each lets a bad EiBi day quietly degrade the site data #61's replay depends on.

**Context:** #72 /ship review, run 2 (2026-11-19): owner chose notes plus this one TODO under the standing "cap review rounds for optional data" rule. Other notes from that review are in the #72 PR body.

**Effort:** S
**Priority:** P3
**Depends on:** #72 shipped
**Completed:** feat/eibi-hardening (2026-11-19), with a 3 MB download cap, previous→new site counts in the snapshot PR, and a refusal bar that can't step down added.

### Server clock on a schedule, and the edges left after round 3 (#61)

**What:** Close the #61 TODOs "Server clock: re-measure on a schedule, not only after a forward jump" (P3) and "Server clock: edges left after round 3" (P4).

**Completed:** fix/server-clock-schedule (2026-11-19). How each item closed:
- **Precision:** every tRPC reply carries the server's time in ms (`x-server-ms`, set by the route), so a measurement is good to half the round trip; the Date header is the fallback (owner: add ms header).
- **Schedule:** the page measures every 5 min while visible, when the tab comes back into view, and on any switch to the computer's clock (retry 10 s while there, else back off 60 s; 5 s timeout; one ask at a time). This closes the backward-change-then-sleep case, NTP slew between `performance.now()` and `Date.now()`, a slow first measurement and the slow-link loop (owner: every 5 min + on wake).
- **Corrections:** a measurement within its own error of the time shown keeps it; more is a correction. On an ordinary visit only an error of 1.5 s or more is corrected, so the clock almost never shifts under a planned question (owner: correct only when it matters). After a jump, or while poorly measured, 0.5 s.
- **Picks:** a held pick's context is dropped on any correction of the clock (or a jump undone), settled or not, and a pick before the first measurement keeps context only if that measurement agrees (owner: drop picks on any correction).
- **Further jumps:** a further jump while already on the computer's clock tells listeners and asks again.
- **Beacon pick:** beacon Listen while the clock is unsure says "Checking the time with the server…" and waits (up to 2 s) for a measurement before picking (owner: wait for a measurement).
- **Gap timers:** the question gap and per-channel wait run on the server's clock (owner).
- **Stale prompts:** on any clock move, a beacon prompt whose turn the server would no longer take closes (owner).
- **Version 6:** `PICK_CONTEXT_VERSION` is now 6; the server takes 2 to 6 (owner: post the deploy time on #61).
- **Review fixes (owner):** a beacon Listen waiting on the clock is cancelled by anything the listener does (a receiver chosen, Pick best, Stop, dial, mode, beacon mode, the drawer), so it can't reopen a receiver after Stop; a slow link settles on its best after one ask again; round trips are timed on the monotonic clock; question times saved by an older build are taken as no later than now.

### Pick context edge cases, round 3 (#61)

**What:** Close the two #61 TODOs "Pick context: trust only what the page could have sent" and "Server clock: edges of the forward-jump fallback".

**Completed:** fix/pick-context-round3 (2026-11-19). How each item closed:
- **Made-up candidates:** each report with context stores `candidatesListed`, how many of its candidates were on the server's public list when the answer arrived. The context is kept either way, so a receiver that left the list since the pick costs nothing; the replay filters (owner: store a listed count).
- **Server-stamped version:** closed with a note (owner). The server can't check the page's version; `createdAt` against the deploy times posted on #61 says which server rules took a row (schema comment, README).
- **Error pile-up and short sleeps:** a re-measure keeps whichever of the time shown and the old offset it agrees with within 2 s, so leftover error never stacks, a short sleep never snaps back onto the lagging clock, and a small forward change by hand (2-3 s, an NTP step) is still corrected (owner D3).
- **Flapping at the edge:** the page switches to the computer's clock past 2 s of drift and back only under 1 s, and takes a response inside that band, so jitter at 2 s can't flap between the clocks (owner D3).
- **Silent switches:** listeners hear every switch between the page's two clocks, so the beacon question re-plans when the clock moves, not only at a re-measure.
- **Stale question after a sleep:** a beacon question whose timer fired too late for the server to take the answer (with 5 s to spare for clock error and the trip) isn't asked; it plans a later turn, with or without a clock switch (a frozen tab).
- **Picks through a jump:** a pick made during a forward jump not yet re-measured keeps its context unless the time then moves before any measurement (a change by hand corrected, or the jump undone), so a pick right after a laptop wake keeps it and a wrong pick time doesn't (owner: drop only if corrected). The page asks for that measurement as soon as it switches clocks, and again every 10 s until one lands (a HEAD to `/api/trpc/clock`, which reaches the tRPC handler so the reply is never a cached page; tRPC answers it with a 204 whose Date header measures), so the correction lands before an answer (owner: re-measure on a switch, retried per D3). Offline, the context of a pick made through a forward change by hand can still go out with the computer's time, off by the change: the server's checks can't see it, since the slot is off by the same amount.
- **Listeners:** one that throws can't fail the tRPC call that measured the clock or keep the others from hearing.
- **Version 5:** these change when the page records a pick, so `PICK_CONTEXT_VERSION` is now 5; the server still takes 2 to 4 (owner: post the deploy time on #61).
- Left for later: the beacon pick after a forward change, the gap timers and two review notes ("Server clock: edges left after round 3").

### Re-measure the server clock after a jump

**What:** Keep the page's server-clock offset right after the computer's clock jumps (sleep and wake, a manual change, an NTP step).

**Completed:** fix/server-clock-monotonic (2026-11-19). How it works (owner: monotonic clock + re-plan):
- **The clock base:** `serverNow()` counts from `performance.now()`, so setting the computer's clock back (by hand or an NTP step) doesn't move it. A forward change looks like a sleep until the next quick response (below).
- **After a sleep:** when the computer's clock and the monotonic clock drift apart by more than 2 s (as when some browsers pause `performance.now()` in sleep), the next response with a round trip under 1 s measures the offset again. It replaces the offset only if it moved by more than 2 s. Until then a forward drift counts from the computer's clock with the last offset, which kept time through the sleep (owner, review: right at once on wake, as before this change); a backward one can't be a sleep and stays on the monotonic clock. A forward change by hand is corrected at that response, and listeners are told.
- **Ordinary visits:** without such a jump, later responses are ignored, so a slow first measurement is never shifted mid-visit. That was the pulled version's bug.
- **The beacon question:** when listeners are told the time moved (an offset replaced, or a forward change corrected), it starts its plan over on the new clock, so it and the band strip work from one clock again. At worst it waits one more turn. Entering the forward fallback isn't announced yet (see "Server clock: edges of the forward-jump fallback").
- **Version 4:** this changes the clock behind a report's `pickedAtMs` and when a beacon question comes after a correction, so `PICK_CONTEXT_VERSION` is now 4. The server still takes 2 and 3 from tabs opened before the deploy (owner: post the deploy time on #61).

### Pick context edge cases, round 2 (#61)

**What:** Close the rare pick-context cases PR #74's reviews noted. None of them lost an answer.

**Completed:** fix/pick-context-round2 (2026-11-19). How each item closed:
- **No-list beacon Listen:** a beacon Listen while the receiver list is missing now drops the earlier choice (`forget`).
- **Away-and-back re-pick:** the hook counts dropped choices. An answer sends its question's snapshot only if nothing was dropped since the question appeared, so a dial move away and back followed by a re-pick no longer revives it.
- **Candidate keys:** the server accepts a candidate only in its canonical spelling (`candidateKeyOk`): lowercase, no trailing dot, compressed IPv6, a port from 1 to 65535 with no leading zero, and unchanged by a URL round trip. Two spellings of one receiver can no longer pass as two.
- **The `pickVersion` null meaning:** the schema comment now says to split null rows by `createdAt` around PR #74's deploy (2026-11-19 02:52:57 UTC, also posted on #61).
- **Version 0 and 1:** both are tested and drop the context.
- **Review fixes:** a run that moves to another receiver counts a drop too, so a chain that leaves the question's receiver and comes back revokes the snapshot. Candidate keys longer than any real one (259 characters) are refused before parsing.
- **Version 3:** these rules change what an answer keeps, so `PICK_CONTEXT_VERSION` is now 3. The server still takes 2 from tabs opened before the deploy and stores it as 2 (owner: post the deploy time on #61).

### Pick context edge cases (#61)

**What:** Close the rare cases where a reception report's Pick best context was dropped or mislabelled, before the #61 replay reads that data. The answer itself was never lost in any of them.

**Completed:** fix/pick-context-edges (2026-11-19). How each item closed:
- **A stale question:** an answer now sends its snapshot only while the hook's choice for that receiver is on the snapshot's frequency.
- **A run that runs out of receivers:** it now clears its choice.
- **A failed start:** it clears the old choice only for beacon Listen; a failed Listen, link or drawer start keeps the playing receiver's still-valid choice.
- **Server checks:**
  - It accepts bare IPv6 candidate keys.
  - It accepts only candidate ports 1 to 65535.
  - It requires beacon context on a beacon answer and no beacon context on any other answer.
  - Its beacon bound is now slot start + 1.5 s, which includes the stream latency.
- **The server-clock offset:** not fixed here. Re-measuring was tried and pulled (owner), and it is now its own TODO, "Re-measure the server clock after a jump".
- **Tests:** the source-label and frequency tests were added.
- **Versions:** each answer now stores `pickVersion` (2), so the replay can tell these answers from PR #73's, which have none, including answers from tabs loaded before the deploy (owner).

**Closed without code:**
- The retry pick time: the owner ruled to keep it.
- One bad key drops the whole context: the owner chose to keep this, since dropping one key would shift rankPos.
- The tuning-correction drop: correct by design (owner).
- Case-variant hosts: these can't happen, because `new URL()` lowercases list hostnames.

### Refresh the bundled EiBi schedule each season

**What:** The `Refresh EiBi snapshot` workflow (`.github/workflows/eibi-snapshot.yml`) runs on 1 April and 1 November, a few days after EiBi's season switches, fetches the new season's file and EiBi's README (transmitter sites, #72) with `pnpm --filter web eibi:snapshot`, and opens a PR if `apps/web/src/server/eibi-snapshot.json` changed. It can also be run by hand from the Actions tab, with or without a season (`a27`).

**Watch for:** a failed run means EiBi hadn't posted the season's file yet; run it again once it has. A PR this workflow opens doesn't start CI by itself (GitHub's rule for its own token): close and reopen it to run the checks. The repo setting "Allow GitHub Actions to create and approve pull requests" must be on. GitHub can disable the schedule in a quiet public repo; see "Check the EiBi snapshot workflow each March and October" above.

### Name the stations in the scan list

**What:** Station names from the EiBi schedule, matched by frequency (within half a kHz), UTC time and day: under the readout, on each Strong signals row and as marks on the receiver's waterfall (UI critique PR 4).

**How:** The web server fetches the season's file once a day (`apps/web/src/server/routers/stations.ts`) and falls back on a bundled copy (`eibi-snapshot.json`, refreshed with `pnpm --filter web eibi:snapshot`); the page matches it locally (`apps/web/src/lib/eibi.ts`). The owner's DX labels are still open, above.

### Amateur-band scan: shelved after the spike

**What:** The amateur half of the band scan (branch `feat/ham-scan`, draft PR #33, labeled do-not-merge): voice, CW and digital rows found by sweeping the ham segments after the broadcast pass.

**Why shelved:** Owner decision, 2026-10-28, after the spike. It fails the agreed pass bar (eng D9) by a wide margin, and every real scan ran 25-48 s against the 15 s cap. The fixes that would help detection (finer frames, holds, broadcaster filtering) each make the sweep slower. Revisiting means a redesign, such as a finer-zoom sweep in the background that doesn't hold up the broadcast list, plus a new spike. Threshold tuning won't get there. Lower-cost alternatives are under Web app: "Quick-tune buttons for the ham bands" and "Show live DX cluster spots for the ham bands".

**Context:** The branch has the service, web, recorder (`record_ham.py --reference`), labeler (`auto_label.py`), scorer (`eval_ham.py`), dial estimator (`voice_dial.py`) and FT8 sync finder (`ft8_sync.py`). The plan and owner decisions are at `~/.gstack/projects/skywave/feat-vercel-deploy-eng-review-20261027-175826.md`.

**Spike run 2026-10-28 (5 public Kiwis: DE, US-WV, US-CA, two in AU; 40 rounds; labels from `scripts/auto_label.py`, pending an ear check of 20 clips):**
- Timing: every scan was over the 15 s cap. Median totals: 24.9 s (WV), 26.4 s (CA), 28.0 s (DE), 36-48 s (AU). Phone frames cost about 0.9 s each (0.4 s to settle plus the 0.5 s hold), CW frames about 0.4 s. In the service the ham pass would come back partial. D5/D13 need reopening.
- Detector vs the bar (displayed rows): voice 15% found, 1.6 false/round; CW 2% found; digital 62% found (91% with the display caps removed). The threshold search never reached the bar, and on the held-out AU receivers it did worse for voice, so `scan.py` keeps its provisional numbers.
- CW: one snapshot per CW frame misses most keyed CW, including stations 30-50 dB up. Replaying the reference frames at the same moment, a 0.5 s hold lifts CW recall from 25% to 40%.
- Voice dial: `scripts/voice_dial.py` finds the true dial from speech harmonics, with no edge rule. 4 of 5 trustworthy USB voices (20m and 17m) tune 0.25-0.53 kHz too low and sound squeaky; the one LSB voice was right.
- False voice rows: AM broadcasters in the shared segments (80m above 3900, 40m above 7200 outside the Americas).
- Owner ear check (20 clips, blind dial versions): automatic voice labels 3/3 real. CW labels under 20 dB were all inaudible (4/4), so the labeler now drops them (`CW_AUDIBLE_DB`); rescored, CW is still 3% found. Digital: 2/4 rows heard as FT8 (it can be present but inaudible; decode the saved slots to settle it). Dial: on the 3 clean SSB voices the owner's clearest version matched `voice_dial.py` (0, +0.3, +0.6 against estimates of -0.04, +0.25, +0.50). Both USB rows tuned too low, one of them a row the labeler also tuned too low, so the shared edge rule is confirmed wrong for USB. Detector voice rows: 2/5 were real ham voices; the others were noise or an AM broadcaster.
- Digital, checked independently: `scripts/ft8_sync.py` finds FT8 by its Costas sync in the saved 15 s slots (the decoder build was blocked). The labeler's digital calls matched the detector's in all 40 slots, so agreement proved nothing. Against sync: all 22 windows the detector called busy held FT8, 20 of them with 3+ signals at -10 dB or better; of the 18 it called quiet, only 1 had that many. Of the two "noise" clips in the ear check, 21074 (CA) really was weak (two faint tones). 7074 (WA) shows about eight clear FT8 tones for 3.5 s, then the gap between slots; worth a second listen.
- Data: the recordings (5 receivers, 40 rounds, clips, FT8 slots), the ear-check answers and the analysis helpers (threshold search, same-moment replay) are in `~/.gstack/projects/skywave/ham-scan-spike-2026-10-28/` on the owner's machine (about 130 MB, outside git; its README explains the layout). To get a fresh set, re-record with `record_ham.py --reference`.

**Effort:** (shelved)
**Priority:** -
**Depends on:** -

### Revert the web dial when the service refuses a retune

**What:** When a same-receiver retune fails (the service answers with the current "listening" or "connecting" status), move the web app's dial back to the frequency still playing.

**Why:** Since round 3b the service keeps the old frequency after a failed retune and says so, but the page's dial keeps showing the frequency it asked for, so the dial and the audio disagree until the next move.

**Context:** Accepted in the fix/channel-teardown-followups /ship review (2026-10-25). Since round 3d the service also answers any refused message, while a station still holds its receiver, with "error" and then that station's status (owner D1), which carries `freqKhz` and `mode`; the page's uncoded-error handling also clears the scan list then. `apps/web` (`use-radio.ts`, the status handler).

**Effort:** S
**Priority:** P3
**Depends on:** None

**Completed:** fix/web-dial-revert (2026-10-26). `use-radio` counts, per message, the tunes it sends while the service plays (dial retunes and tunes of the playing receiver) and the statuses that answer them; an uncoded error keeps the count only if the playing status follows it (a refusal's, owner D1), and any other ending, a new connection, Stop or a dropped socket clears it. When every one is answered it publishes the service's tuning (`freqKhz` and `mode`, checked), and the page moves the dial and mode there unless a newer move is queued, so a refused or failed retune puts them back. A refusal's error status still clears the scan list.

### Round 3d: small follow-ups from round 3c's reviews

**What:** (1) `_task_name`'s comments still say a host "can be megabytes long" and that the pump is named "before its host is validated"; `_tune` now caps hosts at 253 characters first, so the 200-character clip is only a backstop (say so, and name the 200 once). (2) `_recv`/`_send` raise the fresh error `from self._broken`, which hides the Kiwi's close frame (`ConnectionClosed`) from tracebacks; add it as a note. (3) `_tune` copies the whole host string (`strip().lower()`) before the 253-character check; check the raw length first. (4) `_end_scan`'s backstop registers every stopping task as a straggler before its wait, so a scan that stops on time logs "has stopped" at INFO; log only the ones still pending after the wait. (5) A same-receiver retune into a new mode whose `Demodulator` fails to build leaves the Kiwi on the new mode's offset while decoding with the old one (owner D7, round 3c: accepted as unreachable while modes are a fixed list; revisit if they become dynamic).

**Why:** Small log, comment and robustness items; none ends audio or leaves a Kiwi channel open.

**Context:** From the chore/round-3c-tidies /ship reviews (2026-10-25); owner D13 chose to ship and record these. `apps/radio/skywave_radio/{session,kiwi}.py`.

**Effort:** S
**Priority:** P4
**Depends on:** None

**Completed:** chore/round-3d-followups (2026-10-25). All five items, plus input hardening from its reviews: `_tune` refuses non-string hosts and modes without stringifying them, overlong hosts, modes and number text before copying or parsing, and odd ports (bool, containers, fractions, `""`, `"0"`; owner D2: strict, while null, absent and the number 0 still mean 8073); a refused message while a station holds its receiver leaves it playing and answers "error" then its status (owner D1); unknown types are echoed clipped; deeply nested or over-long JSON numbers are just bad JSON. Item (5) stays an accepted gap (owner D7), now noted at the demodulator build.

### Round 3c: tests, CI and wording left from rounds 2, 3a and 3b

**What:** (1) Add Python 3.12 to the radio CI matrix (`requires-python` is `>=3.12`, CI runs only 3.13), or raise the floor. (2) Tests: the crash branch of `_run_scan`'s ended-connection guard (a sweep that raises after its connection ended); `handle()`'s catch-all cleaning a bad scan id (bool or missing) to None; a socket with `IDLE_SOCKET_MINUTES=inf` is never idle-closed and its loop doesn't spin. (3) Wording: `_minutes()`'s error text reads as if only for the session limit, but `IDLE_SOCKET_MINUTES` uses it too; the `MAX_SESSION_MINUTES` error reads "at least 1 minute" even for a huge value refused because it overflows in seconds; the comment on the re-check after `kept.fast()` and the Value line of `test_a_stale_scan_does_not_take_a_waterfall_stored_during_fast` still describe the hazard from before `kept`. (4) Test tidies from round 3a: `test_one_address_can_hold_only_so_many_sockets` keeps a needless `expected = EXPECTED` alias, and `test_messages_keep_an_idle_socket_open` repeats the `EXPECTED` dict literally. (5) From round 3b's reviews: two `log.warning` calls for failed tasks lack `exc_info`, and the name-based failure logs (`_task_name`) don't say which receiver; a second cancel landing during `_end_scan`'s backstop wait skips its straggler registration and error reads (sockets are still aborted); `_recv`/`_send` re-raise the same stored `_broken` error object, which rewrites its cause and keeps a reference cycle (raise a fresh `KiwiError` instead); in `_tune`, build the new `Demodulator` before setting `_mode`, so a constructor failure can't leave mode and decoder out of step.

**Why:** (1) A 3.12-only break would ship unseen. (2)-(5) Small gaps in tests, logs and messages; none ends audio or leaves a Kiwi channel open.

**Context:** Left from fix/session-end-order (round 2, owner D4), feat/idle-socket-timeout (round 3a) and fix/channel-teardown-followups (round 3b, 2026-10-25). `apps/radio/skywave_radio/{session,kiwi,config}.py`, `apps/radio/tests/`, `.github/workflows/ci.yml`.

**Effort:** S
**Priority:** P3
**Depends on:** None

**Completed:** chore/round-3c-tidies (2026-10-25). All five items, plus owner decisions from that branch's reviews: D1 a dial that outlives `_dial` drops its socket on arrival and (D9) is cancelled at once; D2 shutdown also waits on running socket handlers, re-checked as each ends (D10), and (D8) on this loop's scan tasks that outlived their stop; D3 every case of those nets tested; D4/D5 a cleanup's failure is logged by whoever would otherwise miss it (an unawaited cleanup itself, or `_await_cleanup` when its handler is cancelled again); D6 a 10 s cleanup wait with a 40 s container stop period, held by a budget test; D10 refused sockets get a bounded close; D11 the idle waterfall reader stops when a cancel comes back as an error; D12 the docs say the exit after the wait is uncapped. Also: hosts over 253 characters are refused, task names carry and escape their receiver, warnings carry tracebacks.

### Finish the session-end follow-ups from round 2's review

**What:** (1) Make `abort()` stop any dial still in flight, not just drop its socket on arrival: check `KiwiConnection._aborted` before the https redial in `connect()`, and cancel an in-flight first dial too (keep a handle on the dial task), so an aborted waterfall never completes a handshake after its slot is freed. (2) Test the crash branch of `_run_scan`'s ended-connection guard (a sweep that raises after its connection ended). (3) In `_run`'s teardown, let a cancel win over a teardown error: log the error instead of replacing the `CancelledError`. (4) Small items from the round-2 re-review: `_stop_scan_tasks`, and `_run`'s teardown, read only the first failed task's exception (a second failure logs "never retrieved"); if the session-limit cancel lands inside a call that turns it into another error (e.g. a send raising `KiwiError("closed")`), the listener sees that error instead of the limit message; `_cancel`'s log line doesn't name the task; no test for `handle()`'s catch-all cleaning a bad scan id (bool or missing) to None; a scan task that outlives `_stop_scan_tasks`' timeout is dropped untracked, so a later failure only shows as "never retrieved" and cancel-swallowing tasks could pile up (keep them in a tracked set with a done callback that logs them); `_run`'s cancelled-teardown path reads teardown errors without logging them; a cancelled teardown leaves `_ending_target` set (harmless while the hold also needs a running pump; clear it); a scan whose connection ended still uses up its IP's sweep slot (`_sweep_times.start` runs before the connection check); `stop()` re-raises a scan task's error after the session did stop, so the listener sees "Something broke" instead of "Stopped." (log it, as `_run`'s teardown does when it has an ending), and the same error escapes `session.close()` in the server as an ASGI traceback; `_paired_waterfall`'s cancelled half-open waterfall closes gracefully where `abort()` would be quicker; the `MAX_SESSION_MINUTES` error reads "at least 1 minute" even for a huge value refused because it overflows in seconds; the comment on the re-check after `kept.fast()` and the Value line of `test_a_stale_scan_does_not_take_a_waterfall_stored_during_fast` still describe the hazard from before `kept` (now: a stale scan must not sweep its own old waterfall after its connection ended). (5) In `_tune`'s same-receiver retune, change `_mode` and the demodulator only after `client.tune()` succeeds, so an unexpected (non-Kiwi) error can't leave the session decoding with a mode the Kiwi never took. On that failure also send the current status back, so the browser's pending tune doesn't stay on "tuning" while audio plays. (6) CI runs only Python 3.13 while `requires-python` is `>=3.12`: add 3.12 to the radio CI matrix, or raise the floor. (7) From the round-3a (idle socket) review: on shutdown, wait (bounded, a few seconds) for the socket cleanups still running in `server.py`'s `cleanups` set, so a cleanup cut off by shutdown still closes its Kiwi cleanly instead of the process exit dropping the TCP connection (owner D6, round 3a); catch a peer that vanished while the idle close frame goes out (uvicorn may raise an `OSError` subclass from `ws.close`, logged as an ASGI traceback; no leak); rate-limit the "refused a socket" warning per address. (8) Test and wording tidies from round 3a: `_minutes()`'s error text reads as if only for the session limit, but `IDLE_SOCKET_MINUTES` uses it too; `test_one_address_can_hold_only_so_many_sockets` keeps a needless `expected = EXPECTED` alias and `test_messages_keep_an_idle_socket_open` repeats the `EXPECTED` dict literally; no test runs a socket with `IDLE_SOCKET_MINUTES=inf` to show it is never idle-closed and the loop doesn't spin.

**Why:** (1) An aborted scan waterfall that gets a redirect can still open one brief extra connection to the volunteer's Kiwi before it's dropped. (2) Without a test, dropping that guard would let a crashed straggler sweep idle against the next connection. (3) A teardown error during a cancel turns a switch into a generic "Something broke".

**Context:** Deferred from the fix/session-end-order /ship review (2026-10-23, owner decision D4) to the next PR. `apps/radio/skywave_radio/kiwi.py` (`connect`, `_dial`, `abort`), `apps/radio/skywave_radio/session.py` (`_run_scan`, `_run`, `_tune`, `_stop_scan_tasks`, `_cancel`, `handle`), `.github/workflows/ci.yml` (6). None ends audio; (1) can briefly hold one Kiwi connection (a single handshake) after its slot is freed, and only when a scan swallows its cancel or the Kiwi redirects to https. Items (4)-(6) are small follow-ups from the round-2 re-reviews.

**Effort:** S
**Priority:** P2
**Depends on:** None

**Completed:** fix/channel-teardown-followups (2026-10-25). `abort()` cancels an in-flight dial and blocks the https redial; a cancel after a dial finished drops its socket; a retune send that times out gives the connection up (owner D1, round 3b) and other failures keep the old frequency, with mode and demodulator changed only after the send and the current status sent back; a cancel (Stop, switch, limit) wins over teardown errors, including errors a cancel turns into; every teardown and scan error is read and logged; stragglers are tracked once; `stop()` logs pump and scan errors and still answers "Stopped."; shutdown waits up to 5 s in total for socket cleanups, with uvicorn `--timeout-graceful-shutdown 15` and compose `stop_grace_period: 30s` (owner, round 3b) and a test that the budget fits; a vanished browser's close is quiet; refusal warnings are throttled per address. Items (2), part of (4), (6) and (8) moved to "Round 3c".

### Close or time out a browser socket after its session ends

**What:** Close the browser WebSocket, or give it an idle timeout, once its session is stopped or errored and nothing new is tuned.

**Why:** `/ws` keeps `serve()` waiting on `ws.receive()` until the browser leaves; Stop and the session limit end only the Kiwi side. A client can open many sockets that never take a slot and hold them indefinitely, using file descriptors and memory.

**Context:** Raised by Codex in the fix/slot-freed-flake /ship adversarial review (2026-10-23); not measured. `apps/radio/skywave_radio/server.py` (`listen`). The web app reuses one open socket across tunes (`use-radio.ts`), so a timeout must be long enough not to drop a listener who pauses between stations, and the page must reconnect cleanly if it does.

**Effort:** S
**Priority:** P2
**Depends on:** None

**Completed:** feat/idle-socket-timeout (2026-10-25). A browser socket with no session playing and no message for `IDLE_SOCKET_MINUTES` (default 10, checked at startup) is closed with code 4000; the close frame is bounded, the idle clock runs from the later of the last message and the session's end, and the page treats 4000 as a quiet hang-up, resending a Listen that crossed it with the newest dial. One public address (IPv6 by /64) can hold at most `MAX_SOCKETS_PER_IP` sockets (default 8); the next is refused with 4001, which the page explains. Private and unknown addresses aren't counted, so an untrusted proxy can't turn the cap into a site-wide lockout. A socket's count is released once, before its idle close frame or in a shielded cleanup that always closes the session, even if the handler is cancelled mid-cleanup. Owner decisions D1-D7 (round 3a).

### End sessions cleanly when cleanup itself goes wrong

**What:** Make every session end (switch, Stop, time limit, connect timeout) survive a cleanup error and leave no Kiwi socket open behind a freed slot: (1) a switch that fails with an unexpected error sends an error status and keeps the browser socket instead of dropping it; (2) `KiwiConnection.close` logs and swallows non-cancel errors after it aborts (it re-raises them today); (3) a band scan cancelled mid-handshake keeps its half-open waterfall where `_end_scan` can close it, so the slot can't free while that waterfall is still closing; (4) reword `_tune`'s except-branch comment to cover cancellation, a failed close and unexpected errors.

**Why:** Each is a rare way for a listener to be dropped with no message, see a misleading "Something broke", or for a volunteer's Kiwi to carry one connection over the limit for up to `CLOSE_TIMEOUT_S`.

**Context:** Deferred from the fix/slot-accounting /ship review (2026-10-23) to round 2, which reworks session-end order. (1) `handle()` catches only `BadRequest`, so the error escapes `serve()`. (2) `apps/radio/skywave_radio/kiwi.py` `close()`; update `test_a_close_that_fails_still_drops_the_socket`. (3) `_paired_waterfall` holds the connecting waterfall in a local; test by holding `waterfall.connect()` and cancelling the session mid-switch. Also bound the wait for a cancelled scan (`_end_scan`'s `_cancel(self._scan)` has no timeout).

**Effort:** M
**Priority:** P2
**Depends on:** None

**Completed:** fix/session-end-order (2026-10-23). (1) `handle()` turns an unexpected error from a tune, Stop or scan into an error status and keeps the socket; `ClientGone` and cancels still propagate. (2) `KiwiConnection.close` aborts, logs and swallows non-cancel errors. (3) When ending is cancelled while a scan stops, `_end_scan` waits (up to `SCAN_STOP_TIMEOUT_S`) for that scan to close its half-open waterfall before the pump ends; the normal wait for a cancelled scan is bounded too, with a warning. (4) Comment rewritten. Tests: failed close on switch and Stop, half-open waterfall, stuck scan, close that fails. A scan that never stops can't keep its waterfall either: `_paired_waterfall` records the handshaking waterfall in `self._connecting`, and `_end_scan` calls `KiwiConnection.abort()` on it (open, mid-close or still dialing; `test_abort_reaches_a_socket_that_is_still_closing`, `test_abort_drops_an_open_or_still_dialing_socket`). Scan writes are tied to the connection that started them, and a tune for the receiver a session is still ending on is held until its status goes out (`test_a_tune_while_the_session_ends`).

### Don't refuse a reconnect in the 2 s after "Stopped"

**What:** Let a listener who reconnects on a new socket right after "Stopped" or an error get a slot: either send the terminal status after the Kiwi close and slot release, or add a "ready to reconnect" signal.

**Why:** `_run` sends "stopped" and then closes the Kiwi (up to `CLOSE_TIMEOUT_S`, 2 s) before the slot frees. On a full service, a reload or second tab in that gap gets "at its listener limit". Same-socket retunes are fine: they take the slot over.

**Context:** Both reviewers in the fix/slot-freed-flake /ship (2026-10-23). Sending the status later delays "Stopped" by up to 2 s after the audio has already ended, so decide which the listener should see first. `apps/radio/skywave_radio/session.py` (`_run`, `_pump_done`).

**Effort:** S
**Priority:** P3
**Depends on:** None

**Completed:** fix/session-end-order (2026-10-23). `_run` builds its terminal status (still naming the receiver), closes the Kiwi and the scan's waterfall side by side, frees the slot itself, then sends it. Worst case with stalled receivers mid-scan is about 4.5 s (`SCAN_STOP_TIMEOUT_S` = `CLOSE_TIMEOUT_S` + 0.5, then the waterfall close); normally milliseconds. `test_terminal_status_waits_for_the_close_and_the_free_slot`; `test_slot_freed_when_session_hits_time_limit` no longer needs to wait for the slot.

### End a session at its time limit even when the receiver goes quiet

**What:** Enforce `MAX_SESSION_MINUTES` with its own timer, not only when `client.blocks()` yields.

**Why:** The limit is checked per block, so a receiver that stops sending just before the limit keeps the session (and the volunteer's channel) until `blocks()` times out, up to about one receive timeout (~10 s) past the limit.

**Context:** Raised by Codex in the fix/slot-freed-flake /ship adversarial review (2026-10-23). `apps/radio/skywave_radio/session.py` (`_run`), `kiwi.py` (`blocks`). Small overrun; matters only for broken or hostile receivers.

**Effort:** S
**Priority:** P3
**Depends on:** None

**Completed:** fix/session-end-order (2026-10-23). The listening loop runs under `asyncio.timeout(MAX_SESSION_MINUTES)`, so a quiet receiver ends at the limit. `test_session_limit_ends_a_session_whose_receiver_went_quiet`.

### Don't free a slot while a cancelled switch's old Kiwi is still closing

**What:** When a receiver switch is cancelled while it waits for the old pump to stop, release the listener slot only once the old pump has finished, not in `_tune`'s `except BaseException` branch.

**Why:** In `ListenSession._tune` with `handing_over`, `stop(None)` waits on the old pump, which may be in its `finally` awaiting `client.close()` (up to `CLOSE_TIMEOUT_S`). If the caller is cancelled there (the browser leaves, or `server.py` gives up on a stalled browser), the slot is released at once while the old Kiwi connection is still open. Until the handler's `session.close()` aborts it, another listener can take the slot, putting a volunteer's Kiwi one connection over the limit.

**Context:** Found by the fix/slot-freed-flake /ship adversarial review (2026-10-23); reproduced by `test_cancelled_switch_keeps_the_slot_until_the_old_kiwi_closes`. One shape: hand the release to the old pump's done callback instead of releasing in the except branch. Tests: extend `test_slot_stays_held_until_the_kiwi_connection_closes` (held `close()`, assert `slots.active == 1` until it finishes) from the time-limit path to Stop, a `KiwiError` and a cancelled switch; `test_leaving_mid_switch_starts_no_new_pump` shows how to cancel mid-switch.

**Effort:** S
**Priority:** P2
**Depends on:** None

**Completed:** fix/slot-accounting (2026-10-23). A switch cancelled while the old pump closes now hands the slot's release to that pump's own end (`add_done_callback`, which also fires for a pump that already finished), so the slot frees once, after the old Kiwi connection has ended. Tests: `test_cancelled_switch_keeps_the_slot_until_the_old_kiwi_closes` (fails on the old code: the slot was free while the old channel was still open), and the slot-order test now covers the time limit, Stop and a Kiwi error.

### Make a double slot release loud

**What:** Guard `Slots.release()` so `active` can't go below zero (assert, or clamp and log).

**Why:** No path double-releases today, but if one ever did, `active` would go negative, the service would admit more listeners than `MAX_SESSIONS` (more volunteer channels than the limit) and `/healthz` would report a negative count, all silently.

**Context:** fix/slot-freed-flake /ship adversarial review (2026-10-23). `apps/radio/skywave_radio/session.py` (`Slots`). An assert could end a live session if it fires; a clamp plus `log.error` keeps listening but hides the over-admission until someone reads the log.

**Effort:** S
**Priority:** P3
**Depends on:** None

**Completed:** fix/slot-accounting (2026-10-23). Clamp plus `log.error`, chosen over an assert so a bookkeeping bug never ends a listener's audio. `test_releasing_a_free_slot_never_goes_below_zero`.

### Fix the flaky slot-freed-at-time-limit test

**What:** Find why `tests/test_server.py::test_slot_freed_when_session_hits_time_limit` sometimes sees the second session end in `error` instead of `listening`, and fix the test or the service.

**Why:** It failed once in the full radio lane on 2026-10-23 (branch `feat/design-pass`, which changes nothing in `apps/radio`) while the web suite ran in parallel; 5 solo reruns passed. A timing flake there could also hide a real bug where a session at its time limit doesn't free its slot, which would hold a volunteer's Kiwi channel.

**Context:** Failure: `assert second[-1]["state"] == "listening"` → `AssertionError: assert 'error' == 'listening'` at `tests/test_server.py:423`, right after `first[-1]` was `stopped` with "session limit". Reproduce under CPU load (run `pnpm test:web` and `pnpm test:radio` together).

**Effort:** S
**Priority:** P0
**Depends on:** None

**Completed:** fix/slot-freed-flake (2026-10-23). The test, not the service. `ListenSession._run` sends "stopped" before its `finally` closes the Kiwi connection (up to `CLOSE_TIMEOUT_S`, 2 s), and the slot is freed only after that, in `_pump_done`; the test tuned a second socket on seeing "stopped" and, under load, got "at its listener limit". Holding the slot while the volunteer's channel is still closing is correct. The test now waits with `wait_for_free_slots` before the second tune. With the close slowed by 0.5 s the old test failed 3 of 3 and the new one passed 5 of 5; with slot release disabled both fail 5 of 5, now with "the listener slot was never freed". The /ship review also added `test_slot_stays_held_until_the_kiwi_connection_closes`, which holds `close()` open and checks the slot stays taken until it finishes (it fails 3 of 3 when the release is moved ahead of the close).

### Give the remaining phone controls a 44 px tap target

**What:** On phones, give these controls at least a 44 px tap target, as feat/phone-polish did for inline links: the Listen/Stop button (`.power`, `.power-on`), the mode segments (`.mode span`), the presets Save button (`.presets-save button`), the preset delete ✕ (`.preset-delete`, 32 px) and the receiver table's choose buttons (`.receiver-choose`, 6 px vertical padding).

**Why:** The ≤520px block (`apps/web/src/app/globals.css:1276`) and the coarse-pointer block (`globals.css:1332`) set `min-height: 44px` only on `.pick-best`, `.link-button`, table header buttons and the map card controls. The five above get no such rule, so on a phone the main controls are smaller than the links around them. Found while writing DESIGN.md (listed there under Layout › Known gaps); feat/phone-polish being marked complete does not cover them.

**Context:** Mode segments sit in one row, so taller padding must not wrap the group at 320 px. The preset delete ✕ is round, so grow its hit area (padding or a pseudo-element) rather than the visible circle. `.receiver-choose` fills a table cell, so its extra height adds to every row's height. Check at 320 and 390 px, then remove the item from DESIGN.md's Known gaps.

**Effort:** S
**Priority:** P3
**Depends on:** None

**Completed:** feat/design-pass (2026-10-22). Under `@media (max-width: 520px), (pointer: coarse)`: `.power` (Listen/Stop), presets Save and `.receiver-choose` get `min-height: 44px`, the mode segments 10px vertical padding, and `.preset-delete` a 44px hit area from a `::before` 6px outside its 32px ✕. Removed from DESIGN.md's Layout › Known gaps.

### Write a DESIGN.md for the web app

**What:** Run `/design-consultation` to write `DESIGN.md` from the tokens and components in `apps/web/src/app/globals.css`, including the receiver map's `--map-*` tokens.

**Why:** skywave's look (enamel teal, glass dial, brass, amber lamp, Barlow Condensed + Atkinson Hyperlegible) exists only as CSS variables, so each design review has to reverse-engineer it.

**Context:** Raised by the receiver map design review (2026-10-20), which calibrated against `globals.css` because no DESIGN.md exists.

**Effort:** S
**Priority:** P3
**Depends on:** None (better after the receiver map adds its tokens)
**Completed:** docs/design-md (2026-10-21). DESIGN.md in the open DESIGN.md format (`gstack-design-md check` reports spec, tokens resolve with no errors): every `:root` color including the `--map-*` tokens, the two faces and the sizes in use, radii, the spacing values the CSS actually uses, key components, and Do's and Don'ts the code follows. It documents what exists; inconsistencies (stray hex colors, Barlow weights that aren't loaded, uneven brass-pill padding, phone controls without 44 px targets, drift from the map design record) are listed under Known gaps rather than resolved.

### Keep a dial move made mid-switch when the connection drops

**What:** When the radio service connection drops while a switch waits on audio, the switch reconnects and tunes the frequency from the click, losing a dial move made in between. Keep the newest tuning through the drop.

**Why:** `tune(B@f1)` stalls in `ensureAudio()`, the dial sends `retune(B@f2)`, then the socket closes. `onclose` calls `setTuningBoth(false)`, which clears `pendingRef`. When audio resumes, `tune()` opens a new socket and sends `pendingRef.current ?? t`, which is B@f1. The dial shows f2 while the radio plays f1. "Lost the connection" shows only until the new socket's answer replaces it. The next dial move corrects it. It's the same kind of desync as "Don't let a late tune undo a dial move made mid-switch" (P2, done), but it needs a dropped connection during a stalled audio resume, so it's rarer.

**Context:** Found while adding the per-socket retune test in feat/web-follow-ups (2026-10-21). That test (`use-radio.test.ts`, "still tunes on a new socket when the one a dial move went out on dropped") checks only that a tune goes out on the new socket, not its frequency. `pendingRef` is both the "awaiting an answer" marker and the tune's payload. Keep the newest tuning in its own ref that only `tune`/`stop` reset, then extend that test to expect `freqKhz: 7_100`.

**Effort:** S
**Priority:** P3
**Depends on:** None
**Completed:** fix/dial-move-on-drop (2026-10-21). `use-radio` keeps the tune's payload in its own `latestRef`, set by `tune`, updated by a same-receiver `retune`, and cleared only by `tune` and `stop`; `pendingRef` stays the "awaiting an answer" marker that a dropped socket clears. The per-socket test now expects the new socket to get `freqKhz: 7_100`; it got 10000 before the fix.

### Give inline buttons a usable tap target on phones

**What:** On phones, make the inline text buttons (`.link-button.inline`) easy to tap without breaking the sentences they sit in.

**Why:** The mobile breakpoint gives buttons `min-height: 44px` (`apps/web/src/app/globals.css:1297`), but `.link-button.inline` resets it to `0` (`globals.css:1303-1304`), so inline buttons are 24 px tall. That includes the map overlay's Retry map, Browse receivers and "Reload page (stops the radio)", and the picker's Try again. Measured at 320 and 390 px wide in a local check after feat/web-follow-ups (2026-10-21).

**Context:** Raising the height on inline text would push line spacing apart. Options: extra padding with a matching negative margin so the hit area grows but the text doesn't move, or making the map overlay's actions block-level buttons (they aren't running prose). The overlay is a fixed 220 px tall on phones (`.map-overlay`, `--map-height`); check it still fits.

**Effort:** S
**Priority:** P3
**Depends on:** None
**Completed:** feat/phone-polish (2026-10-21). Inline buttons keep `min-height: 0` on phones but get `padding-block: 10px` with `margin-block: -10px`, so the tap target is 44 px while the sentence keeps its line spacing (measured at 320 and 390 px: buttons 44 px, text lines unmoved, the map overlay still fits). The same PR folds the map attribution on maps 640 px wide or narrower the first time it opens, as MapLibre does on the first drag; the "i" button still opens it.

### Small receiver-table follow-ups from PR 2a review

**What:** (1) "Show all N" should `adopt()` the new list like the other row-shaping controls. (2) The held table's "fetched N ago" freezes when a poll returns identical rows (react-query keeps the `receivers` reference); refresh `view.fetchedAt` silently. (3) The credit's age still subtracts the server's `fetchedAt` from the browser clock; use `ageMs` like the poller. (4) `validPort` accepts `0x1F90` and `1e3`; require digits.

**Why:** Each is a small inconsistency left after the steady-rows work; none breaks listening.

**Context:** Codex structured + Claude adversarial passes, PR 2a /ship (2026-10-21). Also noted there and judged fine: Pick best ranks the newest list while the table is held (it should use the freshest data).

**Effort:** S
**Priority:** P3
**Depends on:** None
**Completed:** feat/web-follow-ups (2026-10-21). All four, plus two found on the way: the "list isn't answering" note had the same clock mix-up as the credit, and a held table now keeps the age of the last poll that confirmed its rows instead of the age it was first shown with. Every list age is now the server's `ageMs` plus this browser's time since the answer.

### Let Pick best move past a receiver that refuses after audio starts

**What:** Keep Pick best's run open for a short while after "listening", so a `no_apps` refusal in that window moves on to the next receiver with its note.

**Why:** Pick best finishes on "listening" (`apps/web/src/lib/use-pick-best.ts`), but a receiver whose owner allows no apps (`ext_api=0`) plays for about 10 s before it refuses (live probe 2026-10-21: 213 blocks, then `no_apps` at 10.8 s). The list hides these receivers, so Pick best only lands on one when an owner changed the setting since the list was fetched; the listener then sees the right error but has to pick again by hand.

**Context:** Found by the fix/ext-api-receivers /ship review. The window would need to cover about 15 s and must not resume a run the listener has since replaced (the `host`/`port` check on statuses). Test with a status sequence `listening` → `error no_apps` in `use-pick-best.test.ts`.

**Effort:** S
**Priority:** P3
**Depends on:** None
**Completed:** feat/web-follow-ups (2026-10-21). On "listening" the run looks finished but keeps a 15 s watch (`WATCH_MS`) on that receiver; a `no_apps` from it moves on to the next candidate that covers the dial, with its note. Dial and mode retunes of that receiver keep the watch (the refusal is about the receiver); any other status, choosing another receiver, a new run or the timer ends it.

### Show progress when Try again is pressed

**What:** While a user-started list retry runs with no list yet, show it next to the still-mounted Try again button (label or `aria-busy`), not on background polls.

**Why:** With `retry: false`, pressing Try again changes nothing on screen until the fetch settles, and an identical failure isn't re-announced. A "Trying again…" note that replaced the button (tried in PR 2a) dropped keyboard focus and re-announced every 15 s poll.

**Context:** PR 2a /ship final review (2026-10-21). Track a local "manual retry" flag rather than `list.isFetching`.

**Effort:** S
**Priority:** P3
**Depends on:** None
**Completed:** feat/web-follow-ups (2026-10-21). The failure line keeps the same Try again button through every retry and poll (react-query puts a query with no data back to pending on each refetch, so the failure now keys on `errorUpdatedAt`). A retry you start swaps the sentence for "Trying again…" and sets `aria-busy`; the sentence coming back announces a repeat failure. Polls never show it.

### Don't let a late tune undo a dial move made mid-switch

**What:** In `use-radio`'s `tune()`, skip the final `ws.send` when this generation's tune was already answered (the service named the pending receiver), or keep the latest Tuning in a ref that only `tune`/`stop` reset.

**Why:** With the socket open, `tune(B@f1)` can stall in `ensureAudio()` (a suspended audio device, common on phones). A dial drag then sends `retune(B@f2)` at once; the service answers for B, which ends the tune and clears `pendingRef`. When audio resumes, `tune()` sends its own `t` (B@f1), so the radio plays f1 while the dial shows f2, with no error. The next dial move corrects it.

**Context:** Found by the final Claude adversarial pass in PR 2a's /ship (2026-10-21) after the review cycle cap; deferred by decision 9ddd7713. `pendingRef` is cleared in `setTuningBoth(false)`, which made it both the "awaiting answer" marker and the retune payload. Natural home: PR 2b, which touches this hook.

**Effort:** S
**Priority:** P2
**Depends on:** None
**Completed:** receiver map PR 2b (2026-10-21)

### Back: keep the right target through Stop, refusals and new dial flags

**What:** Rework the Back target in `apps/web/src/app/page.tsx` (`heard` history and `backTo`) so it handles three cases it gets wrong today.

**Why:** Stop pressed while a switch is still connecting (or just failed) makes Back disappear or jump two receivers back, because the idle branch always returns `previous`. A receiver reached again later from the list or over https keeps the flags it was first dialed with, so Back can redial it the old way. And after a refused (`no_apps`) receiver is dropped from the history and then plays again, Back can offer the receiver just stopped.

**Context:** Deferred from the receiver map PR 1 /ship review (Codex structured P2, Codex adversarial, Claude adversarial; 2026-10-21); fix at the start of PR 2, which adds Back to the map card and the map's "last" ring. Likely shape: treat the receiver in the fields as "shown" when idle (so Stop mid-switch keeps pointing at the one left), refresh `fromList`/`secure`/`label` when a receiver plays again, and never promote `previous` to `last` when they are the same receiver. Also decide whether Back should name a host-less failure (service drop) as a retry or fall back to `previous`, and whether the status line should name the receiver it is connecting to. Tests in `page.test.tsx` next to the existing Back tests.

**Effort:** S
**Priority:** P2
**Depends on:** None
**Completed:** receiver map PR 2a (2026-10-21)

### Don't stall on an error code this build doesn't know

**What:** In `use-radio.ts`, decide whether an error ends a pending tune from the sanitized code (`KNOWN_CODES`), not the raw one.

**Why:** A rejected tune names the old receiver. If a newer radio service sends a code this web build doesn't know, the status is shown as uncoded but the pending-tune check still treats it as coded, so the page stays on "Connecting…" with locked fields until Stop.

**Context:** Deferred from the receiver map PR 1 /ship review (Claude adversarial + Codex structured P3, 2026-10-21); only reachable when the service ships a new code before the web app, which the README's deploy order rules out for codes so far. One-line fix at `const rejected = …` plus a test with an unknown code naming the old receiver.

**Effort:** S
**Priority:** P2
**Depends on:** None
**Completed:** receiver map PR 2a (2026-10-21)

### Time out a radio-service connection that never opens

**What:** Give `ensureSocket()` in `use-radio.ts` its own connect deadline (say 10 s) that fails the tune with the existing "Can't reach the radio service" error.

**Why:** A tune now shows "Connecting…" and locks the fields from the click. If the radio service's address silently drops packets, the WebSocket stays in CONNECTING until the browser's own network timeout; Stop works, but nothing tells the listener the service is unreachable.

**Context:** Deferred from the receiver map PR 1 /ship review (Codex adversarial, 2026-10-21). Close the half-open socket on timeout and keep the generation guard so a late open can't revive it. Test with a `FakeSocket` that never opens and fake timers.

**Effort:** S
**Priority:** P2
**Depends on:** None
**Completed:** receiver map PR 2a (2026-10-21)

### Keep table rows still while the list refreshes

**What:** Hold the receiver table's row order (and filtered set) steady when a background refetch delivers a new list, until the listener changes sort, filter or search, or presses a "List updated" control.

**Why:** The list is now polled while the table is open. Default order and "Has a free slot" depend on listener counts, so a refresh can move rows just before a click and the click lands on a different receiver than the one aimed at.

**Context:** Deferred from the receiver map PR 1 /ship review (Claude adversarial, 2026-10-21). The Night sort already freezes its order (`sortSun` in `ReceiverPicker.tsx`); extend that idea to the whole order. Fold in the polling follow-ups from the same review: each poll re-downloads the whole list (a small "has it changed?" query or an `unchanged` reply would make repeat polls cheap), and a viewer clock 15-16 minutes ahead of the server polls every 15 s (have the server send the copy's age instead of comparing two clocks).

**Effort:** M
**Priority:** P2
**Depends on:** None
**Completed:** receiver map PR 2a (2026-10-21)

### Keep dial changes made while a first connection starts

**What:** Send the newest frequency and mode once a tune that started from idle or an error is answered, instead of dropping dial, readout, preset and mode changes made in that window.

**Why:** `sendRetune` (`apps/web/src/app/page.tsx`) only sends while the status is connecting or listening, but `tune()` waits on audio setup and the socket first, which can take seconds on a cold start. The page already shows that window as "Connecting…", so the service then connects on the old frequency while the readout shows the new one.

**Context:** Deferred from the receiver map PR 1 /ship review (red team pass 3, 2026-10-21); fix at the start of PR 2. Either read the latest freq/mode right before `ws.send` in `use-radio`'s `tune()`, or send one retune when the pending receiver's first status arrives and it differs from what was sent. Test: start a tune with audio setup stalled (`workletReady`), move the dial, then check the tune or the follow-up retune carries the new frequency.

**Effort:** S
**Priority:** P2
**Depends on:** None
**Completed:** receiver map PR 2a (2026-10-21)

### Don't leave a port-0 tune stuck on "Connecting…"

**What:** Normalize a typed port of 0 (or anything outside 1-65535) to the default port, or reject it, before tuning.

**Why:** The field and `parseReceiver` accept `0`; the service quietly dials 8073 (`int(port or DEFAULT_PORT)` in `session.py`) and reports port 8073, so `use-radio`'s pending-receiver check never matches. The receiver plays while the page shows "Connecting…" with the fields locked, and it's never saved or offered as Back.

**Context:** Deferred from the receiver map PR 1 /ship review (red team pass 3, 2026-10-21); fix at the start of PR 2. Fix in `normalizeReceiver`/`listen` in `page.tsx` (or make the service reject port 0 with a BadRequest). Test: type `host:0`, Listen, deliver `listening` on 8073, and check the page leaves the connecting state.

**Effort:** S
**Priority:** P2
**Depends on:** None
**Completed:** receiver map PR 2a (2026-10-21)

### Give Pick best's fallback the old receiver's real scheme and list tag

**What:** When Pick best returns to the receiver that was playing before it started, dial it with that receiver's own `secure` and list tag.

**Why:** `provenance` (`apps/web/src/app/page.tsx`) only knows the receiver the page is tuned to. If Pick best starts in the moment after a table or Back click, before the service answers, the fallback is the old receiver but the page is already tuned to the new one, so the old one is dialed as typed and insecure: an https-only receiver fails over ws://, and a list receiver loses its public-only rule when `ALLOW_PRIVATE_HOSTS` is on.

**Context:** Deferred from the receiver map PR 1 /ship review (red team pass 3, 2026-10-21); fix at the start of PR 2. Look the fallback up in the page's Back history (`heard.last` / `heard.previous`) before defaulting. Test in `page.test.tsx`: secure receiver A playing, click a list receiver, start Pick best before any status, fail every candidate, and check A is redialed with `secure: true`.

**Effort:** S
**Priority:** P2
**Depends on:** None
**Completed:** receiver map PR 2a (2026-10-21)

### Find out why some Kiwis send `too_busy=0` ten seconds in

**What:** Work out what `too_busy=0` means and whether `KiwiClient._handle_msg` should treat it as "full".

**Why:** In a 2026-10-21 probe, receivers with free slots sent `too_busy=0` about 10 s after connect, with audio flowing and with or without keepalives, and listeners got "is full (0 channels in use)".

**Completed:** fix/ext-api-receivers (2026-10-21). It's the owner's `ext_api` setting: how many connections may come from anything but the Kiwi's own web page. At 0 the Kiwi plays for about 10 s, sends `too_busy=0` and closes, even if we ignore the message (6 of 6 receivers matched; same owner, g8ure:8076 with `ext_api=4` kept us, g8ure:8071 with 0 kicked us). That was 143 of 873 online receivers. The list now drops `ext_api=0` entries (a missing field stays listed), and `too_busy=0` says the receiver only allows its own web page. Other values now read "N listeners max", which is what the number means in the Kiwi's own client, not channels in use. It gets its own error code, `no_apps`; deploy the web app before the radio service for it, so the list stops offering these receivers first. Pick best moves past such a receiver even after audio starts (see "Let Pick best move past a receiver that refuses after audio starts", completed).

### Send Kiwi keepalives from their own task

**What:** Move `SET keepalive` out of the receive loop in `KiwiClient.blocks()` into a task that runs once a second regardless of what the caller is doing.

**Why:** Keepalives only go out when a SND frame is processed. While the session is stuck sending to a stalled browser (up to `SEND_TIMEOUT_S`, 15 s), none go out, and the Kiwi may drop a healthy receiver.

**Context:** Raised by the Codex adversarial review of feat/stream-hardening.

**Closed without a change (2026-10-21):** measured. With audio flowing and no keepalives, f4kiy.ddns.net:8073 dropped us at 61.3 s and 60.7 s, and wessex.zapto.org:8073 at 61.1 s. With keepalives, wessex stayed connected for the full 150 s. A Kiwi tolerates about 60 s without a keepalive, and the session ends after a 15 s browser stall (`SEND_TIMEOUT_S`), so the stall can't cost us the receiver. Reopen if `SEND_TIMEOUT_S` goes above about 45 s.

### Don't time out a frame that's already queued at the deadline

**What:** When `KiwiClient.blocks()` reaches its deadline, take a frame the socket has already queued before raising "stopped sending audio".

**Why:** Once the window has run out, `blocks()` calls `asyncio.wait_for(self._recv(), 0)`, and Python raises `TimeoutError` even when the coroutine could finish at once (checked on 3.13). A receiver right at the 10% audio floor can be dropped for a frame it sent in time, when our own work (a keepalive send, parsing) used up the last of the window.

**Context:** Found by the Codex structured review of feat/stream-hardening (P2) and deferred so that ship didn't hit its 3-cycle review cap. The wait is in `blocks()` (`apps/radio/skywave_radio/kiwi.py`). One way: on a zero or negative remaining time, try one more `_recv()` with a tiny timeout before raising. Test with a FakeKiwi whose last good frame lands just as the window ends.

**Effort:** S
**Priority:** P2
**Depends on:** None

**Completed:** fix/queued-frame-deadline (2026-10-20). `blocks()` reads with `asyncio.timeout`, so a queued frame is taken; past the deadline only that one frame counts, and it must bring the window up to the floor or the stream times out (an unlimited grace would let a receiver that already missed its window keep trying). Only a frame websockets has already queued counts, and it may have arrived during our own work. The reviews also found and fixed: an overdue status frame was handled before timing out, so an `audio_rate` MSG could make us send to a Kiwi that stopped reading; and the window reset had moved ahead of the keepalive, charging our send time to the receiver's next window. `.gstack/pregate.json` now names the radio test files, since pregate reads its `dependencies` values as literal paths and the old globs selected nothing.

### Halve stream bandwidth with int16 audio

**What:** Send audio frames as int16 (and optionally spectrum rows as uint8 dB) instead of float32.

**Why:** Cuts per-listener bandwidth from 556 kbit/s (measured 2026-10-20, ~250 MB per listening hour) to 238 kbit/s. Matters most for metered/mobile listeners or a higher `MAX_SESSIONS`.

**Context:** Binary frames are built in `ListenSession._run` (`AUDIO_TAG` / `SPECTRUM_TAG`, `apps/radio/skywave_radio/session.py`) and decoded in `handleBinary` (`apps/web/src/lib/use-radio.ts`). Agreed design (eng review 2026-10-20): new tags so old tabs go silent instead of playing noise. `0x03` is int16 LE audio scaled by 32767. `0x04` is a float32 LE `bottom` dB (row 20th percentile minus 20) followed by 512 uint8, dB = bottom + v × 0.5, clamped. The browser keeps decoding `0x01`/`0x02` too, so deploy the web app first for this change. Extend `test_server.py` and the existing `use-radio.test.ts`.

**Effort:** M
**Priority:** P2 (scheduled)
**Depends on:** None

**Completed:** feat/compact-stream (2026-10-20). Measured 556 → 238 kbit/s per listener.

### Harden the stream against broken receivers and bad frames

**What:** Close the edge cases the feat/compact-stream reviews left open: deadlines for receivers that stop sending usable audio, size and range caps in the browser decoder, and two test gaps.

**Why:** Each needs a broken or hostile receiver, a corrupted radio service or rare timing, so none affects working receivers today. But a bad receiver can still hold one of the `MAX_SESSIONS` listener slots for the full session limit, and a bad frame can still stall a tab.

**Context:** All raised by the /ship reviews of feat/compact-stream and deferred on 2026-10-20 so the PR could land:
- `KiwiClient.blocks()` (`apps/radio/skywave_radio/kiwi.py`) restarts its timeout on every frame, so a receiver that sends MSG frames but no SND blocks never times out. Track the last SND frame there (this predates the branch).
- The empty-block deadline in `ListenSession._run` (`session.py`) can be dodged with 1-sample blocks. A minimum sample rate (samples per second over a window) would catch that. Also measure it from the last real audio after the sends finish, not before: a 10-15 s browser stall followed by an empty block currently blames a healthy receiver.
- `handleBinary` (`apps/web/src/lib/use-radio.ts`) has no upper bound on an audio frame's size, and checks only that a spectrum row's base is finite, not the decoded values. (Correction from the eng review: a base near the float32 maximum does *not* overflow; it stays huge and finite, and drags the waterfall's floor for minutes.)
- `test_receiver_sending_only_empty_blocks_times_out` would hang until the 60-minute session limit if the deadline regressed. Give it a short `max_session_minutes`. Add a test that the deadline resets after real audio (FakeKiwi sending an empty block every Nth frame).

**Effort:** M
**Priority:** P2
**Depends on:** None

**Completed:** feat/stream-hardening (2026-10-20). One silence deadline in `KiwiClient.blocks()` (10% of each window must be audio; caller time excluded; MSG frames don't count), sends to the Kiwi time out, browser skips audio over 2**18 samples and spectrum rows with values outside ±300 dB in both formats, pytest-timeout guards the suite. The reviews also found and fixed: a status-only receiver skipped the session limit entirely; closing a Kiwi that stopped reading hung in websockets' drain and kept the slot (close is now bounded and aborts); a retune while the ended session closed got no answer; and switching receivers as the tab closed could dial the new receiver for nobody (`stop()` swallowed its caller's cancel).
