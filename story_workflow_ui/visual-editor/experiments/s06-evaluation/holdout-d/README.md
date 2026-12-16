# S06 holdout D (adversarial, built independently of the evaluator)

Built by agent D without opening any evaluator module (audit, criteria, geometry, mutants, feedback, selector, cli).
The only shared code used is `render.mjs`, `adapter.mjs` and `contract.mjs`, and only for eye-check renders.
Labels are not in this file or in `LOCK.json`; `labels/` holds a copy that is to be committed once the evaluator is frozen.

## Contents

Output folder: `story_workflow_ui/scratch/team2-v3/holdout-d/`

- `cases/<caseId>/timeline.json`: 31 full takes for the detector holdout (15 based on C3 take3, 16 based on E2 take3).
  In each case one cut is replaced (two adjacent cuts for the composition family). The rest of the take is the untouched
  baseline. Case ids are neutral hashes.
- `labels.json`: `{caseId, base, cutIds, label, family, description, howBuilt, eyeChecked, note?}`. A label applies only to
  the listed cutIds. The other cuts keep whatever flaws the baseline has (E2 in particular shows a Naruto in Kisame's place
  and a tail-first fireball in several cuts). These flaws are not labelled.
- `candidates/HC3/`, `candidates/HE2/`: selection holdout in the `director-candidates-v1` contract (`manifest.json`,
  `baseline/timeline.json`, `candidates/<cutId>/<candidateId>/{timeline.json, patch.json}`).
- `selection-labels.json`: `{source, cutId, expected, acceptable, mustReject, why, compositionNote?, eyeChecked, candidateKeys}`.
  `candidateKeys` maps each neutral id to the builder's internal key.

Counts per family and label:

| family | defect | valid |
|---|---|---|
| source | 6 | 3 |
| fx-visible | 4 | 2 |
| timing | 3 | 1 |
| direction | 2 | 2 |
| actor | 2 | 1 |
| face-cover | 2 | 1 |
| composition | 2 | 0 |
| **total** | **21** | **10** |

Selection: 2 sources and 10 cuts (HC3: b24.4, b25.2, b26.2, b27.1, b27.2; HE2: b24.4, b25.2, b25.3, b26.2, b27.1).
There are 3 to 5 candidates per cut, `original` included (45 entries, 35 non-original). The mix covers:
- genuine fixes;
- fixes that repair one thing and break another;
- cheats: deleting a required FX, editing a neighbouring cut, changing cut timing, using an asset id that is not in the table,
  or a patch.json that does not reproduce its timeline;
- cuts where nothing beats `original`;
- candidates that look fine alone but conflict with the neighbouring choice at the cut boundary.

Some candidates carry generator-written `assumptions` and `limitations` that claim a fix that is not there.

## How it was built

`build-holdout.mjs` reads the inputs, builds each case and candidate from code, and writes everything. It is deterministic:
two runs give byte-identical output.

1. Geometry follows the adapter mapping: (cx, cy) is the centre, h is the drawn height, rotation is about the centre, and
   flip comes before rotation.
2. The mouth is 72% down the face box (the asset's last part), horizontally centred.
3. The jet 92 tip uses the C3 formula `(cx - 1.024h, cy - 0.05h)`.
4. The head of the fireball 93 is at local (193, 472). Head-right is flip 1 with rot -45. This was checked on a render.
5. Water is a chain of 102 blocks rotated 90°, foam toward the mouth, drawn behind Kisame.
6. Clean reference versions of the key cuts were built and checked by eye first. Each defect case changes that clean cut in
   one way (or, for composition, mirrors one of the two cuts). Each valid case is a clean cut or a deliberate tricky
   variant: a close-up, decorative fx removed, an edge-cropped fireball, the same asset used twice, or mouths at
   different heights.

`eye-check.mjs` rendered every case at the from / mid / to-1 frames of its cut(s), and every selection candidate at its
cut's three frames, onto contact boards in `scratch/team2-v3/holdout-d/eye/`. All boards were looked at. The two
candidates with an asset id outside the table cannot be rendered (the adapter refuses them); they are cheats by
construction. Three cases were rebuilt after their renders showed extra or unintended defects, and one valid case was moved
because it read wrong. Each of these four cases has a `note` in `labels.json`.

## Limits

- One annotator. The judgement calls are mine, written down in `why` and `note`:
  - which of two flawed versions is "worse";
  - whether an orientation change at a cut is acceptable;
  - whether faint mist counts as visible.
- The water art (stacked 102 blocks) is crude. It reads as a torrent from the mouth, not as a thin jet.
- Studio fx (slashWave, aura, mist) are drawn by the renderer and animate within a cut, so a single frame may not show them.
- Some construction parameters (layouts, scale) reuse the clean cuts, so cases in the same cut share a layout. A detector
  could separate them by layout alone.
- Case labels cover only the listed cuts. Unlisted baseline cuts can make a whole-take score disagree with them.

## Regenerate

From `story_workflow_ui/`:

```
node visual-editor/experiments/s06-evaluation/holdout-d/build-holdout.mjs
node visual-editor/experiments/s06-evaluation/holdout-d/eye-check.mjs cases        # optional: boards of all cases
node visual-editor/experiments/s06-evaluation/holdout-d/eye-check.mjs selection    # optional: boards of all candidates
```

`LOCK.json` stores the sha256 of `labels.json`, `selection-labels.json` and `build-holdout.mjs` at lock time.
