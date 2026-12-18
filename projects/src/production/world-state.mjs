import { z } from 'zod';
import { expandBeatCuts } from '../../../studio/src/scene-compiler/beats.mjs';
import { DEFAULT_STAGE } from '../../../studio/src/scene-compiler/constants.mjs';
import { leavesStage, motionEndX } from '../../../studio/src/scene-compiler/motions.mjs';

export const WORLD_STATE_VERSION = 1;

const text = z.string();
const position = z.number().nullable();
const attachment = z.strictObject({ id: text, prop: text, point: text });
const actorState = z.strictObject({
  who: text,
  identity: text,
  asset: text.nullable(),
  present: z.boolean(),
  x: position,
  depth: z.enum(['near', 'mid', 'far']),
  facing: z.enum(['left', 'right']).nullable(),
  yOffset: z.number(),
  behindProp: text.nullable(),
  attachedProps: z.array(attachment),
  lastPose: text.nullable(),
  lastFace: text.nullable(),
});
const propState = z.strictObject({
  id: text,
  prop: text,
  present: z.boolean(),
  x: position,
  y: position,
  z: position,
  holder: text.nullable(),
  attachPoint: text.nullable(),
});

export const WorldStateSchema = z.strictObject({
  version: z.literal(WORLD_STATE_VERSION),
  series: text.optional(),
  episode: text.optional(),
  sceneId: text.nullable(),
  location: text.nullable(),
  actors: z.record(text, actorState),
  props: z.record(text, propState),
  history: z.array(z.strictObject({
    fromScene: text.nullable(),
    toScene: text.nullable(),
    locationChanged: z.boolean(),
    changes: z.array(text),
  })),
});

export function createEmptyWorldState({ series, episode } = {}) {
  return WorldStateSchema.parse({
    version: WORLD_STATE_VERSION,
    ...(series !== undefined && { series }),
    ...(episode !== undefined && { episode }),
    sceneId: null,
    location: null,
    actors: {},
    props: {},
    history: [],
  });
}

export function validateWorldState(state) {
  const result = WorldStateSchema.safeParse(state);
  if (result.success) return { ok: true, state: result.data, errors: [] };
  const errors = result.error.issues.map(issue => `${issue.path.join('.') || 'WorldState'}: ${issue.message}`);
  return { ok: false, errors };
}

const sceneIdOf = (direction, storyScene) => direction.scene ?? direction.sceneId ?? direction.id ?? direction.planId ?? storyScene?.id ?? null;
const locationKey = location => typeof location === 'string' ? location : location?.asset;
const isFlashback = mood => mood === 'flashback' || mood === 'flashback-cold';
const leaves = cut => Array.isArray(cut.leave) ? cut.leave : cut.leave ? [cut.leave] : [];
const motionType = motion => typeof motion === 'string' ? motion : motion?.type;
const isEntrance = actor => Boolean(actor.enter) || /^(?:walk-in|slide-in)-(?:left|right)$|^drop-in$/.test(motionType(actor.motion));
const changesAxis = cut => cut.angle === 'reverse' || cut.angle === 'ots';
const propId = p => p.id ?? `${p.prop}:${p.item ?? 0}`;
const identityKey = identity => identity.toLowerCase();
const stageX = at => typeof at === 'number' ? at : Object.hasOwn(DEFAULT_STAGE.slots, at) ? DEFAULT_STAGE.slots[at] : DEFAULT_STAGE.slots.center;
const refText = ref => ref == null ? null : String(ref);
const departureNote = who => `Nhân vật ${who} rời bối cảnh.`;
/** Frame width of the 1920×1080 stage; an exit motion (leap-out/run-off) can end beyond it. */
export const STAGE_WIDTH = 1920;
export const isOffFrame = x => x !== null && (x < 0 || x > STAGE_WIDTH);

function castDetails(who, direction, castingLock, previous) {
  const entry = castingLock.cast?.[who] ?? direction.cast?.[who];
  // names[0] is the shared story name in the lock; name can include a variant label.
  const identity = (entry?.names?.[0] ?? entry?.name ?? previous?.identity ?? who).trim().normalize('NFC').replace(/\s+/g, ' ');
  return { who, identity, asset: entry?.asset ?? entry?.assetName ?? previous?.asset ?? null };
}

function emptyActor(cast) {
  return {
    ...cast, present: false, x: null, depth: 'near', facing: null, yOffset: 0,
    behindProp: null, attachedProps: [], lastPose: null, lastFace: null,
  };
}

function sceneCuts(direction, previousLocation) {
  const rootLocation = locationKey(direction.location);
  const cuts = [];
  let location = previousLocation;
  let flashbacks = 0;
  for (const beat of direction.beats ?? []) {
    // Raw direction beats rely on the timing lock for frames. Expansion only needs their cut order here.
    for (const cut of expandBeatCuts({ ...beat, frames: beat.frames ?? 6 * (beat.cuts?.length || 1) })) {
      if (isFlashback(cut.mood ?? direction.mood)) {
        flashbacks++;
        continue;
      }
      location = locationKey(cut.location) ?? rootLocation ?? location;
      cuts.push({ ...cut, location });
    }
  }
  return { cuts, flashbacks, rootLocation };
}

function narrationOf(storyScene) {
  return ` ${(storyScene?.beats ?? []).map(beat => beat.quote ?? '').join(' ')
    .normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
}

function departuresInLocation(state) {
  const lastMove = state.history.findLastIndex(entry => entry.locationChanged);
  const changes = new Set(state.history.slice(Math.max(0, lastMove)).flatMap(entry => entry.changes));
  return Object.values(state.actors).filter(actor => !actor.present && (
    actor.x !== null || changes.has(departureNote(actor.who)) || state.history.length === 0
  ));
}

function checkOpeningPosition(previous, cut, actor, startX, warnings) {
  // a character whose last motion carried them out of frame re-enters anywhere: not an axis jump
  if (!previous?.present || previous.x === null || isOffFrame(previous.x) || changesAxis(cut)) return;
  const distance = Math.abs(startX - previous.x);
  const repositioned = isEntrance(actor) || /^(?:dash|run)(?:-|$)/.test(motionType(actor.motion));
  if (distance >= 300 && !repositioned) {
    warnings.push(`[W3] ${actor.who} nhảy trục ${distance}px (x=${previous.x} → ${startX}) trên cùng bối cảnh.`);
  }
}

function firstCutChecks(previous, departed, cut, actor, current, startX, props, narration, report) {
  if (!previous) return;
  const { who } = current;
  if (departed.has(previous.who) && !isEntrance(actor)) {
    report.errors.push(`[W5] ${who} đã rời bối cảnh nhưng xuất hiện sẵn ở cut đầu.`);
  }
  if (!previous.present) return;

  const table = previous.behindProp;
  if (!table || current.behindProp || changesAxis(cut) || isEntrance(actor) || / (?:đứng dậy|rời bàn|bước ra) /.test(narration)) return;
  const authoredProp = cut.props.find(p => propId(p) === table);
  const storedProp = props.get(table);
  const tableX = authoredProp ? stageX(authoredProp.at) : storedProp?.x ?? previous.x;
  const tableRadius = authoredProp?.height ? authoredProp.height * 0.6 : 210;
  if ((!storedProp || storedProp.present) && !cut.leaveProps?.includes(table) && tableX !== null && Math.abs(startX - tableX) <= tableRadius) {
    report.warnings.push(`[W4] ${who} vẫn ở vùng ${table} nhưng mất behindProp ở cut đầu.`);
  }
}

function recordChanges(before, after, changes, label, describe) {
  for (const [id, current] of after) {
    const previous = Object.hasOwn(before, id) ? before[id] : undefined;
    if (current.present && !previous?.present) changes.push(`${label} ${id} có mặt.`);
    if (!current.present && previous?.present && label === 'Đạo cụ') changes.push(`${label} ${id} rời bối cảnh.`);
    if (current.present && previous?.present) describe(previous, current, changes);
  }
}

function evaluateScene(prevState, direction, { castingLock = {}, storyScene = null } = {}) {
  const previous = WorldStateSchema.parse(prevState);
  const sceneId = sceneIdOf(direction, storyScene);
  const { cuts, flashbacks, rootLocation } = sceneCuts(direction, previous.location);
  const actors = new Map(Object.entries(previous.actors));
  const props = new Map(Object.entries(previous.props));
  const previousByIdentity = new Map([...actors.values()].map(actor => [identityKey(actor.identity), actor]));
  const incomingProps = new Map([...actors.values()].filter(actor => actor.present).flatMap(actor => (
    actor.attachedProps.map(prop => [prop.id, { ...prop, holder: actor.who, identity: identityKey(actor.identity) }])
  )));
  if (previous.location === null) incomingProps.clear();
  // A later prop cue within the opening location can establish continuity after an insert or close-up.
  for (const cut of cuts) {
    if (cut.location !== previous.location) break;
    for (const id of cut.leaveProps ?? []) incomingProps.delete(id);
    for (const prop of cut.props) incomingProps.delete(propId(prop));
  }
  const previousDepartures = new Set(departuresInLocation(previous).map(actor => actor.who));
  const departures = new Set();
  const observedIdentities = new Set();
  const observedAliases = new Set();
  const authoredAliases = new Set(cuts.flatMap(cut => cut.actors.map(actor => actor.who)));
  const narration = narrationOf(storyScene);
  const outfitCue = / (?:cởi áo|mặc áo|thay đồ|đổi trang phục|áo khoác|áo tơi|hồi ức|năm xưa) /.test(narration);
  const propCue = / (?:cất|tháo|đặt|trao) /.test(narration);
  const report = { ok: true, errors: [], warnings: [], changes: [] };
  let location = previous.location;
  let locationChanged = false;

  const moveTo = nextLocation => {
    if (nextLocation === location) return;
    locationChanged ||= location !== null;
    report.changes.push(`Bối cảnh ${location ? `${location} → ` : ''}${nextLocation}.`);
    location = nextLocation;
    incomingProps.clear();
    departures.clear();
    for (const [who, actor] of actors) actors.set(who, { ...actor, present: false, x: null, behindProp: null, attachedProps: [] });
    for (const [id, prop] of props) props.set(id, { ...prop, present: false, holder: null, attachPoint: null });
  };
  const removeProp = id => {
    const prop = props.get(id);
    if (prop) props.set(id, { ...prop, present: false, holder: null, attachPoint: null });
    incomingProps.delete(id);
    for (const actor of actors.values()) if (actor.behindProp === id) actor.behindProp = null;
  };

  if (!cuts.length && !flashbacks && rootLocation !== undefined) moveTo(rootLocation);
  for (const [index, cut] of cuts.entries()) {
    moveTo(cut.location);
    const sameOpeningLocation = !locationChanged && location !== null && location === previous.location;
    for (const id of cut.leaveProps ?? []) removeProp(id);
    for (const who of leaves(cut)) {
      const actor = actors.get(who) ?? emptyActor(castDetails(who, direction, castingLock));
      actors.set(who, { ...actor, present: false, behindProp: null, attachedProps: [] });
      departures.add(who);
      for (const [id, prop] of incomingProps) if (prop.holder === who) incomingProps.delete(id);
      for (const prop of props.values()) if (prop.holder === who) removeProp(prop.id);
    }

    const placed = new Map(cut.actors.map(actor => {
      const saved = actors.get(actor.who);
      const at = actor.at === 'keep' || actor.at === undefined ? saved?.x ?? 'center' : actor.at;
      const x = Math.round(stageX(at));
      return [actor.who, { actor, saved, x: direction._staging ? x : Math.max(120, Math.min(1800, x)) }];
    }));
    for (const [who, { actor, saved, x }] of placed) {
      departures.delete(who);
      const cast = castDetails(who, direction, castingLock, saved);
      const key = identityKey(cast.identity);
      const previousAlias = Object.hasOwn(previous.actors, who) ? previous.actors[who] : undefined;
      const previousVariant = previousByIdentity.get(key);
      const prior = previousAlias?.present && authoredAliases.has(previousVariant?.who) ? previousAlias : previousVariant;
      if (!observedIdentities.has(key)) {
        if (prior && !outfitCue && (prior.who !== who || (prior.asset && cast.asset && prior.asset !== cast.asset))) {
          report.errors.push(`[W1] ${cast.identity} đổi biến thể ${prior.who} (${prior.asset ?? '?'}) → ${who} (${cast.asset ?? '?'}).`);
        }
        if (prior && prior.who !== who && !authoredAliases.has(prior.who)) {
          const oldAlias = actors.get(prior.who);
          actors.set(prior.who, { ...oldAlias, present: false, x: null, behindProp: null, attachedProps: [] });
        }
        observedIdentities.add(key);
      }

      const peerX = placed.get(actor.faceTo)?.x ?? actors.get(actor.faceTo)?.x;
      const facing = actor.look ?? (peerX != null && peerX !== x ? (peerX < x ? 'left' : 'right') : saved?.facing ?? null);
      const lastStep = actor.faceSteps?.at(-1);
      const current = {
        ...cast, present: true,
        x: motionEndX(x, actor.motion, typeof actor.flip === 'boolean' ? actor.flip : facing === 'left'),
        depth: actor.depth ?? 'near', facing, yOffset: (actor.yOffset ?? 0) - (actor.motion?.fromYOffset ?? 0),
        behindProp: typeof actor.behindProp === 'string' ? actor.behindProp : actor.behindProp?.prop ?? null,
        attachedProps: [], lastPose: refText(lastStep?.pose ?? actor.pose ?? saved?.lastPose),
        lastFace: refText(lastStep?.face ?? actor.face),
      };
      if (sameOpeningLocation && !observedAliases.has(who)) {
        checkOpeningPosition(previousAlias ?? prior, cut, actor, x, report.warnings);
        if (index === 0) firstCutChecks(previousAlias ?? prior, previousDepartures, cut, actor, current, x, props, narration, report);
      }
      observedAliases.add(who);
      // Refresh insertion order so the latest observed variant survives a later location change.
      actors.delete(who);
      actors.set(who, current);
    }

    for (const p of cut.props) {
      const id = propId(p);
      const holder = p.attach?.who ?? null;
      if (holder && !actors.get(holder)?.present) {
        removeProp(id);
        continue;
      }
      props.set(id, {
        id, prop: p.prop, present: true,
        x: holder ? null : stageX(p.at), y: holder ? null : p.y ?? DEFAULT_STAGE.groundY,
        z: p.z ?? null, holder, attachPoint: p.attach?.point ?? null,
      });
      incomingProps.delete(id);
    }
    for (const [id, prop] of incomingProps) {
      if (!placed.has(prop.holder) && !observedIdentities.has(prop.identity)) continue;
      if (!propCue) report.errors.push(`[W2] ${prop.holder} mất đạo cụ gắn ${id} (${prop.prop}) trên cùng bối cảnh mà thiếu leaveProps.`);
      removeProp(id);
    }
    for (const [who, { actor }] of placed) {
      if (!leavesStage(actor.motion)) continue;
      Object.assign(actors.get(who), { present: false, behindProp: null, attachedProps: [] });
      departures.add(who);
      for (const prop of props.values()) if (prop.holder === who) removeProp(prop.id);
    }
  }

  if (cuts.length) {
    for (const actor of actors.values()) actor.attachedProps = [];
    for (const prop of props.values()) {
      if (!prop.present || !prop.holder) continue;
      const holder = actors.get(prop.holder);
      if (holder?.present) holder.attachedProps.push({ id: prop.id, prop: prop.prop, point: prop.attachPoint });
      else removeProp(prop.id);
    }
  }
  for (const who of departures) report.changes.push(departureNote(who));
  if (flashbacks) report.changes.push(`Bỏ qua ${flashbacks} cut hồi ức.`);
  recordChanges(previous.actors, actors, report.changes, 'Nhân vật', (before, after, changes) => {
    if (before.asset !== after.asset) changes.push(`${after.who} đổi asset sang ${after.asset ?? '?'}.`);
    if (before.x !== after.x) changes.push(`${after.who} đổi vị trí x=${before.x} → ${after.x}.`);
    if (before.behindProp !== after.behindProp) changes.push(`${after.who} ${after.behindProp ? `ở sau ${after.behindProp}` : `rời vùng ${before.behindProp}`}.`);
  });
  recordChanges(previous.props, props, report.changes, 'Đạo cụ', (before, after, changes) => {
    if (before.holder !== after.holder || before.attachPoint !== after.attachPoint) {
      changes.push(`${after.id} ${after.holder ? `gắn vào ${after.holder}/${after.attachPoint}` : `rời khỏi ${before.holder}`}.`);
    }
  });
  report.ok = report.errors.length === 0;
  const state = WorldStateSchema.parse({
    ...previous, sceneId, location, actors: Object.fromEntries(actors), props: Object.fromEntries(props),
    history: [...previous.history, { fromScene: previous.sceneId, toScene: sceneId, locationChanged, changes: report.changes }],
  });
  return { state, report };
}

export function transitionWorldState(prevState, direction, options) {
  return evaluateScene(prevState, direction, options).state;
}

export function validateWorldTransition(prevState, nextDirection, options) {
  return evaluateScene(prevState, nextDirection, options).report;
}

export function buildEpisodeWorldStates(sceneDirections, { series, episode, castingLock = {}, sceneLocks = null, storyBeats = null, initialState = null } = {}) {
  const storyScenes = new Map((storyBeats?.scenes ?? []).map(scene => [scene.id, scene]));
  let finalState = initialState === null ? createEmptyWorldState({ series, episode }) : WorldStateSchema.parse(initialState);
  const states = new Map();
  const transitions = [];
  let totalErrors = 0;
  let totalWarnings = 0;
  for (const direction of sceneDirections) {
    const fromScene = finalState.sceneId;
    const storyScene = storyScenes.get(sceneIdOf(direction));
    const { state, report } = evaluateScene(finalState, direction, { castingLock: sceneLocks?.get(sceneIdOf(direction)) ?? castingLock, storyScene });
    finalState = state;
    if (state.sceneId !== null) states.set(state.sceneId, state);
    if (fromScene === null) continue;
    transitions.push({ fromScene, toScene: state.sceneId, ...report });
    totalErrors += report.errors.length;
    totalWarnings += report.warnings.length;
  }
  return { finalState, statesByScene: Object.fromEntries(states), transitions, totalErrors, totalWarnings };
}

export function renderWorldStateBriefSection(prevState) {
  const heading = '## 2g. Trạng thái thế giới từ cảnh trước (World State)';
  if (!prevState?.sceneId) return `${heading}\n\nChưa có trạng thái từ cảnh trước.\n`;
  const actors = Object.values(prevState.actors);
  const present = actors.filter(actor => actor.present);
  const departed = departuresInLocation(prevState);
  const lines = [`${heading}\n`, `- Bối cảnh cuối cảnh ${prevState.sceneId} là ${prevState.location ?? 'chưa rõ'}.`];
  for (const actor of present) {
    const placement = [actor.x === null ? 'chưa rõ vị trí' : isOffFrame(actor.x) ? `đã ra khỏi khung (x=${actor.x})` : `x=${actor.x}`, actor.depth];
    if (actor.facing) placement.push(`nhìn ${actor.facing === 'left' ? 'trái' : 'phải'}`);
    if (actor.behindProp) placement.push(`sau \`${actor.behindProp}\``);
    const held = actor.attachedProps.map(p => `\`${p.id}\` (${p.prop}, ${p.point})`).join(', ');
    lines.push(`- **${actor.identity}** (\`${actor.who}\`) ở ${placement.join(', ')}${held ? `, đang gắn hoặc cầm ${held}` : ''}.`);
  }
  if (!present.length) lines.push('- Không có nhân vật đang hiện diện.');
  if (departed.length) lines.push(`- ${departed.map(a => `\`${a.who}\``).join(', ')} đã rời bối cảnh.`);
  return `${lines.join('\n')}\n`;
}
