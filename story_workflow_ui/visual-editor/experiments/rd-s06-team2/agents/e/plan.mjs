// Agent E — the ONE action plan, with provenance for every requirement. Built only from: narration cues (text and
// frames), the cut table, the asset table (names, types, parts) and the Studio translation file for pose/face words.
// It never reads the candidate take's intent/review text, and holds no cut id, name or coordinate of its own.
import fs from 'node:fs';
import { resolve } from 'node:path';
import * as L from './lexicon.mjs';

const TRANSLATIONS = resolve(import.meta.dirname, '../../../../asset-name-translations.txt');
let tagsCache = null;
/** Chinese pose/face word -> English tags, from the Studio's own translation file. */
export function translationTags() {
  if (tagsCache) return tagsCache;
  tagsCache = new Map();
  for (const line of fs.readFileSync(TRANSLATIONS, 'utf8').split('\n')) {
    const m = /^([^=#]+)=([^|]*)\|(.*)$/.exec(line.trim());
    if (m) tagsCache.set(m[1].trim(), m[3].split(',').map(s => s.trim().toLowerCase()));
  }
  return tagsCache;
}

/** Cast and props read from the asset table. */
export function readAssets(assets, allowedIds) {
  const tags = translationTags(), chars = {}, props = {};
  for (const id of allowedIds) {
    const a = assets[id]; if (!a) continue;
    const parts = a.name.split(' · ').map(s => s.trim());
    if (a.type === 'characters') {
      const who = parts[0], look = parts[parts.length - 1].split('+').map(s => s.trim());
      const [pose, face] = look.length === 2 ? look : [look[0], ''];
      chars[id] = { id, who, pose, face, poseTags: tags.get(pose) ?? [], faceTags: tags.get(face) ?? [], names: namesOf(who) };
    } else if (a.type === 'props') {
      const name = a.name;
      const element = L.ELEMENTS.find(([, re]) => re.test(name))?.[0] ?? null;
      const shape = L.SHAPES.find(([, re]) => re.test(name))?.[0] ?? null;
      props[id] = { id, element, shape, name };
    }
  }
  return { chars, props };
}
function namesOf(who) {
  const out = new Set([who, ...(L.NAME_ALIASES[who] ?? [])]);
  for (const t of who.split(/\s+/)) if (/^[A-Z][a-z]{3,}$/.test(t)) out.add(t);
  return [...out];
}
/** Identity named at a text position (first match), or null. */
function identityIn(text, identities) {
  let best = null;
  for (const [who, names] of identities) for (const n of names) {
    const i = text.indexOf(n);
    if (i >= 0 && (!best || i < best.i)) best = { who, i, name: n };
  }
  return best;
}

/** The element named first in a text (steam wins over water when both start at the same word). */
export function firstElement(text) {
  let best = null;
  for (const [el, re] of L.ELEMENTS) { const m = re.exec(text); if (m && (!best || m.index < best.i)) best = { el, i: m.index }; }
  return best?.el ?? null;
}
/** The narration cue that overlaps a cut the most (null when none). */
export function cueOf(story, cut) {
  let best = null, bo = 0;
  for (const n of story.narration) { const o = Math.min(n.to, cut.to) - Math.max(n.from, cut.from); if (o > bo) { bo = o; best = n; } }
  return best;
}
/** Split a cue into clauses with a proportional time span each. */
export function clausesOf(cue) {
  const parts = cue.text.match(/"[^"]*"|[^,;:!?."]+[,;:!?.]*/g)?.map(s => s.trim()).filter(Boolean) ?? [cue.text];
  const total = parts.reduce((s, p) => s + p.length, 0);
  let acc = 0;
  return parts.map(text => {
    const from = cue.from + (cue.to - cue.from) * acc / total; acc += text.length;
    return { text, from: Math.round(from), to: Math.round(cue.from + (cue.to - cue.from) * acc / total), cueFrom: cue.from, cueTo: cue.to };
  });
}

/**
 * Build the plan. Returns { cast, cuts: [{ cutId, from, to, clauses, phases, dominant, required: {who: count},
 * emit: [{ who, count, element, point }], target, contactFrom, provenance: [...] }], log }.
 */
export function buildPlan({ story, assets, allowedIds }) {
  const { chars, props } = readAssets(assets, allowedIds);
  const identities = new Map();
  for (const c of Object.values(chars)) identities.set(c.who, c.names);
  const allText = story.narration.map(n => n.text).join(' ');
  const cloneOwner = (() => { const m = L.CLONE_OF.exec(allText); return m ? identityIn(m[1], identities)?.who ?? null : null; })();
  const clauses = story.narration.flatMap(clausesOf);
  // contact window: from the start of the first cue that narrates a collision
  const collideClause = clauses.find(c => L.PHASES.find(([p]) => p === 'collide')[1].test(c.text));
  const contactFrom = collideClause ? collideClause.cueFrom : Infinity;
  const steamClause = clauses.find(c => L.PHASES.find(([p]) => p === 'steam')[1].test(c.text));
  let lastTarget = null, lastSubject = null;
  const cuts = story.cuts.map(cut => {
    const mine = clauses.filter(c => Math.min(c.to, cut.to) - Math.max(c.from, cut.from) > 0.25 * Math.min(c.to - c.from, cut.to - cut.from));
    const prov = [], required = {}, emit = [], phases = new Set();
    let dominant = null, bestOverlap = -1, target = lastTarget;
    for (const c of mine) {
      const overlap = Math.min(c.to, cut.to) - Math.max(c.from, cut.from);
      const ph = L.PHASES.filter(([, re]) => re.test(c.text)).map(([p]) => p);
      ph.forEach(p => phases.add(p));
      if (ph.length && overlap > bestOverlap) { bestOverlap = overlap; dominant = ph[0]; }
      // who is named / referred to
      const named = identityIn(c.text, identities);
      const group = L.GROUP_NOUN.exec(c.text);
      const towards = L.TOWARD.exec(c.text);
      if (towards) { const t = identityIn(towards[1], identities); if (t) { target = { kind: 'character', who: t.who }; prov.push(`target ${t.who} ← "${towards[0]}"`); } }
      let subject = null;
      if (group && L.CLONE_WORD.test(group[0]) && cloneOwner) subject = { who: cloneOwner, count: L.COUNTS[group[1].toLowerCase()], why: `"${group[0]}" + phân thân của ${cloneOwner}` };
      else if (named && (!towards || named.i < towards.index)) subject = { who: named.who, count: 1, why: `tên "${named.name}"` };
      else if (group && lastSubject) subject = { who: lastSubject.who, count: L.COUNTS[group[1].toLowerCase()], why: `"${group[0]}" → ${lastSubject.who}` };
      if (!subject && (ph.includes('prepare') || ph.includes('emit') || ph.includes('collide')) && lastSubject) subject = { who: lastSubject.who, count: lastSubject.count, why: `tiếp chủ ngữ ${lastSubject.who}` };
      // every other identity named in the clause (not only as a target) must be on screen too
      for (const [who, names] of identities) {
        if (who === subject?.who) continue;
        const at = Math.min(...names.map(n => c.text.indexOf(n)).filter(i => i >= 0));
        if (Number.isFinite(at) && !(towards && at >= towards.index)) { required[who] = Math.max(required[who] ?? 0, 1); prov.push(`cần 1× ${who} ← được nhắc tên [${c.from}-${c.to}]`); }
      }
      if (subject) {
        required[subject.who] = Math.max(required[subject.who] ?? 0, subject.count);
        prov.push(`cần ${subject.count}× ${subject.who} ← ${subject.why} [${c.from}-${c.to}]`);
        lastSubject = subject;
      }
      if (ph.includes('emit')) {
        const afterMouth = L.MOUTH_CUE.test(c.text) ? identityIn(c.text.slice(c.text.search(L.MOUTH_CUE)), identities) : null;
        const who = afterMouth?.who ?? subject?.who ?? lastSubject?.who;
        const count = afterMouth ? 1 : (subject?.count ?? lastSubject?.count ?? 1);
        const element = firstElement(c.text);
        if (who && element) {
          emit.push({ who, count, element, point: L.MOUTH_CUE.test(c.text) ? 'mouth' : 'front', why: c.text, target: null });
          required[who] = Math.max(required[who] ?? 0, count);
          prov.push(`phát ${element} từ ${L.MOUTH_CUE.test(c.text) ? 'miệng' : 'phía trước'} của ${count}× ${who} ← "${c.text}"`);
          if (/nghênh đón|lao thẳng tới/.test(c.text) || mine.some(o => /nghênh đón/.test(o.text))) { target = { kind: 'projectile', element: element === 'water' ? 'fire' : 'water', who: target?.who }; emit[emit.length - 1].target = target; }
        }
      }
    }
    lastTarget = target?.kind === 'character' ? target : lastTarget;
    const look = {};
    for (const c of mine) for (const [re, tag] of L.FACE_WORDS) if (re.test(c.text)) look.face = tag;
    return { cutId: cut.id, from: cut.from, to: cut.to, clauses: mine.map(c => c.text), phases: [...phases], dominant: dominant ?? 'establish', required, emit, target, look, contactFrom, steamFrom: steamClause?.cueFrom ?? contactFrom, provenance: prov };
  });
  // an emission narrated in a cue goes on in the later cuts of the same cue ("không dứt"): the executor applies it only
  // where that element's stream and the emitter are still on screen
  for (let i = 1; i < cuts.length; i++) {
    const prev = cuts[i - 1], cue = cueOf(story, cuts[i]);
    for (const e of prev.emit) {
      if (!cue || cue !== cueOf(story, prev) || cuts[i].emit.some(x => x.who === e.who && x.element === e.element)) continue;
      cuts[i].emit.push({ ...e, continued: true, target: e.target ?? prev.target });
      cuts[i].provenance.push(`phát ${e.element} của ${e.who} tiếp tục từ ${prev.cutId} (cùng cụm lời dẫn) nếu luồng còn trên hình`);
    }
  }
  return { cast: chars, props, cloneOwner, contactFrom, cuts };
}
