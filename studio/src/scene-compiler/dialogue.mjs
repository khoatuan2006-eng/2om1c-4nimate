// Dialogue: which words a cut speaks, when each chunk is on screen (narration timing), where its bubble goes
// (speaker anchor, free corridor, faces and other bubbles via bubble-solver) and the subtitle cues of the scene.
import { bubbleBox, faceBox, solveBubble } from './bubble-solver.mjs';
import { MANGA_PANEL_BOXES } from './constants.mjs';
import { computeReadableSpeechSpans, extractQuotedDialogueSegments, locateQuoteSpan, splitSpeechChunks, splitSubtitleSegments } from '../composition/fx-presets.mjs';
import { detectCjk, getTypographyPreset, panelTypographyRole, splitSubtitleForV2, wrapVietnamese } from '../typography/index.mjs';
import { readEpisodeSubtitleTimings, wordsForSubtitleCue } from '../typography/episode-timings.mjs';

const isTypographyV2 = plan => plan?.stage?.typography === 'v2';

/** Frame window of a beat and of its narration audio; `spanToAudioFrames` maps a quote ratio span into frames. */
export function beatWindow(beat, beatCuts, beatCue) {
  const beatFrom = beatCuts[0].from, beatTo = beatCuts.at(-1).to;
  const beatAudioStart = beatCue ? beatCue.from : beatFrom, beatAudioEnd = beatCue ? beatCue.to : beatTo;
  const spanToAudioFrames = (startRatio, endRatio, winFrom, winTo) => {
    const audioFrom = beatAudioStart + Math.round((beatAudioEnd - beatAudioStart) * startRatio);
    let audioTo = beatAudioStart + Math.round((beatAudioEnd - beatAudioStart) * endRatio);
    if (endRatio >= 0.96 && winTo === beatTo) audioTo = beatTo;
    return [Math.max(winFrom, audioFrom), Math.min(winTo, audioTo)];
  };
  return { beatFrom, beatTo, beatAudioStart, beatAudioEnd, spanToAudioFrames, beatQuotedSegs: extractQuotedDialogueSegments(beat.quote).filter(s => s.quoted) };
}

/** Beat-level speech spread over all cuts of the beat (only when no cut declares its own speech). */
export function beatSpeech(beat) {
  const hasCutSpeech = Boolean(beat.cuts?.some(c => c.speech !== undefined));
  return (beat.cuts?.length && !hasCutSpeech && beat.speech)
    ? (typeof beat.speech === 'string' ? { text: beat.speech } : beat.speech)
    : null;
}

/** The speech of one cut and who says it. */
export function cutSpeech(cut, beatSpeechSpec) {
  const speechSpec = cut.speech
    ? (typeof cut.speech === 'string' ? { text: cut.speech } : cut.speech)
    : (!beatSpeechSpec && cut.panel && typeof cut.panel === 'object' && cut.panel.style === 'speech' ? cut.panel : null);
  const effectiveSpeech = speechSpec ?? beatSpeechSpec;
  const speechWho = (typeof cut.speech === 'object' ? cut.speech?.who : null)
    ?? (typeof cut.panel === 'object' ? cut.panel?.speaker : null)
    ?? (typeof beatSpeechSpec === 'object' ? beatSpeechSpec?.who : null)
    ?? cut.speaker
    ?? null;
  return { speechSpec, effectiveSpeech, speechWho, speechExcited: Boolean(effectiveSpeech?.variant === 'shout') };
}

/** Frame spans in which a speaking actor's mouth moves; null = the whole cut. */
export function talkSpans(b, actor, effectiveSpeech, from, to) {
  const { beat, beatQuotedSegs, spanToAudioFrames } = b;
  if (effectiveSpeech?.fromQuote && beatQuotedSegs.length) {
    return beatQuotedSegs
      .map(seg => spanToAudioFrames(seg.startRatio, seg.endRatio, from, to))
      .filter(([a, b]) => b - a >= 6);
  } else if (effectiveSpeech?.text && beatQuotedSegs.length) {
    const loc = locateQuoteSpan(beat.quote, effectiveSpeech.text);
    if (loc) {
      const [a, b] = spanToAudioFrames(loc.startRatio, loc.endRatio, from, to);
      return b - a >= 6 ? [[a, b]] : [];
    }
  } else if (actor.speaking && beatQuotedSegs.length && beatQuotedSegs.reduce((s, seg) => s + (seg.endRatio - seg.startRatio), 0) < 0.92) {
    return beatQuotedSegs
      .map(seg => spanToAudioFrames(seg.startRatio, seg.endRatio, from, to))
      .filter(([a, b]) => b - a >= 6);
  }
  return null;
}

/** Readable chunk spans of a speech inside a frame window, aligned to the narration when the words are located. */
function speechTurnSpans(plan, b, spec, windowFrom, windowTo) {
  const { beat, spanToAudioFrames } = b;
  const segInputs = spec.chunks?.length
    ? [{ rawText: spec.chunks.join(' '), presetChunks: spec.chunks, located: locateQuoteSpan(beat.quote, spec.chunks.join(' ')) }]
    : spec.fromQuote
      ? extractQuotedDialogueSegments(beat.quote).map(seg => ({
          rawText: seg.text,
          quoted: seg.quoted,
          startRatio: seg.startRatio,
          endRatio: seg.endRatio,
        }))
      : [{ rawText: spec.text, located: locateQuoteSpan(beat.quote, spec.text) }];

  const turnSpans = [];
  for (let itemIdx = 0; itemIdx < segInputs.length; itemIdx++) {
    const item = segInputs[itemIdx];
    const rawChunks = item.presetChunks ?? splitSpeechChunks(item.rawText, spec.maxChars ?? 78);
    if (!rawChunks.length || windowTo <= windowFrom) continue;
    let sFrom = windowFrom, sTo = windowTo;
    if (spec.fromQuote && !item.presetChunks) {
      if (item.quoted) {
        const [iFrom, iTo] = spanToAudioFrames(item.startRatio, item.endRatio, windowFrom, windowTo);
        if (iTo - iFrom < 4) continue;
        sFrom = iFrom;
        sTo = iTo;
      }
    } else if (item.located) {
      const [iFrom, iTo] = spanToAudioFrames(item.located.startRatio, item.located.endRatio, windowFrom, windowTo);
      if (iTo - iFrom >= Math.max(12, rawChunks.length * 6)) {
        sFrom = iFrom;
        sTo = iTo;
      }
    }
    if (sTo <= sFrom) continue;
    const maxHoldTo = itemIdx === segInputs.length - 1 ? windowTo : sTo;
    turnSpans.push(...computeReadableSpeechSpans(rawChunks, sFrom, sTo, {
      fps: plan.timing?.fps ?? 30,
      minChunkFrames: 42,
      holdTailFrames: 14,
      gapFrames: 2,
      windowMaxTo: maxHoldTo,
    }));
  }
  const totalTurns = turnSpans.length;
  turnSpans.forEach((sp, ti) => {
    sp.turnIndex = ti;
    sp.turnTotal = totalTurns;
  });
  return turnSpans;
}

/** Tail tip of an anchored bubble: from its side toward the mouth, or down from above the head. */
function tailTip({ left, top, bubbleW, mouthX, mouthY, headTopY }) {
  if (left + bubbleW <= mouthX - 110) return [Math.round(Math.max(left + bubbleW + 24, Math.min(mouthX - 142, left + bubbleW + 38))), Math.round(mouthY)];
  if (left >= mouthX + 110) return [Math.round(Math.min(left - 24, Math.max(mouthX + 142, left - 38))), Math.round(mouthY)];
  return [mouthX, Math.round(Math.max(top + 100, headTopY - 24))];
}

/** Geometry of one bubble for one cut stage (screen space): anchor on the speaker, keep clear of others, then C6 pass. */
function placeBubble(ctx, { spec, st, span, subFrom, subTo }) {
  const { plan, panels } = ctx;
  const targetWho = spec.who ?? spec.speaker ?? st.cut.speaker
    ?? (st.focusSet?.size === 1 ? [...st.focusSet][0] : st.cutActorLayers.find(a => !a.dimmed && !a.isOtsShoulder)?.who ?? st.cutActorLayers[0]?.who);
  let mouthX, headTopY, mouthY, isCloseHead = false, speakerObj = null, anchored = false;
  if (spec.prop) {
    const propObj = st.cutPropPlacements.find(p => p.id === spec.prop);
    if (propObj) {
      mouthX = Math.max(180, Math.min(1740, Math.round(propObj.x)));
      headTopY = Math.round(propObj.y - propObj.h);
      mouthY = Math.round(Math.max(120, Math.min(720, propObj.y - propObj.h * 0.68)));
      isCloseHead = headTopY < 185;
      anchored = true;
    }
  } else {
    speakerObj = (targetWho ? st.cutActorLayers.find(a => a.who === targetWho && !a.isOtsShoulder) : null)
      ?? (!spec.who && !spec.speaker ? st.cutActorLayers.find(a => !a.isOtsShoulder) : null);
    if (speakerObj) {
      mouthX = Math.max(180, Math.min(1740, Math.round(speakerObj.x)));
      const speakerH = speakerObj.h ?? 750;
      headTopY = Math.round(speakerObj.y - speakerH);
      mouthY = Math.round(Math.max(120, Math.min(720, speakerObj.y - speakerH * 0.78)));
      isCloseHead = headTopY < 185 || speakerObj.framing === 'portrait' || Boolean(st.otsShoulderSide);
      anchored = true;
    }
  }
  if (!anchored) {
    mouthX = spec.side === 'left' ? 560 : spec.side === 'right' ? 1360 : 960;
    headTopY = 250;
    mouthY = 380;
  }
  const otherEntities = [
    ...st.cutActorLayers
      .filter(a => !a.isOtsShoulder && (spec.prop ? true : a.who !== targetWho))
      .map(a => ({ x: a.x, halfW: 115 })),
    ...st.cutPropPlacements
      .filter(p => p.h >= (p.held ? 240 : 380) && p.id !== spec.prop)
      .map(p => ({ x: p.x, halfW: Math.min(260, Math.round(p.h * 0.36)) })),
  ];
  const castMeta = !spec.prop && targetWho ? plan.cast[targetWho] : null;
  // E4: bubbles carry no speaker name; only an explicit speech.title (e.g. an off-screen prop voice) shows one
  const resolvedTitle = typeof spec.title === 'string' && spec.title.trim() ? spec.title : null;
  const resolvedColor = spec.color ?? castMeta?.color ?? null;

  const maxLen = span.text.length;
  const hasOthers = anchored && !st.otsShoulderSide && otherEntities.length > 0;
  const rawW = maxLen <= 28 ? maxLen * 17 + 84 : Math.round((maxLen / 2) * 19 + 110);
  const maxAllowedW = st.otsShoulderSide ? 500 : hasOthers ? 540 : 620;
  let bubbleW = Math.min(maxAllowedW, Math.max(340, rawW));
  let left;
  let top;
  const MIN_L = 64, MAX_R = 1856;

  if (!anchored) {
    if (spec.side) {
      left = spec.side === 'left' ? MIN_L : spec.side === 'right' ? MAX_R - bubbleW : Math.round(960 - bubbleW / 2);
    } else if (otherEntities.length > 0) {
      const minOX = Math.min(...otherEntities.map(o => o.x - o.halfW));
      const maxOX = Math.max(...otherEntities.map(o => o.x + o.halfW));
      const openLeft = minOX - 55 - MIN_L;
      const openRight = MAX_R - (maxOX + 55);
      if (openRight >= openLeft && openRight >= 340) {
        bubbleW = Math.min(bubbleW, Math.max(340, Math.floor(openRight)));
        left = MAX_R - bubbleW;
      } else if (openLeft >= 340) {
        bubbleW = Math.min(bubbleW, Math.max(340, Math.floor(openLeft)));
        left = MIN_L;
      } else {
        left = Math.round(960 - bubbleW / 2);
      }
    } else {
      left = Math.round(960 - bubbleW / 2);
    }
    top = 46;
  } else if (st.otsShoulderSide === 'left') {
    left = Math.max(MIN_L, Math.min(MAX_R - bubbleW, Math.round(mouthX - 200 - bubbleW)));
    top = Math.max(46, Math.min(190, Math.round(mouthY - 210)));
  } else if (st.otsShoulderSide === 'right') {
    left = Math.max(MIN_L, Math.min(MAX_R - bubbleW, Math.round(mouthX + 200)));
    top = Math.max(46, Math.min(190, Math.round(mouthY - 210)));
  } else if (hasOthers && !spec.side) {
    const leftOthers = otherEntities.filter(o => o.x < mouthX - 40);
    const rightOthers = otherEntities.filter(o => o.x > mouthX + 40);
    const safeMinLeft = leftOthers.length ? Math.max(...leftOthers.map(o => o.x + o.halfW + 38)) : MIN_L;
    const safeMaxRight = rightOthers.length ? Math.min(...rightOthers.map(o => o.x - o.halfW - 38)) : MAX_R;
    const corridorW = Math.max(0, safeMaxRight - safeMinLeft);

    if (isCloseHead) {
      const faceClear = 188;
      const gapLeft = Math.max(0, (mouthX - faceClear) - safeMinLeft);
      const gapRight = Math.max(0, safeMaxRight - (mouthX + faceClear));
      if (gapLeft >= 310 && gapLeft >= gapRight) {
        bubbleW = Math.min(bubbleW, Math.floor(gapLeft));
        left = Math.round(Math.max(safeMinLeft, mouthX - faceClear - bubbleW));
        top = Math.max(54, Math.min(205, Math.round(mouthY - 205)));
      } else if (gapRight >= 310) {
        bubbleW = Math.min(bubbleW, Math.floor(gapRight));
        left = Math.round(Math.min(safeMaxRight - bubbleW, mouthX + faceClear));
        top = Math.max(54, Math.min(205, Math.round(mouthY - 205)));
      } else {
        if (corridorW >= 320) bubbleW = Math.min(bubbleW, Math.floor(corridorW));
        const desired = mouthX >= 960 ? mouthX - bubbleW * 0.55 : mouthX - bubbleW * 0.45;
        left = Math.round(Math.max(safeMinLeft, Math.min(safeMaxRight - bubbleW, desired)));
        left = Math.max(MIN_L, Math.min(MAX_R - bubbleW, left));
        top = 34;
      }
    } else {
      if (corridorW >= 320) bubbleW = Math.min(bubbleW, Math.floor(corridorW));
      const desired = mouthX < 760
        ? mouthX - bubbleW * 0.36
        : mouthX > 1160
          ? mouthX - bubbleW * 0.64
          : mouthX - bubbleW * 0.50;
      left = Math.round(Math.max(safeMinLeft, Math.min(safeMaxRight - bubbleW, desired)));
      left = Math.max(MIN_L, Math.min(MAX_R - bubbleW, left));
      top = Math.max(26, Math.min(200, Math.round(headTopY - 190)));
    }
  } else if (isCloseHead) {
    const onLeft = spec.side ? spec.side === 'left' : mouthX >= 960;
    left = onLeft
      ? Math.max(MIN_L, Math.min(MAX_R - bubbleW, Math.round(mouthX - 205 - bubbleW)))
      : Math.max(MIN_L, Math.min(MAX_R - bubbleW, Math.round(mouthX + 205)));
    top = Math.max(54, Math.min(205, Math.round(mouthY - 210)));
  } else {
    const frac = spec.side === 'left' ? 0.72 : spec.side === 'right' ? 0.28 : mouthX < 760 ? 0.34 : mouthX > 1160 ? 0.66 : 0.50;
    left = Math.max(MIN_L, Math.min(MAX_R - bubbleW, Math.round(mouthX - bubbleW * frac)));
    top = Math.max(26, Math.min(200, Math.round(headTopY - 190)));
  }
  let tailTipX = null, tailTipY = null;
  if (anchored) [tailTipX, tailTipY] = tailTip({ left, top, bubbleW, mouthX, mouthY, headTopY });
  // Preserve the emote cue from the initial placement before the C6 adjustment.
  const bubbleSide = left + bubbleW / 2 <= mouthX ? 'left' : 'right';
  // C6: final 2D pass — move the bubble (never a character) off every visible face and concurrent bubble
  {
    const faces = st.cutActorLayers.filter(a => !a.isOtsShoulder && Number.isFinite(a.x) && Number.isFinite(a.y)).map(faceBox);
    const others = panels.filter(pn => pn.style === 'speech' && pn.from < subTo && pn.to > subFrom && Number.isFinite(pn.left)).map(pn => bubbleBox({ left: pn.left, top: pn.top, width: pn.width, text: pn.text }));
    // A manga inset in this cut is an obstacle too: a bubble under it is unreadable (probe L5).
    for (const mp of st.cut?.mangaPanels ?? []) { const bx = MANGA_PANEL_BOXES[mp.side ?? 'left']; if (bx) others.push({ x0: bx[0], y0: bx[1], x1: bx[2], y1: bx[3] }); }
    const solved = solveBubble({ left, top, width: bubbleW, text: span.text }, faces, others);
    if (solved.moved) {
      left = solved.left; top = solved.top;
      if (anchored && tailTipX !== null) [tailTipX, tailTipY] = tailTip({ left, top, bubbleW, mouthX, mouthY, headTopY });
    }
  }
  return { resolvedTitle, resolvedColor, mouthX, left, top, bubbleW, tailTipX, tailTipY, anchored, speakerObj, bubbleSide };
}

/** Speech bubbles of one spec over a window that may span several cuts (one bubble per chunk per overlapping cut). */
export function emitSpeechPanels(ctx, b, { spec, windowFrom, windowTo, stages, idPrefix, seedBase }) {
  const turnSpans = speechTurnSpans(ctx.plan, b, spec, windowFrom, windowTo);
  if (!turnSpans.length) return;
  const multiCut = stages.length > 1;
  let segCounter = 0;
  for (const span of turnSpans) {
    const overlapping = stages.filter(st => st.to > span.from && st.from < span.to);
    const rawTargets = overlapping.length ? overlapping : [stages[0]];
    const hasRealSeg = overlapping.length > 1 && rawTargets.some(st => Math.min(span.to, st.to) - Math.max(span.from, st.from) >= 4);
    for (const st of rawTargets) {
      const subFrom = overlapping.length ? Math.max(span.from, st.from) : span.from;
      const subTo = overlapping.length ? Math.min(span.to, st.to) : span.to;
      if (hasRealSeg && subTo - subFrom < 4) continue;
      const g = placeBubble(ctx, { spec, st, span, subFrom, subTo });
      const speakerLayerId = g.speakerObj?.layer ?? null;
      if (speakerLayerId && !ctx.bubbleSideByLayer.has(speakerLayerId)) ctx.bubbleSideByLayer.set(speakerLayerId, g.bubbleSide);
      let panelText = span.text;
      if (isTypographyV2(ctx.plan)) {
        const variant = spec.variant ?? 'normal';
        const preset = getTypographyPreset(panelTypographyRole('speech', variant));
        const innerW = Math.max(80, g.bubbleW - preset.padX * 2);
        const lines = wrapVietnamese(span.text, innerW, preset);
        panelText = lines.join('\n');
        const cjk = detectCjk(span.text, { cut: `${b.beat.id}.${st.ci + 1}`, id: idPrefix });
        if (cjk) ctx.planWarnings.push(`[${cjk.code}] ${idPrefix}: ${cjk.message}`);
        if (g.resolvedTitle) {
          const cjkTitle = detectCjk(g.resolvedTitle, { cut: `${b.beat.id}.${st.ci + 1}`, id: idPrefix });
          if (cjkTitle) ctx.planWarnings.push(`[${cjkTitle.code}] ${idPrefix} title: ${cjkTitle.message}`);
        }
      }
      ctx.panels.push({
        id: multiCut ? `${idPrefix}-speech-${span.turnIndex}-${segCounter++}` : `${idPrefix}-speech-${span.turnIndex}`,
        from: subFrom,
        to: subTo,
        title: g.resolvedTitle,
        ...(g.resolvedColor ? { speakerColor: g.resolvedColor } : {}),
        text: panelText,
        style: 'speech',
        variant: spec.variant ?? 'normal',
        ...(isTypographyV2(ctx.plan) ? { typography: 'v2' } : {}),
        highlightWords: spec.highlightWords ?? false, // karaoke word highlight is opt-in (user: bỏ kiểu karaoke)
        side: spec.side ?? (g.mouthX >= 960 ? 'right' : 'left'),
        left: g.left,
        top: g.top,
        width: g.bubbleW,
        tailTipX: g.tailTipX,
        tailTipY: g.tailTipY,
        noTail: !g.anchored,
        speakerLayerId,
        turnIndex: span.turnIndex,
        turnTotal: span.turnTotal,
        seed: seedBase + span.turnIndex * 3 + 3,
      });
    }
  }
}

/** What dialogue sees of a cut: cast and props in screen space (projected through the cut camera under lockedStage). */
export function cutStage(c) {
  const { ci, from, to, otsShoulderSide, focusSet, cut, locked, cutActorLayers, cutPropPlacements, px, py, ps } = c;
  const inView = e => e.x > -60 && e.x < 1980;
  return {
    ci, from, to, otsShoulderSide, focusSet, cut,
    cutActorLayers: locked ? cutActorLayers.map(a => ({ ...a, x: px(a.x), y: py(a.y), h: ps(a.h) })).filter(inView) : cutActorLayers,
    cutPropPlacements: locked ? cutPropPlacements.map(p => ({ ...p, x: px(p.x), y: py(p.y), h: ps(p.h) })) : cutPropPlacements,
  };
}

/** The cut's own speech bubbles, or its caption/system panel. */
export function emitCutDialogue(ctx, b, c) {
  const { plan, panels } = ctx, { beat, bi } = b, { cut, ci, from, to, speechSpec } = c;
  const stage = cutStage(c);
  b.beatCutStages.push(stage);
  if (speechSpec) {
    emitSpeechPanels(ctx, b, {
      spec: speechSpec,
      windowFrom: from,
      windowTo: to,
      stages: [stage],
      idPrefix: `${plan.id}-${beat.id}-c${ci}`,
      seedBase: bi * 17 + ci * 5,
    });
  } else if (cut.panel) {
    const spec = typeof cut.panel === 'string' ? { text: cut.panel } : cut.panel;
    const style = spec.style ?? 'system';
    let panelText = spec.text;
    if (isTypographyV2(plan)) {
      const preset = getTypographyPreset(panelTypographyRole(style, spec.variant ?? 'normal'));
      const boxW = spec.width ?? 880;
      panelText = wrapVietnamese(spec.text, Math.max(80, boxW - preset.padX * 2), preset).join('\n');
      const cjk = detectCjk(spec.text, { cut: `${beat.id}.${ci + 1}` });
      if (cjk) ctx.planWarnings.push(`[${cjk.code}] ${beat.id}.${ci + 1}: ${cjk.message}`);
    }
    panels.push({
      id: `${plan.id}-${beat.id}-c${ci}-panel`,
      from,
      to,
      title: spec.title ?? null,
      text: panelText,
      side: spec.side ?? 'right',
      style,
      seed: bi * 17 + ci * 5 + 3,
      ...(isTypographyV2(plan) ? { typography: 'v2' } : {}),
    });
  }
}

/** Beat-level speech, after every cut of the beat is staged. */
export function emitBeatDialogue(ctx, b) {
  const { beat, bi, beatSpeechSpec, beatCutStages, beatFrom, beatTo } = b;
  if (!beatSpeechSpec || !beatCutStages.length) return;
  emitSpeechPanels(ctx, b, {
    spec: beatSpeechSpec,
    windowFrom: beatFrom,
    windowTo: beatTo,
    stages: beatCutStages,
    idPrefix: `${ctx.plan.id}-${beat.id}`,
    seedBase: bi * 17,
  });
}

/** Subtitle cues: narration cues when timed, else one cue per beat; speaker name/color only on quoted speech. */
export function subtitleCues(plan, cues, beats) {
  if (plan.captions?.hidden === true) return [];
  const baseCues = (cues.length ? cues : beats).map((entry, bi) => {
    const b = plan.beats[bi];
    const beatSp = typeof b?.speech === 'object' ? b.speech : null;
    const cutSp = (b?.cuts ?? []).map(c => (typeof c.speech === 'object' ? c.speech : null)).find(Boolean) ?? null;
    const spAlias = b?.speaker ?? beatSp?.who ?? (b?.cuts ?? []).find(c => c.speaker)?.speaker ?? cutSp?.who ?? null;
    const castInfo = spAlias ? plan.cast[spAlias] : null;
    const hasQuotedSpeech = extractQuotedDialogueSegments(b?.quote).some(s => s.quoted);
    const speakerName = hasQuotedSpeech ? (beatSp?.title ?? cutSp?.title ?? castInfo?.name ?? null) : null;
    const speakerColor = hasQuotedSpeech ? (beatSp?.color ?? cutSp?.color ?? castInfo?.color ?? null) : null;
    return {
      ...(cues.length ? structuredClone(entry) : { cueId: `${plan.id}-${entry.id}`, from: entry.from, to: entry.to, text: entry.quote }),
      ...(speakerName ? { speakerName } : {}),
      ...(speakerColor ? { speakerColor } : {}),
      ...(b?.highlightColor ? { highlightColor: b.highlightColor } : {}),
    };
  });
  if (!isTypographyV2(plan)) return baseCues;
  const fps = plan.timing?.fps ?? 30;
  const episodeTimings = cues.length ? readEpisodeSubtitleTimings(plan) : null;
  const out = [];
  for (const cue of baseCues) {
    const { words, ...q } = cue;
    const segs = splitSubtitleForV2(q.text ?? '', { from: q.from, to: q.to, fps, words: wordsForSubtitleCue(plan, cue, episodeTimings) });
    segs.forEach((seg, si) => {
      const legacy = seg.text.includes('\n') ? null : splitSubtitleSegments(seg.text, 84);
      // Remotion's shared subtitle splitter treats an explicit newline as prewrapped.
      const text = legacy && (legacy.length !== 1 || legacy[0].text !== seg.text) ? `${seg.text}\n` : seg.text;
      out.push({
        ...q,
        cueId: segs.length > 1 ? `${q.cueId}-t${si}` : q.cueId,
        from: seg.from,
        to: seg.to,
        text,
        timingSource: seg.timingSource,
        typography: 'v2',
      });
    });
  }
  return out;
}
