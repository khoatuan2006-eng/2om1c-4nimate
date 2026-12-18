import { expandBeatCuts } from '../../../studio/src/scene-compiler/beats.mjs';
import { DEFAULT_STAGE } from '../../../studio/src/scene-compiler/constants.mjs';
import { beatSpeech, cutSpeech } from '../../../studio/src/scene-compiler/dialogue.mjs';

const shotRanks = new Map(Object.entries(DEFAULT_STAGE.shots)
  .sort(([, a], [, b]) => a - b)
  .map(([shot], rank) => [shot, rank]));
const reverseAngles = new Set(['reverse', 'ots']);
const reasonLine = /^\s*(?:lý do cỡ cảnh|shot reason)(?:\s*\[(\d+)\])?\s*[:：]\s*[\p{L}\p{N}]/iu;

function flatCuts(plan) {
  return (plan.beats ?? []).flatMap(beat => expandBeatCuts(beat).map(cut => ({
    beat, cut, label: `beat ${beat.id}${beat.cuts?.length ? `[${cut.index}]` : ''}`,
  })));
}

function locationKey(plan, { beat, cut }) {
  const location = cut.location ?? beat.location ?? plan.location;
  const asset = typeof location === 'string' ? location : location?.asset;
  if (typeof asset !== 'string' || !asset.trim()) return null;
  return JSON.stringify([asset.trim().normalize('NFC').toLowerCase(), location?.item ?? null]);
}

function hasShotReason(note, index, unnumbered) {
  return typeof note === 'string' && note.split(/\r?\n/).some(line => {
    const match = reasonLine.exec(line);
    return match && (match[1] === undefined ? unnumbered : Number(match[1]) === index + 1);
  });
}

function motivatedShot({ beat, cut }) {
  const index = cut.index ?? 0;
  const rawCut = beat.cuts?.[index] ?? beat;
  return Boolean(cut.cutTransition ?? (index === 0 ? beat.cutTransition : undefined))
    || hasShotReason(cut._intent ?? rawCut._intent, index, true)
    || hasShotReason(beat.action, index, index === 0);
}

function subjectOf({ beat, cut }) {
  if (cut.focusProp) return null;
  const actors = cut.actors ?? [];
  const { speechWho, effectiveSpeech } = cutSpeech(cut, beatSpeech(beat));
  if (effectiveSpeech?.prop) return null;
  const focus = Array.isArray(cut.focus) ? (cut.focus.length === 1 ? cut.focus[0] : null) : cut.focus;
  const who = speechWho ?? focus ?? actors[0]?.who;
  const actor = actors.find(actor => actor.who === who);
  return actor ? { actor, speaks: who === speechWho && Boolean(effectiveSpeech || cut.speaker) } : null;
}

const positionOf = actor => typeof actor?.at === 'number' ? actor.at : DEFAULT_STAGE.slots[actor?.at];
const sideOf = (x, target) => Number.isFinite(x) && Number.isFinite(target) && x !== target
  ? (target < x ? 'left' : 'right')
  : null;

function dialogueLook(actor, partner, cut) {
  const { who, look, faceTo, flip } = actor;
  if (typeof flip === 'boolean' || (faceTo && faceTo !== partner.who) || (look !== 'left' && look !== 'right')) return null;
  const actors = cut.actors ?? [];
  const x = positionOf(actor);
  const expected = sideOf(x, positionOf(actors.find(a => a.who === partner.who) ?? partner));
  if (!expected) return null;
  // A left/right look alone cannot disambiguate the partner from a third actor on that side.
  if (!faceTo && actors.some(a => a.who !== who && a.who !== partner.who && sideOf(x, positionOf(a)) === look)) return null;
  return { who, look, expected };
}

const vnDirection = { left: 'trái', right: 'phải' };

function reverseDialogueWarning(previous, current) {
  if (!reverseAngles.has(previous.angle) && !reverseAngles.has(current.angle)) return null;
  const a = subjectOf(previous.entry), b = subjectOf(current.entry);
  if (!a || !b || a.actor.who === b.actor.who) return null;
  const mutual = a.actor.faceTo === b.actor.who && b.actor.faceTo === a.actor.who;
  if (!(a.speaks && b.speaks) && !mutual) return null;

  const before = dialogueLook(a.actor, b.actor, previous.entry.cut);
  const after = dialogueLook(b.actor, a.actor, current.entry.cut);
  if (!before || !after) return null;
  const mistakes = [before, after].filter(({ look, expected }) => look !== expected);
  if (!mistakes.length) return null;
  const detail = mistakes.map(({ who, look, expected }) => `${who} nhìn ${vnDirection[look]} (cần nhìn ${vnDirection[expected]})`).join(', ');
  return `${current.entry.label}: [C12] cặp reverse/OTS từ ${previous.entry.label} lệch hướng nhìn trong đối thoại ${before.who} ↔ ${after.who} — ${detail}`;
}

function shotOscillation(first, middle, last) {
  if (!first || first.location !== last.location || first.shot !== last.shot) return null;
  const steps = Math.abs(shotRanks.get(first.shot) - shotRanks.get(middle.shot));
  if (steps !== 2 || motivatedShot(middle.entry) || motivatedShot(last.entry)) return null;
  if ([first, middle, last].some(({ shot, entry }) => shot === 'close' && entry.cut.focusProp)) return null;
  return `${last.entry.label}: [C2] cắt qua lại ${first.shot} → ${middle.shot} → ${last.shot} cùng bối cảnh (từ ${first.entry.label}, qua ${middle.entry.label}) — cân nhắc giữ một cỡ hoặc ghi rõ lý do cỡ cảnh`;
}

/** Plan-only warnings for adjacent cuts of the same set. All inputs are read-only. */
export function cameraGrammarChecks(plan, flat = flatCuts(plan)) {
  const warnings = [];
  let first = null, previous = null;
  for (const entry of flat) {
    const { beat, cut } = entry;
    const location = locationKey(plan, entry);
    const current = { entry, location, shot: cut.shot ?? beat.shot ?? 'medium', angle: cut.angle ?? beat.angle };
    if (previous && location !== null && previous.location === location) {
      const c2 = shotOscillation(first, previous, current);
      const c12 = reverseDialogueWarning(previous, current);
      if (c2) warnings.push(c2);
      if (c12) warnings.push(c12);
    }
    first = previous;
    previous = current;
  }
  return warnings;
}
