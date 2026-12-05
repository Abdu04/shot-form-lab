// Clicks through the report's controls on the real page (stand-in pose engine) and checks what each one produces:
// share/copy, save frame, CSV, backup and restore, leaving a shot out, clearing, the Home Screen tip, persistent storage.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { openPage, ready, analyzeClip, text, seed, SHOTS } from './serve.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const backupFile = (/** @type {object[]} */ shots) => ({ name: 'shot-form-lab-backup-2026-12-01.json', mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({ app: 'shot-form-lab', version: 1, exported: '2026-12-01T10:00:00.000Z', shots })) });
const stored = (/** @type {import('playwright').Page} */ page) => page.evaluate(() => JSON.parse(localStorage.getItem('shots') ?? '[]').length);
const pngSize = (/** @type {Buffer} */ buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];

/** @type {import('playwright').Browser} */
let browser;
before(async () => { browser = await chromium.launch(); });
after(() => browser.close());

// ---- backup and restore ----

test('Back up downloads a dated file that holds the saved shots', async () => {
  const { page, ctx, errors } = await openPage(browser);
  await analyzeClip(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#backup')]);
  assert.match(dl.suggestedFilename(), /^shot-form-lab-backup-\d{4}-\d\d-\d\d\.json$/);
  const file = JSON.parse(fs.readFileSync(/** @type {string} */ (await dl.path()), 'utf8'));
  assert.equal(file.app, 'shot-form-lab');
  assert.equal(file.version, 1);
  assert.equal(file.shots.length, 1);
  assert.equal(await text(page, '#backup .lbl'), 'Saved');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a new device can restore a backup from the landing page, before any analysis', async () => {
  const { page, ctx, errors } = await openPage(browser);
  await ready(page);
  assert.ok(await page.locator('#restoreLand').isVisible(), 'offered with nothing saved');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#restoreLand button')]);
  await chooser.setFiles(backupFile(SHOTS));
  await page.waitForFunction(() => /Restored/.test(document.getElementById('restoreLand')?.textContent ?? ''));
  assert.equal(await stored(page), 9);
  assert.match(await text(page, '#restoreLand'), /^Restored 9 shots\./);
  assert.ok(await page.locator('#restoreLand button').isHidden(), 'nothing more to restore');
  assert.match(await text(page, '#announce'), /^Restored 9 shots\./);
  await analyzeClip(page);
  assert.equal(await text(page, '#histNote'), '10 shots on this device, including this one.');
  assert.ok(await page.locator('#restoreLand').isHidden(), 'the report has its own Restore');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the landing link is not offered when shots are already saved', async () => {
  const { page, ctx } = await openPage(browser, { init: seed(SHOTS) });
  await ready(page);
  assert.equal(await page.locator('#restoreLand').count(), 1);
  assert.ok(await page.locator('#restoreLand').isHidden());
  await ctx.close();
});

test('restoring the same backup twice adds nothing, and says so', async () => {
  const { page, ctx, errors } = await openPage(browser, { init: seed(SHOTS) });
  await analyzeClip(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#restore')]);
  await chooser.setFiles(backupFile(SHOTS));
  await page.waitForFunction(() => /Nothing new/.test(document.getElementById('histNote')?.textContent ?? ''));
  assert.equal(await text(page, '#histNote'), 'Nothing new: those shots are already here. 10 shots on this device, including this one.');
  assert.equal(await stored(page), 10);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a file that is not a backup is refused and changes nothing', async () => {
  const { page, ctx } = await openPage(browser);
  await analyzeClip(page);
  await page.setInputFiles('#restoreFile', { name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
  await page.waitForFunction(() => /isn't a Shot Form Lab backup/.test(document.getElementById('histNote')?.textContent ?? ''));
  assert.match(await text(page, '#histNote'), /^This file isn't a Shot Form Lab backup\./);
  assert.equal(await stored(page), 1);
  await ctx.close();
});

test('a file far bigger than any backup is refused without being read', async () => {
  const { page, ctx, errors } = await openPage(browser);
  await analyzeClip(page);
  const big = Buffer.from(JSON.stringify({ app: 'shot-form-lab', version: 1, shots: SHOTS, pad: 'x'.repeat(2_000_000) }));
  await page.setInputFiles('#restoreFile', { name: 'clip.json', mimeType: 'application/json', buffer: big });
  await page.waitForFunction(() => /isn't a Shot Form Lab backup/.test(document.getElementById('histNote')?.textContent ?? ''));
  assert.equal(await stored(page), 1, 'nothing added');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('with nothing saved, Restore is the only history action offered', async () => {
  const { page, ctx } = await openPage(browser);
  await analyzeClip(page);
  await page.click('#keep'); // leave the only shot out
  assert.ok(await page.locator('#restore').isVisible());
  for (const id of ['#backup', '#exportCsv', '#clear']) assert.ok(await page.locator(id).isHidden(), id);
  await ctx.close();
});

// ---- keeping saved shots ----

test('Safari on iPhone gets a Home Screen tip once shots are saved, until dismissed', async () => {
  const { page, ctx, errors } = await openPage(browser, { width: 390, height: 844, phone: true, userAgent: IPHONE });
  await analyzeClip(page);
  assert.ok(await page.locator('#homeTip').isVisible());
  assert.match(await text(page, '#homeTip'), /Safari can clear this site's data if you don't open it for 7 days\. Add it to your Home Screen \(Share › Add to Home Screen\) to keep your shots\./);
  await page.click('#homeTipOk');
  assert.ok(await page.locator('#homeTip').isHidden());
  await page.reload();
  await analyzeClip(page);
  assert.ok(await page.locator('#homeTip').isHidden(), 'stays dismissed');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('other browsers get no Home Screen tip', async () => {
  const { page, ctx } = await openPage(browser);
  await analyzeClip(page);
  assert.equal(await page.locator('#homeTip').count(), 1);
  assert.ok(await page.locator('#homeTip').isHidden());
  await ctx.close();
});

const countPersist = /** @type {[Function, unknown]} */ ([() => {
  /** @type {any} */ (window).__persistAsked = 0;
  navigator.storage.persisted = async () => false;
  navigator.storage.persist = async () => { /** @type {any} */ (window).__persistAsked++; return true; };
}, null]);

test('persistent storage is requested once a second shot is saved, not on the first', async () => {
  let { page, ctx } = await openPage(browser, { init: countPersist });
  await analyzeClip(page);
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).__persistAsked), 0, 'first shot: not yet');
  await ctx.close();
  ({ page, ctx } = await openPage(browser, { init: countPersist }));
  await page.evaluate(() => localStorage.setItem('shots', JSON.stringify([{ at: 1, v: { knee: 120 } }])));
  await page.reload();
  await analyzeClip(page);
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).__persistAsked), 1, 'second shot: asked');
  await ctx.close();
});

// ---- share, save, CSV, leave out, clear ----

test('without a share sheet: copy the summary, save the frame, export CSV, leave the shot out and back', async () => {
  const { page, ctx, errors } = await openPage(browser);
  await analyzeClip(page);
  assert.equal(await text(page, '#share .lbl'), 'Copy summary');
  await page.click('#share'); await page.waitForTimeout(200);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(clip.startsWith('Shot Form Lab: ') && clip.includes('Every measurement'));
  assert.equal(await text(page, '#share .lbl'), 'Copied');
  assert.equal(await text(page, '#announce'), 'Copied');
  await page.waitForTimeout(1800);
  assert.equal(await text(page, '#share .lbl'), 'Copy summary', 'label comes back');
  await page.click('button[data-k=set]'); await page.waitForTimeout(400);
  let [dl] = await Promise.all([page.waitForEvent('download'), page.click('#saveFrame')]);
  assert.match(dl.suggestedFilename(), /^shot-form-lab-\d{4}-\d\d-\d\d-set-point\.png$/);
  const [w] = pngSize(fs.readFileSync(/** @type {string} */ (await dl.path())));
  const cvw = await page.evaluate(() => /** @type {HTMLCanvasElement} */ (document.getElementById('cv')).width);
  assert.equal(w, cvw * 2, 'a low-resolution clip is exported at twice the size (1280 on the long side)');
  [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportCsv')]);
  const csv = fs.readFileSync(/** @type {string} */ (await dl.path()), 'utf8');
  assert.ok(csv.startsWith('﻿Date,Time,Knee bend at the dip (°)'));
  assert.equal(csv.trim().split('\r\n').length, 2, 'header and one shot');
  assert.equal(await text(page, '#histNote'), 'Saved on this device.');
  assert.ok(await page.locator('#trend .empty').isVisible(), 'trends placeholder until the second shot');
  await page.click('#keep');
  assert.equal(await text(page, '#histNote'), 'No saved shots.');
  assert.equal(await text(page, '#keep'), 'Count this shot');
  await page.click('#keep');
  assert.equal(await text(page, '#histNote'), 'Saved on this device.');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('with ten shots: leave this one out, switch hands, and clear history with an in-place confirm', async () => {
  const { page, ctx, errors } = await openPage(browser, { init: seed(SHOTS) });
  await analyzeClip(page);
  assert.equal(await text(page, '#histNote'), '10 shots on this device, including this one.');
  assert.ok(await page.locator('#trend table').isVisible());
  await page.click('#keep');
  assert.equal(await text(page, '#histNote'), "9 shots on this device. This one isn't counted.");
  await page.click('.seg label:nth-child(2)'); await page.waitForTimeout(300);
  await page.click('.seg label:nth-child(1)'); await page.waitForTimeout(300);
  assert.equal(await text(page, '#histNote'), "9 shots on this device. This one isn't counted.", 'switching hands does not put it back');
  await page.click('#clear');
  assert.equal(await text(page, '#confirmText'), "Delete all 9 saved shots? This can't be undone.");
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'confirmNo', 'focus starts on Cancel');
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#confirm').isHidden() && await page.locator('#histActs').isVisible());
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'clear');
  assert.equal(await stored(page), 9, 'nothing deleted on cancel');
  await page.click('#clear'); await page.click('#confirmYes');
  assert.equal(await page.evaluate(() => localStorage.getItem('shots')), null);
  assert.equal(await text(page, '#histNote'), 'No saved shots.');
  assert.equal(await text(page, '#announce'), 'Saved shots deleted.');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'keep');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('with a share sheet: shares the frame image and the summary', async () => {
  const { page, ctx, errors } = await openPage(browser, { init: [() => {
    const w = /** @type {any} */ (window); w.__shared = [];
    navigator.share = async d => { w.__shared.push({ text: d?.text, files: (d?.files ?? []).map(f => ({ name: f.name, type: f.type, size: f.size })) }); };
    navigator.canShare = () => true;
  }, null] });
  await analyzeClip(page);
  assert.equal(await text(page, '#share .lbl'), 'Share');
  await page.click('#share'); await page.waitForTimeout(300);
  const [sent] = await page.evaluate(() => /** @type {any} */ (window).__shared);
  assert.equal(sent.files.length, 1);
  assert.equal(sent.files[0].type, 'image/png');
  assert.ok(sent.files[0].size > 10000);
  assert.ok(sent.text.startsWith('Shot Form Lab: '));
  assert.deepEqual(errors, []);
  await ctx.close();
});
