// Requirements from the story only: narration cues (text + frames), the cut table and the asset table (names).
// Nothing here reads a candidate's layers, intent or review, and nothing names a character, cut or source:
// character keys come from geometry.classify() over the allowed character assets (asset table names).
import { classify } from '../../../../s06-evaluation/geometry.mjs';

const NUM = { 'một': 1, 'hai': 2, 'ba': 3, 'bốn': 4, 'năm': 5 };
const FIRE = /(lửa|hỏa|hoả|viêm)/iu, WATER = /(nước|thủy|thuỷ)/iu, STEAM = /(hơi nước|sương|khói|mây hơi)/iu;
const EMIT = /miệng[^;:!?]*?(phun|phóng|thổi|nhả)|(phun|phóng|thổi|nhả)[^;:!?]*?từ miệng/iu;
const BALL = /(quả cầu|cầu lửa|cầu nước)/iu;
const IMPACT = /(tương ngộ|va chạm|gặp nhau|đụng nhau)/iu;
const CLONE = /phân thân/iu;

/** Character keys of the allowed assets: { who -> [assetId] } (from asset names through geometry.classify). */
export function characterIndex(assets, allowedIds) {
  const idx = {};
  for (const id of allowedIds) {
    const a = assets[id], c = classify(a);
    if (c.role !== 'character' || !c.who || c.who === 'other') continue;
    (idx[c.who] ??= []).push(Number(id));
  }
  return idx;
}

const namesIn = (text, keys) => keys.filter(k => new RegExp(`(^|[^\\p{L}])${k}([^\\p{L}]|$)`, 'iu').test(text));
const elementsIn = t => {
  const s = t.replace(/hơi nước/giu, ' ');
  return { fire: FIRE.test(s), water: WATER.test(s) };
};

/** Split one cue into clauses with their own time (proportional to the text position inside the cue). */
export function clauses(cue) {
  const out = [], text = cue.text, re = /[^;:!?.,]+[;:!?.,]?/gu;
  let m;
  while ((m = re.exec(text))) {
    const s = m[0].trim();
    if (s.replace(/[^\p{L}]/gu, '').length < 2) continue;
    const mid = (m.index + m[0].length / 2) / text.length;
    out.push({ text: s, frame: Math.round(cue.from + mid * (cue.to - cue.from)) });
  }
  return out;
}

/**
 * Per-cut requirements. Returns
 *  { cuts: { [cutId]: { present: [who], emit: [{ element, who, count }] } },
 *    target: { fire: { who } | { element }, water: ... }, collisionEarliest, impactFrame, log }
 */
export function deriveRequirements(story, assets, allowedIds) {
  const keys = Object.keys(characterIndex(assets, allowedIds));
  const all = story.narration.map(c => c.text).join(' ');
  const cutAt = f => story.cuts.find(c => c.from <= f && f < c.to) ?? (f >= story.cuts.at(-1).to ? story.cuts.at(-1) : story.cuts[0]);
  // owner of "clones": "phân thân ... của <Name>" anywhere in the story
  let cloneOwner = null;
  const om = all.match(/phân thân[^;:!?.]*?của\s+([\p{L}]+)/iu);
  if (om) cloneOwner = namesIn(om[1], keys)[0] ?? null;
  const cuts = Object.fromEntries(story.cuts.map(c => [c.id, { present: [], emit: [] }]));
  const target = {}, log = [];
  let impactFrame = null, collisionEarliest = null;
  const emits = [];
  for (const cue of story.narration) {
    let subject = null, subjectCount = null, element = null;
    for (const cl of clauses(cue)) {
      const t = cl.text, names = namesIn(t, keys), el = elementsIn(t), cut = cutAt(cl.frame);
      // subject: a name in the clause, else clones ("hai phân thân") with their owner, else carried from the previous clause
      const cm = t.match(/(một|hai|ba|bốn|năm)?\s*phân thân/iu);
      if (CLONE.test(t) && cloneOwner && !names.length) { subject = cloneOwner; subjectCount = cm?.[1] ? NUM[cm[1].toLowerCase()] : subjectCount; }
      const mouthOf = t.match(/từ miệng\s+([\p{L}]+)(\s+[\p{L}]+)?/iu);
      let emitter = null, count = null;
      if (mouthOf) {
        const w = mouthOf[1].toLowerCase();
        if (NUM[w]) { emitter = subject; count = NUM[w]; } else emitter = namesIn(mouthOf[0], keys)[0] ?? subject;
      }
      const toward = t.match(/về phía\s+([\p{L}]+(\s+[\p{L}]+)?)/iu);
      const meets = /(đón|nghênh)/iu.test(t) && BALL.test(t);
      if (!meets) { if (el.fire && !el.water) element = 'fire'; else if (el.water && !el.fire) element = 'water'; }
      // a clause that names a ball/stream target: "<element> ... về phía X" or "... đón quả cầu lửa"
      if (toward && element) { const w = namesIn(toward[1], keys)[0]; if (w && !target[element]) { target[element] = { who: w }; log.push(`đích ${element} = ${w} ("${t}")`); } }
      if (meets && element) {
        const other = BALL.test(t) && FIRE.test(t) && element !== 'fire' ? 'fire' : BALL.test(t) && WATER.test(t) && element !== 'water' ? 'water' : null;
        if (other && !target[element]) { target[element] = { element: other }; log.push(`đích ${element} = FX ${other} ("${t}")`); }
      }
      if (EMIT.test(t) && emitter && element) {
        emits.push({ element, who: emitter, count, frame: cl.frame, cue, cut: cut.id });
        log.push(`phát ${element} từ miệng ${count ?? 1}×${emitter} ở ${cut.id} (frame ${cl.frame}, "${t}")`);
      }
      if (IMPACT.test(t) && el.fire && el.water && impactFrame == null) { impactFrame = cl.frame; collisionEarliest = cue.from; log.push(`va chạm ~frame ${cl.frame}, đoạn lời bắt đầu ${cue.from} ("${t}")`); }
      for (const w of names) { if (!(toward && namesIn(toward[1], keys).includes(w)) && !(mouthOf && !NUM[mouthOf[1].toLowerCase()])) { subject = w; subjectCount = null; } }
      if (mouthOf && emitter && !NUM[mouthOf[1].toLowerCase()]) subject = emitter;
      // presence: names in the clause that are not only a target, plus the carried subject
      const present = names.filter(w => !(toward && namesIn(toward[1], keys).includes(w)));
      if (STEAM.test(t) || IMPACT.test(t)) { subject = null; element = null; }
      if (!present.length && subject) present.push(subject);
      for (const w of present) if (!cuts[cut.id].present.includes(w)) cuts[cut.id].present.push(w);
    }
  }
  // an emission holds in its clause's cut and, while the same element is still drawn, in the later cuts of the same cue up to the impact
  for (const e of emits) {
    for (const c of story.cuts) {
      const inCue = c.from < e.cue.to && c.to > e.cue.from;
      if (!inCue || c.to <= e.frame && c.id !== e.cut) continue;
      if (impactFrame != null && e.frame < impactFrame && c.from > impactFrame) continue;
      cuts[c.id].emit.push({ element: e.element, who: e.who, count: e.count, primary: c.id === e.cut });
    }
  }
  return { cuts, target, impactFrame, collisionEarliest, keys, log };
}
