/**
 * How long audio must play on one receiver and frequency before it's a listen
 * (#261), counted site-wide by use-listen-count.ts. #258's local history uses
 * the same bar (HISTORY_MIN_MS), so a dial sweep or a Pick best hunt counts
 * nowhere.
 */
export const LISTEN_MIN_MS = 30_000;
