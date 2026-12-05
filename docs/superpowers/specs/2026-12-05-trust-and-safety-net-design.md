# Privacy line, saved-shot safety net, and CI: design

Approved 2026-12-05 ("do the other parts"). The sample shot is deferred until a stock clip is chosen.

## Why
Make the tool feel trustworthy at first glance, stop people silently losing their shot history, and stop regressions
reaching the live site. Polish is the goal: every addition should be quiet and fit the existing film-room style.

## Goals
1. **Privacy, said plainly.** "Your video never leaves your phone" on the landing panel. Nothing on the page is loaded
   from another site, so the line is true of every request: the Archivo font is self-hosted.
2. **Saved shots survive.**
   - Installable: web app manifest, app icons (192, 512, maskable 512, Apple touch 180, SVG favicon).
   - `navigator.storage.persist()` asked once the user is tracking trends.
   - iPhone/iPad Safari tip: Safari can clear a site's data after 7 days without a visit; adding to the Home Screen
     keeps it. Dismissible.
   - Back up to a JSON file; Restore merges a backup in without duplicates. Restore is reachable with no saved shots
     (the new-phone case).
3. **CI.** A GitHub Actions workflow on every push and pull request: unit tests, type check, and the browser checks
   (layout across viewports, and the share/export/backup/clear flows) with the stand-in pose engine.

## Non-goals
Sample shot (deferred). Offline caching / service worker. Accounts or cloud sync. Importing CSV.

## Anti-goals
Anything that sends data off the device. Nagging: the iPhone tip and the storage request must not interrupt analysis.
Flaky CI: browser checks must be deterministic.

## Approaches considered
- Sample shot: live run through the real engine (picked) vs pre-computed results. Deferred with the clip.
- Backup format: JSON with a version (picked) vs reusing the CSV (lossy: rounded, minute timestamps, no ids).
- CI browser checks: stand-in pose engine (picked; fast and deterministic) vs the real engine (slow, needs a real
  person on video, results vary by CPU).

## Decided with the user
Privacy line on the landing panel; manifest and icons; persist(); iPhone tip; JSON backup and merge-restore usable
with no shots; CI with unit tests, type check and the browser checks moved into the repo.

## Builder's calls (mine, open to correction)
- **Privacy copy:** "Your video never leaves your phone. It's analyzed right here, and nothing is uploaded." Under the
  lead on the landing panel.
- **Font:** the variable Archivo (wdth + wght axes, latin) from the OFL-licensed `@fontsource-variable/archivo` npm
  package, committed under `fonts/`, preloaded.
- **Icon:** amber angle mark (the set-point "L" with its arc) on the app's near-black, matching the overlay.
- **persist():** asked after the second saved shot (the user has started tracking trends), once; Firefox may show a
  prompt, so not on the very first analysis.
- **iPhone tip:** iOS/iPadOS Safari only (not other iOS browsers, not when already on the Home Screen), shown in the
  trends section once there's at least one saved shot; "Got it" hides it for good.
- **Backup file:** `shot-form-lab-backup-YYYY-MM-DD.json` = `{ app: "shot-form-lab", version: 1, exported, shots }`.
  Restore validates with the same parser as storage, keeps the existing entry when a shot is in both, keeps the newest
  50, and says how many were added. A file that isn't a backup gets a plain error.
- **Where Restore lives:** in the trends actions (with Back up, Export CSV, Clear history), and, when nothing is saved
  yet, as a "Restore a backup" link under the filming guide on the landing panel.
- **CI layout:** browser checks in `e2e/` (outside `test/`, so a bare `node --test` stays unit-only), run with
  `node --test e2e/`; six viewports (320, 390, 600, 768, 1280, 1920) to keep the run to a few minutes. Dev
  dependencies pinned to the versions already used here: TypeScript 6.0.2, Playwright 1.63.0.
- **If GitHub refuses the workflow push** from this session, hand the user the file to add.

## Left to the builder
Exact CSS, icon drawing details, test structure.
