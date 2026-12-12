// CLI for P2.3 Rhythm Engine:
//   node visual-editor/rhythm/cli.mjs --stats
//   node visual-editor/rhythm/cli.mjs --scene <path> [--bpm=120]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSnapshot, SNAPSHOT_DIR } from '../compiler-snapshot.mjs';
import { expandBeatCuts } from '../scene-compiler/beats.mjs';
import { migrateScenePlan } from '../scene-compiler/migrations.mjs';
import { analyzeSceneRhythm, suggestCutLengths } from './index.mjs';

export function compareAutoRatio() {
  const { scenes } = loadSnapshot(SNAPSHOT_DIR);
  const tally = list => {
    let totalCuts = 0;
    let totalFrames = 0;
    let tooLongAll = 0;
    let tooLongUnexempt = 0;
    let tooShort = 0;
    let startsOnActionCount = 0;
    const byShot = { wide: [], medium: [], close: [], insert: [] };
    for (const { plan, cues } of list) {
      const res = analyzeSceneRhythm(plan, { cues, fps: 30 });
      totalFrames += res.totalFrames;
      for (const c of res.cuts) {
        totalCuts++;
        (byShot[c.shot] ??= []).push(c.frames);
        if (c.tooLong) tooLongAll++;
        if (c.tooLong && !c.exemptLong) tooLongUnexempt++;
        if (c.tooShort) tooShort++;
        if (c.startsOnAction) startsOnActionCount++;
      }
    }
    return {
      totalCuts,
      totalFrames,
      tooLongAll,
      tooLongUnexempt,
      tooShort,
      startsOnActionCount,
      byShot: Object.fromEntries(Object.entries(byShot).map(([k, v]) => [k, dist(v)])),
    };
  };

  const beforePlans = scenes.map(({ name, fixture }) => ({
    name,
    plan: migrateScenePlan(fixture.plan).plan,
    cues: fixture.cues ?? [],
  }));
  const afterPlans = beforePlans.map(({ name, plan, cues }) => ({
    name,
    cues,
    plan: {
      ...plan,
      beats: (plan.beats ?? []).map(b => (
        Array.isArray(b.cuts) && b.cuts.length
          ? { ...b, cuts: b.cuts.map(c => ({ ...c, ratio: 'auto' })) }
          : b
      )),
    },
  }));
  const before = tally(beforePlans);
  const after = tally(afterPlans);
  let multiCutBeats = 0, exactBeatSumMatch = 0;
  for (let si = 0; si < beforePlans.length; si++) {
    const bp = beforePlans[si].plan, ap = afterPlans[si].plan;
    for (let bi = 0; bi < (bp.beats ?? []).length; bi++) {
      if (!Array.isArray(bp.beats[bi].cuts) || !bp.beats[bi].cuts.length) continue;
      multiCutBeats++;
      const sumBefore = expandBeatCuts(bp.beats[bi]).reduce((s, c) => s + c.frames, 0);
      const sumAfter = expandBeatCuts(ap.beats[bi]).reduce((s, c) => s + c.frames, 0);
      if (sumBefore === sumAfter) exactBeatSumMatch++;
    }
  }
  return { scenes: scenes.length, multiCutBeats, exactBeatSumMatch, before, after };
}

function pct(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}

function dist(values) {
  const s = [...values].sort((a, b) => a - b);
  return {
    count: s.length,
    min: s[0] ?? 0,
    p25: pct(s, 0.25),
    p50: pct(s, 0.5),
    p75: pct(s, 0.75),
    p90: pct(s, 0.9),
    max: s[s.length - 1] ?? 0,
  };
}

export function runStats() {
  const { scenes } = loadSnapshot(SNAPSHOT_DIR);
  const byShot = { wide: [], medium: [], close: [], insert: [] };
  const framesPerChar = [];
  const framesPerWord = [];
  const tooShort = [];
  const tooLong = [];
  let totalCuts = 0;
  let speechCuts = 0;
  let cueAudioCount = 0;
  let estimatedAudioCount = 0;
  let actionStarts = 0;

  for (const { name, fixture } of scenes) {
    const { plan } = migrateScenePlan(fixture.plan);
    const res = analyzeSceneRhythm(plan, { cues: fixture.cues ?? [], fps: 30 });
    for (const c of res.cuts) {
      totalCuts++;
      (byShot[c.shot] ??= []).push(c.frames);
      if (c.startsOnAction) actionStarts++;
      if (c.hasSpeech) {
        speechCuts++;
        if (c.audioSource === 'cue-audio') cueAudioCount++;
        else estimatedAudioCount++;
        const refFrames = c.audioFrames ?? c.frames;
        if (c.speechChars > 0) framesPerChar.push(+(refFrames / c.speechChars).toFixed(2));
        if (c.speechWords > 0) framesPerWord.push(+(refFrames / c.speechWords).toFixed(2));
      }
      if (c.tooShort) tooShort.push({ scene: name, ...c });
      if (c.tooLong) tooLong.push({ scene: name, ...c });
    }
  }

  return {
    scenes: scenes.length,
    totalCuts,
    byShot: Object.fromEntries(Object.entries(byShot).map(([k, v]) => [k, dist(v)])),
    speech: {
      speechCuts,
      cueAudioCount,
      estimatedAudioCount,
      framesPerChar: dist(framesPerChar),
      framesPerWord: dist(framesPerWord),
    },
    tooShortCount: tooShort.length,
    tooShortExamples: tooShort.slice(0, 5),
    tooLongCount: tooLong.length,
    tooLongExamples: tooLong.slice(0, 5),
    actionStarts,
    bgmBeatStatus: 'Không có dữ liệu BPM/beat trong preset âm thanh hay semantic-registry.json (không tự phân tích file audio).',
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const sceneIdx = process.argv.indexOf('--scene');
  if (process.argv.includes('--compare-auto')) {
    const r = compareAutoRatio();
    console.log(JSON.stringify(r, null, 2));
  } else if (sceneIdx !== -1 && process.argv[sceneIdx + 1]) {
    const raw = JSON.parse(readFileSync(resolve(process.argv[sceneIdx + 1]), 'utf8'));
    const planInput = raw.plan ?? raw;
    const { plan } = migrateScenePlan(planInput);
    const bpmArg = process.argv.find(a => a.startsWith('--bpm='));
    const bpm = bpmArg ? Number(bpmArg.split('=')[1]) : null;
    const suggestions = suggestCutLengths(plan, { cues: raw.cues ?? [], bpm });
    console.log(`Rhythm suggestions for ${plan.id ?? process.argv[sceneIdx + 1]} (${suggestions.length} cuts${bpm ? `, ${bpm} BPM` : ''}):`);
    for (const s of suggestions) {
      const jl = (s.audioLeadFrames || s.audioTailFrames) ? ` [J:${s.audioLeadFrames}f L:${s.audioTailFrames}f]` : '';
      console.log(`  ${s.label} (${s.shot}): ${s.current}f -> ${s.suggested}f [${s.min}..${s.max}]${jl} — ${s.reasons.join('; ')}`);
    }
  } else {
    const r = runStats();
    console.log(`Rhythm stats over ${r.scenes} scenes · totalCuts=${r.totalCuts} · startsOnAction=${r.actionStarts}`);
    console.log('\nBy shot:', JSON.stringify(r.byShot, null, 2));
    console.log('\nSpeech:', JSON.stringify(r.speech, null, 2));
    console.log(`\nToo short (${r.tooShortCount}):`);
    for (const ex of r.tooShortExamples) console.log(`  - ${ex.scene} ${ex.label}: ${ex.frames}f, ${ex.speechWords} words`);
    console.log(`\nToo long (${r.tooLongCount}):`);
    for (const ex of r.tooLongExamples) console.log(`  - ${ex.scene} ${ex.label}: ${ex.frames}f (${ex.shot}, no action)`);
    console.log(`\nBGM beat grid: ${r.bgmBeatStatus}`);
  }
}
