import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeTags, rectsOverlap, segmentHitsRect } from '../src/labels.js';
import { layoutPose } from '../src/overlay.js';
import { analyze } from '../src/analyze.js';
import { shot, DT } from './fixtures/shot.js';

const measure = (/** @type {string} */ s, /** @type {number} */ px) => s.length * px * 0.62; // Archivo 600 is about this wide
const inside = (r, w, h) => r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h;

test('rectangle and segment geometry', () => {
  const r = { x: 10, y: 10, w: 20, h: 10 };
  assert.ok(rectsOverlap(r, { x: 25, y: 15, w: 10, h: 10 }));
  assert.ok(!rectsOverlap(r, { x: 30, y: 10, w: 5, h: 5 }), 'touching edges do not overlap');
  assert.ok(segmentHitsRect([0, 15, 40, 15], r));
  assert.ok(segmentHitsRect([15, 12, 16, 13], r), 'a segment inside counts');
  assert.ok(!segmentHitsRect([0, 0, 40, 5], r));
});

test('a tag goes the preferred way when there is room, and flips when it would leave the frame', () => {
  const opts = { width: 300, height: 200, margin: 4 };
  const [free] = placeTags([{ id: 'a', x: 100, y: 100, w: 40, h: 20, dir: [1, 0], gap: 10 }], opts);
  assert.ok(free.rect.x >= 110 && Math.abs(free.rect.y + 10 - 100) < 1, 'to the right of the joint');
  const [edge] = placeTags([{ id: 'a', x: 290, y: 100, w: 40, h: 20, dir: [1, 0], gap: 10 }], opts);
  assert.ok(inside(edge.rect, 300, 200) && edge.rect.x + edge.rect.w / 2 < 290, 'swung round to the joint\'s left');
});

test('two tags on nearby joints never overlap, and avoid areas are respected', () => {
  const opts = { width: 300, height: 200, margin: 4, avoid: [{ x: 0, y: 0, w: 120, h: 40 }] };
  const tags = placeTags([{ id: 'a', x: 60, y: 60, w: 44, h: 20, dir: [0, -1], gap: 8 }, { id: 'b', x: 70, y: 70, w: 44, h: 20, dir: [0, -1], gap: 8 }], opts);
  assert.ok(!rectsOverlap(tags[0].rect, tags[1].rect));
  for (const t of tags) assert.ok(!rectsOverlap(t.rect, opts.avoid[0]) && inside(t.rect, 300, 200));
});

test('a tag keeps its side from the last frame while that side still works', () => {
  const opts = { width: 300, height: 200, margin: 4 };
  const first = placeTags([{ id: 'a', x: 150, y: 100, w: 40, h: 20, dir: [1, 0], gap: 10 }], opts);
  // the preferred way swings 60° but the old side is still free: stay put rather than jump
  const prev = new Map(first.map(t => [t.id, t.angle]));
  const [next] = placeTags([{ id: 'a', x: 152, y: 101, w: 40, h: 20, dir: [Math.cos(1.05), Math.sin(1.05)], gap: 10 }], { ...opts, prev });
  assert.equal(next.angle, first[0].angle);
});

// every frame of several synthetic shots, portrait and landscape, at phone and desktop display sizes
const CASES = [[{}, 'right'], [{ yaw: 0 }, 'right'], [{ yaw: 90 }, 'right'], [{ guideBad: true, noise: 0.02 }, 'right'], [{ mirror: true, yaw: 135 }, 'left'], [{ eSet: 112, noDip: true }, 'right']];
const SIZES = [[720, 1280, 2.3], [1280, 720, 1.7], [360, 640, 1], [1280, 720, 3.2]];

test('during playback the angle tags and phase label never overlap each other or leave the video', () => {
  let checked = 0;
  for (const [o, hand] of CASES) {
    const frames = shot(o), r = analyze(frames, hand, DT);
    if ('error' in r) continue;
    for (const [width, height, unit] of SIZES) {
      const prev = new Map();
      frames.forEach((f, i) => {
        const phase = i === r.moments.set ? 'Set point' : i === r.moments.release ? 'Release' : undefined;
        const plan = layoutPose(f, { hand, skeleton: true, angles: true, elbow: r.elbow[i], knee: r.knee[i], phase, width, height, unit, measure, prev });
        const boxes = [...plan.tags.map(t => t.rect), ...(plan.chip ? [plan.chip.rect] : [])];
        for (const b of boxes) assert.ok(inside(b, width, height), `frame ${i} at ${width}×${height}: a label leaves the video`);
        for (let a = 0; a < boxes.length; a++)
          for (let b = a + 1; b < boxes.length; b++) assert.ok(!rectsOverlap(boxes[a], boxes[b]), `frame ${i} at ${width}×${height}: labels overlap`);
        for (const t of plan.tags) for (const arc of plan.arcs) assert.ok(!rectsOverlap(t.rect, arc.box), `frame ${i}: a tag covers an angle arc`);
        checked += plan.tags.length;
      });
    }
  }
  assert.ok(checked > 400, `checked ${checked} tags`);
});

test('the overlay is sized in screen pixels, so it reads the same for any video resolution', () => {
  const f = shot()[16], base = { hand: /** @type {const} */ ('right'), skeleton: true, angles: true, elbow: 85, knee: 130, measure };
  const small = layoutPose(f, { ...base, width: 360, height: 640, unit: 1 }), big = layoutPose(f, { ...base, width: 1440, height: 2560, unit: 4 });
  assert.equal(big.tags[0].rect.h, small.tags[0].rect.h * 4);
  assert.equal(big.arm.width, small.arm.width * 4);
});

test('hidden joints are drawn faint, and the face, fingers and heels are left out', () => {
  const f = shot({ hide: [13, 15] })[16], plan = layoutPose(f, { hand: 'right', skeleton: true, angles: false, width: 720, height: 1280, unit: 2, measure });
  assert.ok(plan.bones.some(b => b.faint) && plan.bones.some(b => !b.faint));
  const used = new Set(plan.bones.flatMap(b => b.ids));
  for (const j of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 17, 18, 21, 22, 29, 30]) assert.ok(!used.has(j), `landmark ${j} is drawn`);
});
