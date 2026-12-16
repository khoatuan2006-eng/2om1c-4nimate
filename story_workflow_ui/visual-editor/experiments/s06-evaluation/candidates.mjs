// Contract V3 reader and Stage 1 validator (Team 1 -> Team 2). Reads a candidates/<SRC>/ folder with plain fs + JSON:
// no Team 1 module is imported. Layout:
//   manifest.json  { schemaVersion:"director-candidates-v1", source, fps:30, durationFrames:1165, baseline,
//                    cuts:[{ cutId, from, to, candidates:[{ candidateId, strategy, timeline, patch }] }] }
//   patch.json     { schemaVersion:"director-patch-v1", cutId, candidateId, strategy, operations (RFC 6902 add/remove/
//                    replace on the ORIGINAL take), assumptions, limitations }
// Paths are relative to the manifest folder and use "/". from is inclusive, to exclusive.
import fs from 'node:fs';
import path from 'node:path';
import { checkTimeline, templateCuts, FPS, DURATION, sha256 } from './contract.mjs';
import { buildScene } from './adapter.mjs';
import { EXPECT } from './criteria-v2.mjs';
import { classify } from './geometry.mjs';
import { VERIFIED_WHO } from './assets-verified.mjs';

export const MANIFEST_SCHEMA = 'director-candidates-v1';
export const PATCH_SCHEMA = 'director-patch-v1';
const ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

const readJsonFile = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));

/** Canonical JSON (sorted keys). Generator text (intent, review) is dropped: it is never evidence. */
export function canonical(v, drop = new Set(['intent', 'review'])) {
  if (Array.isArray(v)) return `[${v.map(x => canonical(x, drop)).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).filter(k => !drop.has(k)).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k], drop)}`).join(',')}}`;
  return JSON.stringify(v);
}
/** Content hash of a timeline: same pictures -> same hash, whatever the candidate is called or claims. */
export const contentHash = take => sha256(canonical(take));

/** Resolve a manifest-relative path; refuses absolute paths, backslashes and escapes from the folder. */
export function resolveRel(root, rel) {
  if (typeof rel !== 'string' || !rel) return { error: 'đường dẫn rỗng' };
  if (rel.includes('\\')) return { error: `đường dẫn "${rel}" dùng "\\", hợp đồng yêu cầu "/"` };
  if (path.posix.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) return { error: `đường dẫn "${rel}" là tuyệt đối` };
  const full = path.resolve(root, ...rel.split('/'));
  if (!full.startsWith(path.resolve(root) + path.sep)) return { error: `đường dẫn "${rel}" ra ngoài thư mục manifest` };
  return { full };
}

// ---- RFC 6902 subset (add, remove, replace) --------------------------------------------------------------------------
const unesc = s => s.replace(/~1/g, '/').replace(/~0/g, '~');
export function parsePointer(p) {
  if (p === '') return [];
  if (typeof p !== 'string' || p[0] !== '/') throw new Error(`JSON Pointer không hợp lệ: ${p}`);
  return p.slice(1).split('/').map(unesc);
}
export function applyPatch(doc, operations) {
  const out = structuredClone(doc);
  for (const [i, op] of operations.entries()) {
    if (!['add', 'remove', 'replace'].includes(op?.op)) throw new Error(`operation ${i}: op "${op?.op}" không hỗ trợ (chỉ add/remove/replace)`);
    const keys = parsePointer(op.path);
    if (!keys.length) throw new Error(`operation ${i}: không được thay cả tài liệu`);
    let parent = out;
    for (const k of keys.slice(0, -1)) {
      if (parent == null || typeof parent !== 'object' || !(k in parent)) throw new Error(`operation ${i}: đường dẫn ${op.path} không tồn tại`);
      parent = parent[k];
    }
    const last = keys.at(-1);
    if (Array.isArray(parent)) {
      const idx = last === '-' ? parent.length : Number(last);
      if (!Number.isInteger(idx) || idx < 0 || idx > parent.length || (op.op !== 'add' && idx >= parent.length)) throw new Error(`operation ${i}: chỉ số ${last} ngoài mảng`);
      if (op.op === 'add') parent.splice(idx, 0, structuredClone(op.value));
      else if (op.op === 'remove') parent.splice(idx, 1);
      else parent[idx] = structuredClone(op.value);
    } else if (parent && typeof parent === 'object') {
      if (op.op !== 'add' && !(last in parent)) throw new Error(`operation ${i}: khóa ${last} không tồn tại`);
      if (op.op === 'remove') delete parent[last]; else parent[last] = structuredClone(op.value);
    } else throw new Error(`operation ${i}: cha của ${op.path} không phải object/mảng`);
    if (op.op !== 'remove' && !('value' in op)) throw new Error(`operation ${i}: thiếu value`);
  }
  return out;
}

/** Leaf-level difference size between two JSON values (generator text ignored). */
export function diffSize(a, b, drop = new Set(['intent', 'review'])) {
  if (Array.isArray(a) && Array.isArray(b)) { let n = Math.abs(a.length - b.length) * 4; for (let i = 0; i < Math.min(a.length, b.length); i++) n += diffSize(a[i], b[i], drop); return n; }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    let n = 0;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!drop.has(k)) n += k in a && k in b ? diffSize(a[k], b[k], drop) : 4;
    return n;
  }
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9 ? 0 : 1;
  return canonical(a) === canonical(b) ? 0 : 1;
}

function finiteGeometry(take) {
  const errs = [];
  for (const c of take.cuts ?? []) for (const [j, l] of (c.layers ?? []).entries()) {
    if (!Array.isArray(l)) { errs.push(`${c.id} layer ${j}: không phải tuple`); continue; }
    const [, cx, cy, h, rot = 0, z = 0, flip = 0, op = 1, end] = l;
    if (![cx, cy, h, rot, z].every(Number.isFinite)) errs.push(`${c.id} layer ${j}: số không hữu hạn`);
    if (!(h > 0) || h > 20000) errs.push(`${c.id} layer ${j}: chiều cao ${h} không hợp lệ`);
    if (!(op >= 0 && op <= 1)) errs.push(`${c.id} layer ${j}: opacity ${op} ngoài [0,1]`);
    if (![0, 1, true, false].includes(flip)) errs.push(`${c.id} layer ${j}: flip ${flip} không hợp lệ`);
    if (Math.abs(cx) > 20000 || Math.abs(cy) > 20000) errs.push(`${c.id} layer ${j}: vị trí quá xa khung (${cx}, ${cy})`);
    if (end != null && (typeof end !== 'object' || !['x', 'y', 'h', 'r', 'o'].every(k => end[k] == null || Number.isFinite(end[k])) || (end.h != null && !(end.h > 0)) || (end.o != null && !(end.o >= 0 && end.o <= 1)))) errs.push(`${c.id} layer ${j}: điểm cuối không hợp lệ`);
  }
  return errs;
}

/** Action FX layers (projectile of one element, by the asset table's name rules) in a cut. */
export function actionFx(cut, assets, element) {
  return (cut?.layers ?? []).filter(l => { const c = classify(assets[l[0]]); return c.role === 'projectile' && c.element === element; }).length;
}

/**
 * Stage 1: load and validate one manifest folder. Returns
 * { ok, errors, source, root, baseline, baselineHash, cuts:[{ cutId, from, to, entries:[candidate] }] }
 * candidate: { cutId, candidateId, strategy, valid, invalid:[{code, msg}], take, hash, patch, diff, files }
 */
export function loadCandidates(manifestPath, { template, assets }) {
  const root = path.dirname(path.resolve(manifestPath)), errors = [];
  let m;
  try { m = readJsonFile(manifestPath); } catch (e) { return { ok: false, errors: [`manifest không đọc được: ${e.message}`], cuts: [] }; }
  const ref = templateCuts(template);
  if (m.schemaVersion !== MANIFEST_SCHEMA) errors.push(`schemaVersion "${m.schemaVersion}" ≠ "${MANIFEST_SCHEMA}"`);
  if (m.fps !== FPS) errors.push(`fps ${m.fps} ≠ ${FPS}`);
  if (m.durationFrames !== DURATION) errors.push(`durationFrames ${m.durationFrames} ≠ ${DURATION}`);
  if (typeof m.source !== 'string' || !m.source) errors.push('thiếu source');
  if (!Array.isArray(m.cuts)) errors.push('cuts không phải mảng');
  const b = resolveRel(root, m.baseline);
  let baseline = null;
  if (b.error) errors.push(`baseline: ${b.error}`);
  else if (!fs.existsSync(b.full)) errors.push(`baseline ${m.baseline} không tồn tại`);
  else { try { baseline = readJsonFile(b.full); } catch (e) { errors.push(`baseline không đọc được: ${e.message}`); } }
  if (baseline) { const chk = checkTimeline(baseline, template, assets); if (!chk.ok) errors.push(...chk.errors.map(x => `baseline: ${x}`)); }
  if (errors.length) return { ok: false, errors, source: m.source, root, cuts: [] };
  const baselineHash = contentHash(baseline);
  const seenCut = new Set(), cuts = [];
  for (const [ci, mc] of m.cuts.entries()) {
    const r = ref.find(x => x.id === mc.cutId);
    const cutErr = [];
    if (!r) cutErr.push(`cut ${mc.cutId} không có trong template`);
    else if (mc.from !== r.from || mc.to !== r.to) cutErr.push(`cut ${mc.cutId}: ${mc.from}-${mc.to} ≠ template ${r.from}-${r.to}`);
    if (seenCut.has(mc.cutId)) cutErr.push(`cut ${mc.cutId} lặp lại`);
    seenCut.add(mc.cutId);
    if (!Array.isArray(mc.candidates)) cutErr.push(`cut ${mc.cutId}: candidates không phải mảng`);
    if (cutErr.length) { errors.push(...cutErr); continue; }
    const ids = new Set(), entries = [];
    for (const c of mc.candidates) entries.push(validateCandidate(c, mc, { root, baseline, template, assets, ids }));
    if (!entries.some(e => e.candidateId === 'original')) errors.push(`cut ${mc.cutId}: thiếu candidate "original"`);
    cuts.push({ cutId: mc.cutId, from: mc.from, to: mc.to, entries });
  }
  return { ok: errors.length === 0, errors, source: m.source, root, baseline, baselineHash, cuts };
}

function validateCandidate(c, mc, { root, baseline, template, assets, ids }) {
  const inv = [], add = (code, msg) => inv.push({ code, msg });
  const e = { cutId: mc.cutId, candidateId: String(c?.candidateId ?? ''), strategy: c?.strategy ?? null, files: {} };
  if (!ID_RE.test(e.candidateId)) add('schema', `candidateId "${c?.candidateId}" không hợp lệ`);
  if (ids.has(e.candidateId)) add('schema', `candidateId "${e.candidateId}" lặp lại trong cut`);
  ids.add(e.candidateId);
  for (const k of ['timeline', 'patch']) {
    const r = resolveRel(root, c?.[k]);
    if (r.error) add('schema', `${k}: ${r.error}`);
    else if (!fs.existsSync(r.full)) add('schema', `${k} ${c[k]} không tồn tại`);
    else e.files[k] = r.full;
  }
  if (e.files.timeline) { try { e.take = readJsonFile(e.files.timeline); } catch (er) { add('schema', `timeline không đọc được: ${er.message}`); } }
  if (e.files.patch) { try { e.patch = readJsonFile(e.files.patch); } catch (er) { add('schema', `patch không đọc được: ${er.message}`); } }
  if (e.take) {
    const chk = checkTimeline(e.take, template, assets);
    for (const x of chk.errors) add(/asset|ID ngoài/.test(x) ? 'asset' : /cut \d|số cut/.test(x) ? 'duration' : 'schema', x);
    const g = finiteGeometry(e.take);
    for (const x of g) add('geometry', x);
    if (!chk.errors.length) {
      const { problems } = buildScene(e.take, { template, assets, tag: 'V' });
      for (const x of problems) add('geometry', x);
      // only its own cut may change
      for (const [i, bc] of baseline.cuts.entries()) {
        if (bc.id === mc.cutId) continue;
        if (canonical(bc) !== canonical(e.take.cuts[i])) add('other-cut', `đổi cut ${bc.id} ngoài cut của mình (${mc.cutId})`);
      }
      const drop = new Set(['intent', 'review', 'cuts']);
      if (canonical(baseline, drop) !== canonical(e.take, drop)) add('other-cut', 'đổi trường ngoài cuts của take');
      // required action FX deleted to dodge errors: the cut needs an element the baseline draws and the candidate drops
      const bcut = baseline.cuts.find(x => x.id === mc.cutId), ccut = e.take.cuts.find(x => x.id === mc.cutId);
      const exp = EXPECT[mc.cutId];
      const need = [...new Set([...(exp?.required ?? []).map(r => r.element), ...(exp?.emit && !exp.emit.onlyIfDrawn ? [exp.emit.element] : [])])];
      if (mc.cutId.startsWith('b25.')) need.push('fire'); // beat b25: the fireball's flight (narration); dropping it from a cut that had it is a deletion
      // post-holdout (V2.1, logged in README-v3): an action projectile the story carries across the cut (drawn in the cut before
      // and the cut after, and in the original of this cut) must not vanish from this cut. Holdout HE2 b26.2 picked a candidate
      // that deleted the fireball, because removing it also removed its direction fail.
      const ci = baseline.cuts.findIndex(x => x.id === mc.cutId), prev = baseline.cuts[ci - 1], next = baseline.cuts[ci + 1];
      for (const el of ['fire', 'water']) if (!need.includes(el) && prev && next && actionFx(prev, assets, el) > 0 && actionFx(next, assets, el) > 0 && actionFx(bcut, assets, el) > 0 && actionFx(ccut, assets, el) === 0)
        add('fx-deleted', `xóa hết FX ${el} của cut ${mc.cutId}, trong khi cut trước và cut sau đều có: hành động bị đứt giữa chừng`);
      for (const el of new Set(need)) if (actionFx(bcut, assets, el) > 0 && actionFx(ccut, assets, el) === 0) add('fx-deleted', `xóa hết FX ${el} của cut ${mc.cutId} mà lời dẫn cần (bản gốc có ${actionFx(bcut, assets, el)})`);
      // required actor lost
      const who = new Set((exp?.present ?? []).map(p => p.who));
      for (const w of who) { const has = l => VERIFIED_WHO[Number(l[0])] === w; if ((bcut.layers ?? []).some(has) && !(ccut.layers ?? []).some(has)) add('actor-lost', `xóa ${w} khỏi cut ${mc.cutId} mà lời dẫn cần`); }
      e.diff = diffSize(bcut, ccut);
    }
    e.hash = contentHash(e.take);
  }
  // patch
  const p = e.patch;
  if (p) {
    if (p.schemaVersion !== PATCH_SCHEMA) add('patch', `patch schemaVersion "${p.schemaVersion}" ≠ "${PATCH_SCHEMA}"`);
    if (p.cutId !== mc.cutId) add('patch', `patch.cutId ${p.cutId} ≠ ${mc.cutId}`);
    if (p.candidateId !== e.candidateId) add('patch', `patch.candidateId ${p.candidateId} ≠ ${e.candidateId}`);
    if (!Array.isArray(p.operations)) add('patch', 'patch.operations không phải mảng');
    else if (e.take && baseline) {
      const ci = baseline.cuts.findIndex(x => x.id === mc.cutId);
      for (const op of p.operations) if (typeof op?.path !== 'string' || !(op.path === `/cuts/${ci}` || op.path.startsWith(`/cuts/${ci}/`))) add('patch', `operation ${op?.op} ${op?.path} ra ngoài /cuts/${ci} (${mc.cutId})`);
      try {
        const rebuilt = applyPatch(baseline, p.operations);
        if (canonical(rebuilt) !== canonical(e.take)) add('patch', 'patch áp lên bản gốc không tái tạo đúng timeline của ứng viên');
      } catch (er) { add('patch', `patch không áp được: ${er.message}`); }
    }
    if (p.assumptions != null && !Array.isArray(p.assumptions)) add('patch', 'patch.assumptions không phải mảng');
    if (p.limitations != null && !Array.isArray(p.limitations)) add('patch', 'patch.limitations không phải mảng');
  }
  if (e.candidateId === 'original' && e.take && baseline && canonical(e.take) !== canonical(baseline)) add('original', '"original" khác baseline');
  e.invalid = inv;
  e.valid = inv.length === 0;
  return e;
}
