# S06 execution experiments (Team Cloud 1)

Offline experiments on run C's direct-layout timeline (layer tuples `[asset,cx,cy,h,rot,z,flip,opacity,end?]`).
No model, no key, no TTS, no video: only still frames through the Studio Remotion renderer.

| File | Owner | What it does |
|---|---|---|
| `replay.mjs` | A | E2's `buildScene` maths unchanged; renders the first, middle and last frame of each cut; writes `timeline.json`, `frames/`, `board.jpg`, `findings.json`, `manifest.json`. `verify-c3` checks the replay against C's own preview and `take3.jpg`. |
| `anchors.mjs` | B | Mouth, face and stream-start anchors with pose, scale, rotation and flip. Puts streams on their owner's mouth and aims projectiles at the scene target. Unknown assets are UNKNOWN. |
| `framing.mjs` | C | Separates streams that leave at the same height, keeps faces out of the subtitle band and off the frame edge, and puts a stream behind any face it covers that is not its owner's. Moves are vertical only, so roles and motion are kept. |
| `lab.mjs` | leader | Variants `baseline`, `B`, `C`, `BC` scored by the same checks; `summary.json` lists findings that were fixed, still fail, or are new. |
| `data/anchors-s06.json` | B | Anchor table for the S06 asset sheet, measured by eye on a 5% grid (about ±0.01h). |

Run from `story_workflow_ui/` with the ZIP extracted there:

```
node visual-editor/experiments/s06-execution/replay.mjs verify-c3 --out scratch/team1/verify-c3
node visual-editor/experiments/s06-execution/lab.mjs --set main    # C3 ids only
node visual-editor/experiments/s06-execution/lab.mjs --set water   # E2 take 3 with the water PSDs 101–104, kept separate
node --test visual-editor/experiments/s06-execution/*.test.mjs
```

In a container without network, point Remotion at a local headless shell by placing it under
`node_modules/.remotion/chrome-headless-shell/linux64/chrome-headless-shell-linux64/` with a `VERSION` file.
