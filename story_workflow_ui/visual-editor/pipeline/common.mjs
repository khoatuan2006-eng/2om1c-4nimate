// Shared helpers for the 5-stage production pipeline (pipeline/stage1..5-*.mjs).
// The pipeline never owns state of its own beyond small JSON gates next to the episode source:
//   preproduction/<series>/<episode>/{story-beats,casting-lock,timing-lock}.json + scenes/<id>.json
// Everything that touches Studio goes through its existing HTTP API (StudioClient); nothing here writes SQLite.
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {resolve,dirname,join,isAbsolute,relative} from 'node:path';
import {randomUUID} from 'node:crypto';

export const PIPELINE_VERSION=1;
export const DEFAULT_STUDIO='http://127.0.0.1:3022';
export const PREPRODUCTION_ROOT=resolve(import.meta.dirname,'../../preproduction');

export const sha256=value=>createHash('sha256').update(typeof value==='string'?Buffer.from(value,'utf8'):value).digest('hex');
export const nowIso=()=>new Date().toISOString();

/** `--key=value`, `--flag` and positional arguments. Repeatable flags (`--add-character=a --add-character=b`) become arrays via getAll. */
export function parseArgs(argv){
  const flags={},positional=[],multi={};
  for(const arg of argv){
    if(!arg.startsWith('--')){positional.push(arg);continue;}
    const eq=arg.indexOf('='),key=arg.slice(2,eq<0?undefined:eq),value=eq<0?true:arg.slice(eq+1);
    flags[key]=value;(multi[key]??=[]).push(value);
  }
  return {flags,positional,getAll:key=>multi[key]??[]};
}

export class PipelineError extends Error{constructor(message,{code='PIPELINE_ERROR',details}={}){super(message);this.code=code;this.details=details;}}
export const fail=(message,options)=>{throw new PipelineError(message,options);};

/** Resolve every path of one episode. `root` defaults to story_workflow_ui/preproduction and is overridable for tests. */
export function episodePaths({series,episode,root=PREPRODUCTION_ROOT}){
  if(!/^[a-zA-Z0-9_-]{1,60}$/.test(series??''))fail('--series không hợp lệ (chữ, số, _ hoặc -)');
  if(!/^[a-zA-Z0-9_-]{1,60}$/.test(episode??''))fail('--episode không hợp lệ (chữ, số, _ hoặc -)');
  const seriesDir=resolve(root,series),episodeDir=resolve(seriesDir,episode);
  return {
    root,seriesDir,episodeDir,
    seriesCasting:join(seriesDir,'series-casting.json'),
    seriesBible:join(seriesDir,'series-bible.json'),
    seriesMetrics:join(seriesDir,'metrics.jsonl'),
    seriesMemory:join(seriesDir,'memory.sqlite'),
    seriesGoldSnippets:join(seriesDir,'gold-snippets.json'),
    config:join(episodeDir,'pipeline.json'),
    storyBeats:join(episodeDir,'story-beats.json'),
    beatsReview:join(episodeDir,'01-beats-review.md'),
    castingDraft:join(episodeDir,'casting-draft.json'),
    castingLock:join(episodeDir,'casting-lock.json'),
    boardMd:join(episodeDir,'02-asset-approval-board.md'),
    boardsDir:join(episodeDir,'boards'),
    timingLock:join(episodeDir,'timing-lock.json'),
    audioHints:join(episodeDir,'audio-hints.json'),
    timingReport:join(episodeDir,'03-timing-report.md'),
    episodeArc:join(episodeDir,'episode-arc.json'),
    scenesDir:join(episodeDir,'scenes'),
    directReport:join(episodeDir,'04-direction-report.md'),
    qaReport:join(episodeDir,'05-qa-report.md'),
  };
}

export function readJson(file,fallback){
  if(!existsSync(file)){
    if(arguments.length>1)return fallback;
    fail(`Thiếu file ${file}`,{code:'MISSING_FILE'});
  }
  try{return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
  catch(error){fail(`${file} không phải JSON hợp lệ: ${error.message}`,{code:'BAD_JSON'});}
}

/** Atomic text/JSON writes: write a sibling temp file, then rename, so an interrupted run never leaves half a gate file. */
export function writeText(file,text){
  mkdirSync(dirname(file),{recursive:true});
  const temp=`${file}.${randomUUID()}.tmp`;
  writeFileSync(temp,text);
  renameSync(temp,file);
}
/** Pretty JSON where arrays of plain numbers stay on one line (`"sourceParas": [32, 33]`) so gate files stay reviewable. */
export const formatJson=value=>JSON.stringify(value,null,2).replace(/\[\s*(-?\d+(?:\.\d+)?(?:,\s*-?\d+(?:\.\d+)?)*)\s*\]/g,(_,body)=>'['+body.replace(/\s*,\s*/g,', ')+']')+'\n';
export const writeJson=(file,value)=>writeText(file,formatJson(value));
export const writeBytes=(file,bytes)=>{mkdirSync(dirname(file),{recursive:true});const temp=`${file}.${randomUUID()}.tmp`;writeFileSync(temp,bytes);renameSync(temp,file);};

/** Path shown in reports: relative to the episode folder when inside it. */
export const rel=(from,file)=>relative(from,file).split('\\').join('/');
export const resolveFrom=(base,file)=>isAbsolute(file)?file:resolve(base,file);

/** Stable stringify (sorted keys) for comparing configurations. */
export function stableStringify(value){
  if(Array.isArray(value))return '['+value.map(stableStringify).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).filter(k=>value[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+stableStringify(value[k])).join(',')+'}';
  return JSON.stringify(value);
}

/** Thin client for the existing Studio HTTP API. `fetchImpl` is injectable so tests can run against a fake server. */
export class StudioClient{
  constructor({base=process.env.STUDIO_URL??DEFAULT_STUDIO,cookie=process.env.STUDIO_COOKIE,fetchImpl=globalThis.fetch,timeoutMs=Number(process.env.STUDIO_TIMEOUT_MS??300000)}={}){
    this.base=String(base).replace(/\/$/,'');this.cookie=cookie;this.fetch=fetchImpl;this.timeoutMs=timeoutMs;
  }
  headers(extra={}){return {Origin:this.base,...(this.cookie?{Cookie:this.cookie}:{}),...extra};}
  async request(path,{method='GET',body}={}){
    let response;
    try{
      response=await this.fetch(this.base+path,{method,headers:this.headers(body!==undefined?{'Content-Type':'application/json'}:{}),body:body!==undefined?JSON.stringify(body):undefined,signal:AbortSignal.timeout(this.timeoutMs)});
    }catch(error){
      fail(`Không gọi được Studio ${this.base}${path}: ${error.message}. Đã chạy Studio 3022 chưa (npm run video:edit:start)?`,{code:'STUDIO_UNREACHABLE'});
    }
    return response;
  }
  async json(path,options){
    const response=await this.request(path,options),text=await response.text();
    let data;try{data=text?JSON.parse(text):null;}catch{data={raw:text};}
    if(!response.ok)fail(`Studio ${options?.method??'GET'} ${path} → ${response.status}: ${data?.error??text.slice(0,300)}`,{code:'STUDIO_HTTP',details:{status:response.status,body:data}});
    return data;
  }
  async bytes(path){
    const response=await this.request(path);
    if(!response.ok)fail(`Studio GET ${path} → ${response.status}`,{code:'STUDIO_HTTP',details:{status:response.status}});
    return {bytes:Buffer.from(await response.arrayBuffer()),headers:response.headers};
  }
  catalog(){return this.json('/api/library/catalog');}
  project(projectId){return this.json('/api/projects/'+encodeURIComponent(projectId));}
}

export function loadEpisodeConfig(paths){
  const cfg=readJson(paths.config,{});
  return {voiceId:'voice.capcut.mai.v1',fps:30,padFrames:10,speed:1.25,...cfg};
}

export const EMPTY_SERIES_BIBLE=Object.freeze({
  version:1,
  propKeywords:{},
  audioPolicy:null,
  forbiddenSfx:[],
  forbiddenSfxNotes:{},
  characterRules:{},
  rules:[],
});

/** Load series-level rules/keywords/audio policy from `<seriesDir>/series-bible.json`, safe when absent. */
export function loadSeriesBible(paths){
  if(!paths?.seriesBible)return {...EMPTY_SERIES_BIBLE};
  const raw=readJson(paths.seriesBible,null);
  if(!raw||typeof raw!=='object')return {...EMPTY_SERIES_BIBLE};
  return {
    ...EMPTY_SERIES_BIBLE,
    ...raw,
    propKeywords:raw.propKeywords&&typeof raw.propKeywords==='object'?raw.propKeywords:{},
    audioPolicy:raw.audioPolicy&&typeof raw.audioPolicy==='object'?raw.audioPolicy:null,
    forbiddenSfx:Array.isArray(raw.forbiddenSfx)?raw.forbiddenSfx:[],
    forbiddenSfxNotes:raw.forbiddenSfxNotes&&typeof raw.forbiddenSfxNotes==='object'?raw.forbiddenSfxNotes:{},
    characterRules:raw.characterRules&&typeof raw.characterRules==='object'?raw.characterRules:{},
    rules:Array.isArray(raw.rules)?raw.rules:[],
  };
}

/** CLI wrapper: prints errors without stack traces and sets a non-zero exit code. */
export async function runCli(main,argv=process.argv.slice(2)){
  try{await main(parseArgs(argv));}
  catch(error){
    console.error(error instanceof PipelineError?`✗ ${error.message}`:error.stack??error.message);
    process.exitCode=error.code==='STUDIO_UNREACHABLE'?3:1;
  }
}
