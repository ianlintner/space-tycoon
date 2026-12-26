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

Total: 6,900,292 bytes (6.58 MiB) before New Game is pressed, measured against
the production `vite build` + `vite preview` artifact in a fresh browser
context with an empty cache (the budget spec does not use the shared `sft`
fixture, which would pre-warm shared public asset URLs via the dev server).
Through the end of turn 1: 6,921,098 bytes (6.60 MiB) with the QA driver, or
11,179,961 bytes (10.67 MiB) after a real pointer click starts the soundtrack
(one ~4.28 MB MP3 on first gesture). Both are under the 8 / 15 MiB limits.

The budget spec builds `dist-budget/` and serves it on a dedicated preview port
(4179 by default) instead of measuring the Vite dev server: dev serves an
unminified 4.92 MB `phaser.js` plus a 1.33 MB raw `flavorTemplates.ts`, which
pushed CI's old dev-mode trace to 16–20 MB regardless of app changes.

| File                                          |     Bytes |
| --------------------------------------------- | --------: |
| `/video/video_01.mp4`                         | 2,074,468 |
| `/assets/src-Byw7Qtvz.js`                     | 1,617,437 |
| `/assets/main-CJ1pS2KI.js`                    | 1,356,345 |
| `/portraits/planets/planet-coreWorld.webp`    |    76,928 |
| `/portraits/adviser/rex-success.webp`         |    66,160 |
| `/portraits/adviser/rex-analyzing.webp`       |    60,500 |
| `/portraits/planets/planet-techWorld.webp`    |    59,514 |
| `/portraits/adviser/rex-standby.webp`         |    55,220 |
| `/portraits/planets/planet-luxuryWorld.webp`  |    53,198 |
| `/portraits/rooms/room-advancedTerminal.webp` |    52,890 |
| `/portraits/adviser/rex-alert.webp`           |    52,082 |
| `/portraits/planets/planet-agricultural.webp` |    51,516 |
| `/portraits/rooms/room-improvedTerminal.webp` |    46,178 |
| `/portraits/rooms/room-foodTerminal.webp`     |    44,970 |
| `/dilemmas/dilemma_data_breach.webp`          |    44,328 |
| `/dilemmas/dilemma_retrofit_offer.webp`       |    43,740 |
| `/portraits/rooms/room-repairBay.webp`        |    43,448 |
| `/dilemmas/dilemma_engineer_strike.webp`      |    43,034 |
| `/dilemmas/dilemma_quarantine_outbreak.webp`  |    42,454 |
| `/portraits/planets/planet-frontier.webp`     |    41,154 |

No dialogue SFX (`/audio/dialogue/*.ogg`) or soundtrack MP3 appears in this
trace: both now load on first use.

## Re-check of card claims against current main

- `public/concepts/assistant/headshots_animations.png` (8.1 MB) is present but is not
  referenced by any source file and was not requested in the trace. No split was needed.
- The seven ~4 MB soundtrack MP3s under `public/concepts/audio/` are an
  optional playlist in `AudioDirector` (not the synthesised score). Previously
  the boot-time `Audio` element fetched one before New Game; now none is
  requested until the first user gesture, and only one at a time.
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

## Review round 2 (head after 68ceb4d)

- **WebP detection (blocker).** `imageUrls.ts` no longer probes with
  `canvas.toDataURL("image/webp")` — that tests ENCODING, and WebKit (Safari /
  iOS WebView) encodes to PNG but decodes WebP fine, so every boot image was
  served as PNG on iPhone (the six planet PNGs alone are 12.9 MB). Every target
  browser that runs Phaser 4 decodes WebP, so `loadImageAsset` now hands Phaser
  the single WebP URL by default (`pickImageUrl(urls, supportsWebp = true)`).
  PNG remains selectable via the flag and the files stay in `public/`.
  `src/game/__tests__/imageUrls.test.ts` asserts one URL per image and the PNG
  fallback.
- **RdAdviser sibling.** `preloadPortraits` now goes through `loadImageAsset`
  (one URL); it was the last `loader.image(key, [webp, png])` site.
- **Play CTA actually starts a game.** The hero "▶ Play — start a new game"
  button on the information page uses `data-play-now` (the same handler as the
  frame-header Play button) and dispatches `sft:play-now`. A click before the
  menu is mounted latches `requestStartNewGame()` so the next MainMenuScene
  boot starts GalaxySetupScene directly. `?play=1` and embedded frames
  (`window.self !== window.top`) initialise that latch, so they land on
  GalaxySetupScene without a second click.
- **New e2e spec** `e2e/play-direct.spec.ts`: `?play=1` skips the product page
  and lands on GalaxySetupScene; the information-page hero Play click reaches
  GalaxySetupScene; no `.mp3`/`.ogg` is requested before the first gesture and
  exactly one soundtrack MP3 starts after it.
- **`dist-budget/` watch noise.** `vite.config.ts` ignores `**/dist-budget/**`
  in `server.watch` so the shared dev server no longer reloads pages when the
  budget spec builds into the repo root.

## Review round 3 (head after c83e6be)

Two behavioural defects in the round-2 direct-start latch, both reproduced in
Chromium before the fix and re-tested after it:

- **Return to the menu no longer skips the menu.** The latch was consumed only
  by `MainMenuScene.create()`, so a Play click while the menu was mounted
  started setup but left `pendingStartNewGame` set; the next `scene.start(
"MainMenuScene")` (Game Over → Main Menu, Sandbox → Back to Menu) went
  straight back into GalaxySetupScene. The decision now lives in the pure
  `shouldAutoStart({ boot, requested, directLaunch, hasSave })` helper
  (`src/scenes/MainMenuScene.ts`): a pending request is honoured only on the
  initial boot of that page load (`isInitialMenuBoot`), the latch is cleared by
  `create()` and by `startNewGame()`, so it cannot leak into a later return.
- **`?play=1` / embed never shadows Continue.** A returning player with a
  resumable save/autosave/draft (or sandbox) keeps the menu on screen with
  Continue enabled even on a direct launch; the save is checked before the
  direct-start branch (`hasSave` short-circuits `shouldAutoStart`).
- **Tests.** `e2e/play-direct.spec.ts` now covers: hero-PLAY start then return
  to the menu shows the menu (not setup); `?play=1` with a seeded autosave
  (SAVE_VERSION 12 envelope migrated from localStorage into IDB) stays on the
  menu with Continue enabled; the existing `?play=1` no-save direct start, the
  hero Play click and the pre-gesture audio check remain. Both new tests fail
  on c83e6be and pass on the fix commit.
  `src/scenes/__tests__/mainMenuAutoStart.test.ts` unit-tests all five
  `shouldAutoStart` combinations (boot/requested/directLaunch/hasSave).

## Commands and exits

- `npm ci --prefer-offline --no-audit --no-fund` — 0
- `npm run check` — 0 at commit b439a95 (188 files / 1895 tests). On the final
  commit the host was under load average 42, so a 5 s Vitest timeout in an
  unrelated galaxy-generation test flaked; individual gates all passed:
  `npm run typecheck` 0, `npm run lint` 0, `npm run format:check` 0,
  `npx vitest run --testTimeout=20000` 0 (188 files / 1895 tests), `npm run build` 0.
  The test passes alone at the default 5 s timeout: `npx vitest run
src/generation/__tests__/GalaxyGenerator.test.ts` 0 (19 tests).
- `npx playwright test e2e/first-load-budget.spec.ts --project=chromium` — 0 (1 passed)
- `npm run build` — 0

## First-use probes (production preview, localhost)

- Video: `video/video_01.mp4` is requested during title boot; other three clips are
  not requested until a clip completes.
- Music: the `AudioDirector` synthesises its score, but the optional
  soundtrack playlist also exists. Before the fix, constructing the
  `HTMLAudioElement` with a `src` fetched a ~4 MB MP3 during boot. Now the
  element has no `src` until the first user gesture; a probe confirmed no MP3
  before the gesture and exactly one (~4.28 MB) after. Dialogue SFX are also
  loaded on first use instead of all twelve at boot.
- Portrait: first-use `fetch` of `portraits/ceo/ceo-01.webp` returned in 12 ms
  (network), decode to texture in ~1.1 s on this software-rendered VM. The UI shows
  the existing `panel-bg` placeholder while loading, so there is no blank panel;
  the 300 ms decode target was not verifiable in this emulated environment.
- Standalone network + decode probe on this VM: CEO WebP fetch 482 ms / decode 819 ms;
  planet WebP fetch 481 ms / decode 615 ms. Fast-connection decode timing was not
  measurable here.

Not tested on a real phone: only Chromium emulated viewports were available.

## Round-3 commands (this head)

- `npx tsc --noEmit` — 0
- `npx eslint .` — 0 errors (38 pre-existing warnings, none in changed files)
- `npx prettier --check` on changed files — 0
- `npx tsc -p e2e/tsconfig.json --noEmit` — 0 for `e2e/play-direct.spec.ts`
  (the remaining errors are pre-existing in other e2e specs)
- `npx vitest run` — 0 (191 files / 1909 tests)
- `npx playwright test e2e/play-direct.spec.ts` — 0 (5 passed) on a local dev
  server against `/srv/lane/hermes/.../pw/chromium-1217` (system Chromium 159,
  Playwright 1.59.1); the same spec run against `c83e6be`'s MainMenuScene fails
  the two new cases (3.6 min, 2 failed) and passes the other 3.
- `npx playwright test e2e/smoke.spec.ts` — 0 (7 passed)
- `npx playwright test e2e/resume.spec.ts` — 0 (1 passed, 42 s)
- `npx vite build --outDir dist-budget` + `vite preview --port 4179` budget
  probe — 6,900,383 bytes (6.58 MiB) before New Game (unchanged).
