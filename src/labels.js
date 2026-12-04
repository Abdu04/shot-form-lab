// @ts-check
// Where the angle tags go on the video: beside their joint, off the limbs, inside the frame, never on top of each other,
// and on the same side as last frame unless that stopped working, so they don't jump around while you scrub.
// Pure geometry in canvas pixels, so it's tested without a browser.

/** @typedef {{ x: number, y: number, w: number, h: number }} Rect */
/** A tag to place. x, y = its joint; dir = the way it would rather go (unit vector); gap = clear space from the joint.
 * @typedef {{ id: string, x: number, y: number, w: number, h: number, dir: [number, number], gap: number }} Tag */
/** @typedef {{ id: string, rect: Rect, angle: number }} Placed */

export const TRIES = 12; // directions tried around a joint, 30° apart
// costs: turning away from the preferred side, leaving last frame's side, crossing a limb
const W_TURN = 1, W_STAY = 3, W_CROSS = 4;
const W_BROKEN = 100; // only when nothing fits: per overlap or edge crossed

/** @param {Rect} a @param {Rect} b touching edges don't count */
export const rectsOverlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Does the segment touch the rect? (Liang–Barsky clipping) @param {number[]} seg [x1, y1, x2, y2] @param {Rect} r */
export function segmentHitsRect([x1, y1, x2, y2], r) {
  const dx = x2 - x1, dy = y2 - y1;
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, x1 - r.x], [dx, r.x + r.w - x1], [-dy, y1 - r.y], [dy, r.y + r.h - y1]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}

/** How far apart two directions are, 0 (same) to 1 (opposite). @param {number} a @param {number} b radians */
const turn = (a, b) => { const d = Math.abs(a - b) % (2 * Math.PI); return Math.min(d, 2 * Math.PI - d) / Math.PI; };

/**
 * @param {Tag[]} tags in priority order: earlier tags pick first
 * @param {{ width: number, height: number, margin?: number, avoid?: Rect[], segments?: number[][], prev?: Map<string, number> }} opts
 *   avoid = areas no tag may cover; segments = limbs a tag should rather not cross; prev = each tag's angle last frame
 * @returns {Placed[]}
 */
export function placeTags(tags, { width, height, margin = 0, avoid = [], segments = [], prev }) {
  const taken = [...avoid], placed = [];
  const outside = (/** @type {Rect} */ r) => r.x < margin || r.y < margin || r.x + r.w > width - margin || r.y + r.h > height - margin;
  for (const t of tags) {
    const pref = Math.atan2(t.dir[1], t.dir[0]), last = prev?.get(t.id);
    // last frame's side first, then the preferred side and alternately either side of it: 0, +30°, −30°, +60° …
    const angles = [...(last === undefined ? [] : [last]),
      ...Array.from({ length: TRIES }, (_, k) => pref + Math.ceil(k / 2) * (k % 2 ? 1 : -1) * ((2 * Math.PI) / TRIES))];
    /** @type {{ rect: Rect, angle: number, cost: number, ok: boolean } | null} */
    let best = null;
    for (const angle of angles) {
      const c = Math.cos(angle), s = Math.sin(angle);
      // the nearest edge sits `gap` from the joint along this direction
      const d = t.gap + (Math.abs(c) * t.w) / 2 + (Math.abs(s) * t.h) / 2;
      const rect = { x: t.x + c * d - t.w / 2, y: t.y + s * d - t.h / 2, w: t.w, h: t.h };
      const clashes = taken.filter(o => rectsOverlap(rect, o)).length + (outside(rect) ? 1 : 0);
      const cost = W_TURN * turn(angle, pref) + (last === undefined ? 0 : W_STAY * turn(angle, last))
        + W_CROSS * segments.filter(seg => segmentHitsRect(seg, rect)).length + W_BROKEN * clashes;
      if (!best || cost < best.cost) best = { rect, angle, cost, ok: !clashes };
    }
    if (!best) continue;
    // nothing fitted: keep the least bad, pulled back inside the frame
    if (!best.ok) best.rect = { ...best.rect, x: Math.min(Math.max(best.rect.x, margin), width - margin - t.w), y: Math.min(Math.max(best.rect.y, margin), height - margin - t.h) };
    taken.push(best.rect);
    placed.push({ id: t.id, rect: best.rect, angle: best.angle });
  }
  return placed;
}
