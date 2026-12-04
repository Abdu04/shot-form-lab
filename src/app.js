// @ts-check
// Page wiring: DOM state and events. Analysis, storage and rendering live in the modules imported below.
// One clip at a time: choosing another while one is read cancels it, waits for it to let go of the video, then starts
// the new one. A clip that fails is released and the page goes back to its empty state, so nothing stale lingers.
import { analyze } from './analyze.js';
import { loadLandmarker, openVideo, releaseVideo, seek, readFrames, clock, fitWithin, frameGrabber, visibleGate, isAbort, ClipError,
  TrackingError, STEP, MAX_SECONDS, FRAME_MAX_SIDE } from './pose.js';
import { loadShots, saveShot, clearShots, trends } from './history.js';
import { summary } from './scoring.js';
import { reportNotes, renderFocus, renderRows, historyNote, renderTrends, missedNote, renderTimeline, PHASES } from './report.js';
import { drawPose } from './overlay.js';

/** @typedef {'dip' | 'set' | 'release' | 'snap'} Key the phase buttons' data-k values */
/** @typedef {Awaited<ReturnType<typeof loadLandmarker>>['landmarker']} Landmarker */
// shortcut: DOM lookups are untyped (ids are fixed in index.html); type them if the markup starts changing often
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const vid = $('vid'), cv = $('cv'), file = $('file'), scrub = $('scrub'), prog = $('prog');
/** @type {CanvasRenderingContext2D | null} null if the browser is out of canvas memory: no overlay, analysis still runs */
const ctx = cv.getContext('2d');
const MB = 1048576;
const PLAYHEAD_HALF = 7; // px: the playhead's half-width; the timeline plot is inset by this so frames line up with it
// made once for the page's life and shared by every clip: the landmarker's clock, the frame canvas, the visibility listener
const tick = clock(), grab = frameGrabber(document.createElement('canvas')), ready = visibleGate(document);
/** @type {Landmarker | undefined} */
let pose;
/** @type {import('./contracts.js').Frame[]} */
let frames = [];
/** @type {Extract<import('./contracts.js').Result, { metrics: unknown }> | null} the last successful analysis */
let res = null;
/** @type {import('./contracts.js').Hand} */
let hand = 'right';
let busy = false, clipAt = 0, missed = 0;
/** the clip being read (aborted when another is chosen), and the chain that runs clips one after another */
let current = new AbortController(), queue = Promise.resolve();

const deg = (/** @type {number | undefined} */ v) => (v === undefined || isNaN(v) ? '—' : `${Math.round(v)}°`);
const say = (/** @type {string} */ msg, /** @type {number | null} */ p = null) => { $('status').textContent = msg; prog.hidden = p == null; if (p != null) prog.value = p; };
try { const h = localStorage.getItem('hand'); if (h === 'left' || h === 'right') hand = h; } catch {}
/** @type {HTMLInputElement} */ (document.querySelector(`input[name=hand][value=${hand}]`)).checked = true;

/** The phase frame i is, if it's one of the four. @param {number} i */
const phaseAt = i => PHASES.find(([k]) => res?.moments[k] === i)?.[1];
/** Canvas pixels per CSS pixel at the size the clip is shown (letterboxed like the video), so the overlay's lines and
 * labels come out the same size on screen whatever the clip's resolution or the window's size. */
const unit = () => { const s = Math.min(cv.clientWidth / cv.width, cv.clientHeight / cv.height); return s > 0 ? 1 / s : 1; };
/** @param {import('./contracts.js').Frame | undefined} f @param {number} i */
const draw = (f, i) => ctx && drawPose(ctx, f, { hand, skeleton: $('skel').checked, angles: $('angles').checked, elbow: res?.elbow[i],
  knee: res?.knee[i], phase: phaseAt(i), unit: unit() });
const redraw = () => { if (frames.length && !busy) draw(frames[+scrub.value], +scrub.value); };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** @param {number} i */
function label(i) {
  /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-k]')).forEach(b => b.classList.toggle('on', res?.moments[/** @type {Key} */ (b.dataset.k)] === i));
  $('atFrame').textContent = `${i + 1}/${frames.length}`;
  $('atTime').textContent = `${frames[i].t.toFixed(2)} s`;
  $('atElbow').textContent = deg(res?.elbow[i]);
  $('atKnee').textContent = deg(res?.knee[i]);
  $('atPhase').textContent = document.querySelector('.keys .on')?.textContent ?? '';
}

// Scrubbing asks for frames faster than a video can seek: one seek runs at a time, always toward the latest frame asked
// for, so dragging the slider never piles up seeks for the decoder to work through.
let want = -1, seeking = false;
/** @param {number} i */
async function go(i) {
  if (!frames[i] || busy) return;
  want = i; scrub.value = i; label(i);
  if (seeking) return;
  seeking = true;
  try {
    while (want >= 0 && !busy) {
      const target = want, clip = clipAt;
      await seek(vid, frames[target].t);
      if (clip !== clipAt) continue; // another clip came in meanwhile: want is now its frame, or -1
      if (want === target) { want = -1; draw(frames[target], target); }
    }
  } finally { seeking = false; }
}

/** @param {number} d frames to move @returns {boolean} false at either end, where there is nothing to step to */
function step(d) {
  const i = Math.min(frames.length - 1, Math.max(0, +scrub.value + d));
  if (busy || i === +scrub.value) return false;
  go(i);
  return true;
}

// Chrome throws on merely reading window.localStorage when site data is blocked; history.js then reports the failed save
const store = (() => { try { return localStorage; } catch { const no = () => { throw new Error('storage blocked'); }; return { getItem: () => null, setItem: no, removeItem: no }; } })();
/** @param {NonNullable<typeof res>} r @param {string} [error] @param {number} [dropped] */
function history(r, error = '', dropped = 0) {
  const shots = loadShots(store), many = shots.length > 1;
  $('histNote').textContent = historyNote(shots.length, error, dropped);
  $('trend').innerHTML = many ? renderTrends(trends(shots, r.metrics), shots.length) : '';
  $('clear').hidden = !shots.length;
}

/** analyze() throws only on a bug: keep the page usable and the cause in the console. @returns {import('./contracts.js').Result} */
function grade() {
  try { return analyze(frames, hand, STEP); } catch (e) {
    console.error(e);
    return { error: 'Something went wrong analysing this clip. Try another clip, or reload the page.' };
  }
}

/** @param {import('./contracts.js').Result} r */
function show(r) {
  // skipped frames may be why it failed (slow seeks on older phones), so say so here too
  if ('error' in r) { res = null; say(missed ? `${r.error} ${missedNote(missed)}` : r.error); $('report').hidden = $('nav').hidden = true; return; }
  res = r;
  const sum = summary(r.metrics), warn = reportNotes(r, sum, missed);
  $('warn').replaceChildren(...warn.map(text => Object.assign(document.createElement('li'), { textContent: text })));
  $('warn').hidden = !warn.length;
  $('score').innerHTML = `${sum.onTarget}<small>/${sum.graded}</small>`;
  $('tl').innerHTML = renderTimeline(r, frames.length);
  $('guide').open = false; // the report takes the sidebar; the filming tips stay one tap away
  $('top').innerHTML = renderFocus(r.focus, r.metrics);
  $('rows').innerHTML = renderRows(r.metrics);
  // a moment that wasn't found (no dip in an upper-body close-up) has nothing to jump to
  /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-k]')).forEach(b => { b.disabled = !(r.moments[/** @type {Key} */ (b.dataset.k)] >= 0); });
  const saved = saveShot(store, clipAt, r.metrics);
  history(r, 'error' in saved ? saved.error : '', 'dropped' in saved ? saved.dropped : 0);
  scrub.max = frames.length - 1;
  $('report').hidden = $('nav').hidden = false;
  say('Done. Scrub through the shot or jump to a key moment.');
}

/** Forgets the clip's frames, report and overlay. The video element is released separately, by whoever ends the clip. */
function resetClip() {
  frames = []; res = null; missed = 0; want = -1; clipAt = 0;
  $('report').hidden = $('nav').hidden = $('tlHover').hidden = true;
  ctx?.clearRect(0, 0, cv.width, cv.height);
}

/** @param {File} f @param {Landmarker} landmarker @param {AbortSignal} signal */
async function loadClip(f, landmarker, signal) {
  if (signal.aborted) return; // another clip was chosen while this one waited its turn
  busy = true; resetClip();
  try {
    say('Opening the video…');
    await openVideo(vid, f, { signal });
    $('empty').style.display = 'none';
    $('stage').classList.add('live');
    $('stage').style.setProperty('--ar', vid.videoWidth / vid.videoHeight);
    // the overlay only draws lines: display resolution is plenty, and a 4K canvas would hold 33 MB per clip
    Object.assign(cv, fitWithin(vid.videoWidth, vid.videoHeight, FRAME_MAX_SIDE));
    const end = Math.min(vid.duration, MAX_SECONDS);
    say(vid.duration > MAX_SECONDS ? `Long clip: reading the first ${MAX_SECONDS} s. Trim to one shot for best results.` : 'Tracking your body…', 0);
    const read = await readFrames(vid, landmarker, { tick, signal, ready, source: grab, onFrame: (i, fr) => { draw(fr, i); prog.value = fr.t / end; } });
    frames = read.frames; missed = read.missedSeeks; busy = false; clipAt = Date.now();
    show(grade());
    if (res) go(res.moments.release);
  } catch (e) {
    if (isAbort(e)) return; // the newer clip resets the page itself
    if (!(e instanceof ClipError)) console.error(e);
    releaseVideo(vid); resetClip();
    $('empty').style.display = ''; $('stage').classList.remove('live'); $('stage').style.removeProperty('--ar');
    // MediaPipe's graph stays broken after an error, failing every later clip: rebuild it rather than ask for a reload
    if (e instanceof TrackingError) { try { landmarker.close(); } catch {} start(true); }
    else say(e instanceof ClipError ? e.message : 'Something went wrong reading that video. Try again, or reload the page.');
  } finally { busy = false; }
}

file.onchange = () => {
  const f = file.files[0];
  file.value = ''; // so choosing the same file again still fires
  if (!f || !pose) return;
  current.abort();
  const ctrl = current = new AbortController(), landmarker = pose;
  queue = queue.then(() => loadClip(f, landmarker, ctrl.signal)).catch(e => console.error(e));
};

/** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('input[name=hand]')).forEach(r => r.onchange = () => {
  hand = /** @type {import('./contracts.js').Hand} */ (r.value);
  try { localStorage.setItem('hand', hand); } catch {}
  if (frames.length && !busy) { show(grade()); go(+scrub.value); }
});
// Dragging the playhead with a finger, a short tick as it passes a key moment, like a detent: you feel the phases go by
// without looking down. Only for touch (a mouse has no motor) and only where the browser can (not iOS).
let finger = false, from = 0;
scrub.onpointerdown = (/** @type {PointerEvent} */ e) => { finger = e.pointerType === 'touch'; from = +scrub.value; };
scrub.onpointerup = scrub.onpointercancel = () => { finger = false; };
scrub.oninput = () => {
  const i = +scrub.value, r = res;
  // passed since the last input: between where the playhead was (exclusive) and where it is (inclusive)
  const passed = (/** @type {number} */ m) => m >= 0 && (i > from ? m > from && m <= i : m >= i && m < from);
  if (finger && r && PHASES.some(([k]) => passed(r.moments[k]))) navigator.vibrate?.(10);
  from = i;
  go(i);
};
// hover preview: a hairline and the readings under the pointer, without moving the playhead
scrub.onpointermove = (/** @type {PointerEvent} */ e) => {
  if (!res || busy || e.pointerType === 'touch') return;
  const box = scrub.getBoundingClientRect(), n = frames.length;
  const i = Math.round(Math.min(1, Math.max(0, (e.clientX - box.left - PLAYHEAD_HALF) / (box.width - 2 * PLAYHEAD_HALF))) * (n - 1));
  const x = n > 1 ? (i / (n - 1)) * 100 : 50, tip = $('tlTip');
  $('tlHover').hidden = false;
  $('tlHover').firstElementChild.style.left = `${x}%`;
  tip.innerHTML = `<b>${frames[i].t.toFixed(2)} s</b><span class="key"><b>${deg(res.elbow[i])}</b> elbow</span><span class="key knee"><b>${deg(res.knee[i])}</b> knee</span>`;
  // keep the tip on the side of the hairline with more room
  tip.style.left = x > 55 ? '' : `calc(${x}% + 8px)`;
  tip.style.right = x > 55 ? `calc(${100 - x}% + 8px)` : '';
};
scrub.onpointerleave = () => { $('tlHover').hidden = true; };
document.addEventListener('click', e => {
  const b = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest('[data-k],[data-f],[data-step]'));
  if (!b || !res) return;
  // the step buttons move on press (below); a click with no pointer behind it is Enter or Space
  if (b.dataset.step) { if (e.detail === 0) step(+b.dataset.step); return; }
  go(b.dataset.k ? res.moments[/** @type {Key} */ (b.dataset.k)] : +(b.dataset.f ?? NaN));
  $('stage').scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
});

// Holding a step button runs through the frames like holding an arrow key: one frame the moment it's pressed, then a
// steady run after a short pause. Stepping on press rather than on release is what makes the buttons feel immediate.
const HOLD_DELAY = 320, HOLD_EVERY = 66; // ms: about a keyboard's auto-repeat, ~15 frames a second
let held = 0;
const letGo = () => { clearTimeout(held); held = 0; };
/** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-step]')).forEach(b => {
  const d = +(b.dataset.step ?? 0);
  b.onpointerdown = e => {
    if (!res || e.button !== 0) return;
    letGo();
    if (!step(d)) return;
    const again = () => { held = step(d) ? setTimeout(again, HOLD_EVERY) : 0; };
    held = setTimeout(again, HOLD_DELAY);
  };
  b.onpointerup = b.onpointercancel = b.onpointerleave = letGo;
  b.oncontextmenu = e => e.preventDefault(); // a long press here is a hold, not a menu
});
addEventListener('blur', letGo);
// iOS Safari only shows :active (the pressed look) on pages that listen for touches
document.addEventListener('touchstart', () => {}, { passive: true });
// the overlay is sized in screen pixels, so redraw it when the video's shown size changes (rotation, resizing)
new ResizeObserver(redraw).observe($('stage'));

// arrow keys step frames anywhere except form fields (the slider and hand buttons use them already)
document.addEventListener('keydown', e => {
  if (!res || /** @type {Element} */ (e.target).matches?.('input, textarea') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  step(e.key === 'ArrowLeft' ? -1 : 1);
});
for (const t of [$('skel'), $('angles')]) t.onchange = redraw;
$('clear').onclick = () => {
  if (!confirm("Delete all saved shots on this device? This can't be undone.")) return;
  clearShots(store);
  if (res) history(res);
};

/** Loads the pose engine, or rebuilds it after a tracking failure (again); the picker is off until it's ready. */
function start(again = false) {
  pose = undefined; file.disabled = true; $('pickBtn').classList.add('off');
  const why = again ? 'Tracking hit an error, so the pose engine is restarting. ' : '';
  loadLandmarker((got, total) => say(why + (got < total ? `Downloading the pose model, ${(got / MB).toFixed(1)} of ${(total / MB).toFixed(1)} MB` : 'Starting the pose engine (14 MB)…'), got < total ? got / total : null))
    .then(({ landmarker, delegate }) => {
      pose = landmarker; file.disabled = false; $('pickBtn').classList.remove('off');
      say(again ? 'Ready again. Choose the video to try once more.'
        : delegate === 'CPU' ? 'Ready. Record or choose a video of one shot. (No graphics acceleration on this device, so tracking is slower.)' : 'Ready. Record or choose a video of one shot.');
    }, e => say(`Couldn't load the pose model: ${e.message}. Reload to try again.`));
}
start();
