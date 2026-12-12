// Auto-ratio frame allocation & rhythm heuristics (leaf module imported by both beats.mjs and rhythm/index.mjs).

export const SHOT_BOUNDS = Object.freeze({
  wide: Object.freeze({ min: 30, max: 120 }),
  medium: Object.freeze({ min: 24, max: 90 }),
  close: Object.freeze({ min: 18, max: 75 }),
  insert: Object.freeze({ min: 15, max: 60 }),
});

export const STRONG_MOTIONS = new Set([
  'dash-left', 'dash-right', 'run-left', 'run-right',
  'slide-in-left', 'slide-in-right', 'leap-out-left', 'leap-out-right',
  'drop-in', 'walk-in-left', 'walk-in-right', 'step-in',
]);

export function shotCategoryOf(cut) {
  if (cut?.focusProp || cut?.eyeCut || cut?.reactionCorner) return 'insert';
  const s = cut?.shot ?? 'medium';
  return SHOT_BOUNDS[s] ? s : 'medium';
}

function actorHasMotion(a) {
  if (!a) return false;
  if (Array.isArray(a.motion)) return a.motion.length > 0;
  if (a.motion && a.motion !== 'none') return true;
  if (Array.isArray(a.path) && a.path.length >= 2) return true;
  return Boolean(a.enter || a.exit || (a.faceSteps?.length ?? 0) > 0);
}

export function hasCutAction(cut) {
  if (!cut) return false;
  if (cut.impact || cut.impactFrame || cut.flash || cut.slashWave || cut.hitstop || cut.shake || cut.cameraShake) return true;
  if (cut.camera && (typeof cut.camera === 'string' ? cut.camera !== 'off' : cut.camera?.type && cut.camera.type !== 'off')) return true;
  if ((cut.actors ?? []).some(actorHasMotion)) return true;
  if ((cut.props ?? []).some(p => p?.motion || (Array.isArray(p?.path) && p.path.length >= 2))) return true;
  return false;
}

export function hasCutMoodOrFx(cut, beat) {
  if (!cut) return false;
  if (cut.mood || beat?.mood) return true;
  if (cut.lighting || cut.particles || cut.filmBurn || cut.lines || cut.backdrop || cut.lightning || cut.signatureFx || cut.cutTransition || cut.beatPulse || (cut.fx?.length ?? 0) > 0) return true;
  if (typeof cut._intent === 'string' && /Lý do:/i.test(cut._intent)) return true;
  if (typeof beat?._intent === 'string' && /Lý do:/i.test(beat._intent)) return true;
  return false;
}

export function startsOnAction(cut) {
  if (!cut) return false;
  if (cut.impact && (cut.impact === true || typeof cut.impact === 'string' || (cut.impact.at ?? 0) <= 3)) return true;
  if (cut.impactFrame && (cut.impactFrame === true || typeof cut.impactFrame === 'string' || (cut.impactFrame.at ?? 0) <= 3)) return true;
  if (cut.hitstop) return true;
  if (cut.slashWave && (typeof cut.slashWave === 'string' || (cut.slashWave.at ?? 0) <= 3)) return true;
  if ((cut.actors ?? []).some(a => {
    const first = Array.isArray(a?.motion) ? a.motion[0] : a?.motion;
    const m = typeof first === 'string' ? first : first?.type;
    return Boolean(a?.enter) || STRONG_MOTIONS.has(m);
  })) return true;
  return false;
}

export function extractSpeechText(cut, beat) {
  const sp = cut?.speech ?? (!beat?.cuts?.length ? beat?.speech : undefined);
  if (!sp || sp === false) return '';
  if (typeof sp === 'string') return sp.trim();
  if (typeof sp.text === 'string' && sp.text.trim()) return sp.text.trim();
  if (sp.fromQuote && typeof beat?.quote === 'string') {
    const quotes = [...beat.quote.matchAll(/["“「『]([^"”」』]+)["”」』]/g)].map(m => m[1]);
    return (quotes[cut?.index ?? 0] ?? quotes[0] ?? beat.quote).trim();
  }
  return '';
}

export function actionMinFrames(cut) {
  if (!cut) return 0;
  let minEnd = 0;
  if (cut.impact && typeof cut.impact === 'object' && Number.isFinite(cut.impact.at)) {
    minEnd = Math.max(minEnd, cut.impact.at + 10);
  }
  if (cut.impactFrame && typeof cut.impactFrame === 'object' && Number.isFinite(cut.impactFrame.at)) {
    minEnd = Math.max(minEnd, cut.impactFrame.at + (cut.impactFrame.frames ?? 2) + 4);
  }
  if (cut.slashWave && typeof cut.slashWave === 'object' && Number.isFinite(cut.slashWave.at)) {
    minEnd = Math.max(minEnd, cut.slashWave.at + 10);
  }
  for (const a of cut.actors ?? []) {
    if (Array.isArray(a?.path) && a.path.length >= 2) {
      const lastAt = a.path.at(-1)?.at;
      if (Number.isFinite(lastAt)) minEnd = Math.max(minEnd, lastAt + 4);
    }
    if (Array.isArray(a?.motion)) {
      let cursor = 0;
      for (const step of a.motion) {
        const spec = typeof step === 'string' ? { type: step } : step;
        if (!spec || typeof spec !== 'object') continue;
        const at = Number.isFinite(spec.at) ? spec.at : cursor;
        const dur = Number.isFinite(spec.frames) ? spec.frames : (spec.type === 'stop' ? 1 : 18);
        cursor = at + dur;
        minEnd = Math.max(minEnd, cursor + 4);
      }
    } else if (a?.motion && typeof a.motion === 'object') {
      const at = Number.isFinite(a.motion.at) ? a.motion.at : 0;
      const dur = Number.isFinite(a.motion.frames) ? a.motion.frames : (STRONG_MOTIONS.has(a.motion.type) ? 24 : 0);
      if (dur > 0) minEnd = Math.max(minEnd, at + dur + 4);
    } else if (typeof a?.motion === 'string' && STRONG_MOTIONS.has(a.motion)) {
      minEnd = Math.max(minEnd, 24);
    }
  }
  return minEnd;
}

/** Allocate integer frames summing strictly to `beat.frames` when any cut specifies `ratio: "auto"`. */
export function resolveAutoCutFrames(beat) {
  if (!beat?.cuts?.length || !Number.isFinite(beat.frames)) return null;
  if (!beat.cuts.some(c => c?.ratio === 'auto')) return null;

  const total = Math.max(beat.cuts.length * 6, Math.round(beat.frames));
  const n = beat.cuts.length;
  const out = new Array(n).fill(6);
  const fixedIndices = [];
  const autoIndices = [];
  for (let i = 0; i < n; i++) {
    if (beat.cuts[i]?.ratio === 'auto') autoIndices.push(i);
    else fixedIndices.push(i);
  }

  let autoBudget = total;
  if (fixedIndices.length) {
    const fixedRatios = fixedIndices.map(i => {
      const r = beat.cuts[i]?.ratio;
      return Number.isFinite(r) && r > 0 ? r : 1;
    });
    const fixedSum = fixedRatios.reduce((a, b) => a + b, 0);
    const allFixedExplicit = fixedIndices.every(i => Number.isFinite(beat.cuts[i]?.ratio) && beat.cuts[i].ratio > 0);
    let fixedBudget = allFixedExplicit && fixedSum < 1
      ? Math.round(total * fixedSum)
      : Math.round(total * (fixedSum / (fixedSum + autoIndices.length)));
    const minFixed = fixedIndices.length * 6;
    const maxFixed = total - autoIndices.length * 6;
    fixedBudget = Math.max(minFixed, Math.min(maxFixed, fixedBudget));

    const fixedRaw = fixedRatios.map(r => Math.max(6, Math.round(fixedBudget * (r / fixedSum))));
    let diff = fixedBudget - fixedRaw.reduce((a, b) => a + b, 0);
    let step = diff >= 0 ? 1 : -1;
    for (let guard = 0; diff !== 0 && guard < fixedRaw.length * 10; guard++) {
      const k = fixedRaw.length - 1 - (guard % fixedRaw.length);
      if (step < 0 && fixedRaw[k] <= 6) continue;
      fixedRaw[k] += step;
      diff -= step;
    }
    fixedIndices.forEach((idx, k) => { out[idx] = fixedRaw[k]; });
    autoBudget = total - fixedRaw.reduce((a, b) => a + b, 0);
  }

  const hasCutSpeech = beat.cuts.some(x => x?.speech !== undefined);
  const effectiveCuts = beat.cuts.map((c, i) => ({
    index: i,
    shot: c.shot ?? beat.shot,
    camera: c.camera ?? beat.camera,
    cameraShake: c.cameraShake ?? (i === 0 ? beat.cameraShake : undefined),
    focusProp: c.focusProp ?? beat.focusProp,
    eyeCut: c.eyeCut ?? (i === 0 ? beat.eyeCut : undefined),
    reactionCorner: c.reactionCorner ?? (i === 0 ? beat.reactionCorner : undefined),
    speech: hasCutSpeech ? c.speech : (beat.cuts.length === 1 ? beat.speech : undefined),
    impact: c.impact,
    impactFrame: c.impactFrame ?? (i === 0 ? beat.impactFrame : undefined),
    flash: c.flash,
    slashWave: c.slashWave ?? (i === 0 ? beat.slashWave : undefined),
    hitstop: c.hitstop ?? (i === 0 ? beat.hitstop : undefined),
    shake: c.shake,
    mood: c.mood ?? beat.mood,
    lighting: c.lighting ?? beat.lighting,
    particles: c.particles,
    filmBurn: c.filmBurn ?? beat.filmBurn,
    lines: c.lines,
    backdrop: c.backdrop ?? beat.backdrop,
    lightning: c.lightning,
    signatureFx: c.signatureFx ?? (i === 0 ? beat.signatureFx : undefined),
    cutTransition: c.cutTransition,
    beatPulse: c.beatPulse ?? beat.beatPulse,
    fx: c.fx ?? [],
    actors: c.actors ?? [],
    props: c.props ?? [],
    _intent: c._intent,
  }));

  const specs = autoIndices.map(idx => {
    const eff = effectiveCuts[idx];
    const nextEff = effectiveCuts[idx + 1];
    const shot = shotCategoryOf(eff);
    const bounds = SHOT_BOUNDS[shot] ?? SHOT_BOUNDS.medium;
    const text = extractSpeechText(eff, beat);
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    const speechMin = words > 0 ? Math.max(12, Math.round(words * 5.5)) : 0;
    const actMin = actionMinFrames(eff);
    const hasAct = hasCutAction(eff);
    const hasMoodFx = hasCutMoodOrFx(eff, beat);
    const floor = Math.max(6, speechMin);
    const shotFloor = Math.max(bounds.min, speechMin);
    const softMin = Math.max(bounds.min, speechMin, Math.min(bounds.max, actMin));
    const softMax = hasAct || hasMoodFx ? Math.max(softMin, bounds.max) : Math.max(softMin, Math.min(bounds.max, 90));

    let target;
    if (words > 0) {
      target = Math.max(bounds.min, speechMin + 8);
    } else if (actMin > 0) {
      target = Math.max(bounds.min, Math.min(bounds.max, actMin + 6));
    } else if (hasAct) {
      target = Math.round((bounds.min + bounds.max) * 0.55);
    } else if (nextEff && startsOnAction(nextEff)) {
      target = Math.round(bounds.min + (Math.min(bounds.max, 90) - bounds.min) * 0.25);
    } else {
      target = Math.round((bounds.min + Math.min(bounds.max, 90)) * 0.45);
    }
    target = Math.max(softMin, Math.min(softMax, target));

    return { idx, floor, shotFloor, softMin, softMax, target, hasAct, hasMoodFx, cur: target };
  });

  const sumOf = key => specs.reduce((s, sp) => s + sp[key], 0);
  if (sumOf('cur') > autoBudget) {
    const totalCur = sumOf('cur');
    const totalShotFloor = sumOf('shotFloor');
    const totalFloor = sumOf('floor');
    if (totalShotFloor <= autoBudget) {
      const avail = autoBudget - totalShotFloor, span = Math.max(1, totalCur - totalShotFloor);
      for (const sp of specs) sp.cur = sp.shotFloor + Math.floor(avail * ((sp.cur - sp.shotFloor) / span));
    } else if (totalFloor <= autoBudget) {
      const avail = autoBudget - totalFloor, span = Math.max(1, totalCur - totalFloor);
      for (const sp of specs) sp.cur = sp.floor + Math.floor(avail * ((sp.cur - sp.floor) / span));
    } else {
      const hardMin = specs.length * 6;
      const avail = Math.max(0, autoBudget - hardMin), span = Math.max(1, totalCur - hardMin);
      for (const sp of specs) sp.cur = 6 + Math.floor(avail * ((sp.cur - 6) / span));
    }
  } else if (sumOf('cur') < autoBudget) {
    const maxTotal = sumOf('softMax');
    if (autoBudget <= maxTotal) {
      const need = autoBudget - sumOf('cur');
      const headroom = Math.max(1, maxTotal - sumOf('cur'));
      for (const sp of specs) {
        sp.cur += Math.floor(need * ((sp.softMax - sp.cur) / headroom));
      }
    } else {
      for (const sp of specs) sp.cur = sp.softMax;
      // Surplus exceeds softMax sum: keep static unexempt cuts <= 90f as long as exempt cuts or <90f siblings can absorb
      let extra = autoBudget - sumOf('cur');
      const exempt = specs.filter(sp => sp.hasAct || sp.hasMoodFx);
      if (exempt.length) {
        const preferred = exempt.filter(sp => sp.hasAct);
        const targets = preferred.length ? preferred : exempt;
        const each = Math.floor(extra / targets.length);
        for (const sp of targets) { sp.cur += each; extra -= each; }
        for (let k = 0; extra > 0; k++) { targets[k % targets.length].cur += 1; extra--; }
      } else {
        // Fill any static cut still under 90f up to 90f first before pushing anyone past 90f
        const cap90Room = specs.reduce((s, sp) => s + Math.max(0, 90 - sp.cur), 0);
        if (cap90Room > 0) {
          const fill = Math.min(extra, cap90Room);
          let used = 0;
          for (const sp of specs) {
            const room = Math.max(0, 90 - sp.cur);
            const add = Math.min(room, Math.floor(fill * (room / cap90Room)));
            sp.cur += add;
            used += add;
          }
          extra -= used;
          for (const sp of specs) {
            if (extra <= 0) break;
            if (sp.cur < 90) { sp.cur += 1; extra -= 1; }
          }
        }
        if (extra > 0) {
          const each = Math.floor(extra / specs.length);
          for (const sp of specs) { sp.cur += each; extra -= each; }
          for (let k = 0; extra > 0; k++) { specs[k % specs.length].cur += 1; extra--; }
        }
      }
    }
  }

  let rem = autoBudget - sumOf('cur');
  if (rem > 0) {
    const ranked = [...specs].sort((a, b) => ((b.softMax - b.cur) > 0 ? 1 : 0) - ((a.softMax - a.cur) > 0 ? 1 : 0) || (b.hasAct ? 1 : 0) - (a.hasAct ? 1 : 0) || (b.hasMoodFx ? 1 : 0) - (a.hasMoodFx ? 1 : 0));
    for (let k = 0; rem > 0; k++) {
      ranked[k % ranked.length].cur += 1;
      rem -= 1;
    }
  } else if (rem < 0) {
    const ranked = [...specs].sort((a, b) => (b.cur - b.floor) - (a.cur - a.floor));
    for (let k = 0; rem < 0 && k < specs.length * 12; k++) {
      const sp = ranked[k % ranked.length];
      if (sp.cur > sp.floor) { sp.cur -= 1; rem += 1; }
    }
    for (let k = 0; rem < 0 && k < specs.length * 12; k++) {
      const sp = ranked[k % ranked.length];
      if (sp.cur > 6) { sp.cur -= 1; rem += 1; }
    }
  }

  for (const sp of specs) out[sp.idx] = sp.cur;
  return out;
}
