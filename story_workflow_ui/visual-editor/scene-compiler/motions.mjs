// 2D actor & prop keyframe motion synthesis and end-position prediction.

export const walkExitX = side => side === 'left' ? -360 : 2280;
export function leavesStage(motion, endX) {
  if (Array.isArray(motion)) {
    if (motion.length === 1) return leavesStage(motion[0]);
    return (endX < 0 || endX > 1920) && motion.some(step => leavesStage(step));
  }
  return motion?.type?.startsWith('walk-in-') && (motion.toX < 0 || motion.toX > 1920);
}

export const actorMotionSpec = motion => typeof motion === 'string' ? { type: motion } : motion;

// Frames here are absolute and end is inclusive. For an unsized chain step, end can be Infinity
// so a preset can reserve its full animation. Window-based presets also receive a finite window.
function actorMotionTiming(spec, from, end, windowEnd = end) {
  const { type, frames } = spec;
  const at = from + Math.min(spec.at ?? 0, Math.max(0, end - from - 4));
  const cap = frame => Math.min(end, frame);
  switch (type) {
    case 'dash-left':
    case 'dash-right': {
      const finish = cap(at + Math.min(frames ?? 14, Math.max(4, end - at)));
      const tilt = cap(at + 4);
      return { at, finish, tilt, lastFrame: Math.max(finish, tilt) };
    }
    case 'slide-in-left':
    case 'slide-in-right':
      return { lastFrame: cap(from + (frames ?? 12)) };
    case 'step-in':
      return { at, lastFrame: cap(at + (frames ?? 18)) };
    case 'recoil': {
      const finish = cap(at + (frames ?? 10)), tilt = cap(at + 5), settle = cap(at + 12);
      return { at, finish, tilt, settle, lastFrame: Math.max(finish, settle) };
    }
    case 'leap-out-left':
    case 'leap-out-right': {
      const cutLen = windowEnd - from + 1;
      const start = spec.at !== undefined ? from + Math.min(spec.at, Math.max(0, cutLen - 8)) : from + Math.min(8, Math.floor(cutLen * 0.15));
      const crouch = cap(start + 4);
      const peak = cap(start + Math.max(10, Math.round((windowEnd - start) * 0.45)));
      const diveEnd = cap(start + (frames ?? Math.max(18, Math.round((windowEnd - start) * 0.88))));
      return { at: start, crouch, peak, diveEnd, lastFrame: Math.max(peak, diveEnd) };
    }
    case 'drop-in': {
      const drop = Math.min(frames ?? 12, Math.max(6, Math.floor((end - from + 1) * 0.25)));
      const land = cap(from + drop);
      return { land, lastFrame: cap(land + 5) };
    }
    case 'walk-in-left':
    case 'walk-in-right':
      return { lastFrame: cap(from + Math.min(frames ?? 28, Math.max(10, end - from))) };
    case 'nod': {
      const beat = Math.max(4, Math.round((frames ?? 18) / 4));
      return { at, beat, lastFrame: cap(at + 4 * beat) };
    }
    case 'shake': {
      const step = 3, count = Math.max(4, Math.round((frames ?? 18) / step));
      return { at, step, count, lastFrame: cap(at + (count + 1) * step) };
    }
    case 'tremble': {
      const stop = frames ? cap(at + frames) : windowEnd;
      return { at, stop, lastFrame: Math.min(windowEnd, stop + 1) };
    }
    case 'sigh': {
      const low = cap(at + (frames ?? 16));
      return { at, low, lastFrame: cap(low + 14) };
    }
    case 'jump-shock': {
      const total = Math.max(10, Math.min(frames ?? 18, end - at));
      const crouch = cap(at + 2), peak = cap(at + Math.max(4, Math.round(total * 0.35)));
      const land = cap(at + Math.max(7, Math.round(total * 0.72)));
      return { at, crouch, peak, land, lastFrame: cap(at + total) };
    }
    case 'lean-in':
      return { at, lastFrame: cap(at + Math.max(8, frames ?? 14)) };
    case 'slump': {
      const drop = Math.max(10, Math.min(frames ?? 22, end - at));
      return { at, mid: cap(at + Math.round(drop * 0.55)), lastFrame: cap(at + drop) };
    }
    default:
      return { lastFrame: windowEnd };
  }
}

/** Lay out half-open intervals. When a next step has no authored start, retain a finite fallback window. */
export function motionChainSpans(chain, cutFrames, cutStart = 0) {
  const specs = chain.map(actorMotionSpec);
  const cutEnd = cutFrames === undefined ? undefined : cutStart + cutFrames - 1;
  let cursor = cutStart;
  return specs.map((spec, i) => {
    const from = spec.at === undefined ? cursor : cutStart + spec.at;
    const next = specs[i + 1];
    const isHold = spec.type === 'stop' || spec.type === 'none';
    const declaredEnd = from + (spec.frames ?? 1) - 1;
    if (specs.length === 1 && spec.type !== 'stop') {
      // A singleton uses the same cut window as the scalar form, including its legacy timing.
      return { spec, from, to: Math.max(declaredEnd, cutEnd ?? declaredEnd) + 1 };
    }
    const boundary = next ? (next.at === undefined ? undefined : cutStart + next.at - 1) : cutEnd;
    const windowEnd = spec.frames === undefined ? Math.max(from, boundary ?? from + (isHold ? 0 : 13)) : declaredEnd;
    const timing = actorMotionTiming({ ...spec, at: 0 }, from, spec.frames === undefined ? Infinity : declaredEnd, windowEnd);
    cursor = (spec.frames === undefined ? timing.lastFrame : declaredEnd) + 1;
    return { spec, from, to: cursor, timing };
  });
}

function actorMotionChainTracks(initial, chain, from, cutFrames, flipX, actorX, locked) {
  const base = { x: 0, y: 0, scale: 1, rotation: 0, ...initial };
  const originX = base.x;
  const tracks = {};
  for (const [i, { spec, from: start, to: end, timing }] of motionChainSpans(chain, cutFrames, from).entries()) {
    const segment = { base };
    if (spec.type === 'stop') {
      segment.keys = { x: [{ frame: start, value: base.x, easing: 'hold' }] };
    } else {
      applySingleActorMotion(segment, spec, start, end, flipX, actorX + base.x - originX, locked, timing);
    }
    for (const [field, points] of Object.entries(segment.keys ?? {})) {
      const track = tracks[field] ??= [];
      if (i > 0) {
        if (!track.length && start > from) track.push({ frame: from, value: base[field], easing: 'hold' });
        // Entry presets normally start offset from their target. Within a chain, keep their travel but start at the current X.
        if (field === 'x' && /^(walk-in|slide-in|run)-/.test(spec.type) && spec.toX === undefined) {
          const offset = base.x - points[0].value;
          for (const point of points) point.value += offset;
        }
        if (points[0].frame === start) points[0].value = base[field];
        else track.push({ frame: start, value: base[field], easing: 'hold' });
      }
      track.push(...points);
      base[field] = points.at(-1).value;
    }
  }
  return tracks;
}

function applyPath(layer, path, from, to, startX, startY) {
  const points = path[0].at === 0 ? path : [{ x: startX, y: startY, at: 0 }, ...path];
  layer.keys ??= {};
  for (const [field, origin] of [['x', startX], ['y', startY]]) {
    const base = layer.base?.[field] ?? 0;
    const keys = points.map(p => ({ frame: from + p.at, value: base + (p[field] - origin), easing: 'linear' }));
    layer.keys[field] = [...(layer.keys[field] ?? []).filter(k => k.frame < from || k.frame >= to), ...keys].sort((a, b) => a.frame - b.frame);
  }
}

export function applyActorMotion(layer, motion, from, to, flipX, actorX, locked = false) {
  if (motion?.path) return applyPath(layer, motion.path, from, to, actorX, motion.startY);
  if (Array.isArray(motion)) {
    if (motion.length !== 1 || actorMotionSpec(motion[0]).type === 'stop') {
      const tracks = actorMotionChainTracks(layer.base, motion, from, to - from, flipX, actorX, locked);
      for (const [field, track] of Object.entries(tracks)) {
        layer.keys ??= {};
        const byFrame = new Map((layer.keys[field] ?? []).map(key => [key.frame, key]));
        for (const key of track) byFrame.set(key.frame, key);
        layer.keys[field] = [...byFrame.values()].sort((a, b) => a.frame - b.frame);
      }
      return;
    }
    motion = motion[0];
  }
  applySingleActorMotion(layer, motion, from, to, flipX, actorX, locked);
}

function applySingleActorMotion(layer, motion, from, to, flipX, actorX, locked, timing) {
  if (!motion || motion === 'none' || (!timing && to - from < 6)) return;
  const spec = actorMotionSpec(motion);
  const type = spec.type;
  if (!type || type === 'none') return;
  const bx = layer.base?.x ?? 0, by = layer.base?.y ?? 0, bs = layer.base?.scale ?? 1, brot = layer.base?.rotation ?? 0;
  layer.keys ??= {};
  const setKeys = (field, points) => {
    const map = new Map((layer.keys[field] ?? []).map(k => [k.frame, k]));
    for (const p of points) if (p.frame >= from && p.frame < to) map.set(p.frame, p);
    layer.keys[field] = [...map.values()].sort((a, b) => a.frame - b.frame);
  };
  const time = timing ?? actorMotionTiming(spec, from, to - 1);
  const { at, lastFrame } = time;

  if (type === 'dash-left' || type === 'dash-right') {
    const dir = type === 'dash-left' ? -1 : 1, dist = spec.distance ?? 220;
    setKeys('x', [{ frame: at, value: bx, easing: 'smooth' }, { frame: time.finish, value: bx + dir * dist, easing: 'smooth' }]);
    setKeys('rotation', [{ frame: at, value: brot, easing: 'smooth' }, { frame: time.tilt, value: brot + dir * 7, easing: 'smooth' }, { frame: time.finish, value: brot, easing: 'smooth' }]);
  } else if (type === 'slide-in-left' || type === 'slide-in-right') {
    const dir = type === 'slide-in-left' ? -1 : 1, dist = spec.distance ?? 380;
    setKeys('x', [{ frame: from, value: bx + dir * dist, easing: 'smooth' }, { frame: lastFrame, value: bx, easing: 'smooth' }]);
  } else if (type === 'step-in') {
    const dir = actorX < 960 ? 1 : actorX > 960 ? -1 : (flipX ? -1 : 1), dist = spec.distance ?? 95;
    setKeys('x', [{ frame: at, value: bx, easing: 'smooth' }, { frame: lastFrame, value: bx + dir * dist, easing: 'smooth' }]);
    if (!locked) setKeys('scale', [{ frame: at, value: bs, easing: 'smooth' }, { frame: lastFrame, value: +(bs * 1.06).toFixed(4), easing: 'smooth' }]);
  } else if (type === 'recoil') {
    const dir = actorX < 960 ? -1 : 1, dist = spec.distance ?? 110;
    setKeys('x', [{ frame: at, value: bx, easing: 'smooth' }, { frame: time.finish, value: bx + dir * dist, easing: 'smooth' }]);
    setKeys('rotation', [{ frame: at, value: brot, easing: 'smooth' }, { frame: time.tilt, value: brot + dir * 6, easing: 'smooth' }, { frame: time.settle, value: brot, easing: 'smooth' }]);
  } else if (type === 'run-left' || type === 'run-right') {
    const dir = type === 'run-left' ? -1 : 1, dist = spec.distance ?? 320;
    setKeys('x', [{ frame: from, value: bx - dir * Math.round(dist * 0.35), easing: 'linear' }, { frame: lastFrame, value: bx + dir * Math.round(dist * 0.65), easing: 'linear' }]);
    const yPts = [];
    for (let f = from, step = 0; f <= lastFrame; f += 8, step++) { yPts.push({ frame: f, value: by - (step % 2 === 0 ? 0 : 8), easing: 'smooth' }); }
    setKeys('y', yPts);
  } else if (type === 'leap-out-left' || type === 'leap-out-right') {
    const dir = type === 'leap-out-left' ? -1 : 1, dist = spec.distance ?? 950;
    const { at: startAt, crouch, peak, diveEnd } = time;
    setKeys('x', [
      { frame: startAt, value: bx, easing: 'smooth' },
      { frame: crouch, value: Math.round(bx - dir * 16), easing: 'ease-out' },
      { frame: peak, value: Math.round(bx + dir * Math.round(dist * 0.34)), easing: 'linear' },
      { frame: diveEnd, value: Math.round(bx + dir * dist), easing: 'ease-in' },
    ]);
    setKeys('y', [
      { frame: startAt, value: by, easing: 'smooth' },
      { frame: crouch, value: Math.round(by + 18), easing: 'ease-out' },
      { frame: peak, value: Math.round(by - 200), easing: 'ease-in' },
      { frame: diveEnd, value: Math.round(by + 280), easing: 'ease-in' },
    ]);
    setKeys('rotation', [
      { frame: startAt, value: brot, easing: 'smooth' },
      { frame: crouch, value: +(brot - dir * 5).toFixed(2), easing: 'ease-out' },
      { frame: peak, value: +(brot + dir * 22).toFixed(2), easing: 'smooth' },
      { frame: diveEnd, value: +(brot + dir * 40).toFixed(2), easing: 'ease-in' },
    ]);
    setKeys('scale', [
      { frame: startAt, value: bs, easing: 'smooth' },
      { frame: crouch, value: +(bs * 0.96).toFixed(4), easing: 'ease-out' },
      { frame: peak, value: +(bs * 0.94).toFixed(4), easing: 'smooth' },
      { frame: diveEnd, value: +(bs * 0.72).toFixed(4), easing: 'ease-in' },
    ]);
  } else if (type === 'drop-in') {
    const dropDist = spec.distance ?? 880;
    const { land, lastFrame: settle } = time;
    const yPts = [{ frame: from, value: Math.round(by - dropDist), easing: 'ease-in' }];
    if (settle > land) {
      yPts.push({ frame: land, value: Math.round(by + 20), easing: 'ease-out' });
      yPts.push({ frame: settle, value: Math.round(by), easing: 'smooth' });
    } else {
      yPts.push({ frame: land, value: Math.round(by), easing: 'ease-out' });
    }
    setKeys('y', yPts);
    if (settle > land && bs > 0.05) {
      const preLand = Math.max(from + 1, land - 1);
      setKeys('scale', [
        { frame: from, value: bs, easing: 'hold' },
        { frame: preLand, value: bs, easing: 'linear' },
        { frame: land, value: +(bs * 1.06).toFixed(4), easing: 'ease-out' },
        { frame: settle, value: bs, easing: 'smooth' },
      ]);
    }
    setKeys('rotation', [
      { frame: from, value: +(brot - 5).toFixed(2), easing: 'ease-in' },
      { frame: land, value: brot, easing: 'smooth' },
    ]);
  } else if (type === 'walk-in-left' || type === 'walk-in-right') {
    const dir = type === 'walk-in-left' ? -1 : 1, dist = spec.distance ?? 340;
    const travel = Number.isFinite(spec.toX);
    const startX = travel ? bx : bx + dir * dist;
    const endX = travel ? bx + spec.toX - actorX : bx;
    const rise = travel ? (spec.fromYOffset ?? 0) : 0;
    const arrive = lastFrame;
    setKeys('x', [
      { frame: from, value: Math.round(startX), easing: 'linear' },
      { frame: arrive, value: Math.round(endX), easing: 'ease-out' },
    ]);
    const yPts = [], rPts = [];
    for (let f = from, step = 0; f < arrive; f += 6, step++) {
      const peak = step % 2 === 1;
      const alt = step % 4 === 1 ? 1 : -1;
      yPts.push({ frame: f, value: Math.round(by - rise * ((f - from) / (arrive - from)) - (peak ? 14 : 0)), easing: 'smooth' });
      rPts.push({ frame: f, value: +(brot + (peak ? alt * 2.5 : 0)).toFixed(2), easing: 'smooth' });
    }
    yPts.push({ frame: arrive, value: Math.round(by - rise), easing: 'smooth' });
    rPts.push({ frame: arrive, value: brot, easing: 'smooth' });
    setKeys('y', yPts);
    setKeys('rotation', rPts);
  } else if (type === 'nod') {
    // Two quick head dips: the whole sprite dips and tips toward where it faces.
    const lean = (flipX ? -1 : 1) * 2.4, dip = spec.distance ?? 10, { beat } = time;
    const yPts = [{ frame: at, value: by, easing: 'smooth' }], rPts = [{ frame: at, value: brot, easing: 'smooth' }];
    for (let i = 0; i < 2; i++) {
      const down = at + beat * (2 * i + 1), up = at + beat * (2 * i + 2);
      yPts.push({ frame: Math.min(lastFrame, down), value: by + dip, easing: 'ease-out' }, { frame: Math.min(lastFrame, up), value: by, easing: 'smooth' });
      rPts.push({ frame: Math.min(lastFrame, down), value: +(brot + lean).toFixed(2), easing: 'ease-out' }, { frame: Math.min(lastFrame, up), value: brot, easing: 'smooth' });
    }
    setKeys('y', yPts); setKeys('rotation', rPts);
  } else if (type === 'shake') {
    // Head shake "no": fast left-right sway that settles.
    const swing = spec.distance ?? 3.2, { step, count } = time;
    const rPts = [{ frame: at, value: brot, easing: 'smooth' }], xPts = [{ frame: at, value: bx, easing: 'smooth' }];
    for (let i = 1; i <= count; i++) {
      const f = Math.min(lastFrame, at + i * step), decay = 1 - (i - 1) / count, sgn = i % 2 ? 1 : -1;
      rPts.push({ frame: f, value: +(brot + sgn * swing * decay).toFixed(2), easing: 'smooth' });
      xPts.push({ frame: f, value: Math.round(bx + sgn * 5 * decay), easing: 'smooth' });
    }
    rPts.push({ frame: lastFrame, value: brot, easing: 'smooth' });
    xPts.push({ frame: lastFrame, value: bx, easing: 'smooth' });
    setKeys('rotation', rPts); setKeys('x', xPts);
  } else if (type === 'tremble') {
    // Fear shiver for the whole cut (or spec.frames): tiny horizontal jitter.
    const amp = spec.distance ?? 3, { stop } = time, xPts = [];
    for (let f = at, i = 0; f <= stop; f += 2, i++) xPts.push({ frame: f, value: bx + (i % 2 ? amp : -amp) * (i % 3 === 2 ? 0.5 : 1), easing: 'linear' });
    xPts.push({ frame: lastFrame, value: bx, easing: 'smooth' });
    setKeys('x', xPts);
  } else if (type === 'sigh') {
    // Shoulders drop: sink and shrink a little, then recover halfway.
    const sink = spec.distance ?? 12, { low, lastFrame: back } = time;
    setKeys('y', [{ frame: at, value: by, easing: 'smooth' }, { frame: low, value: by + sink, easing: 'ease-out' }, { frame: back, value: by + Math.round(sink * 0.45), easing: 'smooth' }]);
    setKeys('scale', [{ frame: at, value: bs, easing: 'smooth' }, { frame: low, value: +(bs * 0.985).toFixed(4), easing: 'ease-out' }, { frame: back, value: +(bs * 0.993).toFixed(4), easing: 'smooth' }]);
  } else if (type === 'jump-shock') {
    // 1-shot anime startle pop: crisp 2f crouch, upward shock pop with back-tilt, quick landing settle.
    const lift = spec.distance ?? 42, { crouch, peak, land, lastFrame: settle } = time;
    const tilt = (flipX ? 1 : -1) * 3.5;
    setKeys('y', [
      { frame: at, value: by, easing: 'linear' },
      { frame: crouch, value: by + 8, easing: 'ease-out' },
      { frame: peak, value: by - lift, easing: 'ease-out' },
      { frame: land, value: by + 5, easing: 'ease-in' },
      { frame: settle, value: by, easing: 'smooth' },
    ]);
    setKeys('rotation', [
      { frame: at, value: brot, easing: 'linear' },
      { frame: peak, value: +(brot + tilt).toFixed(2), easing: 'ease-out' },
      { frame: land, value: +(brot - tilt * 0.35).toFixed(2), easing: 'ease-in' },
      { frame: settle, value: brot, easing: 'smooth' },
    ]);
    setKeys('scale', [
      { frame: at, value: bs, easing: 'linear' },
      { frame: crouch, value: +(bs * 0.98).toFixed(4), easing: 'ease-out' },
      { frame: peak, value: +(bs * 1.03).toFixed(4), easing: 'ease-out' },
      { frame: land, value: +(bs * 0.985).toFixed(4), easing: 'ease-in' },
      { frame: settle, value: bs, easing: 'smooth' },
    ]);
  } else if (type === 'lean-in') {
    // 1-shot forward lean toward the opposite side (interrogation, whisper, threat) — holds posture.
    const dir = actorX < 960 ? 1 : actorX > 960 ? -1 : (flipX ? -1 : 1);
    const dist = spec.distance ?? 26, reach = lastFrame;
    setKeys('x', [{ frame: at, value: bx, easing: 'smooth' }, { frame: reach, value: Math.round(bx + dir * dist), easing: 'ease-out' }]);
    setKeys('y', [{ frame: at, value: by, easing: 'smooth' }, { frame: reach, value: by + 6, easing: 'ease-out' }]);
    setKeys('rotation', [{ frame: at, value: brot, easing: 'smooth' }, { frame: reach, value: +(brot + dir * 4.5).toFixed(2), easing: 'ease-out' }]);
    if (!locked) setKeys('scale', [{ frame: at, value: bs, easing: 'smooth' }, { frame: reach, value: +(bs * 1.03).toFixed(4), easing: 'ease-out' }]);
  } else if (type === 'slump') {
    // 1-shot heavy shoulder drop (defeat, exhaustion, bad news) — sinks and stays slumped.
    const dir = actorX < 960 ? 1 : actorX > 960 ? -1 : (flipX ? -1 : 1);
    const sink = spec.distance ?? 34, { mid, lastFrame: low } = time;
    setKeys('y', [
      { frame: at, value: by, easing: 'smooth' },
      { frame: mid, value: Math.round(by + sink * 0.72), easing: 'ease-in' },
      { frame: low, value: Math.round(by + sink), easing: 'ease-out' },
    ]);
    setKeys('rotation', [{ frame: at, value: brot, easing: 'smooth' }, { frame: low, value: +(brot + dir * 3.8).toFixed(2), easing: 'ease-out' }]);
    setKeys('scale', [{ frame: at, value: bs, easing: 'smooth' }, { frame: low, value: +(bs * (locked ? 0.975 : 0.965)).toFixed(4), easing: 'ease-out' }]);
  } else if (type === 'bob') {
    const amp = spec.distance ?? 3, yPts = [];
    for (let f = from, step = 0; f <= lastFrame; f += 18, step++) { yPts.push({ frame: f, value: by - (step % 2 === 0 ? 0 : amp), easing: 'smooth' }); }
    setKeys('y', yPts);
  } else if (type === 'breathe') {
    const amp = spec.distance ?? 1, yPts = [], sPts = [];
    for (let f = from, step = 0; f <= lastFrame; f += 18, step++) {
      const w = Math.sin(step * Math.PI * 0.5);
      yPts.push({ frame: f, value: Math.round(by - Math.max(0, w) * amp), easing: 'smooth' });
      sPts.push({ frame: f, value: +(bs * (1 + Math.max(0, w) * 0.004)).toFixed(4), easing: 'smooth' });
    }
    setKeys('y', yPts); setKeys('scale', sPts);
  } else if (type === 'float') {
    const amp = spec.distance ?? 12, yPts = [], rPts = [];
    for (let f = from, step = 0; f <= lastFrame; f += 12, step++) {
      const w = Math.sin(step * Math.PI * 0.5);
      yPts.push({ frame: f, value: Math.round(by - w * amp), easing: 'smooth' });
      rPts.push({ frame: f, value: +(brot + w * 2.5).toFixed(2), easing: 'smooth' });
    }
    setKeys('y', yPts); setKeys('rotation', rPts);
  } else if (type === 'talk' || type === 'talk-excited') {
    const excited = type === 'talk-excited';
    const stepF = excited ? 4 : 6, cycleLen = excited ? 7 : 6, activeCount = excited ? 5 : 4;
    const jump = spec.distance ?? (excited ? 9 : 5);
    const scaleBoost = excited ? 0.032 : 0.016, tiltMax = excited ? 2.2 : 1.1;
    const yPts = [], sPts = [], rPts = [];
    for (let f = from, step = 0; f <= lastFrame; f += stepF, step++) {
      const ph = step % cycleLen;
      const peak = ph < activeCount && step % 2 === 1;
      const alt = step % 4 === 1 ? 1 : -1;
      yPts.push({ frame: f, value: Math.round(by - (peak ? jump : 0)), easing: 'smooth' });
      sPts.push({ frame: f, value: +(bs * (peak ? 1 + scaleBoost : 1)).toFixed(4), easing: 'smooth' });
      rPts.push({ frame: f, value: +(brot + (peak ? alt * tiltMax : 0)).toFixed(2), easing: 'smooth' });
    }
    if (yPts.length && yPts.at(-1).frame < lastFrame) {
      yPts.push({ frame: lastFrame, value: Math.round(by), easing: 'smooth' });
      sPts.push({ frame: lastFrame, value: bs, easing: 'smooth' });
      rPts.push({ frame: lastFrame, value: brot, easing: 'smooth' });
    }
    setKeys('y', yPts); setKeys('scale', sPts); setKeys('rotation', rPts);
  }
}

export function applyPropEnter(layer, { type, from, to, finalY }) {
  if (type !== 'drop-in' || to - from < 8) return;
  const by = layer.base?.y ?? 0;
  const bs = layer.base?.scale ?? 1;
  const end = to - 1;
  layer.keys ??= {};
  const setKeys = (field, points) => {
    const map = new Map((layer.keys[field] ?? []).map(k => [k.frame, k]));
    for (const p of points) if (p.frame >= from && p.frame < to) map.set(p.frame, p);
    layer.keys[field] = [...map.values()].sort((a, b) => a.frame - b.frame);
  };
  // Start completely off the top edge of the 1920x1080 frame
  const dropDist = Math.max(760, Math.round((finalY ?? 900) + 160));
  if ((finalY ?? 900) < 780) {
    // Mid-air sky descent (e.g. descending overhead before landing): smooth drop into sky + gentle continued fall
    const arriveDur = Math.min(20, Math.max(8, Math.floor((to - from) * 0.36)));
    const arrive = Math.min(end, from + arriveDur);
    const pts = [
      { frame: from, value: Math.round(by - dropDist), easing: 'ease-out' },
      { frame: arrive, value: Math.round(by - 28), easing: 'linear' },
    ];
    if (end > arrive) pts.push({ frame: end, value: Math.round(by + 36), easing: 'linear' });
    setKeys('y', pts);
  } else {
    // Heavy ground/rooftop slam: accelerating gravity fall + brief landing impact squash/settle
    const dropDur = Math.min(12, Math.max(6, Math.floor((to - from) * 0.22)));
    const land = Math.min(end, from + dropDur);
    const settle = Math.min(end, land + 4);
    const yPts = [{ frame: from, value: Math.round(by - dropDist), easing: 'ease-in' }];
    if (settle > land) {
      yPts.push({ frame: land, value: Math.round(by + 16), easing: 'ease-out' });
      yPts.push({ frame: settle, value: Math.round(by), easing: 'smooth' });
    } else {
      yPts.push({ frame: land, value: Math.round(by), easing: 'ease-out' });
    }
    setKeys('y', yPts);
    if (settle > land && bs > 0.05) {
      const preLand = Math.max(from + 1, land - 1);
      setKeys('scale', [
        { frame: from, value: bs, easing: 'hold' },
        { frame: preLand, value: bs, easing: 'linear' },
        { frame: land, value: +(bs * 1.045).toFixed(4), easing: 'ease-out' },
        { frame: settle, value: bs, easing: 'smooth' },
      ]);
    }
  }
}

export function applyPropMotion(layer, motion, from, to, startX, startY, defaultGroundY) {
  if (motion?.path) return applyPath(layer, motion.path, from, to, startX, startY);
  if (!motion || motion === 'none' || to - from < 6) return;
  const spec = typeof motion === 'string' ? { type: motion } : motion;
  const type = spec.type;
  if (!type || type === 'none') return;
  const bx = layer.base?.x ?? 0, by = layer.base?.y ?? 0, brot = layer.base?.rotation ?? 0;
  layer.keys ??= {};
  const setKeys = (field, points) => {
    const map = new Map((layer.keys[field] ?? []).map(k => [k.frame, k]));
    for (const p of points) if (p.frame >= from && p.frame < to) map.set(p.frame, p);
    layer.keys[field] = [...map.values()].sort((a, b) => a.frame - b.frame);
  };
  const end = to - 1;
  const f0 = from + Math.min(spec.at ?? 0, Math.max(0, end - from - 4));

  if (type === 'throw-right' || type === 'throw-left' || type === 'arc') {
    const dir = type === 'throw-left' ? -1 : type === 'throw-right' ? 1 : ((spec.toX ?? startX + 600) >= startX ? 1 : -1);
    if (f0 > from) {
      setKeys('opacity', [{ frame: from, value: 0, easing: 'hold' }, { frame: f0, value: 1, easing: 'linear' }]);
    }
    const dx = spec.toX !== undefined ? spec.toX - startX : dir * (spec.distance ?? 720);
    const dy = spec.toY !== undefined ? spec.toY - startY : 0;
    const arcH = spec.arcHeight ?? 120;
    const flightFrames = Math.min(spec.frames ?? 18, Math.max(4, end - f0));
    const fImpact = Math.min(end, f0 + flightFrames);
    const r0 = brot - dir * 18;
    const spin = spec.spin ?? (dir * 380);
    const xPts = [], yPts = [], rPts = [];

    for (let f = f0; f <= fImpact; f += 2) {
      const t = (f - f0) / Math.max(1, fImpact - f0);
      xPts.push({ frame: f, value: Math.round(bx + dx * t), easing: 'linear' });
      yPts.push({ frame: f, value: Math.round(by + dy * t - 4 * arcH * t * (1 - t)), easing: 'linear' });
      rPts.push({ frame: f, value: +(r0 + spin * t).toFixed(1), easing: 'linear' });
    }
    if (xPts.at(-1)?.frame !== fImpact) {
      xPts.push({ frame: fImpact, value: Math.round(bx + dx), easing: 'linear' });
      yPts.push({ frame: fImpact, value: Math.round(by + dy), easing: 'linear' });
      rPts.push({ frame: fImpact, value: +(r0 + spin).toFixed(1), easing: 'linear' });
    }

    if (spec.bounce === true && end > fImpact + 4) {
      const groundDy = (spec.groundY ?? (defaultGroundY + 15)) - startY;
      const bounceBack = spec.bounceX ?? (-dir * 210);
      const ricochetDur = Math.min(13, Math.max(4, end - fImpact));
      const fLand1 = Math.min(end, fImpact + ricochetDur);
      const land1Dx = dx + bounceBack * 0.72;
      const rImp = r0 + spin;
      const rLand1 = rImp + dir * 210;
      const hasHop = end > fLand1 + 3;

      for (let f = Math.min(fLand1, fImpact + 2); f <= fLand1; f += 2) {
        const u = (f - fImpact) / Math.max(1, fLand1 - fImpact);
        const ease = f === fLand1 && hasHop ? 'smooth' : 'linear';
        xPts.push({ frame: f, value: Math.round(bx + dx + (land1Dx - dx) * u), easing: ease });
        yPts.push({ frame: f, value: Math.round(by + dy + (groundDy - dy) * (u * u) - 65 * u * (1 - u)), easing: ease });
        rPts.push({ frame: f, value: +(rImp + (rLand1 - rImp) * u).toFixed(1), easing: ease });
      }
      if (xPts.at(-1)?.frame !== fLand1) {
        const ease = hasHop ? 'smooth' : 'linear';
        xPts.push({ frame: fLand1, value: Math.round(bx + land1Dx), easing: ease });
        yPts.push({ frame: fLand1, value: Math.round(by + groundDy), easing: ease });
        rPts.push({ frame: fLand1, value: +rLand1.toFixed(1), easing: ease });
      }

      if (hasHop) {
        const hopDur = Math.min(8, end - fLand1);
        const fLand2 = Math.min(end, fLand1 + hopDur);
        const fHopMid = Math.floor((fLand1 + fLand2) / 2);
        const rRest = spec.endRotation ?? (rLand1 + dir * 112);
        if (fHopMid > fLand1 && fHopMid < fLand2) {
          xPts.push({ frame: fHopMid, value: Math.round(bx + dx + bounceBack * 0.88), easing: 'smooth' });
          yPts.push({ frame: fHopMid, value: Math.round(by + groundDy - 44), easing: 'smooth' });
          rPts.push({ frame: fHopMid, value: +((rLand1 + rRest) * 0.5).toFixed(1), easing: 'smooth' });
        }
        xPts.push({ frame: fLand2, value: Math.round(bx + dx + bounceBack), easing: 'smooth' });
        yPts.push({ frame: fLand2, value: Math.round(by + groundDy), easing: 'smooth' });
        rPts.push({ frame: fLand2, value: +rRest.toFixed(1), easing: 'smooth' });
      }
    }

    setKeys('x', xPts);
    setKeys('y', yPts);
    setKeys('rotation', rPts);
    // a projectile that hit something is gone at the impact (the cut's impact flash takes over): it does not hang there
    if (spec.vanish === true && spec.bounce !== true && end > fImpact + 1) {
      const fGone = Math.min(end, fImpact + 3);
      setKeys('opacity', [{ frame: fImpact, value: 1, easing: 'linear' }, { frame: fGone, value: 0, easing: 'hold' }]);
    }
  } else if (type === 'float') {
    const amp = spec.distance ?? 10, yPts = [], rPts = [];
    for (let f = from, step = 0; f <= end; f += 12, step++) {
      const w = Math.sin(step * Math.PI * 0.5);
      yPts.push({ frame: f, value: Math.round(by - w * amp), easing: 'smooth' });
      rPts.push({ frame: f, value: +(brot + w * 2.5).toFixed(2), easing: 'smooth' });
    }
    setKeys('y', yPts);
    setKeys('rotation', rPts);
  } else if (type === 'spin') {
    const rotDelta = spec.spin ?? 360;
    setKeys('rotation', [{ frame: f0, value: brot, easing: 'linear' }, { frame: end, value: +(brot + rotDelta).toFixed(1), easing: 'linear' }]);
  }
}

/** Predict final screen-space X of an actor after motion so a subsequent cut with `at: 'keep'` continues seamlessly. */
export function motionEndX(startX, motion, flipX, cutFrames) {
  if (Array.isArray(motion)) {
    if (motion.length !== 1) {
      const tracks = actorMotionChainTracks({ x: startX }, motion, 0, cutFrames, flipX, startX, true);
      return tracks.x?.at(-1)?.value ?? startX;
    }
    motion = motion[0];
  }
  if (!motion || motion === 'none') return startX;
  const spec = actorMotionSpec(motion);
  const t = spec.type;
  if (t === 'dash-left') return startX - (spec.distance ?? 220);
  if (t === 'dash-right') return startX + (spec.distance ?? 220);
  if (t === 'step-in') { const dir = startX < 960 ? 1 : startX > 960 ? -1 : (flipX ? -1 : 1); return startX + dir * (spec.distance ?? 95); }
  if (t === 'recoil') { const dir = startX < 960 ? -1 : 1; return startX + dir * (spec.distance ?? 110); }
  if (t === 'run-left') return startX - Math.round((spec.distance ?? 360) * 0.65);
  if (t === 'run-right') return startX + Math.round((spec.distance ?? 360) * 0.65);
  if (t === 'leap-out-left') return startX - (spec.distance ?? 950);
  if (t === 'leap-out-right') return startX + (spec.distance ?? 950);
  if ((t === 'walk-in-left' || t === 'walk-in-right') && Number.isFinite(spec.toX)) return spec.toX;
  return startX;
}
