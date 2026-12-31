/**
 * What's new on skywave (#225): short, plain notes on the changes a listener
 * can see or hear, newest first. /whats-new lists them, and the newest one's
 * version is the release the update bar compares against.
 *
 * A release that changes something a listener sees adds its entry here in the
 * same /ship step that writes its CHANGELOG heading, with the same version and
 * date, renumbered with it on a re-bump (CLAUDE.md). whats-new.test.ts checks
 * each entry against CHANGELOG.md.
 */
export type WhatsNewEntry = {
  /** The release's four-part version, as in its CHANGELOG heading. */
  version: string;
  /** The release's date, YYYY-MM-DD, as in its CHANGELOG heading. */
  date: string;
  /** The GitHub issue it closes, for the Details link; none, no link. */
  issue?: number;
  title: string;
  body: string;
};

export const WHATS_NEW: readonly WhatsNewEntry[] = [
  {
    version: "0.90.1.0",
    date: "2026-12-31",
    issue: 292,
    title: "See that the dial scrolls on a phone",
    body: "On a phone the dial shows about a third of its range at a time. The edge that has more now fades out, so you can tell there's more. Drag the needle to that edge and the rest comes into view.",
  },
  {
    version: "0.90.0.0",
    date: "2026-12-31",
    issue: 293,
    title: "Find a station starts with stations meant for you",
    body: "Until you set a filter, the list of what's on now opens with voice broadcasts aimed at your part of the world, going by your browser's time zone. Clear filters shows everything, and your own choice is remembered. For everyone, the 49 to 19 meter bands, the easiest to hear at most hours, now come first.",
  },
  {
    version: "0.89.3.0",
    date: "2026-12-31",
    issue: 294,
    title: "No more cookie bar",
    body: "Skywave no longer uses Google Analytics, so there's nothing to accept or decline, and the bar that covered part of a phone's first screen is gone. Visits are still counted, without cookies.",
  },
  {
    version: "0.89.2.0",
    date: "2026-12-28",
    title: "Decode stops claiming signals it can't read",
    body: "RTTY and NAVTEX used to say \"Decoding\" on some signals they can't read, like the US Navy's on 4985 kHz, and show nothing. The panel now keeps saying it's looking for tones until it finds a real pair.",
  },
  {
    version: "0.89.1.0",
    date: "2026-12-28",
    title: "Coastguards and ship stations open in USB",
    body: "About 60 stations that talk to ships, coastguards included, now open in USB, the mode they transmit in, instead of AM or LSB. So do WJHR and other stations whose name says USB. Tune on the world map now picks the same mode as Find a station, so aircraft weather opens in USB there too.",
  },
  {
    version: "0.89.0.0",
    date: "2026-12-28",
    title: "FGKT joins Signal stations",
    body: "FGKT, thought to be a Russian military station that plays patriotic songs and reads coded messages on 6,970 kHz, now has its own page and a place in Signal stations. Listen also opens it in USB, the mode it transmits in, instead of AM.",
  },
  {
    version: "0.88.0.0",
    date: "2026-12-23",
    title: "The band and sort of station, in the player",
    body: "Beside Copy link, the player now shows the band you're tuned to, like MW or SW 60 m. When a station is scheduled there, an icon and a word say whether it's a broadcaster, a ham station or a utility station, unless the schedule doesn't say. Also fixed: long station names running under the letter keys checkbox.",
  },
  {
    version: "0.87.0.0",
    date: "2026-12-23",
    title: "See a station's band and what sort it is",
    body: "In Find a station, a small label under each frequency gives its band, like MW or SW 31 m. An icon under the name marks broadcasters, ham stations and utility stations (ships, aircraft, weather, time signals and numbers stations), with a key above the list. Where the schedule doesn't say, there's no icon.",
  },
  {
    version: "0.86.1.0",
    date: "2026-12-22",
    title: "Fewer failed Listens, and a round of small fixes",
    body: "Listen on Auto should fail less often when the public receiver list is briefly unreachable, and picking the best receiver moves on from one that sends bad audio instead of stopping. Audio dropouts no longer end in a click. Also fixed: “Stops in N min” hidden behind other messages, wheel tuning that stopped after a rejected frequency, “+1 more” shown for a single station, and Show all losing your place for keyboard users.",
  },
  {
    version: "0.86.0.0",
    date: "2026-12-18",
    title: "Stations to try, right under Listen",
    body: "Before you start listening, a few stations scheduled right now show under Listen, picked for where you are and your language. One tap tunes the station and finds a receiver for it. On a phone, Listen now sits right under the name.",
  },
  {
    version: "0.85.0.0",
    date: "2026-12-14",
    title: "Keep listening past the hour",
    body: "Listening still stops after an hour, so a tab left open doesn't tie up a volunteer's receiver. Now, 5 minutes before that, the page tells you and offers Keep listening: one tap gives you another hour on the same receiver without a break in the audio.",
  },
  {
    version: "0.84.1.0",
    date: "2026-12-14",
    title: "Station pages start with what's scheduled now",
    body: "On a broadcaster's page, the frequencies it's scheduled on right now are listed at the top of the table, and each one in the line above it plays with one tap.",
  },
  {
    version: "0.84.0.0",
    date: "2026-12-14",
    title: "Listen says what it's doing on a phone, and finds a receiver more often",
    body: "On a phone, the line under Listen now shows what's happening while Skywave looks for a receiver, and why if it can't find one. Picking the best receiver no longer gives up early on receivers it already knew were full. If you had a receiver saved that Skywave can no longer reach, it goes back to Auto instead of failing every time.",
  },
  {
    version: "0.83.3.0",
    date: "2026-12-14",
    title: "The tabs under the waterfall stay on one line",
    body: "The row of tabs no longer wraps onto a second line, or four on a phone. When space is short, the notes after each tab name get shorter or drop out. On a phone, swipe the row sideways to reach Saved and History.",
  },
  {
    version: "0.83.1.0",
    date: "2026-12-13",
    issue: 281,
    title: "Clearer tabs, and Find a station says what your filters hide",
    body: "The row under the waterfall now looks like tabs, so Saved (your saved frequencies) and History are easier to spot. In Find a station, a language or “Aimed at” filter now says how many more stations are on the air but hidden by it, with Clear filters right there. A broadcast aimed at another part of the world can still come in strong where you are.",
  },
  {
    version: "0.83.0.0",
    date: "2026-12-13",
    issue: 277,
    title: "Receivers behind kiwisdr.com’s proxy are no longer listed",
    body: "About half the public receivers are reached only through kiwisdr.com’s proxy, which doesn’t allow apps like Skywave. Picking one only ever ended in “didn’t answer”, so they’re now left out of the list and map, with a line under the list saying why. Every receiver you see is one Skywave can actually play.",
  },
  {
    version: "0.82.0.0",
    date: "2026-12-13",
    issue: 262,
    title: "See what other Skywave listeners tuned to",
    body: "The broadcaster list at /stations now starts with the most listened stations and countries on Skywave over the last 7 days, each with its number of listens. Click a station to see its frequencies and times. The counts come from the published schedule for the frequency people tuned, so a few may be to something else. Nothing about who listened, or on which receiver, is kept.",
  },
  {
    version: "0.81.1.0",
    date: "2026-12-12",
    issue: 218,
    title: "Beacons the Reverse Beacon Network barely heard are marked",
    body: "A beacon that’s switched off can still pick up a few stray spots, so the beacon strip used to show it as on the air. Now a beacon spotted far less than usual yesterday is greyed, with how often it was spotted and its usual count: “Spotted only 16 times by RBN yesterday (usually about 1,900).” It’s a hint from the day before, not proof the beacon is off: Listen still works, and your answer to “Did you hear it?” helps.",
  },
  {
    version: "0.81.0.0",
    date: "2026-12-12",
    issue: 258,
    title: "A listening history, kept in your browser",
    body: "The new History tab lists what you’ve listened to: the frequency, the station the schedule listed there (or the one you picked), the receiver, when and for how long. A listen counts once it’s played for 30 seconds, so sweeping the dial adds nothing. Click a row to tune it again. It stays in this browser and is never sent anywhere; Clear history empties it.",
  },
  {
    version: "0.80.1.0",
    date: "2026-12-12",
    issue: 141,
    title: "A paused phone lets the receiver go after 5 minutes",
    body: "If your phone pauses the sound (you switch apps or take a call) and you don’t come back within 5 minutes, skywave stops listening so the volunteer’s receiver is free for someone else. The status line says what happened, and Listen starts it again.",
  },
  {
    version: "0.80.0.0",
    date: "2026-12-07",
    issue: 242,
    title: "One tabbed panel under the waterfall",
    body: "The tools under the waterfall are now tabs: On this receiver, Find a station, Signal stations, Beacons and nets, and Saved. One shows at a time, so there’s far less to scroll, and each tab you’re not on says what’s inside. The page remembers the tab you chose, and the World map link beside the tabs takes you to the map.",
  },
  {
    version: "0.79.0.0",
    date: "2026-12-06",
    issue: 263,
    title: "Station names show the broadcaster’s country",
    body: "The station under the frequency and the rows in Find a station now name the broadcaster’s country, and for a relay the country it’s sent from: “BBC (United Kingdom) · English · from Cyprus”. It’s still a schedule, so a listed station may be off the air.",
  },
  {
    version: "0.78.0.0",
    date: "2026-12-06",
    title: "Pick best from a station page picks for that station",
    body: "When several stations share a frequency, the Listen link on a broadcaster’s page now picks the receiver for that page’s station. For a few seconds after it opens, Pick best reads “Preparing the best receiver for this station…” while the schedule loads, and Copy link passes the same pick along.",
  },
  {
    version: "0.77.2.0",
    date: "2026-12-04",
    issue: 240,
    title: "Signal stations fills the page",
    body: "On a wide screen Signal stations now spans the page instead of stopping halfway, and the station names line up from one group to the next. Phones look as before.",
  },
  {
    version: "0.77.1.0",
    date: "2026-12-04",
    issue: 238,
    title: "The waterfall strip says what it will show",
    body: "Before you first listen, the waterfall strip now reads “Signals show up here as they’re heard, often with station names on them,” instead of pointing at a receiver field inside the closed drawer.",
  },
  {
    version: "0.77.0.0",
    date: "2026-12-04",
    issue: 237,
    title: "Strong signals right under the waterfall",
    body: "Strong signals now moves up to sit under the waterfall and opens once the radio first plays. Its list keeps one height so the page doesn’t jump: four rows, with more to scroll inside when a fifth row peeks out at the bottom.",
  },
  {
    version: "0.76.0.0",
    date: "2026-12-03",
    issue: 236,
    title: "IBP beacons and GhostNet have their own section",
    body: "Beacons and nets, after the World map, holds the IBP beacon and GhostNet schedules, so you no longer open the receiver drawer to reach them. It folds like the other sections. A beacon question shows under the beacon’s row, and the page brings it into view when you’re not busy.",
  },
  {
    version: "0.75.2.0",
    date: "2026-12-03",
    issue: 239,
    title: "Read Signal stations in kHz",
    body: "Signal stations on the listening page now give frequencies in kHz with a thousands comma, as the dial and Find a station do: 4,625 USB rather than 4.625 USB. Each station’s own page still uses MHz.",
  },
  {
    version: "0.75.1.0",
    date: "2026-12-03",
    issue: 243,
    title: "Strong signals scan only when you look",
    body: "With Strong signals now and Find a station both folded, skywave no longer scans the receiver’s bands in the background, which spares the volunteer’s receiver. Open either one and the scan starts once the receiver has played a few seconds; folded, Strong signals says “scans when opened”.",
  },
  {
    version: "0.74.0.0",
    date: "2026-12-03",
    issue: 241,
    title: "Small text is easier to read",
    body: "Hints, labels and notes are a little larger, and text across skywave now comes in a few fixed sizes, so the same kind of text looks the same everywhere.",
  },
  {
    version: "0.73.1.0",
    date: "2026-12-03",
    title: "Get the World map back after an update",
    body: "If a tab left open across an update can’t draw the World map, it now offers Reload page beside Retry. A screen reader also hears what a map Tune did: tuned, still tuning, or finding a receiver. On phones the map’s toolbar no longer jumps.",
  },
  {
    version: "0.73.0.0",
    date: "2026-12-03",
    title: "See the receivers and transmitters on a world map",
    body: "A World map after Saved frequencies shows the receivers, where the frequency you’re on is broadcast from, and night across the globe. Open its on-air list to tune what each site has on now, or show your own location, which stays on the page.",
  },
  {
    version: "0.72.0.0",
    date: "2026-12-03",
    title: "Get a better receiver for the station you picked",
    body: "Pick a station in Find a station and skywave judges receivers for that station, even on a frequency others share, so you’re pointed to one close enough to hear it. Utility stations in USB, like aircraft and ship traffic, are treated as shorter range.",
  },
  {
    version: "0.71.0.0",
    date: "2026-12-03",
    title: "Get pointed to a receiver that can hear the station",
    body: "When the receiver you’re on is too far from a station’s transmitter, or the path has the wrong daylight for the frequency, skywave suggests one that’s better placed. Picking a broadcast in Find a station asks straight away, and Pick best ranks receivers the same way.",
  },
  {
    version: "0.70.0.0",
    date: "2026-12-03",
    issue: 225,
    title: "Know when skywave has something new",
    body: "An open tab now shows a bar when a newer version of skywave is live, with Reload, What’s new and Later. This page lists recent changes, and the footer’s What’s new link says New until you’ve read the latest.",
  },
  {
    version: "0.69.0.1",
    date: "2026-12-03",
    title: "Read NAVTEX and RTTY text in full",
    body: "Decoded text no longer gets cut off at the corners of the decode panel, so the first and last letters of every line show.",
  },
  {
    version: "0.69.0.0",
    date: "2026-12-02",
    issue: 227,
    title: "Pick light or dark mode",
    body: "skywave now has a light mode. The Auto / Light / Dark switch at the bottom of every page picks one, and Auto follows your device. The waterfall, spectrum, map and S-meter stay dark in both.",
  },
  {
    version: "0.68.0.0",
    date: "2026-12-02",
    issue: 217,
    title: "See which station sent a NAVTEX message",
    body: "Each NAVTEX message in the decode panel now names the coast station that sent it, and the map marks the NAVTEX stations.",
  },
  {
    version: "0.67.0.0",
    date: "2026-12-02",
    issue: 216,
    title: "Read NAVTEX maritime broadcasts",
    body: "The decode panel can now show NAVTEX, the text bulletins of maritime safety warnings and weather sent to ships. Pick NAVTEX, then tune 518, 490 or 4209.5 kHz with one button.",
  },
  {
    version: "0.64.24.0",
    date: "2026-11-28",
    issue: 127,
    title: "See what changed in the shortwave schedule",
    body: "A new page lists the last 30 days of changes to the shortwave schedule, newest first: new stations, stations no longer listed, and broadcasts that moved to another frequency or time.",
  },
  {
    version: "0.64.23.0",
    date: "2026-11-28",
    issue: 129,
    title: "A page for every broadcaster",
    body: "Each station in the shortwave schedule has its own page, with its frequencies this season, their times in UTC and in your own time zone, its languages and where it’s aimed.",
  },
  {
    version: "0.64.22.0",
    date: "2026-11-28",
    issue: 97,
    title: "Take your saved frequencies to another device",
    body: "Saved frequencies can now be exported to a file, imported in another browser or on another device, or shared as a link.",
  },
  {
    version: "0.64.0.0",
    date: "2026-11-26",
    issue: 150,
    title: "Say whether you heard WWV or WWVH",
    body: "On 2.5, 5, 10 and 15 MHz, where both time stations share the dial, “Did you hear it?” asks which one you heard: WWV has a man’s voice, WWVH a woman’s.",
  },
  {
    version: "0.58.0.0",
    date: "2026-11-25",
    issue: 103,
    title: "A page for every signal station",
    body: "Each signal station, such as UVB-76, has its own page: what it is and its other names, where it’s sent from, its schedule in plain words, and where to read more.",
  },
  {
    version: "0.54.0.0",
    date: "2026-11-25",
    issue: 99,
    title: "Signal stations",
    body: "A new section lists the shortwave oddities people go looking for: time signals like WWV, markers like UVB-76 “The Buzzer”, and numbers stations.",
  },
  {
    version: "0.49.0.0",
    date: "2026-11-25",
    issue: 92,
    title: "Decode RTTY",
    body: "Pick RTTY in the decode panel and the text of radioteletype stations shows under the waterfall. It decodes on the receiver you’re already using, so it takes no extra slot on the volunteer’s receiver.",
  },
  {
    version: "0.48.0.0",
    date: "2026-11-23",
    issue: 106,
    title: "A UTC clock in the header",
    body: "The header shows the UTC date and time, ticking each second, so you can read any schedule without checking another clock. It follows the server’s time, so it’s right even when your device’s clock is off.",
  },
  {
    version: "0.45.0.0",
    date: "2026-11-22",
    issue: 90,
    title: "Keep tuning without scrolling back up",
    body: "Scroll past the tuning controls and a bar pins to the top of the window with the frequency, the modes, the receiver and Listen.",
  },
];

/** The newest entry's version: the release this build's listeners last got something new in. */
export const LATEST_LISTENER_RELEASE: string = WHATS_NEW[0]!.version;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-02" as "2 Dec 2026", read as a calendar date (no time zone can move it a day). */
export function entryDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS[m! - 1]} ${y}`;
}
