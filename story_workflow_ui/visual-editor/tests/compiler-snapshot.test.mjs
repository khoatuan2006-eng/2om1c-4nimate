import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkSnapshot, SNAPSHOT_DIR } from '../compiler-snapshot.mjs';

// Refactor guard for the scene compiler: every real composed scene must compile to exactly the output frozen in
// test-fixtures/compiler-snapshots. An intended output change is re-frozen with `node visual-editor/compiler-snapshot.mjs --capture`.
test('scene compiler output is unchanged on every frozen real scene', async t => {
  // Fixtures copy real episode plans (dialogue included), so they stay out of the public repo (.gitignore): this
  // guard runs on machines that have preproduction/, and is skipped on a clean checkout such as CI.
  if (!existsSync(join(SNAPSHOT_DIR, 'expected.json'))) return t.skip('no compiler snapshot on this machine: node visual-editor/compiler-snapshot.mjs --capture');
  const { dataChanged, results } = await checkSnapshot();
  if (dataChanged) return t.skip('semantic-registry / translations / pose-anchors changed since capture: re-run --capture');
  const changed = results.filter(r => !r.ok).map(r => r.name + (r.error ? ` (${r.error.slice(0, 120)})` : ''));
  assert.ok(results.length > 0, 'no frozen scenes');
  assert.deepEqual(changed, [], `compiled output changed for ${changed.length}/${results.length} scenes; diff with --dump=<dir>`);
});
