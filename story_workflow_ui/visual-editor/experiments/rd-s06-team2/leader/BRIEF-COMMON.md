# Brief chung cho Agent D, E, F (leader viết, mỗi agent nhận nguyên văn)

You are one of three independent research agents of Team Cloud 2 (round rd-s06). Work only in your own folder. Do not look
at the other agents' folders or results before the leader tells you results are locked. Write in Vietnamese in your
docs (code comments may be English). Offline only: no model API, no keys, no network downloads, no TTS, no video render,
no new assets, no change to production data. Still images through the existing Studio Remotion path are allowed.
Do NOT call any `mcp__hearthbot__` tool, do NOT git commit or push (the leader does that).

## The problem (same for all three agents)

With the same story, asset library, timing and Studio, find a SYSTEM-level way (not hand-fixing one cut) for an
automatic system to build action that is easier to read, with the right person, right emission source, right progression
and better continuity than V3, with little intervention and reasonable cost. Find causes and test a solution. Go from
input to a complete 14-cut scene for BOTH sources C3 and E2. Counting many variants of one cut is not a result.

## Repository and data (already set up, do not reinstall)

- Repo: `/home/claude/2om1c-4nimate`, branch `cloud/rd-s06-system-2` (from cc10aaf). Run every command from
  `/home/claude/2om1c-4nimate/story_workflow_ui`. node_modules and Remotion's Chrome are installed; do not run npm.
- Read first: `AGENTS.md`, `CLAUDE.md` at repo root, `video-system/RESUME.md` (its status command needs the local
  Studio/SQLite, which is unavailable here: note that and move on), the spec summary below, and
  `visual-editor/experiments/rd-s06-team2/LOCK.json`, `leader/RUBRIC.md`, `shared/*.mjs`.
- Inputs (scratch/, not in git): narration and cut table `scratch/S06-director-C/take3-preview.json`; asset table
  `scratch/S06-director-E2/assets.json` (names, types, sizes, parts) and images under `scratch/S06-director-E2/media`;
  original takes `scratch/S06-director-C/take3.json` (C3) and `scratch/S06-director-E2/take3.json` (E2); the C3
  instructions text `scratch/C3-E2-handoff/C3-instructions.txt`; asset sheet picture `scratch/S06-director-E2/assets.jpg`.
- V3 baseline (your starting point): `scratch/RD-v3-rebuilt/runs/<C3|E2>/selected-timeline.json`. IMPORTANT: this is a
  local rebuild (the real S06-RD-baseline.zip was not provided); it reproduces the reference counts.
  V3 C3 has 3 FAIL + 4 UNKNOWN, V3 E2 has 12 FAIL + 0 UNKNOWN on the cc10aaf evaluator. Real stills of V3 are in
  `scratch/rd-s06-team2/results/v3/<SRC>/frames/<frame>.jpg` (52 frames each) and boards in
  `scratch/RD-v3-rebuilt/runs/<SRC>/board.jpg`. The V3 findings: `scratch/rd-s06-team2/results/v3/<SRC>/findings.json`.
- Timeline format (take3 schema): `{ review, cuts: [{ id, from, to, layers: [[assetId, cx, cy, h, rot, z, flip,
  opacity, end?]], fx: [...] }] }`; cx, cy = centre in 1920x1080, h = on-screen height, end = optional
  `{x,y,h,r,o}` reached at the last frame of the cut with 'smooth' easing; `fx` are Studio effects (mood, aura,
  slashWave, particles, flash, foreground...) drawn above all layers. The mapping to a Studio project is
  `visual-editor/experiments/s06-evaluation/adapter.mjs` (`buildScene`).
- Known visible V3 problems (from earlier image review, treat as leads, verify yourself): two streams from one mouth or
  a stream crossing the other clone's face at b24.4; changed costume/pose; wrong person (Naruto standing where Kisame
  should be) in E2 b25.2-b25.3, b26.1, b27.1-b27.2; fireball deleted or pointing backward at b26.2; smoke too early;
  water starting behind a head / beside Kisame instead of from his mouth; steam pushed out of frame.

## Hard rules (spec)

- Keep timing, narration, cut ids/frames and the per-source allowed asset list (`ALLOWED_IDS` in shared/inputs.mjs;
  C3 must not use the E2 water assets 101-104). Do not delete, make transparent, shrink pointlessly or push FX out of
  frame to reduce errors. Unintended full cover of a subject's face is worse than a slight direction error.
- Requirements come only from story/narration, character data and real assets. Do not derive labels from a candidate's
  own decisions. Do NOT hardcode S06, cut ids, character names, answer coordinates or per-frame answers in the
  algorithm. Separate mappings / test labels are allowed if declared with the manual effort they took. If you must
  direct by hand, record it as a control on engine capability, separate from automatic results.
- The evaluator (cc10aaf `s06-evaluation/`) is the referee and is frozen. Your solver must NOT import
  `audit.mjs`, `audit-v2.mjs`, `selector.mjs`, `continuity.mjs`, `criteria*.mjs`, `candidates.mjs`, `holdout*`,
  `fixtures*`, `feedback.mjs`, `mutants.mjs` from s06-evaluation, nor `rd-s06-team2/shared/grade.mjs`. You MAY use
  `geometry.mjs`, `adapter.mjs`, `render.mjs`, `visibility-v2.mjs`, `contract.mjs`, the Studio compiler/renderer
  (`visual-editor/canvas-renderer/`, `critic/alpha-mask.mjs`, etc.) and the shared loader/capture/metrics in
  `rd-s06-team2/shared/` (`inputs.mjs`, `capture.mjs`, `frames.mjs`, `metrics.mjs`). Do not edit `shared/` or
  `leader/`; if you find a bug there, describe it in your report.
- Do not depend on Team 1's new code (the s06-execution folder at 2ab9003). No separate evaluator upgrade.

## What you deliver (inside `visual-editor/experiments/rd-s06-team2/agents/<your id>/`)

1. `HYPOTHESIS.md` written BEFORE any code: suspected cause, intervention mechanism, visible predictions, evidence that
   would refute it, expected cost, stop condition. Add at the end, later, what happened.
2. `solve.mjs` exporting `AGENT = { id, name, mechanism }` and `async function solve(input, opts)` where `input` is
   `shared/inputs.mjs solverInput(source)` (source, take = V3, take3, allowedIds, story, template, assets, mediaDir) and
   `opts = { ablate, owner, seed, capture(take, frames) -> {files:{frame:path}, newImages, cacheHits}, readPixels(file) }`.
   Return `{ timeline, log: [strings], manual: [declared manual inputs/edits], unsolved: [cutIds you could not solve],
   extra?: {...} }`. `opts.ablate === true` must switch off your core component (described in HYPOTHESIS.md) and keep
   everything else identical. The function must be deterministic for a given input and seed, must work for any take of
   the same schema (the leader will also run it later on hidden variant cases), and must finish in reasonable time.
3. `*.test.mjs` runnable with `node --test visual-editor/experiments/rd-s06-team2/agents/<id>/` (fast, no capture unless
   unavoidable), testing your mechanism on small cases and the no-hardcode / no-cheat rules.
4. `ROUNDS.md`: your improvement log. Budget: at most 2 improvement rounds on the development set (C3 + E2). One round
   = you look at results (evaluator numbers or stills from the runner) and then change the solution. Install/crash bug
   fixes are logged separately and do not count. Run the runner like this (it scores with the frozen evaluator):
   `node visual-editor/experiments/rd-s06-team2/leader/run.mjs --agent <id> --source all` (add `--no-frames` to skip the
   52 review stills; add `--ablate` for the ablation). Outputs go to `scratch/rd-s06-team2/results/<id>[-ablate]/`.
   Keep your own scratch files under `scratch/rd-s06-team2/agents/<id>/`.
5. `NOTES.md`: cost (CPU/wall/RAM, new images, cache hits, manual edits, unsolved cuts), limitations, which hypotheses
   need Team Local to call a real model to decide, and the exact command to reproduce from scratch.

When you are done, freeze: stop editing, make sure the final main run and the ablation run on both sources completed,
and reply with a concise report: hypothesis, mechanism, per-source numbers (V3 vs yours: FAIL/UNKNOWN, fixed/new/
remaining), ablation numbers, cost, manual inputs, unsolved cuts, what you saw on the stills, and honest limits.
If your direction fails, deliver evidence and a fallback, not only a written report.

## Practical notes

- Memory is shared with two other agents: keep `RD_CAPTURE_CONCURRENCY=1` (default) and close the browser
  (`closeCaptureBrowser` from shared/capture.mjs) after captures. One capture of a few frames takes several seconds.
- `opts.capture` caches by cut content and frame under your own owner folder; reuse it.
- Pixel tools: `geometry.mjs` (frameElements with face boxes, mouth points, projectile axes, alpha masks via
  `loadMasks`), `visibility-v2.mjs` (raster visibility), `opts.readPixels(file)` gives RGBA of a still (1280x720).
- Timebox: aim to be finished within about 2.5 hours of work. Prefer a small working system run end to end on both
  sources over a large unfinished one.
