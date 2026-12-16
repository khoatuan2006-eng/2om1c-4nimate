# S06 evaluation (Team Cloud 2)

Offline, independent grading of S06 director outputs and a trial of a look–fix loop. No model, API key, TTS or video.
Base commit `0f82287a53c0e02d19362d3d6d89a6520366992d` (branch `claude/director-harness-v2`). Inputs are the offline ZIP
copied into `story_workflow_ui/scratch/` (`S06-director-C/`, `S06-director-E2/`, `C3-E2-handoff/`); outputs go to
`scratch/team2/` and are never committed.

## Modules

| file | owner | what |
|---|---|---|
| `contract.mjs` | leader | inputs, 14 cuts / 1165 frames / 30 fps, core ids vs water ids 101–104, the 42 contract frames |
| `adapter.mjs` | leader | take JSON → Studio scene; same scene as `S06-director-E2/harness.mjs` (tested), no Team 1 module |
| `geometry.mjs` | A | layer matrices from `compileFrameIR`, alpha masks from the critic, face boxes, projectile axes |
| `criteria.mjs` | A | thresholds and narration windows, fixed before mutants and before any Team 1 result |
| `audit.mjs` | A | rules S1 source, D1/D2 direction, F1 face cover, F2 face cut, P1/T1 action image and impact, M1 early mist, M2/M3 mist; image observations kept apart |
| `mutants.mjs` | B | labelled right/wrong cases, scoring TP/FP/FN/TN/UNKNOWN with denominators, holdout |
| `feedback.mjs` | C | findings → `{cutId, frame, expected, observed, delta, owner, allowedOps}`, fixed patches per cut or per beat, rollback, cuts touched, images to recapture |
| `render.mjs`, `cli.mjs` | leader | Remotion capture (own work dir per agent, concurrency from free RAM), boards, CLI |

Every finding is `{cutId, frame, rule, status: pass|fail|UNKNOWN, observed, evidence}` with `evidence.kind`
`geometry`, `image` or `none`. Intent text is never read as evidence (test: rewriting every intent changes nothing).

## Commands (from `story_workflow_ui/`)

```
npm ci && (cd ../motion_intro && npm ci)        # repo's own dependencies
node --test visual-editor/experiments/s06-evaluation/*.test.mjs
E=visual-editor/experiments/s06-evaluation/cli.mjs
node $E build --take scratch/S06-director-C/take3.json --label C3
node $E build --take scratch/S06-director-E2/take3.json --label E2
node $E grade scratch/team2/variants/C3 scratch/team2/variants/E2
node $E mutants --set dev ; node $E mutants --set holdout
node $E feedback --write-patched scratch/team2/patched
```

Blind grading of Team 1 output folders (each with `timeline.json`, `frames/<frame>.jpg` ×42, `board.jpg`,
`findings.json`, `manifest.json`):

```
node $E grade <dir1> <dir2> ... --blind --key scratch/team2/blind-key.json --report scratch/team2/grade-blind.json
```

Variants get random ids `V-xxxx`; the key file maps them back and is opened only after reading the report. The id set
(core vs water-extended) still shows in the report and can hint which variant used water assets.

## Decisions to know

- **S1 limit 0.8 face heights** (was 1.25 in the first draft). Lowered after looking at the C3 dry-run frame, where the
  jet visibly starts at the hands at 1.18; before any mutant or Team 1 result.
- **Draw-order fix** (commit after B): the face-cover rule compared listing order, not draw order (z). The C feedback
  loop exposed it; it added three face-cover fails on E2 b25.2–b25.4, which the E2 board shows. Two cases
  (`face-behind-by-z`, `face-over-by-z`) were added after the fix and are marked as such.
- **Labels** come from how a case is built (layer moved, distance, removed FX), using mouth and face points read by
  eye on 4× grids of the asset images and the jet-tip formula of the C3 instructions; `mutants.mjs` does not import
  the audit (tested).
- **Holdout** (10 cases) is scored separately, but it was printed during development runs; no threshold changed after
  that, yet it is not a strictly unseen set.
- Run sequentially by one agent (A, B, C share the geometry core); no subagents.

## Known limits

- Face cover counts image layers only; FX overlays (aura, smoke, flash) are not measured.
- Water drawn only with cyan FX gives UNKNOWN for water presence and impact time (C3 b27.1).
- Mouth point is estimated at 72% down the face part; checked by eye on assets 1, 11, 49, 56, 79, 87, 90, 91.
- Image checks use 3 frames per cut and colour shares only; they did not contradict geometry on C3/E2, while the eye
  did on patched variants (see report).
- Known misses (FN): a jet layer placed outside the frame still passes P1; a fireball hidden behind a body passes.
- Fixed translate cannot repair a jet whose tail moves during the cut (E2 b24.4); such items stay with the director.
- Beat-scope patches are rejected only when they create a fail in a (cut, category) that was passing; when the other
  cut already failed that category, damage there is not seen by the rollback.
