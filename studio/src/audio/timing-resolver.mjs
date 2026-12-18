// Timing Resolver: resolves beat durations and audio cues for a scene plan.
// Supports two modes on the same declarative plan:
//   - 'auto-tts' (production default): prepares/measures each beat's quote via narration-cache (TTS + ffprobe)
//     and derives exact frame counts (+ padFrames, default 12f at 30fps) plus CreatedScene audio cues.
//   - 'draft': uses explicit beat.frames or estimates duration from quote word count without calling TTS.
//   - 'timing-lock': reads durations + prepared audio paths from a timing-lock.json written by pipeline stage 3, so
//     visual-only edits never call the TTS provider again. Beat quotes are hashed; a changed quote is rejected.
// Every beat may also carry pauseBefore/pauseAfter (0–45f) of dramatic silence around its narration.
import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {prepareNarration} from './narration-cache.mjs';
import {mediaRoot} from '../../../projects/src/project-store.mjs';

export const DEFAULT_FPS=30;
export const DEFAULT_PAD_FRAMES=12;
export const DEFAULT_VOICE_ID='voice.capcut.mai.v1';
export const DEFAULT_SPEED=1;
export const MAX_PAUSE_FRAMES=45;
export const TIMING_MODES=Object.freeze(['draft','auto-tts','timing-lock']);
export const TIMING_LOCK_VERSION=1;

export const quoteDigest=quote=>createHash('sha256').update(String(quote??'').normalize('NFC')).digest('hex');
const pauseOf=(beat,lockEntry,key)=>{
  const v=beat[key]??lockEntry?.[key]??0;
  if(!Number.isInteger(v)||v<0||v>MAX_PAUSE_FRAMES)throw Error(`Kế hoạch cảnh: beat ${beat.id}.${key} cần số nguyên 0–${MAX_PAUSE_FRAMES}`);
  return v;
};

/** Read and structurally verify a timing-lock.json file. */
export function loadTimingLock(file,{baseDir=process.cwd()}={}){
  const path=resolve(baseDir,file);
  if(!existsSync(path))throw Error(`Kế hoạch cảnh: không thấy timing-lock "${path}" (chạy pipeline/stage3-timing.mjs trước)`);
  let lock;
  try{lock=JSON.parse(readFileSync(path,'utf8').replace(/^﻿/,''));}catch(e){throw Error(`Kế hoạch cảnh: timing-lock không phải JSON hợp lệ: ${e.message}`);}
  if(!lock||lock.version!==TIMING_LOCK_VERSION||!lock.beats||typeof lock.beats!=='object'||Array.isArray(lock.beats))throw Error(`Kế hoạch cảnh: timing-lock cần version ${TIMING_LOCK_VERSION} và beats{}`);
  return lock;
}

/** Estimate a readable draft duration (45-90f at 30fps) when beat.frames is omitted in draft mode. */
export function estimateDraftFrames(quote,fps=DEFAULT_FPS){
  const words=String(quote??'').trim().split(/\s+/).filter(Boolean).length;
  const seconds=Math.max(1.5,Math.min(3.0,words*0.32+0.6));
  return Math.round(seconds*fps);
}

/**
 * Resolve beat frames and audio cues for a scene plan.
 * Returns { plan: resolvedPlanWithFrames, cues, timingMode, duration }.
 */
export async function resolvePlanTiming(plan,{prepareAudio=prepareNarration,readLock=loadTimingLock,mediaDirectory=mediaRoot}={}){
  const cfg=plan.timing??{mode:'draft'};
  const mode=cfg.mode??'draft';
  if(!TIMING_MODES.includes(mode))throw Error('Kế hoạch cảnh: timing.mode phải là draft, auto-tts hoặc timing-lock');
  const lock=mode==='timing-lock'?readLock(cfg.lockFile??(()=>{throw Error('Kế hoạch cảnh: timing.mode timing-lock cần timing.lockFile');})()):null;
  const fps=cfg.fps??DEFAULT_FPS;
  const padFrames=cfg.padFrames??DEFAULT_PAD_FRAMES;
  const voiceId=cfg.voiceId??DEFAULT_VOICE_ID;
  const speed=Number((cfg.speed??DEFAULT_SPEED).toFixed(3));
  if(!Number.isFinite(speed)||speed<0.5||speed>2.0)throw Error('Kế hoạch cảnh: timing.speed cần trong 0.5–2.0');

  const beats=[],cues=[];
  let cursor=0;

  for(let i=0;i<(plan.beats??[]).length;i++){
    const beat=plan.beats[i];
    if(mode==='draft'){
      const pauseBefore=pauseOf(beat,null,'pauseBefore'),pauseAfter=pauseOf(beat,null,'pauseAfter');
      const frames=Number.isInteger(beat.frames)?beat.frames:estimateDraftFrames(beat.quote,fps)+pauseBefore+pauseAfter;
      beats.push({...beat,frames});
      cursor+=frames;
      continue;
    }
    // auto-tts: measure real audio duration; timing-lock: take the already measured/prepared audio from the lock file.
    let narration,lockEntry=null;
    if(mode==='timing-lock'){
      lockEntry=lock.beats[beat.id];
      if(!lockEntry)throw Error(`Kế hoạch cảnh: timing-lock thiếu beat "${beat.id}" (chạy lại pipeline/stage3-timing.mjs)`);
      if(lockEntry.quoteSha256!==quoteDigest(beat.quote))throw Error(`Kế hoạch cảnh: quote của beat "${beat.id}" đã đổi so với timing-lock; chạy lại pipeline/stage3-timing.mjs`);
      if(typeof lockEntry.publicPath!=='string'||!/^audio\/[a-zA-Z0-9._-]+$/.test(lockEntry.publicPath)||!(lockEntry.durationSec>0))throw Error(`Kế hoạch cảnh: timing-lock beat "${beat.id}" thiếu publicPath/durationSec hợp lệ`);
      if(!existsSync(resolve(mediaDirectory,lockEntry.publicPath)))throw Error(`Kế hoạch cảnh: file audio của beat "${beat.id}" không còn trong kho (${lockEntry.publicPath}); chạy lại stage3`);
      narration={durationSec:lockEntry.durationSec,publicPath:lockEntry.publicPath,sha256:lockEntry.sha256,voiceId:lockEntry.voiceId};
    }else narration=await prepareAudio(beat.quote,{voiceId,speed});
    const pauseBefore=pauseOf(beat,lockEntry,'pauseBefore'),pauseAfter=pauseOf(beat,lockEntry,'pauseAfter');
    const audioFrames=Math.max(6,Math.ceil(narration.durationSec*fps));
    const frames=Math.max(12,pauseBefore+audioFrames+padFrames+pauseAfter);
    const from=cursor,to=cursor+frames;
    cues.push({
      cueId:`${plan.id}-${beat.id}`,
      from:from+pauseBefore,
      to:from+pauseBefore+audioFrames,
      text:beat.quote,
      publicPath:narration.publicPath,
      sha256:narration.sha256,
      durationSec:narration.durationSec,
      voiceId:narration.voiceId??voiceId,
    });
    beats.push({...beat,pauseBefore,pauseAfter,frames});
    cursor=to;
  }

  return {
    plan:{...plan,beats},
    cues,
    timingMode:mode,
    duration:cursor,
  };
}
