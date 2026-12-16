// Director Context: a compact per-beat note of what the story requires and what the scene really has to show it.
// It is an addition the brief could carry next to its beat table (proposal in INTEGRATION.md); this folder does not
// change the production prompt. Every name in it comes from the intent document, the casting lock or code.
import { ACTIONS, flattenIntents } from './action-intent.mjs';
import { sceneCapabilities, posesWithTags, facesOfFamily, REACH_TAGS } from './capabilities.mjs';
import { CONTACT_MAX_GAP_PX, NEAR_MAX_GAP_PX } from './action-coverage.mjs';

const DSL_HOW = Object.freeze({
  speak: () => 'speech {who, fromQuote:true} ở cut người đó nói',
  look_at: it => `act.${it.actor}.faceTo "${it.target}"`,
  approach: it => `move {${it.actor}: {to: x}} dừng cách ${it.target} ≤ ${NEAR_MAX_GAP_PX}px (DSL chưa có "đi tới người")`,
  retreat: it => `move {${it.actor}: {to: x}} ra xa${it.target ? ` ${it.target}` : ''}`,
  enter: it => `act.${it.actor}.motion walk-in-left|walk-in-right`,
  exit: it => `exit {${it.actor}: left|right}`,
  grab: it => `${it.actor} cách ${it.target} ≤ ${CONTACT_MAX_GAP_PX}px (và ≥ 160px vì [C11]) + pose với tay + faceTo`,
  push: it => DSL_HOW.grab(it), pull: it => DSL_HOW.grab(it), hit: it => `recipe melee_knockback hoặc ${DSL_HOW.grab(it)}`,
  release: it => `cut sau: đổi pose ${it.actor} khỏi tư thế với tay hoặc lùi > ${CONTACT_MAX_GAP_PX}px`,
  give: it => `props attach {who:"${it.actor}"} rồi cut sau attach {who:"${it.target}"}`,
  hold: it => `props attach {who:"${it.actor}", point:"hand"}`, use: it => DSL_HOW.hold(it),
  remove_garment: it => `đạo cụ áo attach {who:"${it.actor}", point:"chest"} rồi cut sau bỏ attach, đặt cạnh`,
  put_on: it => `đạo cụ áo attach {who:"${it.actor}", point:"chest"}`,
  expression: it => `act.${it.actor}.face (nhóm ${it.emotion})`, reaction: it => `act.${it.actor}.face/emote/motion phản ứng${it.emotion ? ` (${it.emotion})` : ''}`,
  unzip: it => `pose kéo khóa của ${it.actor}`, sit: it => `pose ngồi của ${it.actor}`, stand_up: it => `pose đứng của ${it.actor}`, kneel: it => `pose quỳ của ${it.actor}`,
  effect: it => `particles/mood/lighting "${it.effect}"`,
});
const STATE_EFFECT = Object.freeze({
  grab: it => [`${it.actor}.holding`, `${it.target}${it.targetPart ? `.${it.targetPart}` : ''}`],
  release: it => [`${it.actor}.holding`, null],
  remove_garment: it => [`${it.actor}.wears.${it.garmentProp ?? it.object}`, false],
  put_on: it => [`${it.actor}.wears.${it.garmentProp ?? it.object}`, true],
  unzip: it => [`${it.actor}.unzipped`, true],
  sit: it => [`${it.actor}.posture`, 'sit'], stand_up: it => [`${it.actor}.posture`, 'stand'], kneel: it => [`${it.actor}.posture`, 'kneel'],
});

/** What each needed action can use in this scene, or why it cannot be shown. */
function resourcesFor(it, caps) {
  const tags = { grab: ['grab'], push: ['push'], pull: ['pull'], hit: ['punch', 'kick'], unzip: ['unzip', 'undress'], sit: ['sit'], stand_up: ['stand'], kneel: ['kneel'] }[it.action];
  if (tags) {
    const exact = posesWithTags(caps, it.actor, tags);
    if (exact.length) return { poses: exact };
    if (ACTIONS[it.action]?.contact) {
      const alt = posesWithTags(caps, it.actor, REACH_TAGS);
      return { poses: alt, limit: `${it.actor} không có pose ${tags.join('/')}`, alternative: alt.length ? `đứng sát + ${alt.join('|')}` : null };
    }
    return { limit: `${it.actor} không có pose ${tags.join('/')}`, alternative: 'cận nhân vật + đổi pose, để lời kể dẫn' };
  }
  if (it.emotion && ['expression', 'reaction'].includes(it.action)) {
    const faces = facesOfFamily(caps, it.actor, it.emotion);
    return faces.length ? { faces } : { limit: `${it.actor} không có mặt nhóm ${it.emotion}` };
  }
  const prop = it.objectProp ?? it.garmentProp;
  if (['give', 'hold', 'use', 'remove_garment', 'put_on'].includes(it.action)) {
    return prop && caps.props[prop] ? { props: [prop] } : { limit: `không có đạo cụ cho "${it.object ?? prop ?? 'vật'}"`, alternative: it.action === 'give' ? 'tới gần + pose đưa tay (chưa có vật)' : null };
  }
  return {};
}

/** The context, beat by beat. Returns { beats: [...] } (JSON, compact). */
export function buildDirectorContext(intentDoc, castingLock = {}) {
  const caps = sceneCapabilities(castingLock);
  const state = {};
  const beats = [];
  const all = flattenIntents(intentDoc);
  for (const b of intentDoc.beats ?? []) {
    const own = all.filter(i => i.beatId === b.beatId);
    const actual = own.filter(i => i.mode === 'actual');
    const before = { ...state };
    const entry = { beat: b.beatId, need: [], optional: [], skip: [], use: {}, limits: [] };
    for (const it of actual) {
      const r = resourcesFor(it, caps);
      const how = r.limit ? (r.alternative ? `thay thế: ${r.alternative}` : `chưa dựng được (${r.limit})`) : DSL_HOW[it.action]?.(it);
      const line = { id: it.id, who: it.actor, do: it.action, ...(it.target ? { to: it.target } : {}), ...(it.targetPart ? { part: it.targetPart } : {}), ...(it.emotion ? { emotion: it.emotion } : {}), ...(it.after ? { after: it.after } : {}), how };
      if (it.importance === 'required') entry.need.push(line); else entry.optional.push(it.id);
      for (const k of ['poses', 'faces', 'props']) if (r[k]?.length) { const slot = (entry.use[k] ??= {}); const owner = k === 'props' ? '_' : it.actor; slot[owner] = [...new Set([...(slot[owner] ?? []), ...r[k]])]; }
      if (r.limit && !entry.limits.includes(r.limit)) entry.limits.push(r.limit);
      const eff = STATE_EFFECT[it.action]?.(it);
      if (eff) state[eff[0]] = eff[1];
    }
    for (const it of own.filter(i => i.mode !== 'actual')) entry.skip.push(`${it.id} (${it.mode})`);
    const changed = Object.keys(state).filter(k => state[k] !== before[k]);
    if (Object.keys(before).length) entry.before = before;
    if (changed.length) entry.after = Object.fromEntries(changed.map(k => [k, state[k]]));
    for (const k of ['optional', 'skip', 'limits']) if (!entry[k].length) delete entry[k];
    if (!Object.keys(entry.use).length) delete entry.use;
    beats.push(entry);
  }
  return { beats, dslMissing: caps.dsl.missing };
}

/** The context as short text lines (what a brief section would carry). */
export function renderDirectorContext(ctx) {
  const lines = ['HÀNH ĐỘNG TRUYỆN YÊU CẦU (mỗi beat: phải thấy / cách làm có thật / giới hạn):'];
  for (const b of ctx.beats) {
    lines.push(`${b.beat}: ${b.need.map(n => `${n.id} ${n.who} ${n.do}${n.to ? `→${n.to}` : ''}${n.part ? `(${n.part})` : ''}${n.emotion ? `[${n.emotion}]` : ''}${n.after ? ` sau ${n.after}` : ''} — ${n.how}`).join('; ') || 'không có hành động bắt buộc'}`);
    if (b.use) lines.push(`   dùng: ${Object.entries(b.use).map(([k, v]) => `${k} ${Object.entries(v).map(([w, n]) => `${w === '_' ? '' : `${w}: `}${n.join('|')}`).join(', ')}`).join('; ')}`);
    if (b.limits) lines.push(`   không có: ${b.limits.join('; ')}`);
    if (b.skip) lines.push(`   không dựng: ${b.skip.join(', ')}`);
  }
  return lines.join('\n');
}

/** Size of a text in characters and UTF-8 bytes (no tokenizer offline; tokens are not estimated). */
export const sizeOf = text => ({ chars: String(text).length, bytes: Buffer.byteLength(String(text), 'utf8') });
