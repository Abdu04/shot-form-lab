// Shot-form math. Input: one MediaPipe pose result per video frame, {t, lm, w} (lm = image landmarks,
// w = world landmarks in metres, hip-centred, y down) or null/{t} when no person was found.
// Landmark ids: https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker
const SIDE = {
  right: { sh: 12, el: 14, wr: 16, idx: 20, hip: 24 },
  left: { sh: 11, el: 13, wr: 15, idx: 19, hip: 23 },
};

const sub = (a, b) => [a.x - b.x, a.y - b.y, a.z - b.z];
const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const deg = r => (r * 180) / Math.PI;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
export const angle = (a, b, c) => {
  const u = sub(a, b), v = sub(c, b);
  return deg(Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (Math.hypot(...u) * Math.hypot(...v) || 1)))));
};

// 3-frame moving average; frames with no person stay NaN
const smooth = s => s.map((x, i) => {
  if (isNaN(x)) return NaN;
  const w = s.slice(Math.max(0, i - 1), i + 2).filter(v => !isNaN(v));
  return w.reduce((a, b) => a + b) / w.length;
});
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
  const S = SIDE[hand], G = SIDE[hand === 'right' ? 'left' : 'right'];
  const n = frames.length, sec = s => Math.round(s / dt);
  if (frames.filter(f => f?.w).length < 10)
    return { error: "Couldn't find a person in enough frames. Keep your whole body in view and try again." };

  const per = f => frames.map(fr => (fr?.w ? f(fr.w, fr.lm) : NaN));
  const raw = {
    elbow: per(w => angle(w[S.sh], w[S.el], w[S.wr])),
    knee: per(w => (angle(w[23], w[25], w[27]) + angle(w[24], w[26], w[28])) / 2),
    arm: per(w => angle(w[S.hip], w[S.sh], w[S.el])),
    wrist: per(w => angle(w[S.el], w[S.wr], w[S.idx])),
    guide: per(w => angle(w[G.sh], w[G.el], w[G.wr])),
    wristY: per(w => w[S.wr].y), // smaller = higher
    shY: per(w => w[S.sh].y),
    // forearm lean sideways from vertical; positive = wrist inside the elbow, i.e. elbow flared out
    flare: per(w => {
      const a = sub(w[S.sh], w[G.sh]), f = sub(w[S.wr], w[S.el]);
      return deg(Math.atan2(-dot(f, a) / Math.hypot(...a), -f[1]));
    }),
    lean: per(w => {
      const v = sub(mid(w[11], w[12]), mid(w[23], w[24]));
      return deg(Math.acos(-v[1] / Math.hypot(...v)));
    }),
    // jump height needs image coords: world landmarks are hip-centred so they rise with you
    footY: per((w, lm) => (lm[27].y + lm[28].y) / 2),
  };
  const bodyH = per((w, lm) => (lm[27].y + lm[28].y) / 2 - lm[0].y);
  // smoothed copies only pick the key frames; values are read raw so fast minima aren't blunted
  const s = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, smooth(v)]));
  const { elbow, knee, arm, wrist, guide, flare, lean } = raw;

  // shortcut: release is found from the arm, not the ball; add ball tracking if timing feels off
  const above = i => s.wristY[i] < s.shY[i];
  const peak = argmin(s.wristY, 0, n - 1); // highest wrist: somewhere in the follow-through
  let set = argmin(s.elbow, peak - sec(1.5), peak, above);
  if (set < 0) set = argmin(s.elbow, peak - sec(1.5), peak);
  const top = argmax(s.elbow, set, peak + sec(0.5)), eMax = elbow[top];
  let release = set;
  while (release < n - 1 && !(s.elbow[release] >= s.elbow[top] - 8)) release++;
  const dip = argmin(s.knee, release - sec(1.5), release);
  const apex = argmin(s.footY, dip, release + sec(0.5));
  const jump = (raw.footY[dip] - raw.footY[apex]) / bodyH[dip];
  const snap = argmin(s.wrist, release, release + sec(0.5));
  let hold = release;
  // "holding" = staying near your own full extension, so a short arm isn't also flagged as a dropped arm
  while (hold < n - 1 && s.elbow[hold + 1] >= s.elbow[top] - 15 && above(hold + 1)) hold++;
  const gTop = argmax(s.guide, set, release + 3);
  const late = (release - apex) * dt;
  const fl = flare[set];

  // p = fix-first priority (1 = most important for accuracy). Ranges are typical coaching/biomechanics values.
  const M = [
    { name: 'Knee bend at the dip', p: 8, frame: dip, v: knee[dip], shown: `${r0(knee[dip])}°`, target: '100–135°',
      fix: knee[dip] > 135 ? 'Sit lower into your dip, knees around 110–130°. Your legs should power the shot, especially from deep.'
        : knee[dip] < 100 ? 'Very deep dip. It slows your release and burns energy; good shooters usually bottom out around 110–130°.' : '',
      good: 'Good leg load. Your power is coming from the ground.' },
    { name: 'Elbow at the set point', p: 3, frame: set, v: elbow[set], shown: `${r0(elbow[set])}°`, target: '60–100°',
      fix: elbow[set] > 100 ? 'Arm too straight at the set point, so the ball gets pushed. Load it into an L, about 90°, forearm vertical under the ball.'
        : elbow[set] < 60 ? 'Elbow folded very tight, which pulls the ball behind your head. Open it toward 90°.' : '',
      good: 'Nice L-shape at the set point.' },
    { name: 'Elbow alignment', p: 1, frame: set, v: fl, shown: `${r0(Math.abs(fl))}° ${fl > 0 ? 'out' : 'in'}`, target: 'within 20°',
      fix: fl > 20 ? 'Your elbow flares out. Keep it under the ball, pointing at the rim: wrist over elbow over foot.'
        : fl < -20 ? 'Your wrist sits outside your elbow, so the ball drifts sideways. Stack the wrist straight over the elbow.' : '',
      good: 'Elbow is under the ball.' },
    { name: 'Arm extension', p: 4, frame: release, v: eMax, shown: `${r0(eMax)}°`, target: '160° or more',
      fix: eMax < 160 ? "You don't fully extend. Finish with a straight arm, reaching up and out toward the rim." : '',
      good: 'Full extension through the release.' },
    { name: 'Release height', p: 6, frame: release, v: arm[release], shown: `${r0(arm[release])}°`, target: '130° or more',
      fix: arm[release] < 130 ? 'Low release: the ball leaves from in front of your face. Release above your forehead for more arc and fewer blocks.' : '',
      good: 'High release point.' },
    { name: 'Wrist snap', p: 5, frame: snap, v: wrist[snap], shown: `${r0(180 - wrist[snap])}° of flex`, target: '40° or more',
      fix: wrist[snap] > 140 ? "Not much wrist snap. Flick through so your fingers point down at the rim at the finish (the 'gooseneck')." : '',
      good: 'Good snap. Fingers finish down.' },
    { name: 'Follow-through hold', p: 10, frame: hold, v: (hold - release) * dt, shown: `${((hold - release) * dt).toFixed(2)} s`, target: '0.3 s or more',
      fix: (hold - release) * dt < 0.3 ? 'You drop your arm fast. Hold the follow-through until the ball reaches the rim.' : '',
      good: 'You hold the finish.' },
    { name: 'Guide hand', p: 2, frame: gTop, v: guide[gTop] - guide[set], shown: `${r0(guide[gTop] - guide[set])}° change`, target: 'under 30°',
      fix: guide[gTop] - guide[set] >= 30 ? 'Your guide hand straightens through the shot, which usually means it pushes or thumbs the ball. Let it only steady the ball from the side, then come off with fingers up.' : '',
      good: 'Guide hand stays quiet.' },
    { name: 'Release timing', p: 7, frame: apex, v: jump < 0.03 ? NaN : late, shown: late > 0 ? `${late.toFixed(2)} s after peak` : `${(-late).toFixed(2)} s before peak`, target: 'at or before the top',
      fix: late > 0.05 ? 'You release on the way down. Start the shot earlier so the ball leaves at or just before the top of your jump.' : '',
      good: 'Ball is out at or before the top of your jump.', na: 'No jump found (set shot), so timing was skipped.' },
    { name: 'Body lean at release', p: 9, frame: release, v: lean[release], shown: `${r0(lean[release])}°`, target: 'under 15°',
      fix: lean[release] >= 15 ? "You're leaning at release. Stay tall and land where you took off; leaning or fading changes your distance control." : '',
      good: 'Upright and balanced.' },
  ];
  const metrics = M.map(m => isNaN(m.v)
    ? { ...m, ok: null, shown: '—', tip: m.na || "Couldn't see this clearly. Check your whole body is in frame." }
    : { ...m, ok: !m.fix, tip: m.fix || m.good });
  return { dip, set, release, apex, snap, elbow, knee, metrics };
}
