// @ts-check
// Coaching data: what each reading should be, how much it matters, and what to tell the shooter. No logic here.
import { HOLD_MIN_S } from './measure.js';

export const CONF_MIN = 0.6; // metrics read below this are shown but not graded
// One camera can't see depth well. Forward/back movements (knee bend, elbow, release) run along depth when you face the
// camera; side-to-side ones (elbow alignment) do when you're side-on. The more depth a reading needs, the wider its margin.
// shortcut: margins are reasoned estimates, not fitted; tune DEPTH_ERR and each metric's u on labelled real clips
export const DEPTH_ERR = 12; // extra ± degrees for a movement running straight along the depth axis
export const DEPTH_MAX = 0.9; // past this share of depth, a reading isn't graded at all
export const WEIGHT_CAP = 3; // a fix counts at most this many margins outside its range, so one wild reading can't outrank everything

const r0 = (/** @type {number} */ v) => Math.round(v);
const deg = (/** @type {number} */ v) => `${r0(v)}°`;

// impact = what it costs your accuracy when it's off (3 = most). Ranges are typical coaching/biomechanics values.
// plane: which way the movement runs (sag = forward/back, front = side to side, none = timing); u = base ± margin
// shortcut: impact weights, knock-on links and drills are coaching judgement, not fitted; revisit with labelled real clips
/** @type {import('./contracts.js').Rule[]} in measure() key order */
export const RULES = [
  { id: 'knee', name: 'Knee bend at the dip', impact: 2, lo: 100, hi: 135, u: 4, plane: 'sag', unit: '°', part: 'legs',
    show: deg, target: '100–135°',
    high: 'Sit lower into your dip, knees around 110–130°. Your legs should power the shot, especially from deep.',
    low: 'Very deep dip. It slows your release and burns energy; good shooters usually bottom out around 110–130°.',
    why: 'Your legs make the power. Without them your arms have to push the ball, and the shot changes with distance and tiredness.',
    drill: { high: "Dip and freeze: catch, dip until you could almost sit on a high stool, hold for a second, then shoot. 10 shots from 2 m. Cue: 'legs first, then the ball.'",
      low: "Quick-dip shots: 10 shots from 2 m where the dip is a quick bounce, hips down only a hand's width. Cue: 'short dip, quick up.'" },
    good: 'Good leg load. Your power is coming from the ground.' },
  { id: 'setElbow', name: 'Elbow at the set point', impact: 2, lo: 60, hi: 100, u: 5, plane: 'sag', unit: '°', part: 'shooting arm',
    show: deg, target: '60–100°',
    high: 'Arm too straight at the set point, so the ball gets pushed. Load it into an L, about 90°, forearm vertical under the ball.',
    low: 'Elbow folded very tight, which pulls the ball behind your head. Open it toward 90°.',
    why: 'The set point aims the shot. An L-shaped arm under the ball pushes straight up through it; too open pushes the ball forward, too tight slings it from behind your head.',
    drill: { high: "One-hand form shots: 1 m from the rim, ball on your fingertips, elbow bent in an L right under it, shooting hand only. 10 makes. Cue: 'L under the ball.'",
      low: "One-hand form shots from 1 m with the ball set above your forehead, where you can still just see it, never behind your head. 10 makes. Cue: 'see the ball, see the rim.'" },
    good: 'Nice L-shape at the set point.' },
  { id: 'alignment', name: 'Elbow alignment', impact: 3, lo: -20, hi: 20, u: 5, plane: 'front', unit: '°', part: 'shooting arm',
    show: v => (r0(Math.abs(v)) ? `${r0(Math.abs(v))}° ${v > 0 ? 'out' : 'in'}` : '0°'), target: 'within 20°', // a straight line has no side
    high: 'Your elbow flares out. Keep it under the ball, pointing at the rim: wrist over elbow over foot.',
    low: 'Your wrist sits outside your elbow, so the ball drifts sideways. Stack the wrist straight over the elbow.',
    why: "Most left and right misses start here. If the elbow isn't under the ball, it leaves at an angle and your hand has to steer it back.",
    drill: "Line-up shots: stand right in front of the rim with shooting foot, knee, elbow and wrist in one line toward it, then shoot one-handed from 1–2 m. 10 makes. Cue: 'wrist over elbow over toe.'",
    good: 'Elbow is under the ball.' },
  { id: 'extension', name: 'Arm extension', impact: 2, lo: 160, hi: 180, u: 5, plane: 'sag', unit: '°', part: 'shooting arm',
    show: deg, target: '160° or more',
    low: "You don't fully extend. Finish with a straight arm, reaching up and out toward the rim.",
    why: 'A short arm cuts your range and arc, so you end up flicking the ball out instead of shooting through it.',
    drill: "Freeze the finish: 10 shots from 2 m, and after each one hold your arm locked straight with your hand reaching toward the rim. Cue: 'reach into the hoop.'",
    good: 'Full extension through the release.' },
  { id: 'releaseHeight', name: 'Release height', impact: 2, lo: 130, hi: 180, u: 5, plane: 'sag', unit: '°', part: 'shooting arm',
    show: deg, target: '130° or more',
    low: 'Low release: the ball leaves from in front of your face. Release above your forehead for more arc and fewer blocks.',
    why: 'A higher release gives a higher arc, a bigger target at the rim and fewer blocked shots.',
    drill: "Up-not-out form shots: 10 one-hand shots from 1 m where the ball leaves from above your forehead, never in front of your face. Cue: 'shoot up, not out.'",
    good: 'High release point.' },
  // the hand is a short segment with rough landmarks, so its base margin is double
  { id: 'wristSnap', name: 'Wrist snap', impact: 2, lo: 40, hi: 180, u: 10, plane: 'sag', unit: '°', part: 'shooting hand',
    show: v => `${r0(v)}° of flex`, target: '40° or more',
    low: "Not much wrist snap. Flick through so your fingers point down at the rim at the finish (the 'gooseneck').",
    why: 'The snap puts backspin on the ball, which keeps it flying straight and gives you soft bounces on the rim.',
    drill: "Lying-down flicks: lie on your back and shoot the ball straight up 1–2 m using mostly your wrist, catching it each time. 20 reps. Cue: 'fingers into the rim.'",
    good: 'Good snap. Fingers finish down.' },
  { id: 'hold', name: 'Follow-through hold', impact: 1, lo: HOLD_MIN_S, hi: Infinity, u: 0.07, plane: null, unit: ' s', part: 'shooting arm',
    show: v => `${v.toFixed(2)} s`, target: `${HOLD_MIN_S} s or more`,
    low: 'You drop your arm fast. Hold the follow-through until the ball reaches the rim.',
    why: 'Holding the finish stops you pulling the shot early and makes every release the same.',
    drill: "Hold till it lands: on every practice shot, keep your arm up until the ball hits the floor. Cue: 'hold the pose.'",
    good: 'You hold the finish.' },
  { id: 'guideHand', name: 'Guide hand', impact: 3, lo: -Infinity, hi: 30, u: 8, plane: 'sag', unit: '°', part: 'guide arm',
    show: v => `${r0(v)}° change`, target: 'under 30°',
    high: 'Your guide hand straightens through the shot, which usually means it pushes or thumbs the ball. Let it only steady the ball from the side, then come off with fingers up.',
    why: 'Any push from the guide hand sends the ball sideways and adds side spin, so it kicks off the rim the wrong way.',
    drill: "Guide-hand-off shots: 10 from 2 m. Set the ball with both hands, then let the guide hand come off as you shoot, fingers up, and keep it still. Cue: 'side of the ball, not behind it.'",
    good: 'Guide hand stays quiet.' },
  { id: 'timing', name: 'Release timing', impact: 2, lo: -Infinity, hi: 0.05, u: 0.05, plane: null, unit: ' s', part: 'feet',
    show: v => { const s = Math.abs(v).toFixed(2); return +s ? `${s} s ${v > 0 ? 'after' : 'before'} peak` : `${s} s at peak`; }, target: 'at or before the top',
    high: 'You release on the way down. Start the shot earlier so the ball leaves at or just before the top of your jump.',
    why: 'Releasing on the way down wastes your jump, so your arms must make up the power and the shot comes out flat or short.',
    drill: "Up-together shots: 10 from 3 m where the ball starts rising as your heels leave the floor and is gone before you reach the top. Cue: 'ball up as you go up.'",
    good: 'Ball is out at or before the top of your jump.', na: 'No jump found (set shot), so timing was skipped.' },
  { id: 'lean', name: 'Body lean at release', impact: 1, lo: 0, hi: 15, u: 4, plane: 'sag', unit: '°', part: 'body',
    show: deg, target: 'under 15°',
    high: "You're leaning at release. Stay tall and land where you took off; leaning or fading changes your distance control.",
    why: 'Leaning or fading moves your body while the ball leaves, so your distance changes from shot to shot.',
    drill: "Land on the spot: put a piece of tape under your feet, shoot 10, and land on the tape every time. Cue: 'straight up, straight down.'",
    good: 'Upright and balanced.' },
];

// knock-on chains from coaching: [cause, the way it's off, symptom, the way it's off ('' = either way)]
/** @type {[import('./contracts.js').RuleId, import('./contracts.js').Side, import('./contracts.js').RuleId, import('./contracts.js').Side | ''][]} */
export const LINKS = [
  ['knee', 'high', 'setElbow', 'high'], // no leg drive: the arms push the ball out
  ['knee', 'high', 'releaseHeight', 'low'],
  ['setElbow', 'high', 'releaseHeight', 'low'],
  ['knee', 'low', 'timing', 'high'], // a deep dip or a ball behind the head makes the shot late
  ['setElbow', 'low', 'timing', 'high'],
  ['guideHand', 'high', 'alignment', ''], // a pushing guide hand knocks the ball off line
  ['guideHand', 'high', 'wristSnap', 'low'],
];
