# Try a sample shot

## Why
A first-time visitor can't see what the app does until they've filmed a shot from the side. A sample lets them
see a full report in a few seconds, and shows what a usable clip looks like.

## The clip
Mixkit 44461 "Two basketball players training on a court" (Mixkit Stock Video Free License: free to copy, edit
and publish, no credit required), the first shot, 0.3–3.2 s, full frame, no sound. Shipped twice in `samples/`:
VP9 WebM (432 KB) and H.264 MP4 (323 KB); the page fetches the MP4 where the browser says it can play H.264, the
WebM otherwise. A right-handed shooter filmed from his guide-hand side at about 70°, with a second player far
back under the basket (too small to count as a player).

## Decided
- "No clip yet? Try a sample shot" in the deck under the stage, with the four moments, on the landing page and
  after a clip that couldn't be analyzed (not once a report is up). Under "Analyze a shot" in the masthead was
  the first idea, but on a phone the deck is what's on screen under the viewfinder, and the masthead stays short.
  Disabled until the pose engine is ready, like "Analyze a shot".
- It runs through the same tracking and analysis as a clip of yours: nothing precomputed.
- Never saved: not added to trends, "Count this shot" hidden, the history note says the sample isn't counted.
- Always analyzed as right-handed. The hand buttons show right-handed and are disabled while the sample is up;
  your setting is untouched and comes back with your next clip.
- The report's first note says it's the sample: a Mixkit stock clip of a right-handed shooter. Its other notes
  stay as they are (filmed from the guide-hand side is true of this clip, and shows how to film).
- If the clip can't be fetched (offline): "Couldn't load the sample. Check your connection, then try again."
