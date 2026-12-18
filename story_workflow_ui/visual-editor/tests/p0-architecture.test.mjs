import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as scenePlan from '../scene-plan.mjs';
import * as constantsMod from '../scene-compiler/constants.mjs';
import * as beatsMod from '../scene-compiler/beats.mjs';
import * as placementMod from '../scene-compiler/placement.mjs';
import * as cameraMod from '../scene-compiler/camera.mjs';
import * as motionsMod from '../scene-compiler/motions.mjs';
import * as validateMod from '../scene-compiler/validate.mjs';
import * as audioMod from '../scene-compiler/audio.mjs';
import {
  AGENT_EVAL_CASES,
  runAgentEval,
  compareAgentEval,
  scoreAgentDirection,
  formatAgentEvalReport,
} from '../evals/agent-eval.mjs';

describe('P0.1 scene-compiler modularization', () => {
  it('re-exports every extracted constant and function with strict identity', () => {
    const constantKeys = [
      'PLAN_VERSION', 'CAMERA_PRESETS', 'MOTION_PRESETS', 'PROP_MOTION_PRESETS',
      'BACKDROP_NAMES', 'ACTION_MARK_NAMES', 'MANGA_PANEL_SIDES', 'MANGA_PANEL_ENTERS',
      'POP_TEXT_COLORS', 'LOTTIE_FX_NAMES', 'FRONT_PROP_Z', 'DEFAULT_STAGE',
    ];
    for (const key of constantKeys) {
      assert.strictEqual(scenePlan[key], constantsMod[key], `Mismatch on constant ${key}`);
    }
    assert.strictEqual(scenePlan.propsOverFeet, placementMod.propsOverFeet);
    assert.strictEqual(scenePlan.propOverFeetMessage, placementMod.propOverFeetMessage);
    assert.strictEqual(scenePlan.lockedFraming, cameraMod.lockedFraming);
    assert.strictEqual(scenePlan.expandBeatCuts, beatsMod.expandBeatCuts);
    assert.strictEqual(scenePlan.validatePlan, validateMod.validatePlan);
    assert.strictEqual(scenePlan.buildAudioTracks, audioMod.buildAudioTracks);

    assert.equal(typeof placementMod.resolveStagePositions, 'function');
    assert.equal(typeof cameraMod.parseCamera, 'function');
    assert.equal(typeof cameraMod.frameSpan, 'function');
    assert.equal(typeof cameraMod.cameraSpan, 'function');
    assert.equal(typeof motionsMod.applyActorMotion, 'function');
    assert.equal(typeof motionsMod.applyPropEnter, 'function');
    assert.equal(typeof motionsMod.applyPropMotion, 'function');
    assert.equal(typeof motionsMod.motionEndX, 'function');
  });
});

describe('P0.2 agent evaluation harness', () => {
  it('passes all 3 cases with mock provider + 3-tier RAG and verifies turn-2 self-repair on AE03', async () => {
    const report = await runAgentEval({ providerName: 'mock', useRag: true });
    assert.equal(report.summary.casesTotal, 3);
    assert.equal(report.summary.casesPassed, 3);
    assert.equal(report.summary.compilePassed, 3);
    assert.equal(report.summary.repairedCount, 1);
    assert.equal(report.summary.avgStoryFidelity, 1);
    assert.equal(report.summary.avgPolicyCompliance, 1);
    assert.ok(report.summary.avgRagUtilization > 0, `Expected avgRagUtilization > 0, got ${report.summary.avgRagUtilization}`);

    for (const r of report.results) {
      assert.equal(r.ragSectionsPresent, true, `${r.id} should include RAG sections in brief`);
      assert.equal(r.compileOk, true, `${r.id} should compile`);
    }

    const ae03 = report.results.find(r => r.id === 'AE03-self-repair-climax');
    assert.ok(ae03);
    assert.equal(ae03.turns, 2);
    assert.equal(ae03.repaired, true);

    const md = formatAgentEvalReport(report);
    assert.ok(md.includes('Agent Eval Report'));
    assert.ok(md.includes('AE03-self-repair-climax'));
  });

  it('disables RAG brief sections when useRag=false while preserving pass rate', async () => {
    const report = await runAgentEval({ providerName: 'mock', useRag: false });
    assert.equal(report.useRag, false);
    assert.equal(report.summary.casesTotal, 3);
    assert.equal(report.summary.casesPassed, 3);
    assert.equal(report.summary.avgRagUtilization, 0);
    for (const r of report.results) {
      assert.equal(r.ragSectionsPresent, false, `${r.id} should omit RAG sections when useRag=false`);
    }
  });

  it('detects regressions, improvements, and metric deltas in compareAgentEval', async () => {
    const baseline = await runAgentEval({ providerName: 'mock', useRag: true });
    const mutated = structuredClone(baseline);
    mutated.results[0].passed = false;
    mutated.results[0].storyFidelity = 0.5;
    mutated.summary.passRate = 0.667;
    mutated.summary.avgStoryFidelity = 0.833;
    mutated.summary.avgRagUtilization = +(baseline.summary.avgRagUtilization - 0.1).toFixed(3);

    const regressedCmp = compareAgentEval(mutated, baseline);
    assert.deepEqual(regressedCmp.regressedCases, [AGENT_EVAL_CASES[0].id]);
    assert.deepEqual(regressedCmp.improvedCases, []);
    assert.ok(regressedCmp.passRateDelta < 0);
    assert.ok(regressedCmp.storyFidelityDelta < 0);
    assert.ok(regressedCmp.ragUtilizationDelta < 0);

    const improvedCmp = compareAgentEval(baseline, mutated);
    assert.deepEqual(improvedCmp.improvedCases, [AGENT_EVAL_CASES[0].id]);
    assert.deepEqual(improvedCmp.regressedCases, []);

    const badScore = scoreAgentDirection({
      evalCase: AGENT_EVAL_CASES[0],
      direction: { cast: ['hero'], beats: [] },
      composed: { errors: ['missing beat'] },
      guard: { errors: [] },
      compileOk: false,
      ragContext: null,
      useRag: false,
    });
    assert.equal(badScore.passed, false);
    assert.ok(badScore.storyFidelity < 1);
    assert.ok(badScore.policyCompliance < 1);
  });
});
