# Shot Form Lab Module Refactor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split `analyze.js` and the page's inline script into single-responsibility ES modules with typed data contracts, named constants and no silent fallbacks, without changing what users see.

**Architecture:** The code becomes a pipeline of small modules:
- `pose.js` reads the video into `Frame[]`.
- `kinematics.js` smooths that into a `Track` and per-frame `Series`.
- `phases.js` finds the `Moments` and the camera view.
- `measure.js` takes the raw readings.
- `rules.js` and `scoring.js` grade, coach and rank them.

`analyze.js` runs that pipeline. `history.js` owns the saved shots, `report.js` and `overlay.js` render, and `app.js` wires the DOM.

Contracts are JSDoc typedefs in `src/contracts.js`, checked by the TypeScript compiler in check-only mode. Data crossing a trust boundary is validated at runtime: `analyze()` input, localStorage, and video seeks. A golden snapshot of today's outputs pins behaviour through every move.

**Tech Stack:**
- plain ES modules, no build step, served by GitHub Pages from the repo root
- MediaPipe tasks-vision 1.2.3, vendored
- Node 24's built-in test runner
- TypeScript 5.9.3, used only for `--noEmit` checks and downloaded outside the repo

**Spec:** the user's request, verbatim (there is no separate spec file):
> Refactor the codebase into clean, single-responsibility modules with clear data contracts between video/pose extraction, kinematic smoothing/phase detection, scoring/coaching rules, session storage, and UI rendering. Eliminate duplicated logic, magic numbers, and silent fallbacks, and add clear JSDoc/TypeScript types (or runtime validation at module boundaries) so future features are easy to maintain and ship.

## Target layout

| File | One job | Main exports |
|---|---|---|
| `src/contracts.js` | Data contracts (typedefs only) | `Frame`, `Track`, `Series`, `Moments`, `Measurement`, `Rule`, `Metric`, `Summary`, `Result`, `Shot`, `Trend` |
| `src/pose.js` | Video file → `Frame[]` via MediaPipe | `loadLandmarker`, `openVideo`, `seek`, `readFrames` |
| `src/kinematics.js` | Vector maths, smoothing, per-frame signals | `angle`, `sg`, `track`, `series`, `SIDE`, `LEGS` |
| `src/phases.js` | Dip / set / release / follow-through, camera view | `findMoments`, `cameraView`, `ASSUMED_VIEW` |
| `src/measure.js` | Raw readings at those moments | `measure` |
| `src/rules.js` | Coaching data: ranges, margins, impact, copy, knock-on links | `RULES`, `LINKS`, grading constants |
| `src/scoring.js` | Grade, rank root causes, count | `grade`, `rank`, `summary` |
| `src/analyze.js` | Validate input, run the pipeline | `analyze` |
| `src/history.js` | Saved shots and trend stats | `parseShots`, `loadShots`, `saveShot`, `clearShots`, `trends` |
| `src/report.js` | Report HTML strings (pure) | `reportNotes`, `renderFocus`, `renderRows`, `historyNote`, `renderTrends`, `sparkline` |
| `src/overlay.js` | Skeleton and angle drawing on the canvas | `drawPose` |
| `src/app.js` | DOM state and events only | (none) |
| `test/fixtures/shot.js` | Synthetic jump-shot generator | `shot`, `DT` |

`index.html` keeps only markup and CSS and loads `src/app.js`.

**What gets fixed where:**

| Problem today | Fixed in |
|---|---|
| Joint ids copied into the page (`ARM`, `[14, 26]`/`[13, 25]`) | Task 10 (`SIDE`) |
| `ok` and `status` both say the same thing | Task 6 |
| Unit inferred twice (`plane === null ? …`) | Task 6 (`Rule.unit`), Task 9 |
| Score counts rebuilt in the page | Task 6 (`summary`) |
| `seek()` written for reading and again for scrubbing | Task 8 |
| Test generator copied into the browser with `new Function` | Task 1 |
| Unnamed thresholds: 0.1 m, 0.05 m, 25°, 30°, 15°, 1.2/0.5/1.5/0.6 s, 0.03, cap 3, 50 shots, 2000/10000 ms, 9.4 MB | Tasks 4–8 |
| Unknown camera angle silently becomes 45° | Task 4 |
| A seek timeout still runs pose detection on whatever image is showing | Task 8 |
| GPU→CPU fallback isn't reported | Task 8 |
| Failed `localStorage` writes are swallowed | Task 7 |
| Malformed `analyze()` input isn't caught | Task 2 |

## Global Constraints

- **No build, no npm installs:** no build step and no npm dependencies (npm is broken on this machine). The files must run as-is in iPhone Safari from GitHub Pages.
- **Tests:** `node --test` from the repo root (Node 24), using `node:test` and `node:assert/strict`.
- **Types:** first line of every `src/*.js` is `// @ts-check`. Typedefs live in `src/contracts.js`; other files reference them as `import('./contracts.js').Name`.
- **Runtime validation only at the boundaries:** `analyze()` input, localStorage contents, and the video (seek timeouts).
- **Imports:** relative, with exact letter case, ending in `.js` (or `.mjs` for the vendored bundle).
- **Behaviour-neutral:** `test/golden.json` is written once in Task 1. No later task may regenerate it. A golden diff means behaviour changed: find the cause and fix the code.
- **Copy:** user-visible text stays verbatim. The only exceptions are the new strings given exactly in Tasks 2, 4, 7 and 8.
- **Comments:** every `shortcut:` comment moves with its code.
- **Storage keys:** localStorage keys stay `shots` and `hand`.
- **Commits:** commit after each task. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Push only at the end:** push to `origin main` only at the end of Task 10, after the browser check.

## Checks (run at the end of every task)

1. `node --test` → `fail 0`.
2. From Task 2 onward, run the type check. It must print nothing:
   `node ~/.cache/tsc/package/lib/tsc.js --noEmit --allowJs --skipLibCheck --target es2022 --module es2022 --moduleResolution bundler --lib es2023,dom src/*.js`
3. **Smoke check** when a task edits `index.html` or anything `src/app.js` imports:
   - run `preview_start` with the config named `shot-form-lab` and open `http://localhost:8765/`
   - the status line reaches "Ready."
   - `read_console_messages` with `onlyErrors` shows nothing

## Review Focus

1. **Import case:** an import whose letter case is wrong works on Windows but returns 404 on GitHub Pages, so the live app goes blank. Pinned by `test/imports.test.js` (Task 2).
2. **Old saved shots:** shots saved by today's live version are keyed by display name, for example `"Knee bend at the dip"`. They must still appear in the trends after the switch to ids. Pinned by the legacy test in Task 7.
3. **Slow seeks:** on a slow iPhone a video seek can time out. The frame must be skipped and the user told, not analysed from a stale image. Pinned by the timeout test in Task 8.
4. **Storage full or blocked:** the analysis still shows, and the user sees that this shot wasn't saved. Pinned by the throwing-storage test in Task 7.
5. **Unreadable camera angle:** if one side of the body is hidden, the user gets an explicit warning and the margins assume 45°. Pinned by the `hide: [11, 23]` test in Task 4.

---

### Task 1: Test harness and golden snapshot

**Files:**
- Create: `test/fixtures/shot.js`, `test/golden.test.js`, `test/golden.json` (generated), `package.json`
- Move: `analyze.test.mjs` → `test/analyze.test.js`

**Interfaces:**
- Produces: `shot(opts?: { guideBad?, noDip?, eSet?, eTop?, yaw?, noise?, drop?, hide?: number[], mirror? }): Frame[]` and `DT = 1/30`. Defaults are those of today's generator. `hide` lists landmark ids drawn at visibility 0.2 and replaces `hideGuide` (`hideGuide` equals `hide: [13, 15, 19]`).

- [ ] **Step 1:** Move `shot()` and its helpers from `analyze.test.mjs` into `test/fixtures/shot.js`. Make two changes:
  - replace `hideGuide` with `hide`
  - reset the LCG seed to `7` at the start of every `shot()` call, so a case's frames don't depend on earlier calls

  Then create `package.json` containing `{ "private": true, "type": "module" }`.
- [ ] **Step 2:** `git mv analyze.test.mjs test/analyze.test.js`. Import `shot` and `DT` from `./fixtures/shot.js` and `analyze` from `../analyze.js`, and change the hidden-guide case to `hide: [13, 15, 19]`.
- [ ] **Step 3:** Write `test/golden.test.js`. It runs `analyze` over these cases (`name: [opts, hand]`):
  ```js
  good: [{}, 'right'], guideBadNoDip: [{ guideBad: true, noDip: true }, 'right'], shortArmSide: [{ eTop: 152, yaw: 0 }, 'right'],
  noisy: [{ noise: 0.02, drop: 7 }, 'right'], side: [{ yaw: 0 }, 'right'], hiddenGuide: [{ guideBad: true, hide: [13, 15, 19] }, 'right'],
  shortArm45: [{ eTop: 152 }, 'right'], front: [{ yaw: 90 }, 'right'], lefty: [{ mirror: true, yaw: 135 }, 'left'],
  wrongHand: [{ mirror: true, yaw: 135 }, 'right'], filmedGuideSide: [{ yaw: 135 }, 'right'], pushNoDip: [{ noDip: true, eSet: 112, yaw: 0 }, 'right'],
  pushSide: [{ eSet: 112, yaw: 0 }, 'right'], pushGuide: [{ noDip: true, eSet: 112, guideBad: true, yaw: 0 }, 'right']
  ```
  It projects each result to JSON and compares the projections with `test/golden.json`. When `UPDATE_GOLDEN=1` is set, it writes that file instead:
  - an `error` result → `{ error }`
  - any other result →
    - `{ moments: { dip, set, release, apex, snap } }`, read from `r.moments ?? r` so it survives Task 4
    - `view`
    - `warnings`
    - `metrics`: `[name, status, round2(v), shown, gap ?? null, margin, conf]` per metric
    - `focus`: the metric names, in order
- [ ] **Step 4:** Run `node --test test/golden.test.js`. Expected: FAIL with ENOENT for `golden.json`.
- [ ] **Step 5:** Run `UPDATE_GOLDEN=1 node --test test/golden.test.js`. Check that `test/golden.json` has 14 keys and that `wrongHand` is `{ "error": … "switch to Left hand." }`.
- [ ] **Step 6:** Run `node --test`. Expected: `fail 0`. The noisy case now draws a different random sequence; its existing assertions must still hold.
- [ ] **Step 7:** Commit: `git add package.json test && git commit -m "Move tests to node:test with a shared fixture and golden snapshot"`.

### Task 2: `src/` layout, contracts, input validation, import-case test

**Files:**
- Move: `analyze.js` → `src/analyze.js`
- Create: `src/contracts.js`, `test/contracts.test.js`, `test/imports.test.js`
- Modify: `index.html` (`import … from './src/analyze.js'`), all `test/*.js` imports

**Interfaces:**
- Produces, in `src/contracts.js` (typedefs plus `export {}`):
  - `Landmark = { x, y, z: number, visibility?, presence?: number }`
  - `Frame = { t: number, lm?: Landmark[], w?: Landmark[], missed?: 'seek' }`. No `lm`/`w` means no person was found in that frame.
  - `Hand = 'right' | 'left'`
  - `Side = 'high' | 'low'`
  - `Status = 'ok' | 'fix' | 'close' | 'skip' | 'na'`
  - `RuleId = 'knee' | 'setElbow' | 'alignment' | 'extension' | 'releaseHeight' | 'wristSnap' | 'hold' | 'guideHand' | 'timing' | 'lean'`
  - `TrackPoint = { x, y, z, ix, iy, c: number }`
  - `Track = TrackPoint[][]`, indexed `[joint][frame]`
  - `Series = { elbow, arm, wrist, guide, knee, flare, lean, wristY, guideWristY, shY, hipY, footY, headY, speed: number[] }`
  - `Moments = { peak, set, top, release, dip, apex, snap, hold, gTop: number, eMax, held, jump, late: number, cut: boolean }`
  - `Measurement = { v: number, frame: number, conf: number, nograde?: string }`
  - `Rule = { id: RuleId, name, part, target: string, impact: 1|2|3, lo, hi, u: number, plane: 'sag'|'front'|null, unit: '°'|' s', show(v: number): string, good, why: string, high?, low?, na?: string, drill: string | { high: string, low: string } }`
  - `Metric = Rule & Measurement & { status: Status, shown, margin, tip: string, fmt(v: number): string, gap?: string, side?: Side, weight?: number, drill?: string, cause?: RuleId, also?: RuleId[], load?: number }`
  - `Summary = { graded, onTarget, borderline, notGraded, total: number }`
  - `Result = { error: string } | { moments: Moments, elbow: number[], knee: number[], metrics: Metric[], focus: Metric[], warnings: string[], view: number }`
  - `Shot = { at: number, v: Partial<Record<RuleId, number>> }`
  - `Trend = { metric: Metric, pts: [number, number][], n, mean, sd, hits: number }`
- Produces: `analyze(frames: Frame[], hand: Hand = 'right', dt = 1/30): Result`. It throws a `TypeError` on malformed input.

- [ ] **Step 1: Write `test/contracts.test.js`**
  ```js
  assert.throws(() => analyze('x'), { name: 'TypeError', message: 'frames must be an array' });
  assert.throws(() => analyze(shot(), 'middle'), { message: "hand must be 'right' or 'left'" });
  assert.throws(() => analyze(shot(), 'right', 0), { message: 'dt must be a positive number' });
  assert.throws(() => analyze([null]), { message: 'frame 0 must be an object with a finite t' });
  assert.throws(() => analyze([{ t: 0, lm: [], w: [] }]), { message: 'frame 0: lm must have 33 landmarks' });
  assert.throws(() => analyze([{ t: 0, lm: shot()[0].lm }]), { message: 'frame 0: lm and w must come together' });
  assert.equal(analyze([{ t: 0 }, { t: DT }, { t: 2 * DT }]).error, "Couldn't find a person in enough frames. Keep your whole body in view and try again.");
  ```
  Delete the old `analyze([null, null, null]).error` assertion from `test/analyze.test.js`.
- [ ] **Step 2: Write `test/imports.test.js`.** For `index.html` and every `src/**/*.js`, collect the relative specifiers: those in `from '…'` and `import('…')` that start with `./` or `../`, and any `src="…"` without `://`. Assert that each one resolves to an existing file, and that every path segment equals an entry of `fs.readdirSync(parent)` exactly, case included.
- [ ] **Step 3:** Run `node --test`. Expected: FAIL, because `../src/analyze.js` is not found.
- [ ] **Step 4:** `git mv analyze.js src/analyze.js`, then update the imports in `index.html` and the tests. Add `// @ts-check` and write `src/contracts.js`. In `src/analyze.js`, add a private `validate(frames, hand, dt)` that runs first and throws the exact messages from Step 1.
- [ ] **Step 5:** Get the checker once, outside the repo:
  `mkdir -p ~/.cache/tsc && curl -sL https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz | tar -xz -C ~/.cache/tsc`
- [ ] **Step 6:** Run the Checks, including the smoke check. Fix any type errors with JSDoc annotations only, never by changing behaviour. The golden snapshot is unchanged.
- [ ] **Step 7:** Commit: "Move analysis to src/, add typed contracts and input validation".

### Task 3: `src/kinematics.js` (smoothing and per-frame signals)

**Files:**
- Create: `src/kinematics.js`, `test/kinematics.test.js`
- Modify: `src/analyze.js` (now imports these instead of defining them)

**Interfaces:**
- Consumes: `Frame`, `Track`, `Series`, `Hand` (Task 2).
- Produces:
  - `angle(a, b, c): number`
  - `sg(y: number[], w: number[]): number[]`
  - `track(frames: Frame[]): Track`
  - `series(K: Track, hand: Hand, dt: number): Series`
  - `argmin` and `argmax`, as `(s: number[], from: number, to: number, ok?: (i: number) => boolean) => number`. Each returns `-1` if nothing qualifies.
  - helpers `sub`, `dot`, `deg`, `mean`, `median`, `mid`
  - `SIDE = { right: { sh: 12, el: 14, wr: 16, idx: 20, hip: 24 }, left: { sh: 11, el: 13, wr: 15, idx: 19, hip: 23 } }` and `LEGS = [[23, 25, 27], [24, 26, 28]]`
  - constants `MIN_VIS = 0.5` and `SG_HALF_WINDOW = 3` (was `H`)

- [ ] **Step 1: Write `test/kinematics.test.js`.** Move the `angle` and `sg` assertions from `test/analyze.test.js` into it, then add:
  ```js
  assert.ok(track(shot({ hide: [15] }))[15].every(p => p.c === 0 && Number.isNaN(p.x)), 'hidden joint: no position, zero confidence');
  const s = series(track(shot({ yaw: 0 })), 'right', DT);
  assert.ok(Math.abs(Math.min(...s.elbow.filter(Number.isFinite)) - 85) < 3);
  assert.equal(s.elbow.length, 40);
  ```
- [ ] **Step 2:** Run `node --test test/kinematics.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Move the helpers, `sg` and `track` into `src/kinematics.js`. `series` gathers today's per-frame arrays: `elbow`, `arm`, `wrist`, `guide`, `knee`, `flare`, `lean`, `wristY`, `shY`, `hipY`, `footY` and `speed`. It also adds two arrays:
  - `guideWristY = K[G.wr].y`, which the hand hint needs
  - `headY = K[0].iy`, the image-space nose height that the jump-height ratio needs
- [ ] **Step 4:** Run the Checks.
- [ ] **Step 5:** Commit: "Extract smoothing and per-frame signals into kinematics.js".

### Task 4: `src/phases.js` (moments and camera view, no silent 45°)

**Files:**
- Create: `src/phases.js`, `test/phases.test.js`
- Modify: `src/analyze.js`, `index.html` (`res.dip` and the other phase fields move to `res.moments`)

**Interfaces:**
- Consumes: `Series`, `Track`, `argmin`, `argmax`, `median`, `deg`, `sub`, `SIDE` (Task 3).
- Produces:
  - `findMoments(s: Series, hand: Hand, dt: number): { moments: Moments, warnings: string[] } | { error: string }`. Its warnings are the hand hint and the hidden-hips dip fallback; the errors are today's messages.
  - `cameraView(K: Track, hand: Hand, from: number, to: number): { view: number, known: boolean, warnings: string[] }`. `view` is `NaN` and `known` is false when the lines can't be read. Its warnings are the guide-hand-side warning and the new unknown-view warning.
  - `ASSUMED_VIEW = 45`
  - `Result.moments` replaces the top-level `dip`, `set`, `release`, `apex` and `snap`.
- Named constants (same values as today):
  - `HAND_HINT_M = 0.1`
  - `SET_WINDOW_S = 1.2`, `TOP_WINDOW_S = 0.5`, `DIP_WINDOW_S = 1.5`, `APEX_WINDOW_S = 0.6`, `SNAP_WINDOW_S = 0.5`
  - `MIN_ELBOW_TRAVEL = 30`, `HOLD_TOLERANCE = 15`
  - `GUIDE_SIDE_GAP_M = 0.05`, `GUIDE_SIDE_MIN_VIEW = 25`
- New copy (unknown view): `Couldn't tell the camera angle from this clip, so the margins assume 45°. Keep both shoulders and hips in frame.`

- [ ] **Step 1: Write `test/phases.test.js`.** Move these from `test/analyze.test.js`:
  - the timing checks for good: dip 0.35 s, set 0.5 s, release 0.7 s, each within 0.07
  - the noisy phases within 3 / 2 / 2 frames
  - `/switch to Left hand/`
  - the `/guide-hand side/` warning
  - view ≈45 and ≈90, within 8

  Call `findMoments(series(track(f), hand, DT), hand, DT)` and `cameraView`. Then add:
  ```js
  const blind = analyze(shot({ hide: [11, 23] }), 'right', DT);
  assert.equal(blind.error, undefined);
  assert.ok(Number.isNaN(blind.view));
  assert.ok(blind.warnings.includes("Couldn't tell the camera angle from this clip, so the margins assume 45°. Keep both shoulders and hips in frame."));
  ```
- [ ] **Step 2:** Run `node --test test/phases.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Move the phase detection and camera-view code into `src/phases.js`. `analyze` then:
  - returns `{ moments, … }`
  - passes `known ? view : ASSUMED_VIEW` on to grading
  - joins the warnings as `[...findMoments warnings, ...cameraView warnings]` (today's order)

  In `index.html`, `res[b.dataset.k]` becomes `res.moments[b.dataset.k]`, `go(res.release)` becomes `go(res.moments.release)`, and the key highlight reads `res?.moments?.[b.dataset.k]`.
- [ ] **Step 4:** Run the Checks, including the smoke check. The golden snapshot is unchanged.
- [ ] **Step 5:** Commit: "Extract phase detection and camera view; warn when the angle is unknown".

### Task 5: `src/measure.js` (raw readings)

**Files:**
- Create: `src/measure.js`, `test/measure.test.js`
- Modify: `src/analyze.js`. The metric list keeps its rule data for now, but takes `v`, `frame`, `conf` and `nograde` from `measure()`.

**Interfaces:**
- Consumes: `Track`, `Series`, `Moments`, `SIDE`, `LEGS`.
- Produces:
  - `measure(K: Track, s: Series, mo: Moments, hand: Hand): Record<RuleId, Measurement>`. Keys come in the order `knee, setElbow, alignment, extension, releaseHeight, wristSnap, hold, guideHand, timing, lean`. Values, frames and confidence formulas match today's `M` entries.
  - `MIN_JUMP = 0.03`, the body-height fraction below which timing is `NaN`.

- [ ] **Step 1: Write `test/measure.test.js`**
  ```js
  const read = (opts, hand = 'right') => { const K = track(shot(opts)), s = series(K, hand, DT); return measure(K, s, findMoments(s, hand, DT).moments, hand); };
  const m = read({});
  assert.deepEqual(Object.keys(m), ['knee', 'setElbow', 'alignment', 'extension', 'releaseHeight', 'wristSnap', 'hold', 'guideHand', 'timing', 'lean']);
  assert.ok(Math.abs(m.setElbow.v - 85) < 3 && Math.abs(m.knee.v - 120) < 5);
  assert.ok(read({ hide: [13, 15, 19] }).guideHand.conf < 0.6);
  ```
- [ ] **Step 2:** Run `node --test test/measure.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `measure`.
- [ ] **Step 4:** Run the Checks.
- [ ] **Step 5:** Commit: "Extract raw measurements into measure.js".

### Task 6: `src/rules.js` and `src/scoring.js` (coaching data vs grading logic)

**Files:**
- Create: `src/rules.js`, `src/scoring.js`, `test/scoring.test.js`, `test/fixtures/readings.js` (`base`, `ms`, `by`; Tasks 7 and 9 reuse it)
- Modify:
  - `src/analyze.js`: `grade(measure(…), view, hand)`, then `rank`
  - `index.html`: score and notes counts come from `summary`; the also-line looks up names by id
  - `test/analyze.test.js`: keeps only end-to-end assertions, and `names()` filters on `status === 'fix'`

**Interfaces:**
- Consumes: `Measurement`, `RuleId`, `Hand` (Task 2).
- Produces, in `rules.js`:
  - `RULES: Rule[]` holding the 10 rules in `measure` key order. Names, ranges, `u`, `plane`, `impact`, `part`, `target`, `show`, `good`/`high`/`low`/`why`/`drill`/`na` are verbatim from today. Each rule adds `unit`: `' s'` when `plane` is `null`, otherwise `'°'`.
  - `LINKS: [RuleId, Side, RuleId, Side | ''][]`, today's 7 links by id
  - `CONF_MIN = 0.6`, `DEPTH_ERR = 12`, `DEPTH_MAX = 0.9`, `WEIGHT_CAP = 3`
- Produces, in `scoring.js`:
  - `grade(ms: Record<RuleId, Measurement>, view: number, hand: Hand): Metric[]`, with today's status order: `na` → `skip` (depth) → `skip` (confidence) → `ok` → `close` → `fix`
  - `rank(metrics: Metric[]): Metric[]`, returning focus. It sets `cause`, `also` (ids) and `load`, and prefixes the knock-on tip.
  - `summary(metrics: Metric[]): Summary`
  - `Metric.ok` is removed

- [ ] **Step 1: Write `test/fixtures/readings.js` and `test/scoring.test.js`.** The fixture builds in-range readings:
  ```js
  const base = { knee: 120, setElbow: 85, alignment: 0, extension: 170, releaseHeight: 150, wristSnap: 60, hold: 0.5, guideHand: 0, timing: 0, lean: 5 };
  const ms = (over = {}) => Object.fromEntries(Object.entries({ ...base, ...over }).map(([k, v]) => [k, { v, frame: 0, conf: 0.95 }]));
  const by = (metrics, id) => metrics.find(m => m.id === id);
  ```
  Then assert (all at view 90 unless stated otherwise):
  ```js
  assert.deepEqual(summary(grade(ms(), 90, 'right')), { graded: 9, onTarget: 9, borderline: 0, notGraded: 1, total: 10 }); // alignment can't be seen side-on
  assert.equal(by(grade(ms(), 90, 'right'), 'alignment').status, 'skip');
  assert.deepEqual(summary(grade(ms(), 45, 'right')), { graded: 10, onTarget: 10, borderline: 0, notGraded: 0, total: 10 });
  const close = by(grade(ms({ knee: 138 }), 90, 'right'), 'knee');
  assert.deepEqual([close.status, close.gap, close.margin], ['close', '3° outside the range', '±4°']);
  const fix = by(grade(ms({ knee: 140 }), 90, 'right'), 'knee');
  assert.deepEqual([fix.status, fix.side], ['fix', 'high']);
  assert.ok(Math.abs(fix.weight - 2.5) < 1e-9); // cos(90°) isn't exactly 0, so the margin is 4 + ~1e-15
  assert.equal(by(grade(ms({ knee: 170 }), 90, 'right'), 'knee').weight, 6); // capped at 3 margins
  assert.equal(by(grade(ms({ knee: NaN }), 90, 'right'), 'knee').shown, '—');
  const g = grade({ ...ms(), guideHand: { v: 0, frame: 0, conf: 0.3 }, hold: { v: 0.1, frame: 0, conf: 0, nograde: 'X' } }, 90, 'right');
  assert.deepEqual([by(g, 'guideHand').status, by(g, 'hold').tip], ['skip', 'X']);
  const push = grade(ms({ knee: 170, setElbow: 112 }), 90, 'right'), focus = rank(push);
  assert.deepEqual(focus.map(m => m.id), ['knee']);
  assert.deepEqual([focus[0].also, by(push, 'setElbow').cause], [['setElbow'], 'knee']);
  assert.match(by(push, 'setElbow').tip, /^Likely a knock-on from your knee bend at the dip: fix that first\. /);
  assert.deepEqual(rank(grade(ms({ knee: 170, setElbow: 112, guideHand: 65 }), 90, 'right')).map(m => m.id), ['knee', 'guideHand']);
  ```
- [ ] **Step 2:** Run `node --test test/scoring.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `rules.js` and `scoring.js`, then delete the metric list, `LINKS` and the grading code from `analyze.js`.
- [ ] **Step 4:** Run the Checks, including the smoke check. The golden snapshot is unchanged (its projection never read `ok`).
- [ ] **Step 5:** Commit: "Split coaching rules from grading and ranking".

### Task 7: `src/history.js` (saved shots, no swallowed failures)

**Files:**
- Create: `src/history.js`, `test/history.test.js`
- Modify:
  - `src/analyze.js`: remove `trends`
  - `index.html`: use `history.js`; the history note shows the save error

**Interfaces:**
- Consumes: `Metric`, `Shot`, `Trend`, `RULES` (for the legacy name → id map).
- Produces:
  - `STORAGE_KEY = 'shots'`, `MAX_SHOTS = 50`
  - `parseShots(raw: string | null): Shot[]`. It drops entries that aren't `{ at: number, v: object }`, drops values that aren't finite numbers, and drops keys that are neither a `RuleId` nor a legacy rule name. It maps legacy name keys to ids.
  - `loadShots(storage: Pick<Storage, 'getItem'>): Shot[]`
  - `saveShot(storage: Pick<Storage, 'getItem' | 'setItem'>, at: number, metrics: Metric[]): { ok: true, shots: Shot[] } | { ok: false, error: string }`. It stores readings with status `ok`, `fix` or `close`, rounded to 2 decimals. It replaces a shot with the same `at` and keeps the last 50.
  - `clearShots(storage: Pick<Storage, 'removeItem'>): boolean`
  - `trends(shots: Shot[], metrics: Metric[]): Trend[]`. `Trend.metric` replaces today's `.m`.
- New copy (save failure): `Couldn't save this shot on this device (storage is full or blocked), so it isn't in your trends.`

- [ ] **Step 1: Write `test/history.test.js`.** Use two fake storages:
  - `fakeStorage()`: Map-backed; `getItem` returns `map.get(k) ?? null`
  - `brokenStorage = { getItem: () => null, setItem() { throw new Error('QuotaExceededError'); } }` Move today's trends assertions (mean 130, sd 10, hits 2, the gap leaves no zero) and switch them to ids. Then add:
  ```js
  assert.deepEqual(parseShots('{'), []); assert.deepEqual(parseShots('"x"'), []);
  assert.deepEqual(parseShots('[1,{"at":2},{"at":3,"v":{"knee":"a","lean":4}}]'), [{ at: 3, v: { lean: 4 } }]);
  assert.deepEqual(parseShots('[{"at":1,"v":{"Knee bend at the dip":120}}]'), [{ at: 1, v: { knee: 120 } }]);
  const st = fakeStorage(), metrics = grade(ms({ hold: 0.4567 }), 45, 'right'); // ms from test/fixtures/readings.js
  saveShot(st, 1, metrics); saveShot(st, 1, metrics);
  assert.equal(loadShots(st).length, 1);
  assert.equal(loadShots(st)[0].v.hold, 0.46);
  for (let i = 2; i <= 51; i++) saveShot(st, i, metrics);
  assert.deepEqual([loadShots(st).length, loadShots(st)[0].at], [50, 2]);
  assert.deepEqual(saveShot(brokenStorage, 1, metrics), { ok: false, error: "Couldn't save this shot on this device (storage is full or blocked), so it isn't in your trends." });
  assert.ok(clearShots(st) && st.getItem('shots') === null);
  ```
- [ ] **Step 2:** Run `node --test test/history.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `history.js`. `index.html` calls `saveShot(localStorage, clipAt, r.metrics)` and passes any `error` to the history note.
- [ ] **Step 4:** Run the Checks, including the smoke check.
- [ ] **Step 5:** Commit: "Move saved shots to history.js; report save failures; migrate name-keyed shots".

### Task 8: `src/pose.js` (video → frames, explicit timeouts and delegate)

**Files:**
- Create: `src/pose.js`, `test/pose.test.js`
- Modify: `index.html` (remove the inline `load`, `seek`, `opened` and the frame loop; scrubbing uses `seek`)

**Interfaces:**
- Consumes: `Frame`, `Landmark`.
- Produces:
  - constants: `STEP = 1/30`, `MAX_SECONDS = 15`, `SEEK_TIMEOUT_MS = 2000`, `OPEN_TIMEOUT_MS = 10000`, `MODEL_BYTES_ESTIMATE = 9.4 * 1048576`
  - `loadLandmarker(onProgress: (got: number, total: number) => void): Promise<{ landmarker, delegate: 'GPU' | 'CPU' }>`
  - `openVideo(video: HTMLVideoElement, file: File): Promise<void>`. It rejects with today's "Couldn't open that video…" error.
  - `seek(video: { currentTime: number, onseeked: (() => void) | null }, t: number, timeoutMs = SEEK_TIMEOUT_MS): Promise<boolean>`. It resolves `false` on timeout and clears its timer when the seek fires, so no 2 s timers are left pending.
  - `readFrames(video: { duration: number, currentTime: number, onseeked: (() => void) | null }, landmarker: { detectForVideo(v: unknown, ms: number): { landmarks: Landmark[][], worldLandmarks: Landmark[][] } }, opts: { clock: number, onFrame?: (i: number, f: Frame) => void, seekTimeoutMs?: number }): Promise<{ frames: Frame[], missedSeeks: number, clock: number }>`
    - frame times are `t = i * STEP` for `i = 0 … floor(min(duration, MAX_SECONDS) / STEP − 1e-9)`
    - a timed-out seek gives `{ t, missed: 'seek' }`, with no detection run
- New copy:
  - CPU status: `Ready. Record or choose a video of one shot. (No graphics acceleration on this device, so tracking is slower.)`
  - skipped frames, added to the report notes: `` `${n} video frame${n > 1 ? 's' : ''} couldn't be read in time and ${n > 1 ? 'were' : 'was'} skipped.` ``

- [ ] **Step 1: Write `test/pose.test.js`** using fakes:
  ```js
  const video = (duration, fires = true) => ({ duration, onseeked: null, set currentTime(t) { this._t = t; if (fires) queueMicrotask(() => this.onseeked?.()); }, get currentTime() { return this._t; } });
  let calls = 0; const lm = shot()[0];
  const marker = { detectForVideo: () => (calls++, { landmarks: [lm.lm], worldLandmarks: [lm.w] }) };
  const a = await readFrames(video(0.2), marker, { clock: 1000 });
  assert.deepEqual([a.frames.length, a.missedSeeks, a.frames.every(f => f.lm && f.w)], [6, 0, true]);
  assert.ok(Math.abs(a.clock - 1200) < 1e-6);
  calls = 0; const b = await readFrames(video(0.1, false), marker, { clock: 0, seekTimeoutMs: 5 });
  assert.deepEqual([b.missedSeeks, calls, b.frames.every(f => f.missed === 'seek' && !f.lm)], [3, 0, true]);
  assert.equal((await readFrames(video(20), marker, { clock: 0 })).frames.length, 450);
  ```
- [ ] **Step 2:** Run `node --test test/pose.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `pose.js`. `index.html`:
  - shows the CPU status copy when `delegate === 'CPU'`
  - passes `missedSeeks` through to the report notes
  - uses `seek` for scrubbing
- [ ] **Step 4:** Run the Checks, including the smoke check.
- [ ] **Step 5:** Commit: "Move video reading to pose.js; surface seek timeouts and CPU fallback".

### Task 9: `src/report.js` (pure report rendering)

**Files:**
- Create: `src/report.js`, `test/report.test.js`
- Modify: `index.html` (`show()` and `history()` call these; `MARK`, `CHIP` and `spark` move out)

**Interfaces:**
- Consumes: `Result`, `Metric`, `Summary`, `Trend`; `summary` (Task 6); `trends` (Task 7).
- Produces:
  - `MARK`, `CHIP`, moved verbatim
  - `TREND_PAD_MIN = { '°': 5, ' s': 0.05 }`, keyed by `Metric.unit`
  - `reportNotes(r: Result, sum: Summary, missedSeeks: number): string[]`. Order: warnings, camera angle (only if `view` is finite), borderline count, not-graded count, skipped frames.
  - `renderFocus(focus: Metric[], metrics: Metric[]): string`
  - `renderRows(metrics: Metric[]): string`
  - `historyNote(count: number, saveError?: string): string`
  - `renderTrends(trends: Trend[], total: number): string`
  - `sparkline(t: Trend, total: number): string`

- [ ] **Step 1: Write `test/report.test.js`.** Build inputs with `grade`/`rank` from `test/fixtures/readings.js`, then:
  ```js
  const rows = renderRows(grade(ms({ knee: 138, extension: NaN, guideHand: 65 }), 90, 'right'));
  for (const s of ['Borderline', 'Not graded', 'Not measured', 'Work on this', '35° outside the range']) assert.ok(rows.includes(s), s);
  const m3 = grade(ms({ knee: 170, setElbow: 112, guideHand: 65, lean: 40 }), 90, 'right'), f = renderFocus(rank(m3), m3);
  assert.equal(f.split('Why it matters:').length - 1, 2); assert.equal(f.split('Drill:').length - 1, 2);
  assert.ok(f.includes('Fixing this should also help your elbow at the set point.'));
  assert.ok(renderFocus([], []).includes('Nothing major stands out.'));
  const knee = grade(ms(), 45, 'right')[0], t = trends([{ at: 1, v: { knee: 120 } }, { at: 2, v: { knee: 140 } }, { at: 3, v: { knee: 130 } }], [knee])[0];
  assert.ok(sparkline(t, 3).includes('aria-label="Knee bend at the dip, oldest to newest: 120°, 140°, 130°"'));
  assert.ok(sparkline(t, 3).trimEnd().endsWith('fill="#1f4fd1"><title>Shot 3: 130°</title></circle></svg>'));
  assert.ok(reportNotes(analyze(shot(), 'right', DT), summary(grade(ms(), 45, 'right')), 2).includes("2 video frames couldn't be read in time and were skipped."));
  assert.equal(historyNote(5, 'E'), 'E');
  assert.ok(historyNote(1).startsWith('Analyze a few more shots'));
  ```
- [ ] **Step 2:** Run `node --test test/report.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `report.js` by moving today's template strings unchanged. In the sparkline padding, `m.plane === null ? 0.05 : 5` becomes `TREND_PAD_MIN[m.unit]`.
- [ ] **Step 4:** Run the Checks, including the smoke check.
- [ ] **Step 5:** Commit: "Move report rendering into pure functions in report.js".

### Task 10: `src/overlay.js` and `src/app.js`, browser check, ship

**Files:**
- Create: `src/overlay.js`, `src/app.js`
- Modify:
  - `src/kinematics.js`: `SIDE.right` gains `kn: 26` and `SIDE.left` gains `kn: 25`
  - `index.html`: delete the inline script and load `<script type="module" src="src/app.js"></script>`

**Interfaces:**
- Consumes: everything above. `PoseLandmarker` and `DrawingUtils` come from `../vendor/vision_bundle.mjs`.
- Produces: `drawPose(ctx: CanvasRenderingContext2D, frame: Frame, opts: { hand: Hand, skeleton: boolean, angles: boolean, elbow?: number, knee?: number }): void`. The arm chain is `SIDE[hand].sh → el → wr → idx`, and the labels sit at `SIDE[hand].el` and `SIDE[hand].kn`. This replaces `ARM` and `[14, 26]`/`[13, 25]`.

- [ ] **Step 1:** Move `draw()` into `drawPose` and the rest of the inline script into `src/app.js` (state, events, `go`, `step`, keyboard, toggles, clear button). `app.js` keeps no analysis, storage or rendering logic of its own.
- [ ] **Step 2:** Run the Checks. `test/imports.test.js` now covers `index.html → src/app.js → …`.
- [ ] **Step 3: Browser check** on the `shot-form-lab` preview.
  - Load `/test/fixtures/shot.js` and `/vendor/vision_bundle.mjs` with dynamic `import()`.
  - Patch `PoseLandmarker.prototype.detectForVideo` so it returns the fixture frames in order.
  - Feed a 1.5 s `MediaRecorder` webm of a blank canvas through `#file`. Do this for `shot()`, then `shot({ eTop: 152, yaw: 0 })`, then `shot({ noDip: true, eSet: 112, yaw: 0 })`.

  Expected:
  - the score, Fix-first and rows match the pre-refactor app for the same inputs
  - "Across your shots" says `3 shots saved on this device.`
  - ‹ › and the arrow keys change `#at`
  - turning both overlay toggles off leaves the canvas empty
  - Clear saved shots (with `confirm` stubbed to true) resets the history note
  - no console errors at 375 px width or at desktop width

  Afterwards, remove `shots` from localhost storage.
- [ ] **Step 4:** Commit: "Split page script into app.js and overlay.js".
- [ ] **Step 5:** `git push origin main`. Then poll `https://abdu04.github.io/shot-form-lab/src/app.js` until it returns 200, and check that `index.html` there references `src/app.js`.
