import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setContinuityCheck, setTimelineBefore, renderSetLayoutSection } from '../pipeline/set-continuity.mjs';

const desk = (at, extra = {}) => ({ id: 'table', prop: 'desk', at, y: 1100, height: 300, z: 115, ...extra });
const scene = (props, cutExtra = {}) => ({ scene: 'S01', location: 'tavern', beats: [{ ref: 'b1', cuts: [{ _intent: 'x', props, ...cutExtra }] }] });

function series(files) {
  const dir = mkdtempSync(join(tmpdir(), 'setc-'));
  for (const [rel, doc] of Object.entries(files)) {
    const f = join(dir, rel); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, JSON.stringify(doc));
  }
  return dir;
}

test('C10: a scene starts from the layout left by the previous episode', () => {
  const dir = series({ 'ep08/scenes/S01.json': scene([desk(820)]), 'ep08/scenes/S07.json': scene([desk(820)]) });
  const bad = setContinuityCheck({ seriesDir: dir, episode: 'ep09', sceneId: 'S01', direction: scene([desk(400)]) });
  assert.equal(bad.errors.length, 1);
  assert.match(bad.errors[0], /\[C10\].*"table".*ep08\/S07.*x 820→400/);
  assert.deepEqual(setContinuityCheck({ seriesDir: dir, episode: 'ep09', sceneId: 'S01', direction: scene([desk(820)]) }).errors, []);
});

test('C10: a declared story change is accepted and becomes the new layout', () => {
  const dir = series({
    'ep08/scenes/S01.json': scene([desk(820)]),
    'ep09/scenes/S01.json': scene([desk(400)], { _setChange: { table: 'Naruto đá văng bàn' } }),
  });
  assert.deepEqual(setContinuityCheck({ seriesDir: dir, episode: 'ep09', sceneId: 'S01', direction: scene([desk(400)], { _setChange: { table: 'Naruto đá văng bàn' } }) }).errors, []);
  // later scenes must keep the moved table, not snap back
  const back = setContinuityCheck({ seriesDir: dir, episode: 'ep09', sceneId: 'S02', direction: scene([desk(820)]) });
  assert.match(back.errors.join('\n'), /x 400→820/);
  assert.equal(setTimelineBefore(dir, 'ep09', 'S02').get('tavern').get('table').at, 400);
});

test('C10: mid-scene drift warns, a vanished set piece warns, S1 is not a prefix of S10', () => {
  const dir = series({ 'ep01/scenes/S1.json': scene([desk(820)]), 'ep01/scenes/S2.json': scene([desk(820)]) });
  const drift = { scene: 'S10', location: 'tavern', beats: [{ ref: 'b1', cuts: [{ _intent: 'a', props: [desk(820)] }, { _intent: 'b', props: [desk(700)] }] }] };
  const r = setContinuityCheck({ seriesDir: dir, episode: 'ep01', sceneId: 'S10', direction: drift });
  assert.equal(r.errors.length, 0);
  assert.match(r.warnings.join('\n'), /x 820→700/);
  const gone = setContinuityCheck({ seriesDir: dir, episode: 'ep01', sceneId: 'S10', direction: scene([]) });
  assert.match(gone.warnings.join('\n'), /thiếu đạo cụ "table"/);
  assert.match(renderSetLayoutSection(setTimelineBefore(dir, 'ep01', 'S10'), ['tavern']).join('\n'), /table \(desk\) at 820/);
});
