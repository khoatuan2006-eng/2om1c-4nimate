// Story ledger (Agent F): who is in the story, how many, who emits which element at whom, when the collision happens,
// and which side of the stage each party owns. Built from narration text + repo character data (casting locks) + the
// asset table. Nothing here knows a cut id, a coordinate answer or a character name: names come from data files.
import fs from 'node:fs';
import path from 'node:path';
import {
  fold, ELEMENT_WORDS, EMIT_VERBS, MOUTH_OF, TARGET_PREPS, COLLISION_WORDS, NUMBERS, GROUP_WORDS, OF_WORD, PERSON_NOUNS,
} from './lexicon.mjs';

const VE = path.resolve(import.meta.dirname, '../../../..');   // visual-editor/
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = w => new RegExp(`(?<![a-z0-9])${esc(w)}(?![a-z0-9])`, 'g');

/** Casting data already in the repo: every castingLock.cast entry of the labeled evals ({ key, assetName, names }). */
export function loadCastingData(dir = path.join(VE, 'evals/labeled')) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    for (const [key, v] of Object.entries(j?.castingLock?.cast ?? {})) {
      if (!v?.assetName) continue;
      if (!out.some(o => o.key === key && o.assetName === v.assetName)) out.push({ key, assetName: v.assetName, names: [...(v.names ?? []), v.name].filter(Boolean) });
    }
  }
  return out;
}

/** Pose/face tokens of a character asset name ("Prefix · Costume · 结印 + 大喊" -> ['结印', '大喊']). */
export const poseTokens = asset => {
  const segs = String(asset?.name ?? '').split('·').map(s => s.trim());
  return segs.length > 1 ? segs[segs.length - 1].split('+').map(s => s.trim()).filter(Boolean) : [];
};
/** Token translations of the repo (asset-name-translations.txt): token -> { vi: [words], tags: [english] }. */
export function loadTranslations(file = path.join(VE, 'asset-name-translations.txt')) {
  const map = new Map();
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([^#=][^=]*)=([^|]*)\|?(.*)$/.exec(line.trim());
    if (m) map.set(m[1].trim(), { vi: m[2].split(',').map(s => fold(s.trim())).filter(Boolean), tags: m[3].split(',').map(s => s.trim().toLowerCase()).filter(Boolean) });
  }
  return map;
}
/** Default facing of a character prefix from the semantic registry: +1 right (default), -1 left. */
export function loadFacing(file = path.join(VE, 'semantic-registry.json')) {
  try { const r = JSON.parse(fs.readFileSync(file, 'utf8')); return r.characterMeta ?? {}; } catch { return {}; }
}

/**
 * Identity resolver: asset id -> { entity, names } for character assets. Repo casting data first (longest assetName
 * prefix), otherwise the asset name's first segment.
 */
export function makeIdentity(assets, cast = loadCastingData()) {
  const cache = new Map();
  return id => {
    if (cache.has(id)) return cache.get(id);
    const a = assets[id]; let r = null;
    if (a?.type === 'characters') {
      const hit = cast.filter(c => String(a.name).startsWith(c.assetName)).sort((x, y) => y.assetName.length - x.assetName.length)[0];
      const prefix = String(a.name).split('·')[0].trim();
      r = hit ? { entity: hit.key, names: hit.names, prefix: hit.assetName } : { entity: fold(prefix).replace(/\s+/g, '-'), names: [prefix], prefix };
    }
    cache.set(id, r); return r;
  };
}

const firstElement = (text, from = 0, to = text.length) => {
  let best = null;
  for (const [el, words] of Object.entries(ELEMENT_WORDS)) for (const w of words) for (const m of text.slice(from, to).matchAll(wordRe(w))) if (!best || m.index < best.pos) best = { el, pos: m.index + from };
  return best;
};

/**
 * Parse narration cues into mentions, emissions, flights and the collision event.
 * entities: [{ entity, names }]. Returns { mentions, emits, flights, collisionFrame, aliases }.
 */
export function parseNarration(narration, entities) {
  const cues = narration.map(c => ({ ...c, f: fold(c.text) }));
  const nameList = entities.flatMap(e => e.names.flatMap(n => { const fn = fold(n); const parts = fn.split(/\s+/).filter(p => p.length >= 4); return [fn, ...(parts.length > 1 ? parts : [])]; }).map(n => ({ entity: e.entity, n })));
  // coreference "<two words> [con lai] cua <Name>" anywhere in the scene
  const aliases = [];
  for (const c of cues) for (const { entity, n } of nameList) for (const m of c.f.matchAll(new RegExp(`(\\S+ \\S+)(?: con lai)? ${OF_WORD} ${esc(n)}(?![a-z0-9])`, 'g'))) {
    const phrase = m[1].replace(/^(nhom|dam|cac|nhung) /, '');
    if (!aliases.some(a => a.phrase === phrase)) aliases.push({ phrase, entity });
  }
  const frameAt = (c, pos) => Math.round(c.from + (pos / Math.max(1, c.f.length)) * (c.to - c.from));
  const countBefore = (f, pos) => {
    const prev = f.slice(Math.max(0, pos - 12), pos).trim().split(/\s+/);
    const w = prev[prev.length - 1];
    if (w in NUMBERS) return NUMBERS[w];
    if (GROUP_WORDS.some(g => prev.slice(-2).join(' ').endsWith(g))) return Infinity;
    return null;
  };
  const mentions = [], emits = [], flights = [];
  let collisionFrame = null;
  for (const c of cues) {
    const local = [];
    for (const { entity, n } of [...nameList, ...aliases.map(a => ({ entity: a.entity, n: a.phrase }))]) for (const m of c.f.matchAll(wordRe(n))) {
      if (local.some(x => x.pos <= m.index && m.index < x.pos + x.len)) continue;
      local.push({ entity, pos: m.index, len: n.length, count: countBefore(c.f, m.index), via: n });
    }
    // generic person nouns with a number refer back to the last mention ("hai nguoi")
    for (const pn of PERSON_NOUNS) for (const m of c.f.matchAll(wordRe(pn))) {
      const cnt = countBefore(c.f, m.index); if (cnt == null) continue;
      const prev = local.filter(x => x.pos < m.index).sort((a, b) => b.pos - a.pos)[0];
      if (prev) local.push({ entity: prev.entity, pos: m.index, len: pn.length, count: cnt, via: `${pn}→${prev.via}` });
    }
    local.sort((a, b) => a.pos - b.pos);
    for (const x of local) mentions.push({ ...x, frame: frameAt(c, x.pos), cueFrom: c.from, cueTo: c.to });
    // sentences
    const sents = []; let s0 = 0;
    for (let i = 0; i <= c.f.length; i++) if (i === c.f.length || /[;:!?.]/.test(c.f[i])) { if (i > s0) sents.push([s0, i]); s0 = i + 1; }
    let lastSubject = null;
    for (const [a, b] of sents) {
      const inS = local.filter(x => x.pos >= a && x.pos < b);
      const text = c.f.slice(a, b);
      const emitM = EMIT_VERBS.map(v => ({ v, m: wordRe(v).exec(text) })).find(x => x.m);
      if (emitM) {
        const el = firstElement(c.f, a, b);
        let who = null;
        for (const mo of MOUTH_OF) { const mm = wordRe(mo).exec(text); if (mm) { who = inS.find(x => x.pos >= a + mm.index && x.pos <= a + mm.index + mo.length + 12) ?? null; if (who) break; } }
        who ??= inS.filter(x => x.pos < a + emitM.m.index).pop() ?? lastSubject;
        if (el && who) emits.push({ element: el.el, entity: who.entity, count: who.count, frame: frameAt(c, a + emitM.m.index) });
      }
      for (const p of TARGET_PREPS) {
        const pm = wordRe(p).exec(text); if (!pm) continue;
        const after = a + pm.index + p.length, el = firstElement(c.f, a, b);
        if (!el) continue;
        const tgt = inS.find(x => x.pos >= after && x.pos <= after + 4);
        const objEl = tgt ? null : firstElement(c.f, after, b);
        if (tgt || (objEl && objEl.el !== el.el)) flights.push({ element: el.el, target: tgt ? { entity: tgt.entity } : { object: objEl.el }, frame: frameAt(c, after) });
        break;
      }
      for (const w of COLLISION_WORDS) { const cm = wordRe(w).exec(text); if (cm && collisionFrame == null) collisionFrame = frameAt(c, a + cm.index); }
      if (inS.length) lastSubject = inS[0];
    }
  }
  return { mentions, emits, flights, collisionFrame, aliases };
}

/** Stated count of an entity in effect up to frame `to` (latest numbered / group mention), null when never stated. */
export function countAt(mentions, entity, to) {
  const m = mentions.filter(x => x.entity === entity && x.count != null && x.frame < to).sort((a, b) => b.frame - a.frame)[0];
  return m ? m.count : null;
}

/**
 * Scene ledger. take: input take (for stage sides only: where the take itself puts each identity).
 * Returns { identity, entities, story parse, emitter/target per element, side per entity, meanX per entity }.
 */
export function buildLedger({ story, assets, allowedIds, take, cast }) {
  const identity = makeIdentity(assets, cast);
  const ents = new Map();
  for (const id of allowedIds) { const r = identity(id); if (r && !ents.has(r.entity)) ents.set(r.entity, { entity: r.entity, names: r.names, prefix: r.prefix }); }
  const entities = [...ents.values()];
  const parse = parseNarration(story.narration, entities);
  const emitter = {}, target = {};
  for (const e of parse.emits) emitter[e.element] ??= { entity: e.entity, count: e.count, frame: e.frame };
  for (const f of parse.flights) target[f.element] ??= f.target;
  // stage sides: the parties of the fire/water exchange; side from where the take puts their correctly-identified layers
  const xs = {};
  for (const c of take.cuts) for (const l of c.layers) { const r = identity(l[0]); if (r) (xs[r.entity] ??= []).push(l[1]); }
  const meanX = Object.fromEntries(Object.entries(xs).map(([k, v]) => [k, v.reduce((s, x) => s + x, 0) / v.length]));
  const side = {};
  const pairs = Object.keys(emitter).map(el => [emitter[el].entity, target[el]?.entity]).filter(([a, b]) => a && b && a !== b);
  for (const [src, tgt] of pairs) {
    if (side[src] || side[tgt]) continue;
    let s;
    if (meanX[tgt] != null) s = -Math.sign(meanX[tgt] - 960);
    else {
      // fallback: the take's projectile motion of that element (from the source toward the target)
      let dx = 0; for (const c of take.cuts) for (const l of c.layers) if (l[8]?.x != null && /lửa|lua/i.test(fold(assets[l[0]]?.name))) dx += l[8].x - l[1];
      s = dx ? -Math.sign(dx) : Math.sign((meanX[src] ?? 960) - 960) || -1;
    }
    side[src] = s || -1; side[tgt] = -side[src];
  }
  // entities that emit toward an object (e.g. water toward the fireball) keep the side already given by another pair
  return { identity, entities, parse, emitter, target, side, meanX, collisionFrame: parse.collisionFrame };
}
