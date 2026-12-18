import test from 'node:test';
import assert from 'node:assert/strict';
import { ruleChecks, ontologyRuleChecks, detectReactions } from '../pipeline/rule-guards.mjs';
import { NEGATIVE_MUTANTS } from '../evals/golden-scenes.mjs';
import { rule } from '../ontology/index.mjs';

const all = r => [...r.errors, ...r.warnings].join('\n');
const one = (quote, cut, beatExtra = {}) => ({ plan: { location: 'x', beats: [{ id: 'b1', quote, ...beatExtra }] }, flat: [{ beat: { id: 'b1' }, cut, label: 'b1' }] });

test('New ontology guards: every mutant fires, and its fixed twin stays quiet', () => {
  const fixes = {
    'M08-reaction-not-acted': c => ({ ...c, actors: [{ ...c.actors[0], faceSteps: [{ atRatio: 0.5, face: 'shock' }] }] }),
    'M10-table-behind-actor': c => ({ ...c, props: [{ ...c.props[0], z: 520 }] }),
    'M11-flash-without-action': c => ({ ...c, impactFrame: undefined, flash: undefined }),
    'M12-bubble-on-narration': c => ({ ...c, speech: undefined }),
    'M13-hud-panel': c => ({ ...c, panel: { style: 'system', text: 'Sức mạnh tăng lên' } }),
    'M14-neon-title': c => ({ ...c, titleCard: { style: 'cinema-title', title: 'Chương 1' } }),
    'M15-generated-clip': c => ({ ...c, clips: [{ src: 'media/village.mp4', mode: 'fullscreen' }] }),
  };
  for (const m of NEGATIVE_MUTANTS.filter(x => /^M(0[89]|1\d)-/.test(x.id))) {
    const r = ruleChecks(m.plan, m.flat);
    assert.match(all(r), m.expectMatch, m.id);
    const code = m.expectMatch.source.match(/[A-G][0-9]/)[0];
    assert.ok(rule(code)?.checks.includes('rule-guards'), `${code} registered as rule-guards`);
    if (fixes[m.id]) {
      const fixed = m.flat.map(f => ({ ...f, cut: fixes[m.id](f.cut) }));
      assert.doesNotMatch(all(ruleChecks(m.plan, fixed)), m.expectMatch, `${m.id} fixed`);
    }
  }
  const b7 = NEGATIVE_MUTANTS.find(m => m.id === 'M09-cut-off-clause');
  const aligned = { ...b7.plan, beats: [{ ...b7.plan.beats[0], cuts: [{ ratio: 0.62 }, { ratio: 0.38 }] }] };
  assert.doesNotMatch(all(ruleChecks(aligned, b7.flat)), /\[B7\]/, 'cut on the comma');
});

test('Guards: Vietnamese word boundaries, quoted bubbles and severity routing', () => {
  assert.deepEqual(detectReactions('Cô đỏ mặt rồi gật đầu.'), ['gật/lắc/cúi đầu', 'ngơ ngác/bối rối']);
  assert.deepEqual(detectReactions('Anh nghiêng đầu.'), []);
  const quoted = one('"Đi thôi," Minh nói.', { speech: { who: 'a', text: 'Đi thôi.' }, actors: [{ who: 'a', at: 600 }] });
  assert.doesNotMatch(all(ontologyRuleChecks(quoted.plan, quoted.flat)), /\[E4\]/);
  const table = one('Minh ngồi.', { props: [{ id: 'quay', prop: 'Quầy bar', at: 1500, z: 10 }], actors: [{ who: 'a', at: 600 }] });
  assert.doesNotMatch(all(ontologyRuleChecks(table.plan, table.flat)), /\[C7\]/, 'table far from actor');
  const r = ontologyRuleChecks(...Object.values(one('Bảng hiện ra.', { panel: 'HP 40%', actors: [] })));
  assert.equal(r.errors.length, 0); assert.match(r.warnings.join(), /\[E5\]/);
});
