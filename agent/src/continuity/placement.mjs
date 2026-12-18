import { valueAt } from '../../../studio/src/model.mjs';
import { parallaxMatrix } from '../../../studio/src/composition/parallax.mjs';
import { multiply, worldMatrix } from '../../../studio/src/composition/scene-graph.mjs';
import { boxArea, intersectionArea, stageBox } from '../../../studio/src/scene-compiler/boxes.mjs';
import { blockingCollisions, resolveBlocking, walkableRanges } from '../../../studio/src/scene-compiler/placement.mjs';
import { propId, stageX } from './world.mjs';

const STAGING_GAP = 160;
const FRAME = { x0: 0, y0: 0, x1: 1920, y1: 1080 };
const FACE_COVER = 0.15;
const LAYOUT_FIELDS = ['x', 'y', 'z', 'depth', 'h'];

/** Solve the inherited seeds while leaving the other marks fixed, including locked legacy sets. */
export function solveOpeningMarks(actors, inherited, reading) {
  if (actors.length < 2 || !inherited.size || !reading.ir) return actors;
  const authored = new Map(actors.map(actor => [actor.who, actor]));
  const entries = reading.ir.actors.map(mark => {
    const actor = authored.get(mark.who);
    const movable = inherited.has(mark.who) && Number.isFinite(actor?.at);
    return { who: mark.who, x: movable ? stageX(actor.at, reading.stage) : mark.x, pinned: !movable };
  });
  const solved = resolveBlocking(entries, walkableRanges(reading.stage));
  if (!solved) return actors; // The full scene solver and the validation below still evaluate the seeds.
  return actors.map(actor => inherited.has(actor.who) && Number.isFinite(actor.at) && solved.has(actor.who) && solved.get(actor.who) !== actor.at
    ? { ...actor, at: solved.get(actor.who) } : actor);
}

function project(matrix, left, top, width, height) {
  const [a, b, c, d, x, y] = matrix;
  const corners = [[left, top], [left + width, top], [left, top + height], [left + width, top + height]];
  const xs = corners.map(([px, py]) => a * px + c * py + x);
  const ys = corners.map(([px, py]) => b * px + d * py + y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

function faceBox(box) {
  const w = box.x1 - box.x0, h = box.y1 - box.y0;
  return { x0: box.x0 + 0.25 * w, x1: box.x1 - 0.25 * w, y0: box.y0, y1: box.y0 + h / 3 };
}

function actorAt(layers, actor, frame) {
  const piece = actor.pieces.find(p => p.from <= frame && frame < p.to);
  const asset = piece && layers[piece.layerId]?.asset;
  if (!asset) return null;
  const matrix = multiply(parallaxMatrix(layers, piece.layerId, frame), worldMatrix(layers, piece.layerId, frame));
  const box = project(matrix, 0, 0, asset.width, asset.height);
  const face = asset.parts?.[1];
  return { id: actor.who, box, face: face ? project(matrix, face.left, face.top, face.width, face.height) : faceBox(box),
    z: valueAt(layers[piece.layerId], frame).z, from: frame, to: frame + 1 };
}

function propAt(layers, cut, prop, frame) {
  const matrix = parallaxMatrix(layers, cut.backgroundLayerId, frame);
  const box = project(matrix, prop.x - prop.w / 2, prop.y - prop.h, prop.w, prop.h);
  // Tall upright sprites include extras drawn as props, e.g. disabled combatants in EP04.
  return { id: prop.id, z: prop.z, box, held: false, face: prop.h >= 240 && prop.w <= 0.8 * prop.h ? faceBox(box) : null };
}

const coverage = (front, back) => intersectionArea(front, back) / boxArea(back);

function compositionIssues(cut, layers, frames) {
  const issues = new Map();
  function note(code, people, score, detail) {
    const key = JSON.stringify([code, detail, ...people]);
    if ((issues.get(key)?.score ?? 0) < score) issues.set(key, { code, people, score, detail });
  }
  for (const [i, actor] of cut.actors.entries()) for (const other of cut.actors.slice(i + 1)) {
    const gap = Math.abs(actor.x - other.x);
    if (actor.depth === other.depth && gap < STAGING_GAP) {
      note('gap', [actor.who, other.who].sort(), STAGING_GAP - gap, `hai người cách nhau dưới ${STAGING_GAP} px`);
    }
  }
  for (const frame of frames) {
    const actors = cut.actors.flatMap(actor => actorAt(layers, actor, frame) ?? []);
    const props = cut.props.filter(p => !p.held && p.w > 0).map(p => propAt(layers, cut, p, frame));
    for (const issue of blockingCollisions(actors, props)) {
      const people = (issue.kind === 'actor' ? [issue.front, issue.back] : [issue.back]).sort();
      note('body', people, issue.cover, `${issue.front} chồng lên ${issue.back}`);
    }
    for (const [i, actor] of actors.entries()) {
      const crop = 1 - coverage(FRAME, actor.face);
      if (crop > FACE_COVER) note('crop', [actor.id], crop, `${actor.id} bị cắt mặt khỏi khung`);
      for (const peer of [...actors.slice(i + 1), ...props]) {
        const [front, back] = actor.z > peer.z ? [actor, peer] : [peer, actor];
        if (!back.face) continue;
        const cover = coverage(front.box, back.face);
        if (cover >= FACE_COVER) note('face', actors.includes(peer) ? [actor.id, peer.id].sort() : [actor.id],
          cover, `${front.id} che mặt ${back.id}`);
      }
    }
  }
  return issues;
}

function furnitureRelation(actor, prop, behind) {
  if (behind === prop.id) return 'sau';
  if (Math.abs(actor.x - prop.x) >= prop.w / 2) return 'bên cạnh';
  return actor.z > prop.z ? 'trước' : 'sau';
}

function furnitureConflict(who, actor, baseline, beforeCut, afterCut, reading, source, sameProp) {
  const authored = reading.cut.actors.find(a => a.who === who);
  const behind = authored?.behindProp?.prop ?? authored?.behindProp;
  const sourceActor = source.actorMarks.get(who);
  const sourceSpec = source.actors.get(who);
  for (const prop of afterCut.props) {
    if (prop.held || prop.w < 280 || prop.h < 140 || prop.w < prop.h) continue;
    const old = beforeCut.props.find(p => p.id === prop.id);
    const currentSpec = reading.cut.props.find(p => propId(p) === prop.id);
    const oldSourceProp = [...source.props].find(([id, p]) => id === prop.id || (currentSpec && sameProp(p, currentSpec)));
    const oldSource = oldSourceProp && source.propMarks.get(oldSourceProp[0]);
    const placed = furnitureRelation(actor, prop, behind);
    const authoredSide = baseline && old && furnitureRelation(baseline, old, behind);
    const sourceSide = sourceActor && oldSource && furnitureRelation(sourceActor, oldSource, sourceSpec?.behindProp?.prop ?? sourceSpec?.behindProp);
    // Explicit target staging can conflict with a previous pose (e.g. standing in front vs seated behind the desk).
    if ((authoredSide && authoredSide !== 'bên cạnh' && placed !== authoredSide) || (sourceSide && placed !== sourceSide)) {
      return `${who} đổi quan hệ trước/sau với đạo cụ lớn ${prop.id} (${authoredSide || sourceSide} → ${placed})`;
    }
  }
}

/** Validate the actual solved layout, including emitted layers and camera, against the original scene. */
export function placementFallbacks(plan, readings, original, proposal, inheritedByCut, source, sameProp) {
  const rejected = new Map();
  const changed = new Set([...inheritedByCut.values()].flatMap(set => [...set]));
  for (const [i, after] of proposal.stageIR.cuts.entries()) {
    const reading = readings[i], before = original.stageIR.cuts[i];
    const inherited = inheritedByCut.get(reading.source) ?? new Set();
    const moved = new Map(after.actors.flatMap(actor => {
      const old = before.actors.find(a => a.who === actor.who);
      return old && LAYOUT_FIELDS.some(key => actor[key] !== old[key]) ? [[actor.who, { actor, old }]] : [];
    }));
    const cameraChanged = JSON.stringify(before.camera) !== JSON.stringify(after.camera);
    if (!moved.size && !cameraChanged) continue;
    const possible = new Set([...inherited, ...[...moved.keys()].filter(who => changed.has(who))]);
    if (!possible.size) continue;
    function reject(people, reason) {
      const responsible = people.filter(who => possible.has(who));
      for (const who of responsible.length ? responsible : possible) if (!rejected.has(who)) rejected.set(who, { who, cut: reading.label, reason });
    }
    for (const [who, { actor, old }] of moved) if (possible.has(who)) {
      const reason = furnitureConflict(who, actor, old, before, after, reading, source, sameProp);
      if (reason) reject([who], reason);
    }
    const frames = new Set([after.from, Math.floor((after.from + after.to - 1) / 2), after.to - 1]);
    for (const cut of [before, after]) for (const actor of cut.actors) for (const piece of actor.pieces) frames.add(piece.from);
    const baseline = compositionIssues(before, original.document.layers, frames);
    for (const [key, issue] of compositionIssues(after, proposal.document.layers, frames)) {
      const earlier = baseline.get(key)?.score ?? 0;
      if (issue.score > earlier + (issue.code === 'gap' ? 0 : 0.02)) reject(issue.people, issue.detail);
    }
  }
  return [...rejected.values()].map(row => ({ ...row, scene: plan.id }));
}
