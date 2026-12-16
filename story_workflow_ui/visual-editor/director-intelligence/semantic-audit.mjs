// Semantic Audit: turn coverage into issues S01–S10 that say who can fix what, with suggestions built only from the
// scene's real capabilities (poses and faces in the palette, props in the casting lock, DSL fields and presets in
// code). An issue the director cannot fix (no pose, no asset, no engine word) is owned by resource/engine and is never
// put in front of the director as a repair.
import { STATUS, ISSUE_CODES } from './contracts.mjs';
import { ACTIONS } from './action-intent.mjs';
import { REACH_TAGS, EMOTE_FAMILY, REACTION_MOTIONS, posesWithTags, facesOfFamily, sceneCapabilities } from './capabilities.mjs';
import { directionStatus, coverIntents, CONTACT_MAX_GAP_PX, NEAR_MAX_GAP_PX } from './action-coverage.mjs';
import { ACT_FIELDS, DSL_CUT_FIELDS } from '../pipeline/dsl-spec.mjs';
import { MIN_ACTOR_GAP_PX } from '../pipeline/rule-guards.mjs';

/** Gap a suggested contact move leaves: just over the [C11] minimum, under the arm's reach of the smallest figure. */
export const SUGGESTED_CONTACT_GAP_PX = MIN_ACTOR_GAP_PX + 20;

const FIXABLE = new Set([STATUS.MISSING, STATUS.PARTIAL]);
const codeFor = it => {
  const kind = ACTIONS[it.action]?.kind;
  if (kind === 'interaction') return 'S04';
  if (kind === 'state') return 'S05';
  if (kind === 'reaction' || kind === 'expression') return 'S06';
  return 'S01';
};
const severityFor = (it, status) => it.importance !== 'required' ? 'info' : status === STATUS.MISSING ? 'error' : 'warning';

/** Where the actor should stand to touch the target: target x ± (contact − 40) on the actor's side, as a {to: x} move. */
function contactSpot(view, it) {
  const cuts = view.beats.get(it.beatId) ?? [];
  const c = cuts.find(c => c.actors[it.actor] && c.actors[it.target]) ?? cuts[0];
  const a = c?.actors[it.actor], t = c?.actors[it.target];
  if (!a || !t) return null;
  const side = a.x1 >= t.x1 ? 1 : -1;
  return Math.round(t.x1 + side * SUGGESTED_CONTACT_GAP_PX);
}
function awaySpot(view, it) {
  const c = (view.beats.get(it.beatId) ?? []).find(c => c.actors[it.actor]);
  const a = c?.actors[it.actor], t = it.target ? c?.actors[it.target] : null;
  if (!a) return null;
  const side = t ? (a.x0 >= t.x1 ? 1 : -1) : 1;
  return Math.max(200, Math.min(1720, Math.round((t ? t.x1 : a.x0) + side * (NEAR_MAX_GAP_PX + 160))));
}

/**
 * A suggestion from real capabilities only. Returns { text, allowedActions: [{field, value}], allowedAssets:
 * [{kind, who?, name}] } or null when nothing real fits (then the issue says so instead of inventing).
 */
export function suggestFor(it, view, caps) {
  const A = (field, value) => ({ field, value });
  const pose = names => names.map(name => ({ kind: 'pose', who: it.actor, name }));
  switch (it.action) {
    case 'speak':
      return { text: `cho ${it.actor} nói ở beat ${it.beatId}: speech: {who: "${it.actor}", fromQuote: true}`, allowedActions: [A('speech', { who: it.actor, fromQuote: true })], allowedAssets: [] };
    case 'look_at':
      return { text: `act.${it.actor}.faceTo = "${it.target}"`, allowedActions: [A('act.faceTo', it.target)], allowedAssets: [] };
    case 'expression': case 'reaction': {
      const faces = it.emotion ? facesOfFamily(caps, it.actor, it.emotion) : [];
      const emotes = it.emotion ? (EMOTE_FAMILY[it.emotion] ?? []) : [];
      const motions = it.action === 'reaction' ? REACTION_MOTIONS.slice(0, 4) : [];
      if (!faces.length && !emotes.length && !motions.length) return null;
      return {
        text: [faces.length && `act.${it.actor}.face một trong: ${faces.join(', ')}`, emotes.length && `hoặc emote: ${emotes.join('/')}`, motions.length && `hoặc motion: ${motions.join('/')}`].filter(Boolean).join('; '),
        allowedActions: [...(faces.length ? [A('act.face', faces)] : []), ...(emotes.length ? [A('act.emote', emotes)] : []), ...(motions.length ? [A('act.motion', motions)] : [])],
        allowedAssets: [...faces.map(name => ({ kind: 'face', who: it.actor, name })), ...emotes.map(name => ({ kind: 'emote', name })), ...motions.map(name => ({ kind: 'motion', name }))],
      };
    }
    case 'approach': {
      const x = contactSpot(view, it);
      if (x === null) return null;
      return { text: `move: {${it.actor}: {to: ${x}}} trong cut đầu của ${it.beatId} (dừng cách ${it.target} ≤ ${NEAR_MAX_GAP_PX}px; DSL chưa có "đi tới người")`, allowedActions: [A('move', { [it.actor]: { to: x } })], allowedAssets: [] };
    }
    case 'grab': case 'push': case 'pull': case 'hit': {
      const x = contactSpot(view, it);
      const exact = posesWithTags(caps, it.actor, { grab: ['grab'], push: ['push'], pull: ['pull'], hit: ['punch', 'kick'] }[it.action]);
      const reach = exact.length ? exact : posesWithTags(caps, it.actor, REACH_TAGS);
      if (!reach.length || x === null) return null;
      return {
        text: `đặt ${it.actor} sát ${it.target} (move {to: ${x}}, cách ≤ ${CONTACT_MAX_GAP_PX}px), act.${it.actor}: pose ${reach.join(' | ')}, faceTo "${it.target}"${exact.length ? '' : ' — chưa có pose túm, đây là cách thay thế chấp nhận được'}`,
        allowedActions: [A('move', { [it.actor]: { to: x } }), A('act.pose', reach), A('act.faceTo', it.target)],
        allowedAssets: pose(reach),
      };
    }
    case 'release': {
      const x = awaySpot(view, it);
      const calm = posesWithTags(caps, it.actor, ['arms_crossed', 'hands_on_hips', 'stand']);
      return { text: `sau khi túm, đổi act.${it.actor}.pose sang ${calm.join(' | ') || 'tư thế không với tay'}${x !== null ? ` hoặc move {to: ${x}}` : ''}`, allowedActions: [A('act.pose', calm), ...(x !== null ? [A('move', { [it.actor]: { to: x } })] : [])], allowedAssets: pose(calm) };
    }
    case 'retreat': {
      const x = awaySpot(view, it);
      return x === null ? null : { text: `move: {${it.actor}: {to: ${x}}}`, allowedActions: [A('move', { [it.actor]: { to: x } })], allowedAssets: [] };
    }
    case 'enter':
      return { text: `${it.actor} vào từ mép khung: act.${it.actor}.motion walk-in-left|walk-in-right`, allowedActions: [A('act.motion', ['walk-in-left', 'walk-in-right'])], allowedAssets: [{ kind: 'motion', name: 'walk-in-left' }, { kind: 'motion', name: 'walk-in-right' }] };
    case 'exit':
      return { text: `exit: {${it.actor}: "left" | "right"}`, allowedActions: [A('exit', { [it.actor]: ['left', 'right'] })], allowedAssets: [] };
    case 'hold': case 'use':
      return it.objectProp && caps.props[it.objectProp] ? { text: `props: [{id: "${it.objectProp}", prop: "${it.objectProp}", attach: {who: "${it.actor}", point: "hand"}}]`, allowedActions: [A('props.attach', { who: it.actor, point: 'hand' })], allowedAssets: [{ kind: 'prop', name: it.objectProp }] } : null;
    case 'give':
      return it.objectProp && caps.props[it.objectProp] ? { text: `cut 1: ${it.objectProp} attach {who: "${it.actor}", point: "hand"}; cut 2: attach {who: "${it.target}", point: "hand"}`, allowedActions: [A('props.attach', { who: it.actor, point: 'hand' }), A('props.attach', { who: it.target, point: 'hand' })], allowedAssets: [{ kind: 'prop', name: it.objectProp }] } : null;
    case 'remove_garment':
      return it.garmentProp && caps.props[it.garmentProp] ? { text: `cut 1: ${it.garmentProp} attach {who: "${it.actor}", point: "chest"}; cut 2: cùng id, bỏ attach, đặt at cạnh ${it.actor}`, allowedActions: [A('props.attach', { who: it.actor, point: 'chest' }), A('props.at', 'cạnh nhân vật')], allowedAssets: [{ kind: 'prop', name: it.garmentProp }] } : null;
    case 'put_on':
      return it.garmentProp && caps.props[it.garmentProp] ? { text: `${it.garmentProp} attach {who: "${it.actor}", point: "chest"}`, allowedActions: [A('props.attach', { who: it.actor, point: 'chest' })], allowedAssets: [{ kind: 'prop', name: it.garmentProp }] } : null;
    default: return null;
  }
}

/** Accepted stand-in for an action the resources cannot show (BLOCKED), from real capabilities, or null. */
export function alternativeFor(it, view, caps) {
  if (['unzip', 'sit', 'stand_up', 'kneel'].includes(it.action)) {
    const poses = caps.actors[it.actor]?.poses.filter(p => p !== caps.actors[it.actor]?.poses[0]).slice(0, 3) ?? [];
    return poses.length ? { text: `cut cận (shot: close, on: "${it.actor}") và đổi pose (${poses.join(' | ')}) để lời kể dẫn hành động`, allowedActions: [{ field: 'shot', value: 'close' }, { field: 'on', value: it.actor }, { field: 'act.pose', value: poses }], allowedAssets: poses.map(name => ({ kind: 'pose', who: it.actor, name })) } : null;
  }
  if (it.action === 'give' && it.target) {
    const reach = posesWithTags(caps, it.actor, ['give', 'present', 'reach', 'open_hands']);
    const x = contactSpot(view, it);
    return reach.length && x !== null ? { text: `${it.actor} tới gần ${it.target} (move {to: ${x}}) với pose ${reach.join(' | ')} — chưa có vật để trao`, allowedActions: [{ field: 'move', value: { [it.actor]: { to: x } } }, { field: 'act.pose', value: reach }], allowedAssets: reach.map(name => ({ kind: 'pose', who: it.actor, name })) } : null;
  }
  return null;
}

/**
 * Re-check a missing intent with other people as actor/target: a hit means the direction did it with the wrong one.
 * Only an exact realization counts as evidence (a stand-in pose near someone is too weak to blame a role), and a person
 * who has their own intent of the same action in this beat is skipped (Naruto answering is not Tsunade's line).
 */
const exactly = (it, view, caps) => { const r = directionStatus(it, view, caps); return r.status === STATUS.COVERED && r.match === 'exact'; };
function wrongRole(item, view, caps, items) {
  const it = item.intent;
  const cast = view.cast;
  const ownSame = new Set(items.filter(o => o.intent.beatId === it.beatId && o.intent.action === it.action && o.intent.id !== it.id).map(o => o.intent.actor));
  // the right person doing it to the wrong one is the narrower diagnosis, so it is checked first
  if (ACTIONS[it.action]?.needsTarget && it.target) {
    for (const who of cast) {
      if (who === it.target || who === it.actor) continue;
      if (exactly({ ...it, target: who }, view, caps)) return { code: 'S03', observed: `${it.actor} làm với ${who} thay vì ${it.target}` };
    }
  }
  for (const who of cast) {
    if (who === it.actor || ownSame.has(who)) continue;
    if (it.action === 'speak' || !ACTIONS[it.action]?.needsTarget || who !== it.target) {
      const swapped = { ...it, actor: who, ...(it.target && who === it.target ? { target: it.actor } : {}) };
      if (swapped.target === swapped.actor) continue;
      if (exactly(swapped, view, caps)) return { code: 'S02', observed: `${who} làm thay ${it.actor}` };
    } else {
      const swapped = { ...it, actor: it.target, target: it.actor };
      if (exactly(swapped, view, caps)) return { code: 'S02', observed: `${it.target} làm với ${it.actor} (đảo vai)` };
    }
  }
  return null;
}

/**
 * Audit a direction against an intent document. Returns { issues, coverage } where coverage is coverIntents' result.
 * Options: { castingLock, observations } (observations already adapted to the contract, or null).
 */
export function auditDirection(intentDoc, view, { castingLock = {}, observations = null } = {}) {
  const caps = sceneCapabilities(castingLock);
  const coverage = coverIntents(intentDoc, view, { castingLock, observations, caps });
  const issues = [];
  const push = issue => issues.push({ title: ISSUE_CODES[issue.code], intentId: null, actor: null, target: null, expected: null, observed: null, evidence: [], suggestion: null, ...issue });

  for (const e of view.errors) push({ code: 'S08', beatId: (/beat (\w+)/.exec(e) ?? [])[1] ?? null, severity: 'error', owner: 'director', repairable: true, expected: 'direction đúng DSL', observed: e, evidence: [e], suggestion: { text: 'sửa theo thông báo của compiler', allowedActions: [], allowedAssets: [] } });
  for (const m of view.resourceMisuse) {
    const real = m.field === 'pose' ? caps.actors[m.who]?.poses : m.field === 'face' ? caps.actors[m.who]?.faces : m.field === 'prop' ? Object.keys(caps.props) : m.field === 'emote' ? caps.dsl.emotes : m.field === 'motion' ? caps.dsl.motions : null;
    push({ code: 'S08', beatId: m.beatId, severity: 'error', owner: 'director', repairable: true, actor: m.who, expected: `${m.field} có trong kho`, observed: `${m.label}: ${m.field} "${m.value}" không có`, evidence: [m.label], suggestion: real ? { text: `chọn ${m.field} trong: ${real.slice(0, 12).join(', ')}`, allowedActions: [{ field: m.field === 'prop' ? 'props.prop' : `act.${m.field}`, value: real }], allowedAssets: real.map(name => ({ kind: m.field, ...(['pose', 'face'].includes(m.field) ? { who: m.who } : {}), name })) } : null });
  }

  const byId = new Map(coverage.items.map(i => [i.intent.id, i]));
  for (const item of coverage.items) {
    const it = item.intent, d = item.direction, v = item.visual;
    const base = { beatId: it.beatId, intentId: it.id, actor: it.actor, target: it.target ?? null, expected: `${it.actor} ${it.action}${it.target ? ` → ${it.target}` : ''}${it.targetPart ? ` (${it.targetPart})` : ''}${it.emotion ? ` [${it.emotion}]` : ''}`, evidence: [it.evidenceQuote, ...d.evidence] };
    if (d.status === STATUS.NOT_APPLICABLE || d.status === STATUS.UNVERIFIED) continue;
    if (FIXABLE.has(d.status)) {
      const wrong = wrongRole(item, view, caps, coverage.items);
      const suggestion = suggestFor(it, view, caps);
      push({ ...base, code: wrong?.code ?? codeFor(it), severity: severityFor(it, d.status), owner: 'director', repairable: Boolean(suggestion), observed: wrong?.observed ?? d.evidence.join('; '), status: d.status, suggestion, ...(d.dependsOnContact ? { dependsOn: intentDocAfterContact(intentDoc, it) } : {}) });
      continue;
    }
    if (d.status === STATUS.BLOCKED) {
      const alt = d.alternativeUsed ? null : alternativeFor(it, view, caps);
      push({ ...base, code: 'S09', severity: it.importance === 'required' ? 'warning' : 'info', owner: d.blocked?.owner ?? 'resource', repairable: false, observed: d.blocked?.what ?? 'không có năng lực', status: d.status, alternativeUsed: Boolean(d.alternativeUsed), directorAlternative: alt, suggestion: null });
      continue;
    }
    // COVERED at the direction layer
    if (d.exactMissing) push({ ...base, code: 'S09', severity: 'info', owner: 'resource', repairable: false, observed: `đang dùng cách thay thế (${d.evidence[0] ?? ''})`, status: d.status, alternativeUsed: true, suggestion: null });
    if (v.status === STATUS.MISSING) push({ ...base, code: 'S10', severity: it.importance === 'required' ? 'error' : 'warning', owner: 'engine', repairable: false, observed: `JSON khai báo nhưng hình đo được: ${v.evidence.join('; ')}`, status: d.status, suggestion: null });
    else if (v.status === STATUS.UNVERIFIED && it.importance === 'required') push({ ...base, code: 'S10', severity: 'info', owner: 'review', repairable: false, observed: 'chưa có bằng chứng hình ảnh', status: d.status, suggestion: null });
  }
  // order: an intent with `after` shown before the intent it follows
  for (const item of coverage.items) {
    const it = item.intent, prev = it.after ? byId.get(it.after) : null;
    if (!prev || item.direction.cut === null || prev.direction.cut === null) continue;
    if ([STATUS.COVERED, STATUS.PARTIAL].includes(item.direction.status) && [STATUS.COVERED, STATUS.PARTIAL].includes(prev.direction.status) && item.direction.cut < prev.direction.cut) {
      push({ code: 'S07', beatId: it.beatId, intentId: it.id, actor: it.actor, target: it.target ?? null, severity: it.importance === 'required' ? 'error' : 'warning', owner: 'director', repairable: true, expected: `${it.after} trước ${it.id}`, observed: `${it.id} ở cut #${item.direction.cut}, ${it.after} ở cut #${prev.direction.cut}`, evidence: [...prev.direction.evidence, ...item.direction.evidence], suggestion: { text: `đưa ${it.id} ra sau ${it.after} (cut sau hoặc cùng cut)`, allowedActions: [], allowedAssets: [] } });
    }
  }
  return { issues, coverage, caps };
}
function intentDocAfterContact(doc, it) {
  const all = (doc.beats ?? []).flatMap(b => b.intents ?? []);
  return all.find(o => ACTIONS[o.action]?.contact && o.actor === it.actor && o.target === it.target)?.id ?? null;
}

/** Every allowed asset/action in issues exists (bench metric "0 suggestions of non-existent things"). */
export function checkSuggestions(issues, caps) {
  const bad = [];
  const fields = new Set([...ACT_FIELDS.map(f => `act.${f}`), ...DSL_CUT_FIELDS, 'speech', 'shot', 'props.attach', 'props.at', 'props.prop']);
  for (const issue of issues) for (const s of [issue.suggestion, issue.directorAlternative].filter(Boolean)) {
    for (const a of s.allowedAssets ?? []) {
      const ok = a.kind === 'pose' ? caps.actors[a.who]?.poses.includes(a.name)
        : a.kind === 'face' ? caps.actors[a.who]?.faces.includes(a.name)
          : a.kind === 'prop' ? Boolean(caps.props[a.name])
            : a.kind === 'emote' ? caps.dsl.emotes.includes(a.name)
              : a.kind === 'motion' ? caps.dsl.motions.includes(a.name) : false;
      if (!ok) bad.push({ issue: issue.code, intentId: issue.intentId, asset: a });
    }
    for (const a of s.allowedActions ?? []) if (!fields.has(a.field)) bad.push({ issue: issue.code, intentId: issue.intentId, field: a.field });
  }
  return bad;
}
