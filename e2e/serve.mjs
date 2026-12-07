// Opens the real page in Playwright, served straight from this checkout, with the stand-in pose engine.
// https://app.local, because clipboard and share need a secure context; nothing goes to the network.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const ROOT = path.join(import.meta.dirname, '..');
export const ORIGIN = 'https://app.local';
export const CLIP = path.join(import.meta.dirname, 'fixtures', 'clip.webm');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

/**
 * @param {import('playwright').Browser} browser
 * @param {{ width?: number, height?: number, phone?: boolean, userAgent?: string, fake?: object, init?: [Function, unknown],
 *   gate?: (path: string) => Promise<void> | void, query?: string }} [o]
 *   fake = window.__fake for the stand-in engine; init = an extra init script and its argument, run before the page's own;
 *   gate = awaited before a file is served (hold the model download to see the loading state); query = '?debug' and the like
 */
export async function openPage(browser, { width = 1440, height = 900, phone = false, userAgent, fake = {}, init, gate, query = '' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 3 : 2, isMobile: phone, hasTouch: phone,
    userAgent, acceptDownloads: true, ignoreHTTPSErrors: true });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  await ctx.addInitScript(f => { /** @type {any} */ (window).__fake = f; }, fake);
  if (init) await ctx.addInitScript(.../** @type {[any, any]} */ (init));
  const page = await ctx.newPage(), errors = /** @type {string[]} */ ([]);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/*', async r => {
    const url = new URL(r.request().url());
    if (url.origin !== ORIGIN) return r.abort(); // the page must not reach another site
    const f = decodeURIComponent(url.pathname);
    await gate?.(f);
    const file = f === '/vendor/vision_bundle.mjs' ? path.join(import.meta.dirname, 'fake-engine.mjs') : path.join(ROOT, f);
    try { await r.fulfill({ body: await readFile(file), contentType: TYPES[/** @type {keyof TYPES} */ (path.extname(file))] ?? 'application/octet-stream' }); }
    catch { await r.fulfill({ status: 404 }); }
  });
  await page.goto(`${ORIGIN}/index.html${query}`);
  return { page, ctx, errors };
}

/** Waits until the pose engine is ready to take a clip. @param {import('playwright').Page} page */
export const ready = page => page.waitForFunction(() => !(/** @type {HTMLInputElement} */ (document.getElementById('file'))).disabled, null, { timeout: 30000 });

/** Runs the test clip and waits for the report. @param {import('playwright').Page} page */
export async function analyzeClip(page) {
  await ready(page);
  await page.setInputFiles('#file', CLIP);
  await page.waitForFunction(() => !document.getElementById('report')?.hidden, null, { timeout: 60000 });
  await page.waitForTimeout(300);
}

/** @param {import('playwright').Page} page @param {string} sel */
export const text = (page, sel) => page.locator(sel).evaluate(e => (e.textContent ?? '').trim());

/** Saved shots seeded before the page loads: [init script, argument] for openPage's init. @param {object[]} shots */
export const seed = shots => /** @type {[Function, unknown]} */ ([s => localStorage.setItem('shots', JSON.stringify(s)), shots]);

/** Nine saved shots on different days. */
export const SHOTS = Array.from({ length: 9 }, (_, i) => ({ at: Date.UTC(2026, 10, 20 + i, 17, 5), v: { knee: 115 + i, setElbow: 85 + i, hold: 0.3 + i / 50 } }));
