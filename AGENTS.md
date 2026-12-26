# Working on Citydle

Citydle is a bilingual daily map puzzle built with Next.js, React and Canvas.
Keep the parchment design, six clues and six-choice elimination rules.

## Local environment

- Use Node.js 22.x from `mise.toml`. Check it with `mise exec -- node -v`.
- On a fresh checkout, run `mise exec -- npm ci`.
- Run the site with `mise exec -- npm run dev`. No API credentials are needed.

## Change boundaries

- Gameplay and presentation live in `src/components/citydle/`.
- Selection, clue layers, rendering, storage and translations live in
  `src/lib/citydle/`. Keep the UTC day boundary and the shared daily sequence.
- A practice round must never affect daily stats, streaks or the saved result.
- Keep existing storage keys readable. Test duplicate, stale and failed writes.
- The site reads committed maps from `public/cities/`. Normal development
  requires no live Overpass calls. Never invent features or expose the answer.
- Keep `prototype/` and blind playtest records separate from production.
  Preserve historical snapshots and manual audits unless Frank approves removal.

## Validation

- Run `mise run check` for city validation, lint, Vitest and a production build.
- For game logic, add targeted cases under `src/lib/citydle/__tests__/`.
- For UI changes, verify both languages, keyboard and touch, narrow and wide
  layouts, onboarding, daily completion, refresh, sharing and practice retry.
- For data changes, verify the city index, morphology and clue visibility.
  Check reproducibility before changing any generator or generated data.
