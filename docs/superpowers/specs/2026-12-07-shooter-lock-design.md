# Lock onto the shooter in clips with several people: design

Requested 2026-12-07 (the target-selection brief): the skeleton must follow the shooter, not a defender, teammate
or someone in the background, and stay on them from the dip to the follow-through.

## Why it goes wrong today
- `src/pose.js` asks MediaPipe for **one** pose (`numPoses: 1`) and keeps whatever it returns. MediaPipe's detector
  picks the person it scores highest (usually the biggest or clearest), then tracks that region frame to frame. It
  knows nothing about who has the ball.
- When that person is hidden or moves fast, MediaPipe re-detects and can come back on someone else. The analysis
  then reads one body for part of the clip and another for the rest.
- Nothing downstream can fix it: by the time `analyze()` runs, the other people were never recorded.

Seen on real footage: iStock 907874864 tracked the defender (9 of 10 readings ungraded); the second shot of
1342321880 failed with "the arm never went from bent to straight".

## Goals
1. Record everyone the engine finds (up to 3 per frame), and choose the shooter **after** tracking, with the whole
   clip in view: the shot is easy to recognise once you can see it from start to finish.
2. Recognise the shooter by what a shooter does: holds the ball overhead with both hands and a bent elbow (the set
   point), then straightens that arm above the head (the release). A contesting defender raises straight arms
   with the hands apart, so they don't look like this.
3. Keep identity through the shot: follow each person from frame to frame by position, motion and size, so a
   defender crossing in front, a rebounder after the release or a brief occlusion doesn't hand the skeleton to
   someone else. Frames where the shooter is hidden are left empty, never filled with another person.
4. Let the user correct it: when more than one player was tracked, "Change player" lets them tap the shooter on
   the video. Re-grading is instant because every person's poses are kept.
5. Say what happened: a note in the report when several people were in view (who was tracked, and why, or that no
   one clearly shot); `?debug` in the URL draws everyone with their track number and score.

## Non-goals
Ball detection (no ball model is shipped; adding one costs a second download and per-frame work: noted as a
follow-up). Analysing several shots in one clip. Tracking more than 3 people.

## Anti-goals
- Slower tracking for the common case (one person filming themselves) beyond a small, measured cost.
- Guessing: if nobody clearly shot, say so and pick the steadiest, largest player, rather than present a confident
  wrong pick.
- Filling gaps with invented poses.
- Any change to how a correctly tracked shot is graded.

## Approaches considered
- **Choose per frame while tracking** (score each candidate live, with a stickiness bonus). Works in a live camera
  feed, but the shot cue only appears at the set point, so early frames would be chosen blind and can't be
  revised. Rejected: the app always has the whole clip before it grades.
- **Whole-clip choice after tracking (picked).** Link detections into tracks, score each track on the shot it
  contains, pick the best, stitch it across short gaps. Deterministic, cheap (a few thousand numbers), and testable
  without a browser.
- **Ask the user to tap the shooter before tracking.** Always right, but adds a step to every clip, including the
  common one-person clip. Kept only as the correction after the fact.

## Decided
- Up to 3 poses per frame; the choice happens in a new pure module, `src/target.js`.
- Manual override: "Change player", then tap the player on the video (keyboard: each candidate is a button).
- Diagnostics: a short note in the report only when more than one player was tracked; full detail behind `?debug`.

## Builder's calls
- **Candidate filter:** a pose counts if at least one shoulder and one hip and 6 of the 13 body joints are seen
  (visibility ≥ 0.5) and it stands at least 8% of the frame tall; a track whose median height is under 40% of the
  tallest track's is background.
- **Linking:** greedy matching on distance from where the track was heading, in body heights, plus a size-change
  penalty; a track survives 0.5 s unseen. The chosen track is stitched to a later or earlier track (within 1 s,
  close to where it left off; up to 3 frames of overlap in the same place, where the detector listed the shooter
  twice, the chosen track's pose winning).
- **Scoring:** shot (set point then release, either arm) dominates; ball held with both hands next; then how much
  of the clip the track covers, its size and how well it was seen. One plausible person: no scoring, no note.
- **Hand:** the shot cue looks at both arms (a wrong hand setting shouldn't lose the shooter); grading still uses
  the user's hand.
- **Live preview while tracking:** follows the person nearest the one drawn last frame.
- **Switching player** re-grades and replaces the saved shot, as switching hands already does. If the player picked
  can't be analysed, the one before stays. If the automatic pick can't be analysed and several players were in
  view, the scrubber and Change player stay up (no report) so the shooter can be picked by hand.
- **Look of the picker:** the viewfinder corner brackets from the empty stage, amber around the tracked player,
  chalk around the others, each with a small tag; the rest of the stage dims a little. Copy: "Change player",
  "Tap the player who shot", "Tracking", "Track this player".

## Left to the builder
Exact thresholds (tuned on recorded multi-person clips), CSS, test structure.
