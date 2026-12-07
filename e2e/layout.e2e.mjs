// Walks the page through every state at phone, tablet and desktop widths and checks nothing spills: no sideways
// scroll, no box off screen, no text wider than its box, no controls or headings on top of each other, and no
// keyboard hint on a touch screen. Set E2E_SCREENSHOTS=<dir> to also save a full-page screenshot of each state.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { openPage, ready, analyzeClip, seed, SHOTS, CLIP } from './serve.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
/** [width, height, touch] */
const VIEWS = [[320, 640, true], [390, 844, true], [600, 900, true], [768, 1024, true], [1280, 800, false], [1920, 1080, false]];
const STATES = ['loading', 'ready', 'tracking', 'first', 'history', 'error', 'crowd', 'sample'];
const DIR = process.env.E2E_SCREENSHOTS;

/** Everything visibly wrong with the page as it stands, as readable lines. @param {import('playwright').Page} page */
const audit = page => page.evaluate(() => {
  window.scrollTo(0, 0); // the sticky masthead would otherwise sit on top of scrolled content
  const W = document.documentElement.clientWidth, out = /** @type {string[]} */ ([]);
  const desc = (/** @type {Element} */ el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].join('.') : '')
    + ` "${(el.textContent || '').trim().slice(0, 30)}"`;
  if (document.documentElement.scrollWidth > W) out.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${W})`);
  const seen = (/** @type {Element} */ el) => { for (let e = /** @type {Element | null} */ (el); e; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') return false; } return true; };
  // a closed <details> keeps boxes for its hidden content; only its summary is really on screen
  const shut = (/** @type {Element} */ el) => !!el.closest('details:not([open])') && !el.closest('summary');
  const els = [...document.querySelectorAll('body *')].filter(el => !el.closest('.sr, .stage, .meter, svg *, [hidden]') && !shut(el) && seen(el));
  for (const el of els) {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (!r.width || !r.height) continue;
    if (r.right > W + 0.5 || r.left < -0.5) out.push(`off screen ${r.left.toFixed(0)}–${r.right.toFixed(0)}: ${desc(el)}`);
    if (cs.display !== 'inline' && el.tagName !== 'svg' && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && !['auto', 'scroll'].includes(cs.overflowX))
      out.push(`content wider than its box (${el.scrollWidth} > ${el.clientWidth}): ${desc(el)}`);
  }
  const boxes = els.filter(el => el.matches('button, .btn, .seg label, .tog label, summary, h1, h2, .score, #status, #stDetail, .readout > span, .kf, .fx-head b, .gap, .acts > *'))
    .map(el => /** @type {const} */ ([el, el.getBoundingClientRect()]));
  for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
    const [ea, ra] = boxes[a], [eb, rb] = boxes[b];
    if (ea.contains(eb) || eb.contains(ea)) continue;
    const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
    if (ox > 1 && oy > 1) out.push(`overlap: ${desc(ea)} × ${desc(eb)}`);
  }
  return [...new Set(out)];
});

/** @type {import('playwright').Browser} */
let browser;
before(async () => { browser = await chromium.launch(); });
after(() => browser.close());

for (const [w, h, touch] of VIEWS) {
  test(`nothing overflows, clips or overlaps at ${w}×${h}`, async () => {
    const found = /** @type {string[]} */ ([]);
    for (const state of STATES) {
      /** @type {() => void} */
      let release = () => {};
      const held = new Promise(r => { release = () => r(undefined); });
      const { page, ctx, errors } = await openPage(browser, {
        width: w, height: h, phone: touch, userAgent: touch ? IPHONE : undefined,
        fake: state === 'tracking' ? { delay: 90 } : state === 'error' ? { none: true } : state === 'crowd' ? { crowd: 'bystander' } : {},
        init: state === 'history' ? seed(SHOTS) : undefined,
        gate: f => (state === 'loading' && f.endsWith('.task') ? held : undefined),
      });
      // a full-page screenshot drops Playwright's touch emulation, so the page would match (hover:hover) and
      // (pointer:fine) afterwards: switch it back on before checking
      const cdp = touch ? await ctx.newCDPSession(page) : null;
      const check = async (/** @type {string} */ name) => {
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(250);
        if (DIR) {
          await page.screenshot({ path: `${DIR}/${w}-${name}.png`, fullPage: true });
          if (cdp) { await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false }); await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); }
        }
        for (const issue of await audit(page)) found.push(`${name}: ${issue}`);
        if (touch && await page.evaluate(() => getComputedStyle(/** @type {Element} */ (document.querySelector('.kb'))).display) !== 'none') found.push(`${name}: keyboard hint shown on a touch screen`);
      };
      if (state === 'loading') { await page.waitForTimeout(600); await check('loading'); release(); }
      else if (state === 'ready') { await ready(page); await check('ready'); }
      else if (state === 'tracking') { await ready(page); await page.setInputFiles('#file', CLIP); await page.waitForTimeout(1800); await check('tracking'); }
      else if (state === 'error') {
        await ready(page); await page.setInputFiles('#file', CLIP);
        await page.waitForFunction(() => /Couldn't/.test(document.getElementById('status')?.textContent ?? ''), null, { timeout: 60000 });
        await check('error');
      } else if (state === 'sample') {
        await ready(page); await page.click('#sample');
        await page.waitForFunction(() => !document.getElementById('report')?.hidden, null, { timeout: 60000 });
        await check('sample');
      } else {
        await analyzeClip(page);
        await check(state);
        if (state === 'history') { // a measurement row and the filming guide open too
          await page.locator('.m summary').first().click();
          await page.locator('#guide summary').click();
          await check('history-open');
        }
        if (state === 'crowd') { // choosing who to track: the bar and the boxes stay inside the picture's frame
          await page.click('#switchPlayer');
          await check('picking');
          for (const issue of await page.evaluate(() => {
            const st = /** @type {Element} */ (document.getElementById('stage')).getBoundingClientRect(), out = [];
            const bar = /** @type {HTMLElement} */ (document.querySelector('.pick-bar'));
            if (bar.scrollWidth > bar.clientWidth + 1) out.push(`pick bar wider than the stage (${bar.scrollWidth} > ${bar.clientWidth})`);
            for (const el of [...document.querySelectorAll('#pickBoxes .cand, #pickBoxes .cand > span, #pickCancel')]) {
              const r = el.getBoundingClientRect();
              if (r.left < st.left - 0.5 || r.right > st.right + 0.5 || r.top < st.top - 0.5 || r.bottom > st.bottom + 0.5) out.push(`outside the stage: ${el.className || el.id} "${el.textContent}"`);
            }
            const barR = bar.getBoundingClientRect();
            for (const el of document.querySelectorAll('#pickBoxes .cand > span')) if (el.getBoundingClientRect().top < barR.bottom - 0.5) out.push(`tag under the bar: "${el.textContent}"`);
            return out;
          })) found.push(`picking: ${issue}`);
        }
      }
      for (const e of errors) found.push(`${state}: page error: ${e}`);
      await ctx.close();
    }
    assert.deepEqual(found, []);
  });
}
