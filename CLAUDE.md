# skywave

## Testing

Run from the repo root:

- `pnpm typecheck`: TypeScript for the web app (`apps/web`).
- `pnpm test:web`: Vitest for the web app (`apps/web`, tests beside the code as `*.test.ts(x)`).
- `pnpm test:radio`: pytest for the radio service (`apps/radio/tests`) and the #61 spikes (`apps/radio/spikes`). Needs `apps/radio/.venv` (see README).

CI runs all three on every pull request and every push to `main` (`.github/workflows/ci.yml`). Each test carries a
`// Value: protects=...; fails_when=...; why_new=...; seam=...; no_claim=...` card (`#` in Python).

## Releases

A release that changes something a listener sees or hears adds an entry at the top of
`apps/web/src/lib/whats-new.ts` (#225). Write it in the same /ship step that writes the
CHANGELOG heading, with the same version and date, and renumber it with the heading on a
re-bump (`whats-new.test.ts` fails otherwise). Keep it short and plain: what a listener can
now do, not how. The PR body says "What's new: added" or "What's new: none (<why>)".
