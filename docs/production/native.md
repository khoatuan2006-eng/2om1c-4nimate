# Native · motion_intro

For any work inside `motion_intro/`:

1. For routine preview authoring, resume from `motion_intro/renders/work/<EP>/<SCENE>/scene-capsule.json` and route through `motion_intro/AGENT-INDEX.md`; do not dump the full episode manifest or full policy documents into context. Read `quality-constitution.md` and `series-bible.md` in full before native rendering, QG-2 scoring, approval, release, completion reporting, or when the capsule/index explicitly routes to a policy section.
2. Creative choices are free unless the user fixes a direction. Do not prescribe a mandatory lens, transition, palette, layout, or animation technique merely to satisfy a checklist.
3. Scoring is not free. Apply QG-2 defect caps to the rendered video. Never score intent, code, JSON, or an MD plan as if it were visible execution.
4. Never claim a scene or episode is above 8 unless the QG-2 validator passes, both review passes say `pass`, no open defect remains, and the evidence includes a playable render plus 2 fps shot boards.
5. A visible defect must lower the related category even when the story is clear or technical delivery is clean. Technical QC cannot compensate for weak direction, performance, depth, or style.
6. If a new render contradicts an earlier score, invalidate the earlier approval, record the defect, reset the scene to `redo-required`, and report the lower honest score.
7. Do not render or call a master final while one scene is `redo-required`. A preview, plan, storyboard, or successful render command is not completion.
8. On every new conversation, treat `series/episodes/<EP>/episode.json` as the source workflow cursor but read it through `scene:context`/targeted extraction: report its `revision`, `previewWorkflow.activeScene`, and `workflow.activeScene` before acting. Preserve the contiguous `approved-by-user` prefix. A change confined to the active or a later scene must not invalidate earlier locked scenes merely because they share one renderer source file; invalidate an approved scene only when that scene's locked render or effective visual/audio/timing/asset inputs changed.
9. Before any scene render, use the active Remotion composition in Preview Studio to inspect playback and authored frame ranges. Fix visible blocking defects in preview first; never render merely to discover position, motion, continuity or flicker problems. Native scene rendering also requires explicit user authorization in the current conversation; a passing Preview Studio check is not permission to render. Preview Studio is a preflight tool and never substitutes for native QG-2 evidence or official scoring.
10. Project completion target is QG-2 9+: every rubric must be at least 9.0 and the arithmetic overall must be strictly above 9.0. An agent may not stop and report a scene or episode as complete until rendered evidence, both review passes, full-speed playback, validator success and zero open defects prove this target. Every completion report must include the full ten-category score table, overall score, lowest category, evidence paths and defect status. If evidence, render authorization or the 9+ target is missing, report progress or `redo-required`—never completion and never invented scores.
11. Before a long tool call and after every completed/failed workflow step, update the scene capsule. After context compaction, read only the capsule first and execute its `resumeCommand`; do not reconstruct state by replaying chat or rereading whole JSON/log files. Use `scene:patch` for scene metadata changes so a preview-active scene cannot accidentally mutate another scene.

## Native checklist

> 20 rules that apply to EVERY action inside `motion_intro/`. For specialized checklists, load the relevant skill.

### Workflow (SGP-1)

1. **One active scene at a time.** Check `episode.json → workflow.activeScene` before any work.
2. **Sequential prefix.** Approved scenes form a contiguous prefix from S01. Never skip.
3. **User approval is separate from technical approval.** `review-ready` ≠ `approved`.
4. **Never render master while any scene is `redo-required`.**
5. **Changes to an approved scene invalidate it** — but only if the scene's own render/inputs changed; a later-scene-only edit preserves the locked prefix.

### Scoring (QG-2)

6. **Judge the rendered video only.** Never score code, JSON, plans, or intent.
7. **Default ceiling is 7.9** until evidence supports 8+.
8. **Every defect lowers its related category.** Technical QC cannot compensate for weak direction.
9. **Both craft + red-team must pass** with zero open defects before `review-ready`.
10. **Evidence required:** playable render + 2fps shot boards + dense transition frames + FFprobe QC.

### Visual

11. **True 2.5D requires ≥4 visible depth planes** (far, mid, subject, near) + separate contact shadow layer.
12. **Every visible character needs grounding** — foot/seat/body anchor + contact shadow.
13. **No slideshow.** Every shot must change information, emotion, power, or spatial relationship.
14. **No center-zoom.** Camera reframe needs a `frameAnchor`, not just canvas-center scale.

### Sound

15. **Per-scene stem mix** — narration, music, ambience, SFX as separate stems.
16. **Target: -16 LUFS, ≤-1.5 dBTP.** Narration must be clear on phone speakers.
17. **Narration preroll ≥18 frames, tail ≥30 frames** (unless hard-cut waiver in direction.md).

### Process

18. **direction.md is the creative source of truth.** Change direction first, then code.
19. **Use `scaffold-scene.mjs` for new scenes.** Fill TODO fields instead of writing JSON from scratch.
20. **Run `series:validate` before any render.** Validation must pass.

### When you need more detail

- Camera/framing rules → load skill `create-scene`
- QG-2 defect codes and caps → load skill `review-scene`
- Audio mix details → read `series-bible.md §13`
- Asset generation rules → read `series-bible.md §4.2`
