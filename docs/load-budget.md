# ST-LOAD measurement evidence

Method: Chromium (Playwright, 1366x768, empty context), production `vite build` + `vite preview`,
8 s after `load`. Bytes are response-body bytes for same-origin requests, one entry per URL;
Phaser's decoded `blob:` URLs are excluded (counting them double-counts every image).

## Before (base 1baae00)

Total: 24,830,281 bytes (23.68 MiB). Grouped: portraits 16.77 MiB, JS 2.85 MiB,
video 1.98 MiB, dilemmas 1.57 MiB, audio 0.34 MiB, planets/ships/stations 0.16 MiB.
A naive trace that also counts the decoded blob URLs reports 44,454,472 bytes, which
matches the card's "44 to 50 MB" observation.

| File                                          |     Bytes |
| --------------------------------------------- | --------: |
| `/portraits/planets/planet-coreWorld.png`     | 2,333,904 |
| `/video/video_01.mp4`                         | 2,074,468 |
| `/portraits/planets/planet-techWorld.png`     | 2,010,164 |
| `/portraits/planets/planet-luxuryWorld.png`   | 1,801,223 |
| `/portraits/planets/planet-manufacturing.png` | 1,751,720 |
| `/portraits/planets/planet-agricultural.png`  | 1,746,018 |
| `/portraits/planets/planet-mining.png`        | 1,737,079 |
| `/assets/src-Byw7Qtvz.js`                     | 1,617,437 |
| `/portraits/planets/planet-frontier.png`      | 1,545,041 |
| `/assets/main-DF14XqS2.js`                    | 1,352,688 |
| `/portraits/rooms/room-improvedTerminal.png`  |   194,738 |
| `/portraits/rooms/room-repairBay.png`         |   193,290 |
| `/dilemmas/dilemma_engineer_strike.png`       |   192,919 |
| `/portraits/rooms/room-customsBureau.png`     |   188,793 |
| `/portraits/rooms/room-advancedTerminal.png`  |   188,491 |
| `/dilemmas/dilemma_retrofit_offer.png`        |   185,267 |
| `/portraits/rooms/room-simpleTerminal.png`    |   184,899 |
| `/dilemmas/dilemma_data_breach.png`           |   180,549 |
| `/portraits/rooms/room-cargoWarehouse.png`    |   180,413 |
| `/portraits/rooms/room-techTerminal.png`      |   175,059 |

## After (this branch)

Total: 7,254,940 bytes (6.92 MiB) before New Game is pressed.
`npm run test` budget spec (dev server, unminified Phaser) measured 7,255,833 bytes
before New Game and 7,284,281 bytes through the end of turn 1 — both under 8/15 MiB.

| File                                            |     Bytes |
| ----------------------------------------------- | --------: |
| `/video/video_01.mp4`                           | 2,074,468 |
| `/assets/src-Byw7Qtvz.js`                       | 1,617,437 |
| `/assets/main-Cn4WWgwF.js`                      | 1,356,347 |
| `/portraits/planets/planet-coreWorld.webp`      |    76,928 |
| `/portraits/adviser/rex-success.webp`           |    66,160 |
| `/portraits/adviser/rex-analyzing.webp`         |    60,500 |
| `/portraits/planets/planet-techWorld.webp`      |    59,514 |
| `/portraits/adviser/rex-standby.webp`           |    55,220 |
| `/portraits/planets/planet-luxuryWorld.webp`    |    53,198 |
| `/portraits/rooms/room-advancedTerminal.webp`   |    52,890 |
| `/portraits/adviser/rex-alert.webp`             |    52,082 |
| `/portraits/planets/planet-agricultural.webp`   |    51,516 |
| `/audio/dialogue/result_negative_narrative.ogg` |    48,554 |
| `/portraits/rooms/room-improvedTerminal.webp`   |    46,178 |
| `/portraits/rooms/room-foodTerminal.webp`       |    44,970 |
| `/dilemmas/dilemma_data_breach.webp`            |    44,328 |
| `/dilemmas/dilemma_retrofit_offer.webp`         |    43,740 |
| `/portraits/rooms/room-repairBay.webp`          |    43,448 |
| `/dilemmas/dilemma_engineer_strike.webp`        |    43,034 |
| `/dilemmas/dilemma_quarantine_outbreak.webp`    |    42,454 |

## Re-check of card claims against current main

- `public/concepts/assistant/headshots_animations.png` (8.1 MB) is present but is not
  referenced by any source file and was not requested in the trace. No split was needed.
- The seven ~4 MB soundtrack MP3s under `public/concepts/audio/` are not referenced
  by audio code (music is synthesised in WebAudio) and were not requested.
- `video_04.mp4` (4.6 MB) was not the initial clip in this trace, but the old code picked
  an initial clip at random, so it could be the first request. Now the smallest clip
  (2.07 MB) is the first; later clips load only when the first finishes.
- Phaser's `load.image(key, [a, b])` is NOT a format fallback: Phaser treats `b` as a
  normal map and downloads both. Every `[webp, png]` pair was fetched twice, and the
  PNG was used as a normal map. Fixed by picking one URL per image.
- Seven planet WebP files had stale artwork (different images from the served PNGs).
  Regenerated from the served PNGs; see `docs/pr-screenshots/st-load/quality-compare.png`.
- No occurrence of "Space Tycoon" exists in this repository (case-insensitive grep of
  tracked source, docs and public). The name only appears in the hub cabinet artwork
  (`/cabinets/space-tycoon.webp`, `/thumbnails/space-tycoon.png`) served by a different
  app. Recommendation: standardise on "Star Freight Tycoon" everywhere, including the
  hub cabinet label and thumbnail filename, since the game, page metadata and README
  all use it.

## Commands and exits

- `npm ci --prefer-offline --no-audit --no-fund` — 0
- `npm run check` — 0 (188 test files / 1895 tests passed; later recheck of format:check
  after one more edit: 0)
- `npx playwright test e2e/first-load-budget.spec.ts --project=chromium` — 0 (1 passed)
- `npm run build` — 0

Not tested on a real phone: only Chromium emulated viewports were available.
