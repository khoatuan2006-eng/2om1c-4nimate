// Action Coverage: for each intent, is it shown — at the direction layer (what the JSON declares, read through the
// compiler) and at the visual layer (what Team Local measured on the frames)? The two are never merged: a direction
// that declares a grab is not a picture of a grab, so without observations the visual status is UNVERIFIED.
import { STATUS } from './contracts.mjs';
import { ACTIONS, flattenIntents } from './action-intent.mjs';
import { poseTags, faceFamilies, EMOTE_FAMILY, REACTION_MOTIONS, REACH_TAGS, sceneCapabilities, posesWithTags } from './capabilities.mjs';
import { gapAtEnd, gapAtStart, facing } from './direction-view.mjs';
import { PROJECTILE_BODY_HALF_RATIO } from '../pipeline/rule-guards.mjs';

/**
 * Distances on the stage line (1920-wide stage, px):
 *   contact — the engine's own strike reach (shot-recipes melee_knockback: "both silhouettes plus a fist"):
 *     half(h_actor) + half(h_target) + CONTACT_FIST_PX, half(h) = PROJECTILE_BODY_HALF_RATIO × h (rule-guards).
 *     With the locked-stage figure (h 652) that is 248px. CONTACT_MAX_GAP_PX is the fallback when a height is unknown.
 *     The guard [C11] warns below MIN_ACTOR_GAP_PX = 160 on one depth, so a contact action today has 160..248 to use.
 *   NEAR_MAX_GAP_PX — "right in front of": nearer than the 400px slot spacing of a default two-person dialogue
 *     (center ↔ right), with a 40px margin. Set to 360 after seeing that Director Bench's own DB02 gold ("runs up and
 *     stops in front of") ends 339px away; the first guess, 320, called that gold PARTIAL (see REPORT.md).
 *   MIN_MOVE_PX — a move smaller than this does not read as walking toward or away.
 */
export const CONTACT_FIST_PX = 40;
export const CONTACT_MAX_GAP_PX = 248;
export const NEAR_MAX_GAP_PX = 360;
export const MIN_MOVE_PX = 120;
const STAGE_WIDTH = 1920;
/** Arm's-reach gap between two figures in this cut, from their drawn heights. */
export function contactGap(cut, a, b) {
  const ha = cut?.actors?.[a]?.h, hb = cut?.actors?.[b]?.h;
  if (!Number.isFinite(ha) || !Number.isFinite(hb)) return CONTACT_MAX_GAP_PX;
  return Math.round(PROJECTILE_BODY_HALF_RATIO * ha) + Math.round(PROJECTILE_BODY_HALF_RATIO * hb) + CONTACT_FIST_PX;
}
/** The same thresholds in frame widths for Team Local's distance observations (camera zoom not accounted: see INTEGRATION). */
export const CONTACT_MAX_FRAME = +(CONTACT_MAX_GAP_PX / STAGE_WIDTH).toFixed(4);
export const NEAR_MAX_FRAME = +(NEAR_MAX_GAP_PX / STAGE_WIDTH).toFixed(4);
/** In body heights (layer-audit's unit): the upper ends of its default contact (0.28–0.45h) and near (0.4–1.2h) windows. */
export const CONTACT_MAX_BODY = 0.45;
export const NEAR_MAX_BODY = 1.2;

const EXACT_CONTACT_TAGS = Object.freeze({ grab: ['grab'], push: ['push'], pull: ['pull'], hit: ['punch', 'kick'] });
const STATE_TAGS = Object.freeze({ unzip: ['unzip', 'undress'], sit: ['sit'], stand_up: ['stand'], kneel: ['kneel'] });

const res = (status, extra = {}) => ({ status, match: null, cut: null, evidence: [], ...extra });
const hasTag = (pose, tags) => poseTags(pose).some(t => tags.includes(t));
const label = c => c.label;

/** The stage just before a beat: the last cut of the previous beat (positions there are the beat's starting point). */
function beforeBeat(view, beatId) {
  const first = view.beats.get(beatId)?.[0];
  return first ? view.cuts[first.global - 1] ?? null : null;
}

// ── realizers: one per action, each reads only the direction view and the capabilities ──

const realizers = {
  speak(it, cuts) {
    const c = cuts.find(c => c.speakers.includes(it.actor));
    return c ? res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: lời thoại của ${it.actor}`] }) : res(STATUS.MISSING, { evidence: ['không cut nào cho nhân vật này nói'] });
  },
  look_at(it, cuts) {
    const c = cuts.find(c => facing(c, it.actor, it.target));
    if (c) return res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: ${it.actor} quay về ${it.target}`] });
    const both = cuts.some(c => c.actors[it.actor] && c.actors[it.target]);
    return res(STATUS.MISSING, { evidence: [both ? `${it.actor} không quay về ${it.target} ở cut nào` : `${it.actor} và ${it.target} không cùng trên sân khấu`] });
  },
  expression(it, cuts, ctx) {
    const fam = it.emotion;
    for (const c of cuts) {
      const a = c.actors[it.actor];
      if (!a) continue;
      if (fam && faceFamilies(a.face).includes(fam)) return res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: mặt ${a.face} (${fam})`] });
      if (fam && a.emote && (EMOTE_FAMILY[fam] ?? []).includes(a.emote)) return res(STATUS.COVERED, { match: 'emote', cut: c.global, evidence: [`${label(c)}: emote ${a.emote}`] });
    }
    if (fam && !ctx.caps.actors[it.actor]?.families.includes(fam)) return res(STATUS.BLOCKED, { blocked: { owner: 'resource', what: `${it.actor} không có nét mặt nào thuộc nhóm ${fam}` } });
    return res(STATUS.MISSING, { evidence: [`không cut nào cho ${it.actor} nét mặt nhóm ${fam}`] });
  },
  reaction(it, cuts, ctx) {
    const fam = it.emotion;
    const prev = beforeBeat(ctx.view, it.beatId)?.actors?.[it.actor];
    let partial = null;
    for (const c of cuts) {
      const a = c.actors[it.actor];
      if (!a) continue;
      if (a.emote && (!fam || (EMOTE_FAMILY[fam] ?? []).includes(a.emote))) return res(STATUS.COVERED, { match: 'emote', cut: c.global, evidence: [`${label(c)}: emote ${a.emote}`] });
      if (a.motion && REACTION_MOTIONS.includes(a.motion)) return res(STATUS.COVERED, { match: 'motion', cut: c.global, evidence: [`${label(c)}: chuyển động ${a.motion}`] });
      if (fam && faceFamilies(a.face).includes(fam) && a.face !== prev?.face) return res(STATUS.COVERED, { match: 'face', cut: c.global, evidence: [`${label(c)}: đổi mặt sang ${a.face}`] });
      if (!fam && prev && (a.face !== prev.face || a.pose !== prev.pose)) return res(STATUS.COVERED, { match: 'change', cut: c.global, evidence: [`${label(c)}: đổi ${a.face !== prev.face ? 'mặt' : 'tư thế'}`] });
      if (prev && a.face !== prev.face && !partial) partial = c;
    }
    if (partial) return res(STATUS.PARTIAL, { cut: partial.global, evidence: [`${label(partial)}: có đổi mặt nhưng không ra cảm xúc ${fam}`] });
    return res(STATUS.MISSING, { evidence: [`${it.actor} không có phản ứng nào (mặt, emote, chuyển động) trong beat`] });
  },
  approach(it, cuts, ctx) {
    const before = beforeBeat(ctx.view, it.beatId);
    const startGap = gapAtEnd(before, it.actor, it.target) ?? gapAtStart(cuts[0], it.actor, it.target);
    let best = null;
    for (const c of cuts) {
      const a = c.actors[it.actor], t = c.actors[it.target];
      if (!a || !t) continue;
      const toward = Math.abs(a.x1 - t.x1) < Math.abs(a.x0 - t.x1) - MIN_MOVE_PX / 2;
      const gap = Math.abs(a.x1 - t.x1);
      // walking through the target and out the other side is not "stepping up to" it
      const crossed = Math.sign(a.x1 - t.x1) !== Math.sign(a.x0 - t.x1) && a.x0 !== t.x1 && a.x1 !== t.x1;
      if (toward && crossed) { if (!best) best = { c, gap, crossed }; continue; }
      if (toward && gap <= NEAR_MAX_GAP_PX) return res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: ${it.actor} đi ${Math.round(a.x0)}→${Math.round(a.x1)}, còn cách ${it.target} ${Math.round(gap)}px`] });
      if (toward && !best) best = { c, gap };
    }
    if (best) return res(STATUS.PARTIAL, { cut: best.c.global, evidence: [best.crossed ? `${label(best.c)}: ${it.actor} đi xuyên qua chỗ ${it.target} đứng, dừng ở phía bên kia` : `${label(best.c)}: có đi về phía ${it.target} nhưng còn cách ${Math.round(best.gap)}px (> ${NEAR_MAX_GAP_PX})`] });
    const endGap = gapAtEnd(cuts.at(-1), it.actor, it.target);
    if (startGap !== null && startGap <= NEAR_MAX_GAP_PX) return res(STATUS.PARTIAL, { evidence: [`đã đứng sát từ trước (${Math.round(startGap)}px) nên không thấy bước tới`] });
    return res(STATUS.MISSING, { evidence: [endGap === null ? `${it.actor} và ${it.target} không cùng trên sân khấu` : `${it.actor} không di chuyển về phía ${it.target}; khoảng cách giữ ${Math.round(endGap)}px`] });
  },
  retreat(it, cuts) {
    for (const c of cuts) {
      const a = c.actors[it.actor];
      if (!a) continue;
      if (c.exits.includes(it.actor)) return res(STATUS.COVERED, { match: 'exit', cut: c.global, evidence: [`${label(c)}: ${it.actor} rời khung`] });
      if (it.target && c.actors[it.target]) {
        const t = c.actors[it.target];
        if (Math.abs(a.x1 - t.x1) > Math.abs(a.x0 - t.x1) + MIN_MOVE_PX / 2) return res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: ${it.actor} lùi xa ${it.target} (${Math.round(Math.abs(a.x0 - t.x1))}→${Math.round(Math.abs(a.x1 - t.x1))}px)`] });
      } else if (!it.target && Math.abs(a.x1 - a.x0) >= MIN_MOVE_PX) return res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: ${it.actor} đi ${Math.round(a.x0)}→${Math.round(a.x1)}`] });
    }
    return res(STATUS.MISSING, { evidence: [`${it.actor} không rời xa${it.target ? ` ${it.target}` : ''} trong beat`] });
  },
  enter(it, cuts) {
    const c = cuts.find(c => c.actors[it.actor]?.entered);
    return c ? res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: ${it.actor} xuất hiện`] }) : res(STATUS.MISSING, { evidence: [`${it.actor} đã có mặt từ trước hoặc không xuất hiện`] });
  },
  exit(it, cuts, ctx) {
    const next = ctx.view.cuts[(cuts.at(-1)?.global ?? -2) + 1];
    const c = cuts.find(c => c.exits.includes(it.actor) || c.leave.includes(it.actor)) ?? (next?.leave.includes(it.actor) ? next : null);
    return c ? res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: ${it.actor} rời cảnh`] }) : res(STATUS.MISSING, { evidence: [`${it.actor} không rời cảnh`] });
  },
  release(it, cuts, ctx) {
    const before = beforeBeat(ctx.view, it.beatId);
    const wasHolding = c => c && gapAtEnd(c, it.actor, it.target) !== null && gapAtEnd(c, it.actor, it.target) <= contactGap(c, it.actor, it.target) && hasTag(c.actors[it.actor]?.pose, REACH_TAGS);
    let holding = wasHolding(before);
    for (const c of cuts) {
      const a = c.actors[it.actor];
      if (!a) continue;
      const gap = gapAtEnd(c, it.actor, it.target);
      if (holding && ((gap !== null && gap > contactGap(c, it.actor, it.target)) || !hasTag(a.pose, REACH_TAGS))) return res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: ${it.actor} ${gap > contactGap(c, it.actor, it.target) ? `lùi ra ${Math.round(gap)}px` : `đổi tư thế sang ${a.pose}`}`] });
      holding = holding || wasHolding(c);
    }
    return res(STATUS.MISSING, { evidence: [holding ? `${it.actor} vẫn giữ tư thế với tới ${it.target} tới hết beat` : `${it.actor} chưa từng ở thế túm ${it.target}, nên không có gì để buông`], dependsOnContact: !holding });
  },
  give(it, cuts, ctx) {
    const propId = it.objectProp;
    if (!propId || !ctx.caps.props[propId]) {
      const alt = cuts.find(c => c.actors[it.actor] && hasTag(c.actors[it.actor].pose, ['give', 'present', 'reach', 'open_hands', 'hold']) && (gapAtEnd(c, it.actor, it.target) ?? Infinity) <= NEAR_MAX_GAP_PX);
      return res(STATUS.BLOCKED, { blocked: { owner: 'resource', what: `không có tài sản đạo cụ cho "${it.object ?? propId ?? 'vật'}"` }, alternativeUsed: Boolean(alt), cut: alt?.global ?? null, evidence: alt ? [`${label(alt)}: ${it.actor} đưa tay (${alt.actors[it.actor].pose}) về phía ${it.target} — chưa có vật`] : [] });
    }
    let onActor = null;
    for (const c of cuts) {
      const p = c.props[propId];
      if (p?.attachWho === it.actor) onActor = onActor ?? c;
      if (onActor && p?.attachWho === it.target) return res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(onActor)}→${label(c)}: ${propId} chuyển từ ${it.actor} sang ${it.target}`] });
    }
    return onActor ? res(STATUS.PARTIAL, { cut: onActor.global, evidence: [`${label(onActor)}: ${it.actor} cầm ${propId} nhưng không trao`] }) : res(STATUS.MISSING, { evidence: [`${propId} không được gắn vào tay ${it.actor}`] });
  },
  hold(it, cuts, ctx) {
    const propId = it.objectProp;
    if (!propId || !ctx.caps.props[propId]) return res(STATUS.BLOCKED, { blocked: { owner: 'resource', what: `không có tài sản đạo cụ cho "${it.object ?? propId ?? 'vật'}"` } });
    const c = cuts.find(c => c.props[propId]?.attachWho === it.actor);
    return c ? res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: ${propId} gắn vào ${it.actor}`] }) : res(STATUS.MISSING, { evidence: [`${propId} không gắn vào ${it.actor}`] });
  },
  remove_garment(it, cuts, ctx) {
    const g = it.garmentProp;
    if (!g || !ctx.caps.props[g]) return res(STATUS.BLOCKED, { blocked: { owner: 'resource', what: `"${it.object ?? 'trang phục'}" không có lớp đạo cụ tách riêng để cởi ra` } });
    const before = beforeBeat(ctx.view, it.beatId);
    let worn = before?.props?.[g]?.attachWho === it.actor ? before : null;
    for (const c of cuts) {
      const p = c.props[g];
      if (p?.attachWho === it.actor) { worn = worn ?? c; continue; }
      if (worn && (!p || p.attachWho !== it.actor)) return res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(worn)}→${label(c)}: ${g} rời khỏi người ${it.actor}`] });
    }
    const shown = cuts.find(c => c.props[g] && c.props[g].attachWho !== it.actor);
    if (shown) return res(STATUS.PARTIAL, { match: 'result-state', cut: shown.global, evidence: [`${label(shown)}: ${g} đặt riêng (đã cởi) nhưng không thấy lúc cởi`] });
    return res(STATUS.MISSING, { evidence: [`${g} không xuất hiện hoặc không rời khỏi ${it.actor}`] });
  },
  put_on(it, cuts, ctx) {
    const g = it.garmentProp;
    if (!g || !ctx.caps.props[g]) return res(STATUS.BLOCKED, { blocked: { owner: 'resource', what: `"${it.object ?? 'trang phục'}" không có lớp đạo cụ để mặc vào` } });
    const c = cuts.find(c => c.props[g]?.attachWho === it.actor);
    return c ? res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: ${g} gắn lên ${it.actor}`] }) : res(STATUS.MISSING, { evidence: [`${g} không gắn lên ${it.actor}`] });
  },
  effect(it, cuts, ctx) {
    const name = it.effect;
    const known = [...ctx.caps.dsl.particles, ...ctx.caps.dsl.moods, ...ctx.caps.dsl.lighting];
    const c = cuts.find(c => [c.fx.particles, c.fx.mood, c.fx.lighting].flat().map(x => typeof x === 'string' ? x : x?.type ?? x?.preset).includes(name));
    if (c) return res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: hiệu ứng ${name}`] });
    return known.includes(name) ? res(STATUS.MISSING, { evidence: [`không cut nào dùng ${name}`] }) : res(STATUS.BLOCKED, { blocked: { owner: 'engine', what: `không có preset hiệu ứng "${name}"` } });
  },
};
realizers.use = realizers.hold;
// contact actions share one realizer
for (const action of Object.keys(EXACT_CONTACT_TAGS)) {
  realizers[action] = (it, cuts, ctx) => {
    const exactTags = EXACT_CONTACT_TAGS[action];
    const hasExact = posesWithTags(ctx.caps, it.actor, exactTags).length > 0;
    let near = null, reachFar = null;
    for (const c of cuts) {
      const a = c.actors[it.actor];
      const gap = gapAtEnd(c, it.actor, it.target);
      if (!a || gap === null) continue;
      const faces = facing(c, it.actor, it.target);
      const reach = contactGap(c, it.actor, it.target);
      if (gap <= reach && faces && hasTag(a.pose, exactTags)) return res(STATUS.COVERED, { match: 'exact', cut: c.global, evidence: [`${label(c)}: ${it.actor} ${a.pose} sát ${it.target} (${Math.round(gap)}px)`] });
      if (gap <= reach && faces && hasTag(a.pose, REACH_TAGS)) {
        if (!hasExact) return res(STATUS.COVERED, { match: 'alternative', cut: c.global, exactMissing: true, evidence: [`${label(c)}: ${it.actor} ${a.pose} sát ${it.target} (${Math.round(gap)}px) — thay thế vì không có pose ${exactTags.join('/')}`] });
        near = near ?? { c, why: `dùng ${a.pose} trong khi có pose ${posesWithTags(ctx.caps, it.actor, exactTags).join(', ')}` };
      } else if (gap <= reach) near = near ?? { c, why: `đứng sát (${Math.round(gap)}px) nhưng ${faces ? `tư thế ${a.pose} không với tới` : 'không quay về phía đối phương'}` };
      else if (hasTag(a.pose, REACH_TAGS) && faces) reachFar = reachFar ?? { c, gap, reach };
    }
    // a strike as the engine stages it without a punch pose (melee_knockback): body to body, then the target recoils
    if (action === 'hit' && near) {
      const after = cuts.filter(c => c.global >= near.c.global).find(c => REACTION_MOTIONS.includes(c.actors[it.target]?.motion));
      if (after) return res(STATUS.COVERED, { match: 'motion', cut: near.c.global, exactMissing: !hasExact, evidence: [`${label(near.c)}: ${it.actor} lao sát ${it.target}; ${label(after)}: ${it.target} ${after.actors[it.target].motion}`] });
    }
    if (near) return res(STATUS.PARTIAL, { cut: near.c.global, exactMissing: !hasExact, evidence: [`${label(near.c)}: ${near.why}`] });
    return res(STATUS.MISSING, { exactMissing: !hasExact, evidence: [reachFar ? `${label(reachFar.c)}: ${it.actor} với tay nhưng còn cách ${it.target} ${Math.round(reachFar.gap)}px (cần ≤ ${reachFar.reach})` : `${it.actor} không lúc nào ở sát ${it.target} (tầm với ≈ ${CONTACT_MAX_GAP_PX}px)`] });
  };
}
for (const [action, tags] of Object.entries(STATE_TAGS)) {
  realizers[action] = (it, cuts, ctx) => {
    const poses = posesWithTags(ctx.caps, it.actor, tags);
    const used = cuts.find(c => hasTag(c.actors[it.actor]?.pose, tags));
    if (used) return res(STATUS.COVERED, { match: 'exact', cut: used.global, evidence: [`${label(used)}: ${it.actor} ${used.actors[it.actor].pose}`] });
    if (!poses.length) {
      const prev = beforeBeat(ctx.view, it.beatId)?.actors?.[it.actor];
      const alt = cuts.find(c => c.actors[it.actor] && ((c.shot === 'close' && c.focus.includes(it.actor)) || c.actors[it.actor].moving) && c.actors[it.actor].pose !== prev?.pose);
      return res(STATUS.BLOCKED, { blocked: { owner: 'resource', what: `${it.actor} không có pose ${tags.join('/')}` }, alternativeUsed: Boolean(alt), cut: alt?.global ?? null, evidence: alt ? [`${label(alt)}: cận/di chuyển + đổi tư thế thay cho hành động chưa có pose`] : [] });
    }
    return res(STATUS.MISSING, { evidence: [`có pose ${poses.join(', ')} nhưng direction không dùng`] });
  };
}

/** Direction-layer status of one intent. */
export function directionStatus(intent, view, caps) {
  if (intent.mode && intent.mode !== 'actual') return res(STATUS.NOT_APPLICABLE, { evidence: [`truyện kể ở dạng ${intent.mode}: không cần dựng`] });
  const cuts = view.beats.get(intent.beatId) ?? [];
  if (!cuts.length) return res(STATUS.MISSING, { evidence: ['direction không có beat này'] });
  const fn = realizers[intent.action];
  if (!fn) return res(STATUS.UNVERIFIED, { evidence: [`chưa có cách đọc action ${intent.action}`] });
  return fn(intent, cuts, { view, caps });
}

// ── visual layer ──

const obsFor = (obs, beatId, kind, subjects) => obs.filter(o => o.beatId === beatId && o.kind === kind && subjects.every((s, i) => o.subjects[i] === s || (subjects.length === 2 && o.subjects.includes(s))));

/**
 * Visual-layer status: only observations count. A declared action with no observation is UNVERIFIED, never COVERED.
 * Observations in px are converted with STAGE_WIDTH; frame_width is used as is.
 */
export function visualStatus(intent, dirRes, observationDoc) {
  if (dirRes.status === STATUS.NOT_APPLICABLE) return res(STATUS.NOT_APPLICABLE);
  if (!observationDoc) return res(STATUS.UNVERIFIED, { evidence: ['chưa có dữ liệu hình ảnh từ Team Local'] });
  const obs = observationDoc.observations ?? [];
  const toFrame = o => o.unit === 'px' ? o.value / STAGE_WIDTH : o.value;
  const within = (o, frameLimit, bodyLimit) => o.unit === 'body_height' ? o.value <= bodyLimit : toFrame(o) <= frameLimit;
  const fmt = o => o.unit === 'body_height' ? `${o.value}h` : `${toFrame(o).toFixed(3)} khung`;
  const pair = [intent.actor, intent.target].filter(Boolean);
  const ev = o => `${o.source}${o.frame !== undefined ? ` frame ${o.frame}` : ''}${o.evidence ? ` (${o.evidence})` : ''}`;
  const act = intent.action;
  if (ACTIONS[act]?.contact) {
    const contact = obsFor(obs, intent.beatId, 'contact', pair);
    if (contact.length) { const hit = contact.find(o => o.value === true); return hit ? res(STATUS.COVERED, { evidence: [ev(hit)] }) : res(STATUS.MISSING, { evidence: contact.map(ev) }); }
    const dist = obsFor(obs, intent.beatId, 'distance', pair);
    if (dist.length) {
      const min = dist.reduce((m, o) => toFrame(o) < toFrame(m) ? o : m);
      return within(min, CONTACT_MAX_FRAME, CONTACT_MAX_BODY) ? res(STATUS.COVERED, { evidence: [`gần nhất ${fmt(min)} — ${ev(min)}`] }) : res(STATUS.MISSING, { evidence: [`gần nhất ${fmt(min)}, quá tầm chạm — ${ev(min)}`] });
    }
  }
  if (act === 'approach') {
    const dist = obsFor(obs, intent.beatId, 'distance', pair).sort((a, b) => (a.frame ?? 0) - (b.frame ?? 0));
    if (dist.length >= 2) {
      const first = dist[0], last = dist.at(-1);
      return last.value < first.value && within(last, NEAR_MAX_FRAME, NEAR_MAX_BODY) ? res(STATUS.COVERED, { evidence: [`${fmt(first)}→${fmt(last)}`] }) : res(STATUS.MISSING, { evidence: [`${fmt(first)}→${fmt(last)}`] });
    }
  }
  const single = { speak: ['speech', [intent.actor]], look_at: ['facing', pair], enter: ['presence', [intent.actor]], hold: ['prop_holder', [intent.objectProp, intent.actor]], give: ['prop_holder', [intent.objectProp, intent.target]] }[act];
  if (single && single[1].every(Boolean)) {
    const list = obsFor(obs, intent.beatId, single[0], single[1]);
    if (list.length) { const hit = list.find(o => o.value === true); return hit ? res(STATUS.COVERED, { evidence: [ev(hit)] }) : res(STATUS.MISSING, { evidence: list.map(ev) }); }
  }
  if ((act === 'expression' || act === 'reaction') && intent.emotion) {
    const list = obsFor(obs, intent.beatId, 'face', [intent.actor]);
    if (list.length) { const hit = list.find(o => faceFamilies(o.value).includes(intent.emotion)); return hit ? res(STATUS.COVERED, { evidence: [ev(hit)] }) : res(STATUS.MISSING, { evidence: list.map(ev) }); }
  }
  return res(STATUS.UNVERIFIED, { evidence: ['dữ liệu hình ảnh không có số đo cho hành động này'] });
}

/**
 * Coverage of a whole intent document against a direction view.
 * Returns { items: [{ intent, direction, visual }], summary } — `summary` counts only required, actual intents for the
 * headline ratio and keeps every status count.
 */
export function coverIntents(intentDoc, view, { castingLock = {}, observations = null, caps = null } = {}) {
  const capabilities = caps ?? sceneCapabilities(castingLock);
  const items = flattenIntents(intentDoc).map(intent => {
    const d = directionStatus(intent, view, capabilities);
    return { intent, direction: d, visual: visualStatus(intent, d, observations) };
  });
  const required = items.filter(i => i.intent.importance === 'required' && i.direction.status !== STATUS.NOT_APPLICABLE);
  const count = (list, layer) => Object.fromEntries(Object.values(STATUS).map(s => [s, list.filter(i => i[layer].status === s).length]));
  return {
    items,
    summary: {
      intents: items.length, requiredActual: required.length,
      direction: count(items, 'direction'), visual: count(items, 'visual'),
      requiredCovered: required.filter(i => i.direction.status === STATUS.COVERED).length,
      requiredBlocked: required.filter(i => i.direction.status === STATUS.BLOCKED).length,
      visualVerified: items.filter(i => [STATUS.COVERED, STATUS.MISSING, STATUS.PARTIAL].includes(i.visual.status)).length,
    },
  };
}
