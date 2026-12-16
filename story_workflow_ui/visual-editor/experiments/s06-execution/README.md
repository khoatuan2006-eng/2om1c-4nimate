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

## Director Harness V3 — candidate generation (Team Cloud 1)

Instead of one fix, every cut gets up to 6 valid alternatives; Team Cloud 2 scores and picks. This folder only
generates and verifies them. Contract fields are fixed (agreed with Team Cloud 2): `director-candidates-v1`
manifest, `director-patch-v1` patches (RFC 6902, add/remove/replace only), one full take per candidate with only
its own cut changed, `original` always present, `bc` when BC changes the cut.

| File | Owner (agent) | Role |
|---|---|---|
| `contract.mjs` | leader | JSON Patch diff/apply, visual hash (drops duplicates), geometry sanity, strategy interface |
| `candidates.mjs` | leader | CLI; runs strategies, builds combined chains, applies the no-cheating rules, caps at 6, writes the contract |
| `strategies/source.mjs` | A | stream start on its own owner's mouth (instances by layer index, one mouth per stream), facing check, vertical split when a stream crosses the person in front |
| `strategies/trajectory.mjs` | B | projectile image heading vs motion vs target, overshoot stop at contact, contact frame with the renderer's `smooth` easing, smoke/flash/shockwave moved to contact, stream aimed at the projectile |
| `strategies/visibility.mjs` | C | face cover (start, eased middle, end), out of frame, hidden behind a body, oversized; layer order, small path offset, moving a non-owner, scale ≥ 0.75×; intentional cover (unanchored mist sheets, mist/smoke presets, ghosts) is left alone |
| `check.mjs` | D | contract + patch checker, determinism check |
| `frames.mjs` | D | stills (first, middle, last, fx start + 2, closest approach) per candidate, cached by visual hash, side-by-side boards |
| `data/anchors-s06.json` | A | adds `facing` per character |

Order inside a cut: `original`, `bc`, `combined-01`, then one per strategy in turn, then `combined-02`. Combined
chains (source → trajectory → visibility) are ranked only by this folder's own geometric checks to pick which
chains to offer; this is not an artistic score and not the official choice.

Rules enforced on every candidate (else it is dropped and listed in `<SOURCE>.report.json`): only `layers`/`fx`
change; no new asset outside the allowed set; no layer or fx removed; actor identity per layer kept; no effect
faded below 0.35, shrunk below 0.6×, or pushed out of frame; finite geometry, h > 0, opacity in [0, 1].

### Windows PowerShell (from `story_workflow_ui`, ZIP extracted there)

```powershell
node visual-editor/experiments/s06-execution/candidates.mjs --source all --out scratch/team1-v3/candidates
node visual-editor/experiments/s06-execution/check.mjs --dir scratch/team1-v3/candidates --source all --determinism
node visual-editor/experiments/s06-execution/frames.mjs --dir scratch/team1-v3/candidates --source all
node --test visual-editor/experiments/s06-execution/contract.test.mjs visual-editor/experiments/s06-execution/check.test.mjs
node --test (Get-ChildItem visual-editor/experiments/s06-execution -Recurse -Filter *.test.mjs).FullName
```

### Engine proposals (not done here: outside this folder)

- Anchor data (mouth, face, facing, stream source, projectile heading) belongs in the asset library, measured per
  pose, instead of a per-scene JSON measured by eye.
- `fx` objects need a z per effect: today every fx is drawn at z 8400 above all layers, so a slash or shockwave
  can never go behind a person.
- A projectile asset would benefit from an explicit `impact` key (frame and point) that smoke/steam/flash fx can
  reference, instead of each strategy estimating the contact frame.
