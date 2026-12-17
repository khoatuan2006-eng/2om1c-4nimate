#!/usr/bin/env bash
# RD S06 Team Cloud 1: reproduce everything from story_workflow_ui/ (Linux/macOS).
# Needs: node 22, `npm ci` in story_workflow_ui and ../motion_intro, the S06-RD-baseline zip unpacked into
# story_workflow_ui/scratch/ (C3-E2-handoff, RD-v3, S06-director-C, S06-director-E2), and Remotion's
# chrome-headless-shell (if `npx remotion browser ensure` cannot download it, unzip Chrome for Testing
# chrome-headless-shell-linux64 into node_modules/.remotion/chrome-headless-shell/linux64/).
# Usage: bash visual-editor/experiments/rd-s06-team1/run-team1.sh [baseline|tests|solve|measure|hidden|blind|unblind|collect|all]
set -euo pipefail
cd "$(dirname "$0")/../../.."
X=visual-editor/experiments/rd-s06-team1
R=scratch/rd-s06-team1/results
step=${1:-all}
run() { [ "$step" = all ] || [ "$step" = "$1" ]; }
if run baseline; then node $X/leader/verify-baseline.mjs; node $X/leader/capture-v3.mjs; fi
if run tests; then node --test $X/agent-a/solve.test.mjs $X/agent-b/solve.test.mjs $X/agent-c/solve.test.mjs; fi
if run solve; then
  for a in a b c; do for S in C3 E2; do
    node $X/agent-$a/solve.mjs --source $S --in scratch/RD-v3/runs/$S/selected-timeline.json --out $R/agent-$a/$S/timeline.json
    node $X/agent-$a/solve.mjs --source $S --in scratch/RD-v3/runs/$S/selected-timeline.json --out $R/agent-$a-ablation/$S/timeline.json --ablate
  done; done
fi
if run measure; then
  for S in C3 E2; do mkdir -p $R/V3/$S; cp scratch/RD-v3/runs/$S/selected-timeline.json $R/V3/$S/timeline.json
    node $X/shared/measure.mjs --dir $R/V3/$S --source $S --frames --workDir scratch/rd-s06-team1/cache/leader-measure/V3/render
    for d in agent-a agent-b agent-c agent-a-ablation agent-b-ablation agent-c-ablation; do
      node $X/shared/measure.mjs --dir $R/$d/$S --source $S --frames --workDir scratch/rd-s06-team1/cache/leader-measure/$d/render
    done; done
fi
if run hidden; then node $X/leader/run-hidden.mjs --cases $X/leader/hidden/cases; fi
# blind: builds the pair sheets; the mapping must stay where reviewers cannot read it. Reviewers then write
# scratch/rd-s06-team1/blind/reviewer-<k>/review.csv (see leader/briefs/brief-review.md) before `unblind`.
MAP=${BLIND_MAPPING:-$HOME/rd1-blind/mapping.json}
if run blind; then node $X/leader/blind-build.mjs --seed 20261217 --mapping "$MAP"; fi
if [ "$step" = unblind ]; then node $X/leader/blind-unblind.mjs --mapping "$MAP"; fi
if run collect || [ "$step" = unblind ]; then node $X/leader/collect.mjs; fi
