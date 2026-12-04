// Shot-form math. Input: one MediaPipe pose result per video frame, {t, lm, w} (lm = image landmarks,
// w = world landmarks in metres, hip-centred, y down) or null/{t} when no person was found.
// Landmark ids: https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker
const SIDE = {
  right: { sh: 12, el: 14, wr: 16, idx: 20, hip: 24 },
  left: { sh: 11, el: 13, wr: 15, idx: 19, hip: 23 },
};
const LEGS = [[23, 25, 27], [24, 26, 28]];
const MIN_VIS = 0.5; // below this MediaPipe is usually guessing where a hidden joint is
const CONF_MIN = 0.6; // metrics read below this are shown but not graded
const H = 3; // smoothing half-window: 7 frames, about 0.23 s at 30 fps
// One camera can't see depth well. Forward/back movements (knee bend, elbow, release) run along depth when you face the
// camera; side-to-side ones (elbow alignment) do when you're side-on. The more depth a reading needs, the wider its margin.
// shortcut: margins are reasoned estimates, not fitted; tune DEPTH_ERR and each metric's u on labelled real clips
const DEPTH_ERR = 12; // extra ± degrees for a movement running straight along the depth axis
const DEPTH_MAX = 0.9; // past this share of depth, a reading isn't graded at all

const sub = (a, b) => [a.x - b.x, a.y - b.y, a.z - b.z];
const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const deg = r => (r * 180) / Math.PI;
const mean = v => (v = v.filter(x => !isNaN(x))).length ? v.reduce((a, b) => a + b) / v.length : NaN;
const median = v => (v = v.filter(x => !isNaN(x)).sort((a, b) => a - b)).length ? v[v.length >> 1] : NaN;
const mid = (a, b) => ({ x: mean([a.x, b.x]), y: mean([a.y, b.y]), z: mean([a.z, b.z]) }); // uses one side if the other is hidden
export const angle = (a, b, c) => {
  const u = sub(a, b), v = sub(c, b);
  return deg(Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (Math.hypot(...u) * Math.hypot(...v) || 1)))));
};

// Weighted Savitzky-Golay: local quadratic least-squares fit over ±H frames, each sample weighted by how
// visible the joint was. Keeps peaks sharper than an average, bridges gaps of up to H frames, never extrapolates.
export function sg(y, w) {
  return y.map((_, i) => {
    const S = [0, 0, 0, 0, 0], T = [0, 0, 0];
    let cnt = 0, lo = false, hi = false;
    for (let k = -H; k <= H; k++) {
      const wk = w[i + k];
      if (!(wk > 0)) continue;
      for (let m = 0, p = wk; m < 5; m++, p *= k) { S[m] += p; if (m < 3) T[m] += p * y[i + k]; }
      cnt++; lo ||= k <= 0; hi ||= k >= 0;
    }
    if (!lo || !hi) return NaN;
    const det = S[0] * (S[2] * S[4] - S[3] ** 2) - S[1] * (S[1] * S[4] - S[3] * S[2]) + S[2] * (S[1] * S[3] - S[2] ** 2);
    if (cnt < 3 || Math.abs(det) < 1e-9) return T[0] / S[0];
    return (T[0] * (S[2] * S[4] - S[3] ** 2) - S[1] * (T[1] * S[4] - S[3] * T[2]) + S[2] * (T[1] * S[3] - S[2] * T[2])) / det;
  });
}

// K[joint][frame] = smoothed world x,y,z + image ix,iy, and c = how well it was seen around that frame (0..1)
function track(frames) {
  return Array.from({ length: 33 }, (_, j) => {
    const w = frames.map(f => {
      const p = f?.lm?.[j], v = p ? Math.min(p.visibility ?? 1, p.presence ?? 1) : 0;
      return v >= MIN_VIS ? v : 0;
    });
    const [x, y, z, ix, iy] = [['w', 'x'], ['w', 'y'], ['w', 'z'], ['lm', 'x'], ['lm', 'y']]
      .map(([src, key]) => sg(frames.map(f => f?.[src]?.[j]?.[key]), w));
    return w.map((_, i) => {
      const win = w.slice(Math.max(0, i - H), i + H + 1);
      return { x: x[i], y: y[i], z: z[i], ix: ix[i], iy: iy[i], c: win.reduce((a, b) => a + b) / win.length };
    });
  });
}

const pick = (s, from, to, better, ok = () => true) => {
  let best = -1;
  for (let i = Math.max(0, from); i <= Math.min(s.length - 1, to); i++)
    if (!isNaN(s[i]) && ok(i) && (best < 0 || better(s[i], s[best]))) best = i;
  return best;
};
const argmin = (s, a, b, ok) => pick(s, a, b, (x, y) => x < y, ok);
const argmax = (s, a, b, ok) => pick(s, a, b, (x, y) => x > y, ok);
const r0 = v => Math.round(v);

export function analyze(frames, hand = 'right', dt = 1 / 30) {
  const other = hand === 'right' ? 'left' : 'right', S = SIDE[hand], G = SIDE[other];
  const n = frames.length, sec = s => Math.round(s / dt);
  if (frames.filter(f => f?.w).length < 10)
    return { error: "Couldn't find a person in enough frames. Keep your whole body in view and try again." };

  const K = track(frames);
  const ser = f => frames.map((_, i) => f(i));
  const ang = (a, b, c) => ser(i => angle(K[a][i], K[b][i], K[c][i]));
  const conf = (i, ...js) => (i < 0 ? 0 : Math.min(...js.map(j => K[j][i].c)));
  const either = (i, a, b) => Math.max(conf(i, ...a), conf(i, ...b)); // left or right side, whichever was seen

  const elbow = ang(S.sh, S.el, S.wr), arm = ang(S.hip, S.sh, S.el), wrist = ang(S.el, S.wr, S.idx), guide = ang(G.sh, G.el, G.wr);
  // each leg counts by how well it was seen, so a hidden far leg can't drag the knee angle
  const knee = ser(i => {
    let s = 0, ws = 0;
    for (const l of LEGS) { const v = angle(...l.map(j => K[j][i])), c = conf(i, ...l); if (!isNaN(v) && c > 0) { s += c * v; ws += c; } }
    return ws ? s / ws : NaN;
  });
  // forearm lean sideways from vertical; positive = wrist inside the elbow, i.e. elbow flared out
  const flare = ser(i => {
    const a = sub(K[S.sh][i], K[G.sh][i]), f = sub(K[S.wr][i], K[S.el][i]);
    return deg(Math.atan2(-dot(f, a) / Math.hypot(...a), -f[1]));
  });
  const lean = ser(i => {
    const v = sub(mid(K[11][i], K[12][i]), mid(K[23][i], K[24][i]));
    return deg(Math.acos(-v[1] / Math.hypot(...v)));
  });
  const wristY = K[S.wr].map(p => p.y), shY = K[S.sh].map(p => p.y); // world, hips at 0, smaller = higher
  // image coords for whole-body motion: world landmarks are hip-centred, so they rise with you
  const hipY = ser(i => mean([K[23][i].iy, K[24][i].iy])); // centre-of-mass proxy, larger = lower
  const footY = ser(i => mean([K[27][i].iy, K[28][i].iy]));
  // hand speed relative to the hips, in 3D: near release the hand moves mostly forward, so upward speed alone peaks early
  const speed = ser(i => (i > 0 && i < n - 1 ? Math.hypot(...sub(K[S.wr][i + 1], K[S.wr][i - 1])) / (2 * dt) : NaN));

  // shortcut: phases come from the body, not the ball; add ball tracking if release timing looks off
  const warnings = [];
  const above = i => wristY[i] < shY[i];
  const raised = i => wristY[i] < shY[i] / 2; // hand above mid-chest: excludes holding the ball at the waist
  // the other hand finishing clearly higher means the wrong hand is picked, or a mirrored selfie video swapped them
  const highest = j => Math.min(...K[j].map(p => p.y).filter(y => !isNaN(y)));
  const Other = other[0].toUpperCase() + other.slice(1);
  const handHint = highest(G.wr) < highest(S.wr) - 0.1
    ? `Your ${other} hand went highest: if you shoot ${other}-handed (or the video is mirrored), switch to ${Other} hand.` : '';
  if (handHint) warnings.push(handHint);
  const peak = argmin(wristY, 0, n - 1); // highest hand relative to the body: inside the follow-through
  const set = argmin(elbow, peak - sec(1.2), peak, raised); // most bent elbow while the ball is up
  const top = argmax(elbow, set, peak + sec(0.5)), eMax = elbow[top];
  if (peak < 0 || set < 0 || top < 0 || !(eMax - elbow[set] >= 30))
    return { error: `Couldn't find a shooting motion: the arm never went from bent to straight. Film one full shot. ${handHint}`.trim() };
  // release = fastest hand relative to the body, above the shoulder, in the second half of the elbow opening: the
  // ball can't leave a mostly bent arm, and in the air it leaves once the hand starts slowing against the body
  const release = argmax(speed, set, peak, i => above(i) && elbow[i] >= (elbow[set] + eMax) / 2);
  if (release < 0)
    return { error: "Couldn't track your shooting hand going up. Film one full shot with your whole body in frame." };
  let dip = argmax(hipY, release - sec(1.5), release); // lowest hips = bottom of the load
  if (dip < 0) { dip = argmin(knee, release - sec(1.5), release); warnings.push('Your hips were hidden, so the dip was found from your knee angle instead.'); }
  const apex = argmin(footY, dip, release + sec(0.6));
  const bodyH = footY[dip] - K[0][dip].iy;
  const jump = (footY[dip] - footY[apex]) / bodyH;
  const snap = argmin(wrist, release, release + sec(0.5));
  let hold = release;
  // "holding" = staying near your own full extension, so a short arm isn't also flagged as a dropped arm
  while (hold < n - 1 && elbow[hold + 1] >= eMax - 15 && above(hold + 1)) hold++;
  const held = (hold - release) * dt;
  const cut = hold === n - 1 || isNaN(elbow[hold + 1] + wristY[hold + 1]); // clip ended or arm lost, not dropped
  const gTop = argmax(guide, set, release + 3);
  const late = (release - apex) * dt, fl = flare[set];
  // camera angle from the shoulder and hip lines during the shot: 0° = facing the camera, 90° = side-on
  const lines = [], nearGap = [];
  for (let i = dip; i <= release; i++) {
    for (const [a, b] of [[S.sh, G.sh], [S.hip, G.hip]]) { const L = sub(K[a][i], K[b][i]); lines.push(deg(Math.atan2(Math.abs(L[2]), Math.abs(L[0])))); }
    nearGap.push(K[S.sh][i].z - K[G.sh][i].z); // world z grows away from the camera
  }
  const view = median(lines), vr = ((isNaN(view) ? 45 : view) * Math.PI) / 180; // unknown: assume the 45° middle
  const depth = { sag: Math.cos(vr), front: Math.sin(vr) }; // share of each movement plane that runs along depth
  if (median(nearGap) > 0.05 && view > 25)
    warnings.push(`You were filmed from your guide-hand side, so your shooting arm was partly behind your body. Film from your ${hand}-hand side.`);

  // p = fix-first priority (1 = most important for accuracy). Ranges are typical coaching/biomechanics values.
  // plane: which way the movement runs (sag = forward/back, front = side to side, none = timing); u = base ± margin
  const M = [
    { name: 'Knee bend at the dip', p: 8, frame: dip, v: knee[dip], lo: 100, hi: 135, u: 4, plane: 'sag', part: 'legs',
      conf: Math.max(conf(dip, ...LEGS[0]), conf(dip, ...LEGS[1])),
      high: 'Sit lower into your dip, knees around 110–130°. Your legs should power the shot, especially from deep.',
      low: 'Very deep dip. It slows your release and burns energy; good shooters usually bottom out around 110–130°.',
      good: 'Good leg load. Your power is coming from the ground.' },
    { name: 'Elbow at the set point', p: 3, frame: set, v: elbow[set], lo: 60, hi: 100, u: 5, plane: 'sag', part: 'shooting arm',
      conf: conf(set, S.sh, S.el, S.wr),
      high: 'Arm too straight at the set point, so the ball gets pushed. Load it into an L, about 90°, forearm vertical under the ball.',
      low: 'Elbow folded very tight, which pulls the ball behind your head. Open it toward 90°.',
      good: 'Nice L-shape at the set point.' },
    { name: 'Elbow alignment', p: 1, frame: set, v: fl, lo: -20, hi: 20, u: 5, plane: 'front', part: 'shooting arm',
      shown: `${r0(Math.abs(fl))}° ${fl > 0 ? 'out' : 'in'}`, target: 'within 20°', conf: conf(set, S.sh, S.el, S.wr, G.sh),
      high: 'Your elbow flares out. Keep it under the ball, pointing at the rim: wrist over elbow over foot.',
      low: 'Your wrist sits outside your elbow, so the ball drifts sideways. Stack the wrist straight over the elbow.',
      good: 'Elbow is under the ball.' },
    { name: 'Arm extension', p: 4, frame: top, v: eMax, lo: 160, hi: 180, u: 5, plane: 'sag', part: 'shooting arm',
      target: '160° or more', conf: conf(top, S.sh, S.el, S.wr),
      low: "You don't fully extend. Finish with a straight arm, reaching up and out toward the rim.",
      good: 'Full extension through the release.' },
    { name: 'Release height', p: 6, frame: release, v: arm[release], lo: 130, hi: 180, u: 5, plane: 'sag', part: 'shooting arm',
      target: '130° or more', conf: conf(release, S.hip, S.sh, S.el),
      low: 'Low release: the ball leaves from in front of your face. Release above your forehead for more arc and fewer blocks.',
      good: 'High release point.' },
    // the hand is a short segment with rough landmarks, so its base margin is double
    { name: 'Wrist snap', p: 5, frame: snap, v: 180 - wrist[snap], lo: 40, hi: 180, u: 10, plane: 'sag', part: 'shooting hand',
      shown: `${r0(180 - wrist[snap])}° of flex`, target: '40° or more', conf: conf(snap, S.el, S.wr, S.idx),
      low: "Not much wrist snap. Flick through so your fingers point down at the rim at the finish (the 'gooseneck').",
      good: 'Good snap. Fingers finish down.' },
    { name: 'Follow-through hold', p: 10, frame: hold, v: held, lo: 0.3, hi: Infinity, u: 0.07, plane: null, part: 'shooting arm',
      shown: `${held.toFixed(2)} s`, target: '0.3 s or more',
      conf: cut && held < 0.3 ? 0 : conf(hold, S.sh, S.el, S.wr),
      why: cut && held < 0.3 ? 'Not graded: the clip ended (or lost your arm) during the follow-through. Keep filming 1 s after the release.' : '',
      low: 'You drop your arm fast. Hold the follow-through until the ball reaches the rim.',
      good: 'You hold the finish.' },
    { name: 'Guide hand', p: 2, frame: gTop, v: guide[gTop] - guide[set], lo: -Infinity, hi: 30, u: 8, plane: 'sag', part: 'guide arm',
      shown: `${r0(guide[gTop] - guide[set])}° change`, target: 'under 30°',
      conf: Math.min(conf(set, G.sh, G.el, G.wr), conf(gTop, G.sh, G.el, G.wr)),
      high: 'Your guide hand straightens through the shot, which usually means it pushes or thumbs the ball. Let it only steady the ball from the side, then come off with fingers up.',
      good: 'Guide hand stays quiet.' },
    { name: 'Release timing', p: 7, frame: apex, v: jump >= 0.03 ? late : NaN, lo: -Infinity, hi: 0.05, u: 0.05, plane: null, part: 'feet',
      shown: late > 0 ? `${late.toFixed(2)} s after peak` : `${(-late).toFixed(2)} s before peak`, target: 'at or before the top',
      conf: Math.min(either(dip, [27], [28]), either(apex, [27], [28])),
      high: 'You release on the way down. Start the shot earlier so the ball leaves at or just before the top of your jump.',
      good: 'Ball is out at or before the top of your jump.', na: 'No jump found (set shot), so timing was skipped.' },
    { name: 'Body lean at release', p: 9, frame: release, v: lean[release], lo: 0, hi: 15, u: 4, plane: 'sag', part: 'body',
      target: 'under 15°', conf: either(release, [11, 23], [12, 24]),
      high: "You're leaning at release. Stay tall and land where you took off; leaning or fading changes your distance control.",
      good: 'Upright and balanced.' },
  ];
  const metrics = M.map(m => {
    const d = m.plane ? depth[m.plane] : 0, unit = m.plane === null ? ' s' : '°';
    const margin = m.u + DEPTH_ERR * d;
    const r = { ...m, conf: Math.round(100 * (d > DEPTH_MAX ? 0 : m.conf)) / 100, shown: m.shown ?? `${r0(m.v)}°`,
      target: m.target ?? `${m.lo}–${m.hi}°`, margin: `±${unit === ' s' ? margin.toFixed(2) : r0(margin)}${unit}` };
    if (isNaN(m.v)) return { ...r, ok: null, status: 'na', shown: '—', tip: m.na || `Couldn't see your ${m.part} clearly. Keep your whole body in frame.` };
    if (d > DEPTH_MAX) return { ...r, ok: null, status: 'skip', tip: m.plane === 'front'
      ? "Not graded: from side-on the camera can't see your elbow drift sideways. Film from 45° in front of your shooting hand."
      : 'Not graded: facing the camera, this movement runs straight at the lens. Film side-on or from 45°.' };
    if (r.conf < CONF_MIN) return { ...r, ok: null, status: 'skip', tip: m.why || `Not graded: your ${m.part} was hidden or blurry around this moment. Film from your ${hand}-hand side with your whole body in frame.` };
    const off = m.v > m.hi ? m.v - m.hi : m.v < m.lo ? m.lo - m.v : 0;
    if (!off) return { ...r, ok: true, status: 'ok', tip: m.good };
    // just outside the range but inside the margin: could be the camera, so it never reaches "Fix these first"
    if (off <= margin) return { ...r, ok: null, status: 'close', tip: `Borderline: just outside the range, but within this clip's ${r.margin} margin of error, so it isn't counted. ${
      m.plane === 'front' ? 'Film more from the front' : m.plane ? `Film side-on from your ${hand}-hand side` : 'Film another shot'} to settle it.` };
    return { ...r, ok: false, status: 'fix', tip: m.v > m.hi ? m.high : m.low };
  });
  return { dip, set, release, apex, snap, elbow, knee, metrics, warnings, view: r0(view) };
}
