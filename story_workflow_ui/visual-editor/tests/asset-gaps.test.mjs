import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { episodePaths } from '../pipeline/common.mjs';
import { createGapTracker, gapsFromLabels, openGapRequest, parseMissingAsset } from '../pipeline/asset-gaps.mjs';

const msg = 'Kế hoạch cảnh: [INVALID_VALUE] beats[1].cuts[1].actors[0].pose: pose "双手捂下体" không có trong Naruto · Áo khoác. Có: 1:站立 2:双手抱胸';

test('asset gaps: the same missing pose twice opens one pending A2 request; labels owned by asset too', () => {
  assert.deepEqual(parseMissingAsset(msg), { field: 'pose', ref: '双手捂下体', asset: 'Naruto · Áo khoác' });
  assert.equal(parseMissingAsset('Kế hoạch cảnh: [INVALID_PLAN] beat id trùng'), null);
  const t = createGapTracker();
  assert.equal(t.note(msg), null, 'first time: let the director pick another pose');
  const gap = t.note(msg);
  assert.equal(gap.ref, '双手捂下体');
  assert.equal(t.note(msg), null, 'reported once');

  const root = mkdtempSync(join(tmpdir(), 'gaps-'));
  const paths = episodePaths({ series: 's', episode: 'e', root });
  const r1 = openGapRequest(paths, { scene: 'S02', ...gap });
  const rec = JSON.parse(readFileSync(r1.file, 'utf8'));
  assert.equal(rec.status, 'pending-approval');
  assert.equal(rec.kind, 'sprite-overlay');
  assert.match(rec.description, /双手捂下体/);
  assert.equal(openGapRequest(paths, { scene: 'S02', ...gap }).existed, true, 'idempotent');
  const fromLabels = gapsFromLabels(paths, { scene: 'S02', defects: [{ cutId: 'b10.2', ruleId: 'A5', owner: 'asset', note: 'Naruto che hạ bộ' }, { cutId: 'b9.1', ruleId: 'E4', owner: 'story' }] });
  assert.equal(fromLabels.length, 1);
});
