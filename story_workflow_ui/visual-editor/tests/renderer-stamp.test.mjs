import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeTestFolder } from '../test-runtime.mjs';
import { rendererSourceStamp } from '../preview-evidence.mjs';

test('Preview stamp tracks nested sources but ignores generated files', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'doyin-editor-test-'));
  t.after(() => removeTestFolder(dir));
  await mkdir(join(dir, 'ui', 'hooks'), { recursive: true });
  await mkdir(join(dir, 'data'));
  const before = await rendererSourceStamp(dir);
  await writeFile(join(dir, 'data', 'session.json'), '{}');
  assert.equal(await rendererSourceStamp(dir), before);
  await writeFile(join(dir, 'ui', 'hooks', 'hook.tsx'), 'export const x = 1;');
  assert.notEqual(await rendererSourceStamp(dir), before);
});
