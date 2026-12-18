// Per-beat technique effects [A5]: a beat whose narration names a technique with an effect prop must show it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { beatFxGaps, fxFamily, isFxProp, matchSceneProps } from '../pipeline/scene-props.mjs';
import { renderScenePropHints } from '../pipeline/stage4-direct.mjs';
import { buildDirectorRepairPrompt, PROP_PATCH_HINT } from '../agent-runtime/providers.mjs';

const lock = { props: {
  fireBreath: { asset: 'a/breath', assetName: 'Luồng lửa phun' },
  fireball: { asset: 'a/ball', assetName: 'Cầu lửa Hào Hỏa Cầu' },
  waterShark: { asset: 'a/shark', assetName: 'cá mập nước (Thủy Độn)' },
  windBlades: { asset: 'a/wind', assetName: 'Lưỡi gió' },
  frogWallet: { asset: 'a/wallet', assetName: 'Ví cóc Naruto · Đóng' },
  narutoKick: { asset: 'a/kick', assetName: 'Naruto · Cú đá quét' },
  slashedHeadband: { asset: 'a/band', assetName: 'Băng trán Làng Lá · Bị rạch' },
} };
const bible = { propKeywords: { fireBreath: ['hoa diem', 'phun lua'], fireball: ['cau lua'], waterShark: ['ca map'] } };
const plan = beats => ({ beats });

test('effect props and families', () => {
  assert.ok(isFxProp('fireball') && isFxProp('waterShark') && isFxProp('windBlades'));
  assert.ok(!isFxProp('frogWallet') && !isFxProp('slashedHeadband') && !isFxProp('narutoKick'));
  assert.equal(fxFamily('fireBreath'), 'fire'); assert.equal(fxFamily('fireball'), 'fire');
});

test('suggestions no longer match owner names, state words or "slashed"', () => {
  const hits = matchSceneProps('Naruto đồng thời chém đứt thủy lao rồi phun hỏa độn', lock, {}).map(([k]) => k);
  assert.ok(!hits.includes('frogWallet') && !hits.includes('narutoKick') && !hits.includes('slashedHeadband'), hits.join());
});

test('a named technique without its effect in that beat is an error; a later beat does not count', () => {
  const errs = beatFxGaps({ plan: plan([
    { id: 'b1', quote: 'Hai người phun ra một luồng hỏa diễm nóng rực:', cuts: [{ actors: [] }] },
    { id: 'b2', quote: 'Quả cầu lửa lao vút đi.', cuts: [{ props: [{ prop: 'a/ball', motion: 'throw-right' }] }] },
  ]), castingLock: lock, seriesBible: bible });
  assert.equal(errs.length, 1); assert.match(errs[0], /^beat b1: \[A5\]/); assert.match(errs[0], /fireBreath, fireball/);
});

test('any prop of the family satisfies it; family substitutes too', () => {
  const ok = beatFxGaps({ plan: plan([
    { id: 'b1', quote: 'phun ra một luồng hỏa diễm', cuts: [{ props: [{ prop: 'a/ball' }] }] },
    { id: 'b2', quote: 'Lưỡi gió quật xuống', cuts: [{ slashWave: 'cross-slash' }] },
  ]), castingLock: lock, seriesBible: bible });
  assert.deepEqual(ok, []);
});

test('curated keywords win over the element words of an asset name', () => {
  const quote = 'Thủy Độn: Đại Bạo Thủy Xung Ba!';
  assert.deepEqual(beatFxGaps({ plan: plan([{ id: 'b1', quote, cuts: [{}] }]), castingLock: lock, seriesBible: bible }), []);
  assert.equal(beatFxGaps({ plan: plan([{ id: 'b1', quote, cuts: [{}] }]), castingLock: lock, seriesBible: {} }).length, 1, 'without curated keywords the asset-name phrase still applies');
});

test('brief hints split technique effects from objects and show the cut syntax with a real alias', () => {
  const lines = renderScenePropHints([['fireball', lock.props.fireball], ['frogWallet', lock.props.frogWallet]]).join('\n');
  assert.match(lines, /Hiệu ứng chiêu thức[^\n]*`fireball`/);
  assert.match(lines, /"prop": "fireball"[^\n]*"motion": \{ "type": "throw-right"/);
  assert.match(lines, /leaveProps/);
  assert.match(lines, /Đồ vật liên quan[^\n]*`frogWallet`/);
});

test('repair prompt carries the prop syntax only when an [A5] effect error is present', () => {
  const dir = { beats: [{ ref: 'b1', cuts: [{}] }] };
  assert.ok(buildDirectorRepairPrompt({ currentDirection: dir, guardErrors: ['beat b1: [A5] lời kể có chiêu thức "x"'] }).includes(PROP_PATCH_HINT));
  assert.ok(!buildDirectorRepairPrompt({ currentDirection: dir, guardErrors: ['beat b1: [E8] thiếu chữ'] }).includes(PROP_PATCH_HINT));
});

test('technique keywords match whole words only ("chakra đỏ" is not inside "chakra dồi dào")', () => {
  const l = { props: { ...lock.props, chakraRed: { asset: 'red-chakra-head', label: 'Đầu chakra đỏ' } } };
  const b = { propKeywords: { ...(bible.propKeywords || {}), chakraRed: ['chakra do'] } };
  const gaps = q => beatFxGaps({ plan: plan([{ id: 'b1', quote: q, cuts: [{}] }]), castingLock: l, seriesBible: b }).filter(e => e.includes('chakraRed'));
  assert.equal(gaps('Naruto sở hữu lượng chakra dồi dào vô tận').length, 0);
  assert.equal(gaps('Một luồng chakra đỏ bùng lên').length, 1);
});
