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
