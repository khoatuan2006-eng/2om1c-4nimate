// S06 evaluation contract (Team Cloud 2). Offline only: no model, no key, no TTS, no video.
// Paths are relative to story_workflow_ui/ unless absolute. Inputs come from the offline ZIP copy in scratch/.
import fs from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

export const ROOT = resolve(import.meta.dirname, '../../..');
export const BASE_SHA = '0f82287a53c0e02d19362d3d6d89a6520366992d';
export const INPUTS = Object.freeze({
  baseline: 'scratch/S06-director-C/take3.json',
  template: 'scratch/S06-director-C/take3-preview.json',
  assets: 'scratch/S06-director-E2/assets.json',
  e2: 'scratch/S06-director-E2/take3.json',
  media: 'scratch/S06-director-E2/media',
  c3Instructions: 'scratch/C3-E2-handoff/C3-instructions.txt',
});
export const OUT_ROOT = 'scratch/team2';
export const CUT_COUNT = 14, DURATION = 1165, FPS = 30;
/** Core set: only the asset ids C3 used. Water 101–104 is a separate, extended set. */
export const CORE_IDS = Object.freeze([0, 1, 11, 49, 56, 78, 79, 87, 88, 89, 90, 91, 92, 93, 95]);
export const WATER_IDS = Object.freeze([101, 102, 103, 104]);

export const abs = p => resolve(ROOT, p);
export const readJson = f => JSON.parse(fs.readFileSync(abs(f), 'utf8').replace(/^﻿/, ''));
export const sha256 = buf => createHash('sha256').update(buf).digest('hex');
export const sha256File = f => sha256(fs.readFileSync(abs(f)));

/** Cuts of the template in timeline order: { id, from, to }. */
export function templateCuts(template) {
  return template.scenes[0].shots.map(s => ({ id: s.label, from: s.from, to: s.to }));
}

/** The three contract frames of one cut: from, floor((from+to)/2), to-1. */
export const cutFrames = c => [c.from, Math.floor((c.from + c.to) / 2), c.to - 1];
export const allFrames = cuts => cuts.flatMap(c => cutFrames(c).map(frame => ({ cutId: c.id, frame })));

/**
 * Contract check of one timeline (take-schema JSON: { review?, cuts:[{id,from,to,layers,fx}] }) against the template.
 * Returns { ok, errors, idSet: 'core'|'water-extended'|'outside', idsUsed, waterIdsUsed }.
 */
export function checkTimeline(take, template, assets) {
  const errors = [], ref = templateCuts(template), scene = template.scenes[0];
  if (scene.fps !== FPS) errors.push(`template fps ${scene.fps} ≠ ${FPS}`);
  if (scene.duration !== DURATION) errors.push(`template duration ${scene.duration} ≠ ${DURATION}`);
  if (!Array.isArray(take?.cuts)) return { ok: false, errors: [...errors, 'timeline.cuts không phải mảng'], idSet: 'outside', idsUsed: [], waterIdsUsed: [] };
  if (take.cuts.length !== CUT_COUNT) errors.push(`số cut ${take.cuts.length} ≠ ${CUT_COUNT}`);
  for (const [i, r] of ref.entries()) {
    const c = take.cuts[i];
    if (!c) continue;
    if (c.id !== r.id || c.from !== r.from || c.to !== r.to) errors.push(`cut ${i}: ${c.id} ${c.from}-${c.to} ≠ ${r.id} ${r.from}-${r.to}`);
    for (const [j, l] of (c.layers ?? []).entries()) {
      if (!Array.isArray(l) || l.length < 4 || !l.slice(1, 4).every(Number.isFinite)) errors.push(`${c.id} layer ${j}: tuple không hợp lệ`);
      else if (!assets[l[0]]) errors.push(`${c.id} layer ${j}: asset ${l[0]} không có trong bảng`);
    }
  }
  const idsUsed = [...new Set(take.cuts.flatMap(c => (c.layers ?? []).map(l => Number(l[0]))))].sort((a, b) => a - b);
  const waterIdsUsed = idsUsed.filter(id => WATER_IDS.includes(id));
  const outside = idsUsed.filter(id => !CORE_IDS.includes(id) && !WATER_IDS.includes(id));
  if (outside.length) errors.push(`ID ngoài tập C3 và tập nước: ${outside.join(',')}`);
  const idSet = outside.length ? 'outside' : waterIdsUsed.length ? 'water-extended' : 'core';
  return { ok: errors.length === 0, errors, idSet, idsUsed, waterIdsUsed };
}

/** Subtitle text and voice timing must equal the template's (the take schema does not carry them; the adapter copies them). */
export function checkSceneTiming(scene, template) {
  const t = template.scenes[0], errors = [];
  const pick = s => JSON.stringify({ d: s.duration, f: s.fps, shots: s.shots, sub: s.subtitleCues.map(c => [c.from, c.to, c.text]), cues: s.cues.map(c => [c.from, c.to, c.sha256]) });
  if (pick(scene) !== pick(t)) errors.push('lời, mốc thời gian hoặc shot khác template');
  return errors;
}

/** sha256 of every media part used by the asset table. */
export function assetHashes(assets, mediaDir = INPUTS.media) {
  const out = {};
  for (const [id, a] of Object.entries(assets)) out[id] = a.parts.map(p => {
    const f = resolve(abs(mediaDir), p.src);
    return fs.existsSync(f) ? sha256(fs.readFileSync(f)) : 'MISSING';
  });
  return out;
}
