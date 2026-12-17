# Phần riêng của từng agent (nguyên văn leader gửi, kèm BRIEF-COMMON.md)

## Agent D: vòng sửa dựa trên ảnh thực tế (id `d`)
Hypothesis to test: decisions are wrong because the system only sees the DECLARED state (layer tuples), not what is
actually visible. Try observing real stills plus control stills where each layer is hidden, in a measurement copy of the
take (never in the output): identify which part of each FX is really visible, where it is emitted from (relative to the
visible mouths/faces of the characters), and whether it covers a face. Use those observations to decide fixes yourself
and to verify them by re-capturing. Hidden-layer state must never leak into the output timeline. Ablation: switch off
the image feedback (decide from declared geometry only) while keeping exactly the same set of edit operations. Count the
cost of the stills (new images, cache hits, capture time).

## Agent E: cách điều khiển Studio (id `e`)
Hypothesis to test: the intent is lost on the way through the DSL or an adapter. Using ONE action plan with clear
provenance, try two execution paths on scratch copies: (1) through the director DSL (`visual-editor/pipeline/dsl-spec.mjs`,
`direction-dsl.mjs`, `scene-compiler/`), (2) through the existing Studio operations (`visual-editor/authoring-operations.mjs`
`applyAuthoringOperations`, model.mjs) on the Studio document built from the take. Compare command diffs, compiler data
(`canvas-renderer/frame-ir.mjs compileFrameIR`) and real stills. Try a loop of read state, minimal edit, check, rollback.
If the DSL cannot express something, name the exact field and a minimal case. If the plan has to be written by hand, keep
it separate from automatic results. Do not pretend to have a real model's response. You still have to output full take3
timelines for C3 and E2 (write the inverse mapping and test the round trip). Ablation: your choice of the core
component (for example the read/check/rollback loop), stated in HYPOTHESIS.md.

## Agent F: hướng độc lập do agent tự đề xuất (id `f`)
Read the story and look at the actual failures (V3 stills and findings) before choosing a direction. State at least
two alternative causes, then pick ONE mechanism clearly different from D (image feedback loop), E (DSL vs Studio
operations) and Team 1's directions (action graph, constraint solving, backward planning). You may try retrieval and
transfer of acting templates from existing examples in the repo, if there are enough independent examples, or another
refutable direction. Do not copy the answer of the cut being measured. Build a small version, run it fully on both
sources, and run it with the new component switched off. If the direction fails, deliver evidence and a fallback; do
not turn the task into a pure written report.
