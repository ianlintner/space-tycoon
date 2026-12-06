# Passive-turn pace baseline (ST-PACE)

Measured on commit `3552413` (main, post #364) with `scripts/pace-timing.mjs`
(`--label before`, 10 turns). Raw numbers: [pace-baseline.json](pace-baseline.json).
Re-run for the "after" comparison with
`node scripts/pace-timing.mjs --turns 10 --label after --json <path>`.
No game behaviour was changed to produce this.

## Method

- `npm run build`, then `vite preview` on a free port, chromium from
  `@playwright/test` (library, not the test runner), viewport 1280×720, `?debug=1`.
- Fresh Quick game through the real UI (`btn-new-game` → `btn-quick` →
  `btn-launch`, Rex intro, tutorial incl. its one scripted first route), the
  same flow as `e2e/full-loop.spec.ts`. The wizard picks its own seed (the
  `__sft.actions.newGame(seed)` shortcut only opens the wizard), so the seed
  differs per run (this run: 287568); runs are not event-for-event identical.
- Then 10 consecutive turns, passive, at 1× speed: only End Turn, plus
  dismissing whatever blocks as a player would (Continue / OK / Accept; dilemma
  dialogues take their first option).
- **Clock**: all timestamps are in-page `performance.now()`. A 20 ms
  `setInterval` sampler records every change of the active-scene set and every
  newly appearing `__sft.modalStack()` layer; each driver click is stamped
  inside the same `page.evaluate`. Resolution is therefore ≈20 ms.
- **Phases** (per turn):
  - _End Turn→Sim_: `btn-end-turn` click → `SimPlaybackScene` active.
  - _Playback_: `SimPlaybackScene` active → `TurnReportScene` active.
  - _Report→dismiss_: report open → driver leaves it by calling the HUD's
    `switchContentScene("GalaxyMapScene")` (what the nav tab does; the tabs are
    not `__sft` widgets). This is the driver's reaction latency (≈ one poll),
    **not** player reading time, so it is ~0–130 ms by construction.
  - _Dismiss→ready_: leaving the report → `btn-end-turn` visible with no modal
    open, report/playback inactive, stable for 150 ms. Includes time spent
    dismissing the modals that drain after the report (the driver clicks each as
    soon as it is visible, so this is a floor on what a player would see).
  - _Total cycle_: End Turn click → ready.
- **Counts**: _modals_ = distinct modal layers opened between the end of the
  previous cycle and this turn's ready point (the TurnReport is not counted
  there; "blocking modals incl. report" in the JSON is that + 1). _Adviser msgs_ =
  growth of `state.adviser.shownMessageIds` (adviser panel messages, not modal
  dialogues). _Toasts_ = `SimPlaybackScene.showEventPopup` calls (non-blocking
  event popups; the method is wrapped in-page to count them).
- Dialogue typewriters are skipped by clicking the dialog text area (as in
  full-loop), so modal dwell time is the driver's, not a player's.

## Environment

- Machine: AMD Ryzen 7 255 w/ Radeon 780M, 16 threads, Linux 7.2.15, Node 26.13.1
- Browser: chromium 159.0.8154.6 (headless)
- Renderer: `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)` — **software WebGL**, so frame-driven phases are slower than on a real GPU; compare before/after only on the same renderer.

## Results (ms, 10 turns, 1×)

| Turn    | End Turn→Sim | Playback | Report→dismiss | Dismiss→ready | Total cycle | Modals (excl. report) | Adviser msgs | Toasts |
| ------- | ------------ | -------- | -------------- | ------------- | ----------- | --------------------- | ------------ | ------ |
| 1       | 877          | 6554     | 0              | 835           | 8266        | 1                     | 0            | 2      |
| 2       | 105          | 7279     | 66             | 1475          | 8925        | 2                     | 0            | 3      |
| 3       | 142          | 7297     | 57             | 112           | 7609        | 0                     | 0            | 1      |
| 4       | 89           | 5587     | 57             | 110           | 5844        | 0                     | 0            | 1      |
| 5       | 77           | 5513     | 131            | 1626          | 7347        | 2                     | 0            | 3      |
| 6       | 163          | 7151     | 60             | 149           | 7524        | 0                     | 0            | 2      |
| 7       | 174          | 7158     | 129            | 121           | 7582        | 0                     | 0            | 3      |
| 8       | 90           | 7272     | 64             | 1704          | 9130        | 2                     | 0            | 3      |
| 9       | 161          | 7232     | 65             | 108           | 7567        | 0                     | 0            | 1      |
| 10      | 87           | 7244     | 0              | 717           | 8047        | 1                     | 0            | 1      |
| **p50** | 105          | 7158     | 60             | 149           | 7582        |                       |              |        |
| **p95** | 877          | 7297     | 131            | 1704          | 9130        |                       |              |        |

A second run on the same build gave Total cycle p50 7665 / p95 8715 and
Playback p50 7400 (the committed JSON is the first run). Two earlier
development runs gave Total cycle p50 8090 and 8097. Turn-to-turn noise in
_Dismiss→ready_ is entirely which modals happen to fire.

## Interruptions, turns 1–10

Modals opened per turn beyond the TurnReport (`dialogue` = dilemma /
direct-transmission choice, `communication` = character message):

- Turn 1: `dialogue|DIRECT TRANSMISSION/Rex`
- Turn 2: `communication|Commander Sable/Director of Strategic Research` + `dialogue|INTERNAL MEMORANDUM/Dr. Chen`
- Turn 3: none
- Turn 4: none
- Turn 5: `dialogue|DIRECT TRANSMISSION/Rex` + `communication|Kael Onaga/Pareto Dynamics`
- Turn 6: none
- Turn 7: none
- Turn 8: `dialogue|DIRECT TRANSMISSION/Rex` + `communication|Elin Vex/Helix Holdings`
- Turn 9: none
- Turn 10: `communication|Hess Halloran/Vector Solutions`

Adviser-panel messages shown were 0 on every turn; toasts were 1–3 per turn.

## What dominates the dead time

1. **Playback at 1× is ~90 %+ of every cycle**: p50 7.2 s of a 7.6 s cycle
   (5.5–7.3 s range; `ANIM_DURATION` is 5 s, the rest is the hand-off plus
   software-render cost). Even the best turns (~5.5 s) are far above any
   "passive turn" budget; this is ticket 3's target. Skip exists but a passive
   player at 1× never uses it.
2. **Post-report modals are the second term, and the only high-variance one**:
   turns with 2 modals cost 1.5–1.7 s (_Dismiss→ready_) even with an
   instant-clicking driver; turns with none cost ~0.1 s. A real player also
   has to read them (and wait out the typewriter), so true cost is higher.
3. **End-turn latency and report open are negligible** (p50 105 ms and 60 ms;
   the 877 ms on turn 1 is first-turn warm-up).

### Ticket 2 input — blocking-modal findings

- In the committed run, more than one blocking modal (report + ≥1 extra)
  opened on **5 of 10** turns (1, 2, 5, 8, 10), with **two** extras (a dilemma
  plus a character message) on turns 2, 5 and 8.
- Turns 1–5 do **not** each have an extra modal here (turns 3 and 4 had none).
  In the second run, turns 2–5 each did (6 of 10 turns overall), so treat the
  per-turn pattern as random and the rate (~half of turns) as the finding.
- Culprits to name for ticket 2: the Rex "DIRECT TRANSMISSION" dilemma
  (turns 1, 5, 8), Commander Sable's research message + Dr. Chen's "INTERNAL
  MEMORANDUM" (turn 2), and rival-CEO `communication` messages (turns 5, 8, 10).

## After ST-PACE-2

Change (one subsystem pair: HUD dialogue queue + adviser drawer, no tutorial
step touched): when a required dilemma/choice modal already drained this turn,
an _informational_ rival-CEO `communication` message (no choices) is delivered
as a non-blocking adviser-drawer message with a badge instead of a second
blocking modal. Rival _proposals_ (Accept/Decline) stay blocking because they
carry a decision. The one-time R&D chief intro (Commander Sable etc.) is a
first-session instructive beat and is untouched. Default 1× playback speed is
unchanged. Raw: [pace-after.json](pace-after.json), measured with
`node scripts/pace-timing.mjs --turns 10 --label after --json docs/analysis/pace-after.json`.

### Baseline offenders (turns 1–10, committed run)

(a) more than one blocking modal in a turn (report + ≥1 extra): turns 1, 2, 5, 8, 10.
Two extras at once: turns 2 (Sable + Dr. Chen), 5 (Rex + Kael Onaga), 8 (Rex + Elin Vex).
(b) non-report modal every turn 1–5: not met (turns 3, 4 had none; the second
baseline run did meet it).

### Derived bound

At most **one** blocking modal on `__sft.modalStack()` at any time, and at most
**2** non-report modal layers per turn (the only legitimate pair is the
one-time R&D intro + a dilemma on the same turn; a dilemma + rival message
must no longer occur). The e2e guard in `e2e/modal-stacking.spec.ts` enforces
this over the first 3 turns.

### Results (ms, 10 turns, 1×; seed 625549)

| Turn    | End Turn→Sim | Playback | Report→dismiss | Dismiss→ready | Total cycle | Modals (excl. report) | Adviser msgs | Toasts |
| ------- | ------------ | -------- | -------------- | ------------- | ----------- | --------------------- | ------------ | ------ |
| 1       | 948          | 6535     | 57             | 948           | 8487        | 1                     | 0            | 2      |
| 2       | 89           | 7272     | 125            | 586           | 8071        | 1                     | 0            | 2      |
| 3       | 177          | 7279     | 57             | 98            | 7612        | 0                     | 0            | 2      |
| 4       | 78           | 7244     | 57             | 99            | 7477        | 0                     | 0            | 2      |
| 5       | 115          | 7227     | 60             | 931           | 8333        | 1                     | 0            | 3      |
| 6       | 70           | 7255     | 0              | 114           | 7439        | 0                     | 0            | 3      |
| 7       | 143          | 7170     | 124            | 97            | 7533        | 0                     | 0            | 3      |
| 8       | 122          | 7195     | 123            | 928           | 8368        | 1                     | 0            | 3      |
| 9       | 123          | 5629     | 61             | 101           | 5914        | 0                     | 0            | 2      |
| 10      | 81           | 5576     | 53             | 885           | 6595        | 1                     | 0            | 1      |
| **p50** | 115          | 7195     | 57             | 114           | 7533        |                       |              |        |
| **p95** | 948          | 7279     | 125            | 948           | 8487        |                       |              |        |

Modals opened per turn (excl. report): T1 dilemma · T2 `communication` (Dr. Lyra
Voss, R&D intro) · T3 none · T4 none · T5 dilemma · T6–7 none · T8 dilemma · T9
none · T10 dilemma.

### Delta vs baseline (honest)

- Max extra modals in one turn: **2 → 1**; turns with more than one extra: 3 → 0;
  turns with ≥1 extra: 5 → 5 of 10 (still ~half of turns carry one).
- Total cycle p50 7582 → 7533 ms (−0.6 %), p95 9130 → 8487 ms. That is within
  run-to-run noise (earlier runs differed by 500+ ms), so: **no measurable
  timing change** beyond fewer double-modal turns.
- Caveat: the wizard picks a new seed per run (625549 vs 287568), so events are
  not identical. In this run no rival message coincided with a dilemma, i.e. the
  new deferral path did not fire here; its behaviour is covered by the Vitest
  cases in `src/game/rivals/__tests__/RivalMessageDialogue.test.ts`, and the
  stack/density bound by the e2e guard. Dilemma turns (1, 5, 8, 10) still cost
  ~0.9 s of dismissal even with an instant driver.
- Playback (≈7.2 s at 1×) remains ~95 % of the cycle. **Proposal for the owner,
  no change made:** the default stays 1×; the numbers show playback, not
  dialogs, is the dominant term, so a "skip playback after turn N" or 2×
  default would be the lever with real effect (≈7.2 s → ≈3.6 s per turn).

## After ST-PACE (final, ticket 3)

The permanent spec is [e2e/pace.spec.ts](../../e2e/pace.spec.ts). It plays
`PACE_TURNS` turns (default 3; acceptance 10), logs the phase table and the
deepest blocking-modal stack per turn, and samples `requestAnimationFrame`
deltas in-page for ≥5 s during 1× playback and idle HUD. On software GL it
annotates the skip and prints `software-gl: skipped`; on real hardware it
asserts p95 frame time ≤ 20 ms (~50 fps). Later turns use the real Skip button
only when `CI` is set, to bound shard time.

The final timing rerun is
`node scripts/pace-timing.mjs --turns 10 --label after --json docs/analysis/pace-final-after.json`
on commit `6a78f77`, seed 942128, renderer
`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`.
Raw data: [pace-baseline.json](pace-baseline.json) (before),
[pace-after.json](pace-after.json) (ST-PACE-2 run),
[pace-final-after.json](pace-final-after.json) (this run).

### Before vs after — p50 / p95 (ms, 10 turns, 1×)

| Phase          | Before p50 | Before p95 | After p50 | After p95 |
| -------------- | ---------- | ---------- | --------- | --------- |
| End Turn→Sim   | 105        | 877        | 77        | 210       |
| Playback       | 7158       | 7297       | 7391      | 7444      |
| Report→dismiss | 60         | 131        | 61        | 120       |
| Dismiss→ready  | 149        | 1704       | 491       | 760       |
| Total cycle    | 7582       | 9130       | 8019      | 8343      |

Honest reading: playback remains ~92 % of the cycle and is _slower_ in this
run by ~230 ms; total-cycle p50 is ~440 ms higher. Run-to-run spread on the
same build has already been 500+ ms, and the wizard picks a different seed
each run (before 287568, this run 942128), so this is noise, not a regression
or an improvement from ST-PACE-2. The only structural change remains the
interruption bound below and in `e2e/modal-stacking.spec.ts`.

### Interruptions

- Before: one extra blocking modal on turns 1 and 10; two extras on turns 2,
  5 and 8 — 5/10 turns with more than one blocking modal at once.
- After (ST-PACE-2 run, seed 625549): at most one extra every turn; 5/10 turns
  still carry one.
- Final after (seed 942128): extras on turns 1, 2, 4, 5, 6, 7, 8 — 7/10 turns
  carry exactly one, never two. The highest stack depth observed in the
  10-turn e2e run was 1 (`maxModals` column of the printed phase table).
- Turn-to-turn variation is random; the enforced invariant is the depth bound
  (≤ 1 blocking modal at a time), not the rate.

### FPS / real-hardware number

No real GPU is available on this lane: `/dev/dri` does not exist, and every
Chromium launch variant reported a software renderer:

| Launch flags                                                        | `WEBGL_debug_renderer_info`                                                                    |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| default                                                             | `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)` |
| `--enable-gpu --ignore-gpu-blocklist --use-angle=vulkan`            | `ANGLE (Mesa, Vulkan 1.4.305 (llvmpipe (LLVM 19.1.7 256 bits) (0x00000000)), llvmpipe)`        |
| `--enable-gpu --ignore-gpu-blocklist --use-gl=angle --use-angle=gl` | `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)` |
| `--enable-gpu --ignore-gpu-blocklist --use-gl=egl`                  | `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)` |

`PACE_GPU=1` exercises the hardware path (GPU flags + headed/executable
override if needed) and still reports SwiftShader here. Therefore **no real
hardware p50/p95/fps number was obtainable**: the FPS assertion is skipped with
an explicit annotation and `software-gl: skipped`. No GPU runner or paid
service was provisioned. On real hardware the spec requires p95 frame time
≤ 20 ms (~50 fps) in both playback and idle samples.

### Chunk split

`scripts/first-interactive.mjs` builds with `--base=/space-tycoon/`, serves
`vite preview` and opens three cold incognito contexts per variant (HTTP cache
disabled). The signal is navigation start → canvas present + two painted
frames, the earliest observable input-ready point in a production build
(`__sft` is DEV-only, so "MainMenuScene active" cannot be queried there).

Trial split: `build.rollupOptions.output.manualChunks` with a `phaser` chunk
(`node_modules/phaser`) and a `news-data` chunk
(`src/generation/news/flavorTemplates.ts`).

| Variant             | Run 1 | Run 2 | Run 3 | Median     | Chunks (main build)                                                                                  |
| ------------------- | ----- | ----- | ----- | ---------- | ---------------------------------------------------------------------------------------------------- |
| Before (no split)   | 814   | 697   | 725   | **725 ms** | `main` 1343.85 kB, `src` 1616.39 kB, `styleguide` 38.46 kB                                           |
| After (trial split) | 780   | 719   | 722   | **722 ms** | `phaser` 1352.82 kB, `main` 836.36 kB, `news-data` 509.55 kB, `src` 261.00 kB, `styleguide` 38.52 kB |

Decision: **reverted**. The 3 ms median difference is inside run-to-run noise
(the slowest "after" run is slower than the fastest "before" run) and the split
adds two extra blocking requests without removing the >500 kB warning
(Phaser alone is still 1.35 MB). Since it did not measurably improve
first-interactive, the hub copy list is untouched: the built output still has
the same three JS entry chunks at the same paths. `npx playwright test -c
playwright.subpath.config.ts` remains green on the reverted build (3 passed).
