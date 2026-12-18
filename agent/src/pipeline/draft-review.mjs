// Draft review: score the DRAFT frames of a scene before anything is applied, captured or shown to a reviewer.
// Studio compiles the plan (POST /api/scene-plans/preview, no render, no SQLite); this module reads the compiled Stage IR
// and measures what the camera shows on EVERY camera key of every cut (start, settle keys, end), not only the middle
// frame a capture would show. It can only find defects: it never approves a scene (AGENTS rule 3, scoring is not free).
// A blocking draft defect goes back to the director as a guard error, so a round that would fail anyway costs no Studio
// apply, no capture and no vision-reviewer call.
import { expandBeatCuts } from '../../../studio/src/scene-compiler/beats.mjs';
import { critiqueScene } from '../critic/index.mjs';

const W = 1920;
// a face counts as cut when at least a tenth of its width is past the frame edge: an eye or a cheek gone reads as cut
export const FACE_CUT_MIN = 0.1;
const MOVE_MOTION = /^(dash|run|slide-in|walk-in|walk-out|leap-out|step-in|step-out|drop-in|exit|enter)/;
const DEFAULT_FACE = [0, 0.12, 1, 0.78];
// critic codes that already measure a reviewer rule on the compiled draft
const CRITIC_RULE = { FACE_OCCLUDED: 'C6', ACTOR_OUT_OF_FRAME: 'C1', BUBBLE_OCCLUDES_FACE: 'C6', TEXT_OVER_FACE: 'C6', BUBBLE_OVERLAP: 'E4', TEXT_OVER_TEXT: 'E4', TEXT_OUT_OF_SAFE: 'E4' };
const CRITIC_BLOCKING = new Set(['FACE_OCCLUDED', 'BUBBLE_OCCLUDES_FACE', 'TEXT_OVER_FACE']);

const cutIdOf = c => `${c.beatId}.${c.cutIndex + 1}`;
const guardLabel = c => `beat ${c.beatId}[${c.cutIndex}]`;
const motionOf = a => typeof a?.motion === 'string' ? a.motion : Array.isArray(a?.motion) ? a.motion.map(m => m?.type).join(' ') : a?.motion?.type;
const moves = a => Boolean(a && (a.enter || a.exit || a.path || MOVE_MOTION.test(motionOf(a) ?? '')));

function planCuts(plan) {
  const map = new Map();
  for (const beat of plan?.beats ?? []) {
    for (const cut of expandBeatCuts({ ...beat, frames: Number.isFinite(beat.frames) ? beat.frames : 90 })) map.set(`${beat.id}.${cut.index + 1}`, cut);
  }
  return map;
}

/** Screen box of an actor's face under one camera key: [left, right] in px, plus its width. */
export function faceOnScreen(actor, cam) {
  const [dx, half] = actor.faceBox ?? DEFAULT_FACE;
  const x = actor.x + (actor.flipX ? -dx : dx) * actor.h;
  const sx = 960 + cam.scale * (x - 960) - cam.x, w = half * actor.h * cam.scale;
  return { left: sx - w, right: sx + w, width: 2 * w };
}

/** Share of a face's width outside the frame (0 = fully in, 1 = fully out). */
export function faceCutShare(box) {
  if (box.width <= 0) return 0;
  const visible = Math.max(0, Math.min(W, box.right) - Math.max(0, box.left));
  return 1 - visible / box.width;
}

/**
 * Draft review of one compiled scene. Returns per-cut scores and findings, the guard-style messages of the blocking
 * ones, and the cuts a reviewer should look at first. verdict is 'fix-before-capture' or 'ready-for-capture'; there is
 * no pass: frames still have to be captured and reviewed.
 */
export function draftReview({ stageIR, document = null, plan = null, source = null } = {}) {
  const pc = planCuts(plan), findings = [], speakerSeen = new Map();
  for (const cut of stageIR?.cuts ?? []) {
    const id = cutIdOf(cut), planCut = pc.get(id), label = guardLabel(cut);
    const keys = [['đầu cut', cut.camera?.a], ...(cut.camera?.midKeys ?? []).map(k => [`frame ${k.frame}`, k]), ['cuối cut', cut.camera?.b]].filter(([, k]) => k);
    const focus = planCut?.focus ? [planCut.focus].flat() : null;
    const over = cut.angle === 'reverse' || cut.angle === 'ots', close = cut.shot === 'close' || over;
    const speaker = planCut?.speaker ?? (typeof planCut?.speech === 'object' ? planCut.speech?.who : undefined);
    // a listener's reaction shot: the camera is put on someone else while the line is spoken, as a close-up (or with a
    // reaction corner). Anywhere else the person speaking must be seen, even when the focus is on someone else.
    const reaction = Boolean(speaker && focus && !focus.includes(speaker) && (close || planCut?.reactionCorner));
    // who the cut is about: its focus and its speaker; a group shot with neither is about everyone in it
    const subjects = new Set([...(focus ?? (speaker ? [] : close ? [] : (cut.actors ?? []).map(a => a.who))), ...(speaker && !reaction ? [speaker] : [])]);
    if (speaker) {
      // seen in this cut: the speaker's face is in frame at some camera key, or a reaction corner shows the speaker
      const sa = (cut.actors ?? []).find(a => a.who === speaker);
      const visible = !sa || planCut?.reactionCorner?.who === speaker || keys.some(([, cam]) => faceCutShare(faceOnScreen(sa, cam)) < 0.999);
      const seen = (speakerSeen.get(cut.beatId) ?? { speaker, cuts: [] });
      seen.cuts.push({ id, label, reaction, visible });
      speakerSeen.set(cut.beatId, seen);
    }
    for (const a of cut.actors ?? []) {
      if (moves(planCut?.actors?.find(p => p.who === a.who))) continue; // entering, leaving or travelling: edges are expected
      let worst = null;
      for (const [where, cam] of keys) {
        const share = faceCutShare(faceOnScreen(a, cam));
        if (!worst || share > worst.share) worst = { share, where, cam };
      }
      if (!worst) continue;
      const subject = subjects.has(a.who);
      if (over && !subject) continue; // the shoulder in the foreground of an over-the-shoulder shot is meant to be cut
      const pct = Math.round(worst.share * 100);
      if (worst.share >= 0.999) {
        // fully out: fine for anyone the cut is not about; the people it is about must be seen
        if (!subject) continue;
        if (a.who === speaker && !(focus ?? []).includes(a.who)) {
          findings.push({ source: 'draft', cutId: id, label, rule: 'C1', code: 'DRAFT_SPEAKER_OFF', severity: 'error', who: a.who, at: worst.where,
            message: `${label}: [C1] (khung nháp) "${a.who}" đang nói nhưng mặt ở ngoài khung lúc ${worst.where} (máy đặt vào ${(focus ?? []).join(', ') || 'người khác'})`,
            fixHint: `cho ${a.who} vào khung (focus/on cả hai người hoặc cỡ rộng hơn); nếu cố ý quay phản ứng người nghe thì dùng cỡ cận (close) vào người nghe hoặc reactionCorner` });
          continue;
        }
        findings.push({ source: 'draft', cutId: id, label, rule: 'C1', code: 'DRAFT_SUBJECT_OFF', severity: 'error', who: a.who, at: worst.where,
          message: `${label}: [C1] (khung nháp) "${a.who}" là người cut này nói tới nhưng mặt ở ngoài khung lúc ${worst.where}`,
          fixHint: `đưa ${a.who} vào khung: đứng gần nhóm hơn, đổi cỡ cảnh rộng hơn hoặc focus vào ${a.who}` });
      } else if (worst.share >= FACE_CUT_MIN) {
        findings.push({ source: 'draft', cutId: id, label, rule: 'C6', code: 'DRAFT_FACE_CUT', severity: subject ? 'error' : 'warning', who: a.who, at: worst.where,
          message: `${label}: [C6] (khung nháp) mặt "${a.who}" bị mép khung cắt ${pct}% lúc ${worst.where} (máy ×${worst.cam.scale})`,
          fixHint: subject ? `giữ mặt ${a.who} trong khung: bỏ/giảm động tác máy, lùi cỡ cảnh hoặc cho ${a.who} đứng vào trong` : `mặt người đứng cạnh phải ở hẳn trong hoặc hẳn ngoài khung: dời ${a.who} hoặc đổi khung` });
      }
    }
  }
  // a reaction shot is a choice inside a line: the speaker is seen in another cut of the same beat (shot/reverse shot) or
  // in a reaction corner. A line whose speaker is never seen in any cut of its beat is a defect, not a reaction.
  for (const [beatId, { speaker, cuts: sc }] of speakerSeen) {
    if (!sc.length || sc.some(c => c.visible) || !sc.some(c => c.reaction)) continue;
    findings.push({ source: 'draft', cutId: sc[0].id, label: sc[0].label, rule: 'C1', code: 'DRAFT_SPEAKER_UNSEEN', severity: 'error', who: speaker,
      message: `${sc[0].label}: [C1] (khung nháp) "${speaker}" nói ở beat ${beatId} nhưng không cut nào thấy mặt ${speaker} (chỉ có cận người nghe)`,
      fixHint: `quay phản ứng người nghe thì giữ một cut thấy ${speaker} trong cùng beat (chia beat thành cuts), hoặc thêm reactionCorner {"who":"${speaker}"}` });
  }
  // what the critic already measures on the compiled draft (face covered, bubble on a face, out of frame)
  const critic = critiqueScene({ stageIR, document, ...(source ? { source } : {}) }, { plan, skipCameraJump: true });
  for (const issue of critic.issues) {
    const c = (stageIR?.cuts ?? []).find(x => cutIdOf(x) === issue.cut), rule = CRITIC_RULE[issue.code];
    if (!c || !rule) continue;
    const label = guardLabel(c);
    if (issue.code === 'ACTOR_OUT_OF_FRAME' && findings.some(f => f.cutId === issue.cut && f.code === 'DRAFT_SUBJECT_OFF')) continue;
    findings.push({ source: 'critic', cutId: issue.cut, label, rule, code: issue.code, severity: CRITIC_BLOCKING.has(issue.code) ? 'error' : 'warning',
      message: `${label}: [${rule}] (khung nháp) ${issue.message.replace(/^[^:]*:\s*/, '')}`, fixHint: '' });
  }
  const cuts = (stageIR?.cuts ?? []).map(c => {
    const id = cutIdOf(c), own = findings.filter(f => f.cutId === id);
    const errors = own.filter(f => f.severity === 'error').length, warnings = own.length - errors;
    return { cutId: id, shot: c.shot, keys: 2 + (c.camera?.midKeys?.length ?? 0), score: Math.max(0, 100 - 35 * errors - 10 * warnings), errors, warnings };
  });
  const blocking = findings.filter(f => f.severity === 'error');
  return {
    verdict: blocking.length ? 'fix-before-capture' : 'ready-for-capture', approves: false,
    score: cuts.length ? Math.round(cuts.reduce((s, c) => s + c.score, 0) / cuts.length) : null,
    cuts, findings,
    errors: blocking.map(f => f.message),
    warnings: findings.filter(f => f.severity !== 'error').map(f => f.message),
    // the reviewer still looks at every cut; these first, with what the draft already saw
    reviewFirst: cuts.filter(c => c.warnings).map(c => c.cutId),
  };
}
