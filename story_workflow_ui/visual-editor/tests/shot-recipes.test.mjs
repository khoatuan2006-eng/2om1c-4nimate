import test from 'node:test';
import assert from 'node:assert/strict';
import { EMOTIONS, RECIPE_NAMES, SHOT_RECIPES, expandRecipes, quotedLines, renderRecipeMenu, suggestRecipes } from '../pipeline/shot-recipes.mjs';
import { renderDirectorGuide } from '../pipeline/stage4-direct.mjs';
import { directionCuts, fixLayout } from '../pipeline/layout-fixer.mjs';
import { terms } from '../ontology/index.mjs';
import { directorOutputSchema, validateAgainstSchema } from '../agent-runtime/output-schemas.mjs';

const castingLock = { cast: {
  naruto: { asset: 'x/n', posePalette: { 双手抱胸: 'khoanh tay', 站立: 'đứng' }, facePalette: { 认真: 'nghiêm' } },
  tsunade: { asset: 'x/t', posePalette: { 叉腰: 'chống nạnh' }, facePalette: { 生气: 'giận' } },
  jiraiya: { asset: 'x/j', posePalette: { 站立: 'đứng' }, facePalette: { 笑: 'cười' } },
} };
const storyBeats = { episode: 'ep01', scenes: [{ id: 'S01', beats: [
  { id: 'b1', quote: 'Quán rượu Tanzaku đêm mưa.' },
  { id: 'b2', quote: 'Naruto nói: "Bà già, về làng đi!"' },
  { id: 'b3', quote: 'Tsunade sững người.' },
] }] };
const roleArgs = { speaker: 'naruto', listener: 'tsunade', reactor: 'tsunade', who: 'naruto', caster: 'naruto', victim: 'tsunade', attacker: 'naruto', target: 'tsunade', thrower: 'naruto', defender: 'tsunade', prop: 'kunai', propB: 'fireBall' };
const dir = beats => ({ version: 1, scene: 'S01', location: 'tavern', persistStage: true, cast: ['naruto', 'tsunade', 'jiraiya'], beats });

test('every recipe expands to valid ontology names, never solo/hidden, one cut slot per ratio', () => {
  const vocab = cls => new Set(terms(cls));
  for (const name of RECIPE_NAMES) {
    for (const emotion of EMOTIONS) {
      const { direction, errors, expanded } = expandRecipes(dir([{ ref: 'b2', recipe: name, with: { ...roleArgs, emotion, ...(name === 'table_dialogue' ? { table: 'counter' } : {}) } }]), { castingLock, storyBeats });
      assert.deepEqual(errors, [], `${name}/${emotion}`);
      assert.equal(expanded[0].recipe, name);
      const beat = direction.beats[0];
      assert.equal(beat.recipe, undefined); assert.equal(beat.with, undefined);
      assert.ok(beat.cuts.length >= 1);
      for (const c of beat.cuts) {
        assert.ok(c._intent.length >= 8, 'intent');
        assert.equal(c.solo, undefined, `${name} never solo`);
        if (c.camera) assert.ok(vocab('camera').has(c.camera), `${name} camera ${c.camera}`);
        if (c.shot) assert.ok(vocab('shot').has(c.shot));
        if (c.angle) assert.ok(vocab('angle').has(c.angle));
        if (c.mood) assert.ok(vocab('mood').has(c.mood));
        if (c.sfx) assert.ok(vocab('sfx').has(c.sfx), `${name} sfx ${c.sfx}`);
        if (c.signatureFx) assert.ok(vocab('signatureFx').has(c.signatureFx.type));
        if (c.foreground) assert.ok(vocab('foreground').has(c.foreground));
        if (c.particles) assert.ok(vocab('particles').has(c.particles));
        if (c.filmBurn) assert.ok(vocab('filmBurn').has(c.filmBurn));
        if (c.lines) assert.ok(vocab('lines').has(c.lines));
        if (c.cutTransition) assert.ok(vocab('cutTransition').has(c.cutTransition.type));
        if (c.impactFrame) assert.ok(vocab('impactFrame').has(c.impactFrame.style));
        for (const a of c.actors) {
          if (a.motion) assert.ok(vocab('motion').has(a.motion.type ?? a.motion), `${name} motion ${a.motion.type ?? a.motion}`);
          if (a.emote) assert.ok(vocab('emote').has(a.emote));
          assert.ok(a.pose, 'every actor has a pose from the casting palette');
          for (const k of ['opacity', 'blur', 'dim', 'hidden']) assert.equal(a[k], undefined);
        }
      }
      // the layout fixer has nothing to fix in a recipe (built to the C rules)
      assert.deepEqual(fixLayout(direction).fixed.filter(f => f.rule !== 'C3' || f.label !== 'scene'), [], `${name} is C-clean`);
    }
  }
});

test('positions: first placement once, later beats keep; speech only for quoted beats; poses override palette', () => {
  const { direction } = expandRecipes(dir([
    { ref: 'b1', recipe: 'establishing', with: { others: ['naruto', 'tsunade'] } },
    { ref: 'b2', recipe: 'two_shot_talk', with: { speaker: 'naruto', listener: 'tsunade', emotion: 'angry' }, poses: { naruto: { pose: '站立' } } },
    { ref: 'b3', recipe: 'reaction_shock', with: { speaker: 'naruto', reactor: 'tsunade' } },
  ]), { castingLock, storyBeats });
  const cuts = directionCuts(direction);
  assert.deepEqual(cuts[0].cut.actors.map(a => a.at), ['left', 'right']);
  for (const { cut } of cuts.slice(1)) assert.ok(cut.actors.every(a => a.at === 'keep'), 'no position jumps');
  assert.deepEqual(cuts[1].cut.speech, { who: 'naruto', fromQuote: true });
  assert.equal(cuts[0].cut.speech, undefined, 'b1 is narration: no bubble (E4)');
  assert.equal(cuts[3].cut.speech, undefined, 'b3 narration: no bubble');
  assert.equal(cuts[1].cut.actors[0].pose, '站立');
  assert.equal(cuts[4].cut.actors[1].emote, 'shock');
  assert.equal(direction.lockedStage, true, 'focus is camera-only');
});

test('errors are reported, not guessed', () => {
  const bad = expandRecipes(dir([
    { ref: 'b1', recipe: 'nope' },
    { ref: 'b2', recipe: 'two_shot_talk', with: { speaker: 'naruto' } },
    { ref: 'b3', recipe: 'comic_beat', with: { who: 'kakashi' } },
  ]), { castingLock, storyBeats });
  assert.equal(bad.errors.length, 3);
  assert.match(bad.errors[0], /nope/); assert.match(bad.errors[1], /listener/); assert.match(bad.errors[2], /kakashi/);
  const both = expandRecipes(dir([{ ref: 'b1', recipe: 'establishing', cuts: [{}] }]), { castingLock, storyBeats });
  assert.match(both.errors[0], /cuts/);
  const none = dir([{ ref: 'b1', cuts: [{ _intent: 'xxxxxxxxx', actors: [] }] }]);
  assert.equal(expandRecipes(none).direction, none, 'no recipe → untouched');
});

test('recipe menu and output schema expose recipes compactly (token saving)', () => {
  const menu = renderRecipeMenu();
  for (const n of RECIPE_NAMES) assert.ok(menu.includes(n));
  // dir() is the older actors[] scene form (location + cast at the root): its own schema form
  const schema = directorOutputSchema({ sceneId: 'S01', storyBeats, castingLock, form: 'legacy' });
  const authored = dir([
    { ref: 'b1', recipe: 'establishing', _intent: 'mở quán rượu' },
    { ref: 'b2', recipe: 'table_dialogue', with: { speaker: 'naruto', listener: 'tsunade', emotion: 'tense', table: 'counter' } },
    { ref: 'b3', recipe: 'reaction_shock', with: { speaker: 'naruto', reactor: 'tsunade' } },
  ]);
  authored.cast = ['naruto', 'tsunade'];
  assert.deepEqual(validateAgainstSchema(authored, schema), []);
  // the same recipe beats in a staged (DSL) scene pass the default schema, the one the model gets
  const staged = { version: 1, scene: 'S01', stage: { location: 'tavern', blocking: { naruto: 'left', tsunade: 'right' } }, beats: authored.beats };
  assert.deepEqual(validateAgainstSchema(staged, directorOutputSchema({ sceneId: 'S01', storyBeats, castingLock })), []);
  const expanded = expandRecipes(authored, { castingLock, storyBeats }).direction;
  const ratio = JSON.stringify(authored).length / JSON.stringify(expanded).length;
  assert.ok(ratio < 0.5, `authored recipe JSON is under half the expanded size (${ratio.toFixed(2)})`);
  assert.equal(Object.keys(SHOT_RECIPES).length >= 10, true);
  const noTable = expandRecipes(dir([{ ref: 'b2', recipe: 'table_dialogue', with: { speaker: 'naruto', listener: 'tsunade' } }]), { castingLock, storyBeats });
  assert.match(noTable.errors[0], /table_dialogue cần with.table/, 'a table scene without a table is an error, not a silent lineup');
});

test('multi-quote beats get one bubble per sentence; World State seeds first positions; planner suggests recipes', () => {
  const sb = { scenes: [{ id: 'S01', beats: [{ id: 'b1', quote: '"Đi đâu?" Tsunade hỏi. "Về làng!" Naruto đáp.' }, { id: 'b2', quote: 'Tsunade sững người.' }] }] };
  assert.deepEqual(quotedLines(sb.scenes[0].beats[0].quote), ['Đi đâu?', 'Về làng!']);
  const prevState = { location: 'tavern', actors: { tsunade: { present: true, x: 1360 } } };
  const { direction, errors } = expandRecipes(dir([{ ref: 'b1', recipe: 'comic_beat', with: { who: 'tsunade', others: ['naruto'], lines: ['tsunade', 'naruto'] } }]), { castingLock, storyBeats: sb, prevState });
  assert.deepEqual(errors, []);
  const cuts = direction.beats[0].cuts;
  assert.deepEqual(cuts.map(c => c.speech), [{ who: 'tsunade', text: 'Đi đâu?' }, { who: 'naruto', text: 'Về làng!' }]);
  assert.equal(cuts[0].actors.find(a => a.who === 'tsunade').at, 1360, 'keeps the x from the previous scene');
  assert.notDeepEqual(cuts[0].shot, cuts[1].shot, 'extra cut changes shot size');
  const s = suggestRecipes(sb.scenes[0]);
  assert.deepEqual(s.map(x => x.recipe), ['establishing', 'reaction_shock']);
});

test('renderDirectorGuide omits recipe menu by default and includes it only when opted in', () => {
  const defaultGuide = renderDirectorGuide().join('\n');
  assert.equal(defaultGuide.includes('table_dialogue'), false, 'default director guide omits recipes');
  const optInGuide = renderDirectorGuide({ includeRecipes: true }).join('\n');
  assert.equal(optInGuide.includes('table_dialogue'), true, 'opt-in director guide includes recipes');
});
