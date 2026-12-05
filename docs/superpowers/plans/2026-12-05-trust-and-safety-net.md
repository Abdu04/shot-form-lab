# Privacy line, saved-shot safety net, and CI: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Say plainly that video stays on the device, keep saved shots from being lost, and run every check on each push.

**Architecture:** Plain ES modules served as-is by GitHub Pages. Pure logic (backup/restore, device detection) lives in
`src/` and is unit-tested with `node --test`; `src/app.js` wires it to the page. Browser checks drive the real page
in Playwright with a stand-in pose engine.

**Tech Stack:** HTML/CSS/ES modules, JSDoc + `tsc --checkJs`, `node:test`, Playwright 1.63.0, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-05-trust-and-safety-net-design.md`

## Global Constraints

- Nothing on the page is fetched from another origin (the privacy line must be literally true).
- Copy: calm, short, coach voice. Privacy line verbatim: "Your video never leaves your phone. It's analyzed right here, and nothing is uploaded."
- Backup file: `shot-form-lab-backup-YYYY-MM-DD.json`, body `{ "app": "shot-form-lab", "version": 1, "exported": <ISO>, "shots": [...] }`.
- Keep at most `MAX_SHOTS` (50) newest after a restore.
- After any `src/` or `index.html` edit: `UPDATE_STAMPS=1 node --test test/stamps.test.js`.
- Type check: `tsc --noEmit --allowJs --skipLibCheck --strict false --target es2022 --module es2022 --moduleResolution bundler --lib es2023,dom src/*.js`.
- Dev dependencies pinned: `typescript` 6.0.2, `playwright` 1.63.0. `node_modules/` git-ignored.

## Review Focus

- A backup from a newer app version, or a hand-edited file with junk entries: restore keeps the valid shots, drops the rest, never throws.
- Restoring the same backup twice: adds nothing the second time and says so.
- Restoring when storage is full or blocked: plain error, existing shots untouched.
- iPad on iPadOS 13+ reports itself as a Mac: the Safari tip must still show (Macintosh UA + touch points > 1).
- Restore before any analysis (landing page, no report): works, and the report's trends pick the shots up next time.

---

### Task 1: Backup and restore logic

**Files:**
- Modify: `src/history.js`
- Test: `test/history.test.js`

**Interfaces:**
- Produces: `backupJson(shots: Shot[], now: Date) -> string` and
  `restoreShots(storage, text: string) -> { ok: true, added: number, total: number } | { ok: false, error: string }`;
  `BACKUP_ERROR` = "This file isn't a Shot Form Lab backup.", `RESTORE_SAVE_ERROR` = "Couldn't restore: storage on this device is full or blocked."

- [ ] **Step 1: Failing tests** in `test/history.test.js`:
  - `backupJson` round-trips: `JSON.parse(backupJson(shots, d))` has `app: 'shot-form-lab'`, `version: 1`, `exported: d.toISOString()`, `shots` equal to input.
  - `restoreShots` into empty storage adds all; `total` equals count.
  - Same `at` in storage and file keeps the stored entry; second restore of the same file gives `added: 0`.
  - Junk entries (no `at`, NaN values, unknown keys) are dropped; valid ones kept.
  - Not JSON, wrong `app`, `shots` not an array → `{ ok: false, error: BACKUP_ERROR }`.
  - 40 stored + 30 new → `total: 50`, newest kept, sorted by `at`.
  - `setItem` throws → `{ ok: false, error: RESTORE_SAVE_ERROR }`, storage unchanged.
- [ ] **Step 2:** `node --test test/history.test.js` → FAIL (not exported).
- [ ] **Step 3:** Implement both in `src/history.js`; validate shots with the existing `parseShots` (re-serialise the array through it), merge with stored winning, sort by `at`, `slice(-MAX_SHOTS)`.
- [ ] **Step 4:** `node --test test/history.test.js` → PASS.
- [ ] **Step 5:** Commit.

### Task 2: Device helpers for the Home Screen tip and storage request

**Files:**
- Create: `src/device.js`
- Test: `test/device.test.js`

**Interfaces:**
- Produces: `iosSafari({ userAgent, maxTouchPoints, standalone }) -> boolean` (true for iPhone/iPod/iPad Safari and iPadOS-as-Mac with touch; false for CriOS/FxiOS/EdgiOS/OPiOS, and when `standalone`),
  `persistOnce(storage: { persisted?, persist? } | undefined) -> Promise<boolean>` (no-op when missing or already persisted).

- [ ] **Step 1: Failing tests:** real UA strings for iPhone Safari (true), iPhone Chrome `CriOS` (false), iPad as Macintosh with `maxTouchPoints: 5` (true), Mac Safari `maxTouchPoints: 0` (false), Android Chrome (false), iPhone Safari with `standalone: true` (false); `persistOnce(undefined)` resolves false; with `persisted()` true it never calls `persist`; otherwise returns `persist()`'s result.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS. **Step 5:** commit.

### Task 3: Self-hosted font, icons, manifest, privacy line

**Files:**
- Create: `fonts/archivo-latin-wdth-wght.woff2`, `icons/icon.svg`, `icons/icon-192.png`, `icons/icon-512.png`, `icons/maskable-512.png`, `icons/apple-touch-icon.png`, `manifest.webmanifest`
- Modify: `index.html` (head links, `@font-face`, privacy line under `.lead`)
- Test: `test/site.test.js`

- [ ] **Step 1: Failing tests** in `test/site.test.js`:
  - `index.html` contains no `http://` or `https://` in `src=`, `href=`, `@import` or `url(` (outside comments).
  - `index.html` links `manifest.webmanifest`, `icons/icon.svg` (rel icon) and `icons/apple-touch-icon.png`.
  - `manifest.webmanifest` parses; `display: "standalone"`, `start_url: "./"`, `scope: "./"`, `theme_color` and `background_color` `#0B0E14`; every icon `src` exists on disk; one icon has `purpose: "maskable"`.
  - The privacy sentence appears verbatim.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Font: `npm pack @fontsource-variable/archivo`, take the latin wdth+wght (`full`) woff2; `@font-face` with `font-weight 100 900`, `font-stretch 62% 125%`, `font-display swap`, plus `<link rel="preload" as="font" type="font/woff2" crossorigin>`. Drop the Google Fonts links. Icons: draw `icons/icon.svg` (amber set-point "L" with its arc on `#0B0E14`, maskable variant with 20% safe padding) and render PNGs with headless Chromium. Privacy line: `<p class="note priv">` under `.lead`, with a small lock glyph.
- [ ] **Step 4:** run → PASS; restamp.
- [ ] **Step 5:** Commit.

### Task 4: Wire backup, restore, the tip and persist() into the page

**Files:**
- Modify: `index.html` (buttons, landing restore link, tip markup, CSS), `src/app.js`

**Interfaces:**
- Consumes: `backupJson`, `restoreShots` (Task 1); `iosSafari`, `persistOnce` (Task 2).
- Element ids: `#backup`, `#restore`, `#restoreFile` (hidden `<input type=file accept=".json,application/json">`), `#restoreLand` (landing link, shown only with 0 saved shots and no report), `#homeTip` + `#homeTipOk`. Tip dismissal key `localStorage['homeTipDone'] = '1'`.

- [ ] **Step 1:** Trends actions become: Back up · Restore · Export CSV · Clear history. With 0 shots only Restore shows. Restore result announced via `#announce` and shown in `#histNote`: "Restored N shots." / "Nothing new: those shots are already here." / the error.
- [ ] **Step 2:** `#restoreLand` under the guide: "Moving from another device? Restore a backup." Hidden once shots exist or a report shows.
- [ ] **Step 3:** After a save leaves ≥ 2 shots, call `persistOnce(navigator.storage)` once per page load.
- [ ] **Step 4:** `#homeTip` in the trends section when `iosSafari(...)`, ≥ 1 shot and not dismissed: "Safari can clear this site's data if you don't open it for 7 days. Add it to your Home Screen (Share › Add to Home Screen) to keep your shots." + "Got it".
- [ ] **Step 5:** Restamp, `node --test`, type check → PASS. Commit.

### Task 5: Browser checks in the repo, and CI

**Files:**
- Create: `e2e/serve.mjs` (Playwright context + route-to-disk helper, stand-in engine), `e2e/fake-engine.mjs`, `e2e/fixtures/clip.webm`, `e2e/layout.e2e.mjs`, `e2e/flows.e2e.mjs`, `.github/workflows/ci.yml`, `package-lock.json`
- Modify: `package.json`, `.gitignore`

- [ ] **Step 1:** Port the scratchpad audit (`journey.cjs`) to `e2e/layout.e2e.mjs`: one `test()` per viewport (320, 390, 600, 768, 1280, 1920), states loading/ready/tracking/first/history/history-open/error; assert no issues; keep the touch-emulation fix and the "no keyboard hint on touch" check.
- [ ] **Step 2:** Port `flows.cjs` to `e2e/flows.e2e.mjs`; add: Back up downloads a file `restoreShots` accepts; Restore on the landing page with an empty store adds the shots and hides the link; restoring twice says nothing new; a non-backup file shows the error; the Home Screen tip shows for an iPhone UA with a saved shot and stays gone after "Got it".
- [ ] **Step 3:** `package.json`: devDependencies `typescript` 6.0.2, `playwright` 1.63.0; scripts `test` = `node --test test/`, `typecheck` = the Global Constraints command, `e2e` = `node --test e2e/`. `npm install` to write the lockfile (with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`); `.gitignore` adds `node_modules/`.
- [ ] **Step 4:** `.github/workflows/ci.yml`: on `push` and `pull_request`; `ubuntu-latest`, Node 22, `npm ci`, `npm test`, `npm run typecheck`, `npx playwright install --with-deps chromium`, `npm run e2e`.
- [ ] **Step 5:** Run `npm test`, `npm run typecheck`, `npm run e2e` locally → all PASS. Commit and push; if the workflow file is refused, push the rest and hand the file to the user.
