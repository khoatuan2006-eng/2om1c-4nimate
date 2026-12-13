// Stage 2 — Casting & Asset Pre-Approval Gate.
//   node visual-editor/pipeline/stage2-casting.mjs --series=<s> --episode=<e> --scene=S01     scan → casting-draft.json + board
//        [--add-character=alias:Truy vấn[:Tên hiển thị]] [--add-location=key:Truy vấn] [--add-prop=key:Truy vấn]
//        [--import-legacy=visual-editor/scratch-build-naruto-ch06.mjs] [--no-images]
//   node ... --set-character=alias=assetId[:faceStyle] | --set-location=key=assetId | --set-prop=key=assetId   (user's pick)
//        [--omit-face=zetsu,obito] [--keep-face=alias] [--regen-palette]   (lock writes posePalette/facePalette/omitFace per character)
//   node ... --lock                                                                             → casting-lock.json + series-casting.json
//   node ... --no-episode-lock                                                                 build a draft even when the episode lock covers the scene
// A scene with no lock and no draft of its own is cut from the episode's casting-lock.json (already approved for this
// episode) when every character, location and prop the scene needs is in it: the scene lock is written at once
// (derivedFrom:'episode-lock'). Anything the episode lock lacks (a new speaker, an unknown place) leaves a normal draft.
// Characters/locations/props that an earlier episode already locked are inherited from
// preproduction/<series>/series-casting.json; only NEW or still-unlocked ones need a decision.
import {existsSync,readFileSync} from 'node:fs';
import {basename,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PIPELINE_VERSION,StudioClient,episodePaths,loadSeriesBible,fail,nowIso,readJson,rel,resolveFrom,runCli,sha256,writeBytes,writeJson,writeText} from './common.mjs';
import { scenePropsFor } from './scene-props.mjs';
import { scenePaths, selectScene } from './scene-scope.mjs';
import {requireApprovedBeats} from './stage1-beats.mjs';
import {loadSemanticRegistry,loadTranslations,poseBlacklistFor} from '../semantic-catalog.mjs';

export const CATEGORY_TYPES=Object.freeze({characters:['characters'],locations:['backgrounds'],props:['props']});
const SHEET_LIMIT=36;
const fold=text=>String(text??'').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/đ/g,'d').replace(/Đ/g,'D').toLowerCase();
export const slug=text=>fold(text).replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,32)||'entity';
const escapeRegex=text=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

export const emptySeriesCasting=series=>({version:PIPELINE_VERSION,kind:'series-casting',series,updatedAt:null,characters:{},locations:{},props:{}});

/** Count whole-word, diacritic-insensitive mentions of any of `names` in `text`. */
export function countMentions(text,names){
  const hay=fold(text);
  return names.reduce((n,name)=>{
    const needle=fold(name).trim();
    if(needle.length<2)return n;
    return n+(hay.match(new RegExp(`(?<![a-z0-9])${escapeRegex(needle)}(?![a-z0-9])`,'g'))?.length??0);
  },0);
}

/** Read a legacy scratch-build-*.mjs script: its ASSETS table and the cast/location/prop references. */
export function parseLegacyScript(source){
  const assets={},block=/const ASSETS = \{([\s\S]*?)\n\};/.exec(source);
  if(!block)fail('Không thấy bảng "const ASSETS = {…}" trong file legacy');
  for(const m of block[1].matchAll(/^\s*(\w+):\s*'([^']+)'/gm))assets[m[1]]=m[2];
  const characters={},locations={},props={};
  for(const m of source.matchAll(/^\s*(\w+):\s*\{\s*asset:\s*ASSETS\.(\w+)([^}]*)\}/gm)){
    if(m[1]==='location'||!assets[m[2]])continue;
    const name=/name:\s*'([^']*)'/.exec(m[3])?.[1],color=/color:\s*'(#[0-9a-fA-F]{3,8})'/.exec(m[3])?.[1],faceStyle=/faceStyle:\s*'(\w+)'/.exec(m[3])?.[1];
    characters[m[1]]={asset:assets[m[2]],...(name?{name,names:[name.replace(/\s*\(.*\)\s*$/,'')]}:{}),...(color?{color}:{}),...(faceStyle?{faceStyle}:{})};
  }
  for(const m of source.matchAll(/location:\s*\{\s*asset:\s*ASSETS\.(\w+)/g))if(assets[m[1]])locations[m[1]]={asset:assets[m[1]]};
  for(const m of source.matchAll(/prop:\s*ASSETS\.(\w+)/g))if(assets[m[1]])props[m[1]]={asset:assets[m[1]]};
  return {characters,locations,props};
}

export const POSE_PALETTE_MAX=20,FACE_PALETTE_MAX=20;
// Staple poses always make the menu when the sprite has them (a palette without plain standing broke Nagato in ep03).
export const CORE_POSES=Object.freeze(['站立','双手抱胸','思考','打招呼','结印','举起拳头','手指向前','坐姿']);
const PLACEHOLDER_NAME=/^(元件|图层|layer|group)\s*\d*$/i;

/**
 * Reduced pose/face menu for one character: curated (translated) items first, catalog order otherwise, the
 * registry's poseBlacklist removed, faces limited to the chosen faceStyle. Shape: { "站立": "đứng", … }.
 */
export function buildPalettes({asset,faceStyle,registry=loadSemanticRegistry(),translations=loadTranslations()}){
  const label=name=>translations.get(name)?.vi?.[0]??name;
  const pick=(items,max,banned=[],core=[])=>{
    const seen=new Set(),usable=[];
    for(const it of items){
      const name=String(it?.name??'').trim();
      if(!name||PLACEHOLDER_NAME.test(name)||seen.has(name)||banned.includes(name))continue;
      seen.add(name);usable.push(name);
    }
    const first=core.filter(n=>usable.includes(n)),rest=usable.filter(n=>!first.includes(n));
    const ranked=[...first,...rest.filter(n=>translations.has(n)),...rest.filter(n=>!translations.has(n))].slice(0,max);
    return Object.fromEntries(ranked.map(n=>[n,label(n)]));
  };
  const faces=(asset?.groups?.faces??[]).filter(f=>!faceStyle||!f.style||f.style===faceStyle);
  return {posePalette:pick(asset?.groups?.poses??[],POSE_PALETTE_MAX,poseBlacklistFor(asset?.name,registry),CORE_POSES),facePalette:pick(faces,FACE_PALETTE_MAX)};
}

const faceStylesOf=asset=>[...new Set((asset?.groups?.faces??[]).map(f=>f.style).filter(Boolean))];

/** Local catalog search by folded name tokens; Studio's semantic index (when present) is merged in by the CLI. */
export function searchCatalog(catalog,query,types,limit=4){
  const tokens=fold(query).split(/[^a-z0-9]+/).filter(Boolean);
  if(!tokens.length)return [];
  return catalog.filter(a=>types.includes(a.type)).map(a=>{
    const hay=fold([a.name,...(a.tags??[])].join(' '));
    const hits=tokens.filter(t=>hay.includes(t)).length;
    return {asset:a,score:hits/tokens.length+(fold(a.name)===fold(query)?1:0)};
  }).filter(x=>x.score>=0.5).sort((a,b)=>b.score-a.score||a.asset.name.localeCompare(b.asset.name)).slice(0,limit)
    .map(({asset,score})=>({id:asset.id,name:asset.name,type:asset.type,score:+score.toFixed(2),faceStyles:faceStylesOf(asset)}));
}

/** Pure: merge series memory, story mentions, legacy seeds and CLI additions into the episode's casting draft. */
export function buildCastingDraft({series,episode,storyBeats,seriesCasting,previousDraft,legacy,additions={},inheritAll=false,continuingCast=[],catalog=[]}){
  const text=storyBeats.scenes.flatMap(s=>s.beats.map(b=>b.quote)).join('\n');
  const draft=previousDraft??{version:PIPELINE_VERSION,kind:'casting-draft',series,episode,entities:{characters:{},locations:{},props:{}}};
  const put=(category,key,entry)=>{draft.entities[category][key]={...(draft.entities[category][key]??{}),...entry};};
  const keep=(category,key)=>{const e=draft.entities[category][key];return e&&['chosen','imported','inherited'].includes(e.status)&&e.asset;};
  for(const category of Object.keys(CATEGORY_TYPES)){
    for(const [key,entry] of Object.entries(seriesCasting?.[category]??{})){
      const full=[entry.name,...(entry.names??[]),key].filter(Boolean);
      // Whole names plus each given-name token, so "Hiruzen" alone still inherits "Sarutobi Hiruzen".
      const names=[...new Set([...full,...full.flatMap(n=>String(n).split(/[\s()]+/).filter(t=>t.length>=4))])];
      const mentions=category==='characters'?countMentions(text,names):1;
      if((mentions>0||inheritAll||(category==='characters'&&continuingCast.includes(key)))&&!keep(category,key))put(category,key,{...entry,status:'inherited',mentions,source:'series-casting'});
      else if(category==='characters'&&mentions>0&&draft.entities.characters[key]?.asset===entry.asset){
        // A menu curated in series-casting.json reaches an already-open draft too (the draft itself never stores a palette).
        for(const k of ['posePalette','facePalette','omitFace'])if(entry[k]!==undefined&&draft.entities.characters[key][k]===undefined)draft.entities.characters[key][k]=entry[k];
      }
    }
  }
  for(const category of Object.keys(CATEGORY_TYPES)){
    for(const [key,entry] of Object.entries(legacy?.[category]??{})){
      if(keep(category,key)&&draft.entities[category][key].status!=='imported')continue;
      put(category,key,{...entry,status:'imported',source:'legacy-script'});
    }
  }
  const covered=new Set(Object.values(draft.entities.characters).flatMap(e=>[e.name,...(e.names??[])].filter(Boolean).map(fold)));
  // A named voice can belong to an inherited prop (e.g. a creature inside a seal gate).
  // Keep that explicit binding instead of inventing a second character casting slot.
  for(const [name,binding] of Object.entries(draft.speakerBindings??{})){
    if(!binding?.prop||!draft.entities.props[binding.prop]?.asset)fail(`speakerBindings.${name}: prop chưa được chọn`);
    for(const [key,entry] of Object.entries(draft.entities.characters))if(entry.source==='speaker-hint'&&fold(entry.name)===fold(name))delete draft.entities.characters[key];
    covered.add(fold(name));
  }
  const hinted=new Map();
  for(const b of storyBeats.scenes.flatMap(s=>s.beats))for(const d of b.dialogue??[])if(d.quoted&&d.speakerHint)hinted.set(d.speakerHint,(hinted.get(d.speakerHint)??0)+1);
  // A character may be visible here but speak only in a later scene.
  for(const asset of catalog){
    if(asset.type!=='characters'||!asset.name||!/^\p{Lu}[\p{L} '-]{2,40}$/u.test(asset.name))continue;
    const count=countMentions(text,[asset.name]);
    if(count&&!hinted.has(asset.name))hinted.set(asset.name,count);
  }
  for(const [name,count] of hinted){
    if([...covered].some(c=>c&&(fold(name).includes(c)||c.includes(fold(name)))))continue;
    const key=slug(name);
    if(!draft.entities.characters[key])put('characters',key,{status:'new',name,names:[name],query:name,mentions:count,source:'speaker-hint'});
  }
  for(const [flag,category] of [['characters','characters'],['locations','locations'],['props','props']]){
    for(const spec of additions[flag]??[]){
      const [key,query,display]=spec.split(':').map(s=>s.trim());
      if(!key||!query)fail(`--add-${category.slice(0,-1)}: cần dạng alias:Truy vấn[:Tên hiển thị], nhận "${spec}"`);
      if(!/^[a-zA-Z0-9_-]{1,40}$/.test(key))fail(`alias "${key}" không hợp lệ (chữ/số/_/-)`);
      if(!keep(category,key))put(category,key,{status:'new',query,...(category==='characters'?{name:display??query,names:[display??query]}:{}),source:'cli'});
    }
  }
  for(const [category,entities] of Object.entries(draft.entities)){
    for(const entity of Object.values(entities)){
      if(entity.asset||!entity.query)continue;
      entity.candidates=searchCatalog(catalog,entity.query,CATEGORY_TYPES[category]);
    }
  }
  return draft;
}

/** True when a casting draft holds a human pick (a chosen or imported asset), not only inherited/new rows. */
export const draftHasPicks=draft=>Object.values(draft?.entities??{}).some(es=>Object.values(es).some(e=>['chosen','imported'].includes(e.status)));
/** A draft with a pick, or one that records why the episode lock could not cover the scene, waits for approval. */
export const draftAwaitsApproval=draft=>Boolean(draft?.episodeLockGaps)||draftHasPicks(draft);

/** The episode lock in series-casting shape, so the usual inheritance can pick what one scene needs from it. */
export function episodeLockAsMemory(seriesMemory,episodeLock){
  const out=structuredClone(seriesMemory??{});
  for(const [category,source] of [['characters','cast'],['locations','locations'],['props','props']]){
    out[category]={...(out[category]??{})};
    for(const [key,entry] of Object.entries(episodeLock?.[source]??{}))out[category][key]=structuredClone(entry);
  }
  return out;
}

/** Why a scene draft cannot be locked straight from the episode lock ([] = it can). */
export function episodeLockGaps(draft,episodeLock){
  const source={characters:'cast',locations:'locations',props:'props'};
  const gaps=[];
  for(const [category,entities] of Object.entries(draft.entities))for(const [key,e] of Object.entries(entities)){
    const approved=episodeLock?.[source[category]]?.[key];
    if(!e.asset)gaps.push(`${category}.${key}: chưa có trong casting-lock của tập`);
    else if(!approved||approved.asset!==e.asset||(approved.faceStyle??null)!==(e.faceStyle??null))gaps.push(`${category}.${key}: không lấy từ casting-lock của tập`);
  }
  if(!Object.keys(draft.entities.characters).length)gaps.push('cảnh không có nhân vật nào khớp casting-lock của tập');
  if(!Object.keys(draft.entities.locations).length)gaps.push('chưa xác định được bối cảnh từ casting-lock của tập');
  return gaps;
}

/** Validate a draft against the live catalog. Returns {errors[], lock?}. */
export function lockCasting({draft,catalog,series,episode,storyBeatsDigest,registry,translations,regenPalette=false}){
  const errors=[],byId=new Map(catalog.map(a=>[a.id,a]));
  const lock={version:PIPELINE_VERSION,kind:'casting-lock',series,episode,lockedAt:nowIso(),...(storyBeatsDigest?{storyBeatsDigest}:{}),cast:{},locations:{},props:{}};
  if(draft.speakerBindings)lock.speakerBindings=structuredClone(draft.speakerBindings);
  const target={characters:'cast',locations:'locations',props:'props'};
  for(const [category,entities] of Object.entries(draft.entities)){
    for(const [key,entity] of Object.entries(entities)){
      const where=`${category}.${key}`;
      if(!entity.asset){errors.push(`${where}: chưa chọn asset${entity.candidates?.length?` (gợi ý: ${entity.candidates.map(c=>c.id).join(' | ')})`:''} — dùng --set-${category.slice(0,-1)}=${key}=<assetId>`);continue;}
      const asset=byId.get(entity.asset);
      if(!asset){errors.push(`${where}: asset "${entity.asset}" không có trong catalog hiện tại`);continue;}
      if(!CATEGORY_TYPES[category].includes(asset.type)){errors.push(`${where}: asset "${asset.name}" là ${asset.type}, cần ${CATEGORY_TYPES[category].join('/')}`);continue;}
      const styles=faceStylesOf(asset);
      if(category==='characters'){
        if(styles.length>1&&!entity.faceStyle){errors.push(`${where}: ${asset.name} có 2 kiểu mặt (${styles.join('/')}) — chọn bằng --set-character=${key}=${asset.id}:<kiểu> và giữ cả series`);continue;}
        if(entity.faceStyle&&styles.length&&!styles.includes(entity.faceStyle)){errors.push(`${where}: ${asset.name} không có kiểu mặt ${entity.faceStyle} (có ${styles.join('/')})`);continue;}
      }
      let palettes={};
      if(category==='characters'){
        const banned=poseBlacklistFor(asset.name,registry??loadSemanticRegistry());
        const hand=!regenPalette;
        const auto=buildPalettes({asset,faceStyle:entity.faceStyle,registry,translations});
        // A palette someone already curated (draft/series-casting) is kept; only the blacklist is enforced again.
        // --regen-palette refreshes the menu without losing curated items: staple poses first, then the curated
        // entries (special faces such as 蓝眼冷漠), then the catalog's auto picks, capped at the palette size.
        const merge=(curated,fresh,max,first=[])=>{const out={};for(const [n,v] of [...Object.entries(fresh).filter(([n])=>first.includes(n)),...Object.entries(curated??{}),...Object.entries(fresh)])if(!(n in out)&&!banned.includes(n)&&Object.keys(out).length<max)out[n]=v;return out;};
        const posePalette=hand&&entity.posePalette?Object.fromEntries(Object.entries(entity.posePalette).filter(([n])=>!banned.includes(n))):merge(entity.posePalette,auto.posePalette,POSE_PALETTE_MAX,CORE_POSES);
        const facePalette=entity.omitFace?{}:(hand&&entity.facePalette?entity.facePalette:merge(entity.facePalette,auto.facePalette,FACE_PALETTE_MAX));
        palettes={posePalette,facePalette,...(entity.omitFace?{omitFace:true}:{}),inventory:assetInventory(asset,{faceStyle:entity.faceStyle,omitFace:entity.omitFace,registry})};
      }
      lock[target[category]][key]={asset:asset.id,assetName:asset.name,...(entity.faceStyle?{faceStyle:entity.faceStyle}:{}),...(entity.name?{name:entity.name}:{}),...(entity.color?{color:entity.color}:{}),...(entity.names?.length?{names:entity.names}:{}),...palettes};
    }
  }
  if(!errors.length&&!Object.keys(lock.cast).length&&!Object.keys(lock.locations).length)errors.push('Draft rỗng: chưa có nhân vật hoặc bối cảnh nào để khóa');
  return {errors,lock};
}

/**
 * Every pose and face the locked asset really has (blacklist removed, faces of the locked face style only). The palette
 * stays a short suggestion; this is the full menu the director may use.
 */
export function assetInventory(asset,{faceStyle,omitFace=false,registry}={}){
  const banned=poseBlacklistFor(asset?.name,registry??loadSemanticRegistry());
  const names=list=>[...new Set((list??[]).map(x=>x?.name??x).filter(n=>typeof n==='string'&&n.trim()))];
  return {
    poses:names(asset?.groups?.poses).filter(n=>!banned.includes(n)),
    faces:omitFace?[]:names((asset?.groups?.faces??[]).filter(f=>!faceStyle||!f.style||f.style===faceStyle)),
  };
}

/** Add or refresh `inventory` on an existing casting lock without touching any curated palette. */
export function refreshLockInventory(lock,catalog,{registry}={}){
  const byId=new Map(catalog.map(a=>[a.id,a]));
  const changed=[];
  for(const [key,entry] of Object.entries(lock.cast??{})){
    const asset=byId.get(entry.asset);
    if(!asset)continue;
    entry.inventory=assetInventory(asset,{faceStyle:entry.faceStyle,omitFace:entry.omitFace,registry});
    changed.push(`${key}: ${entry.inventory.poses.length} pose · ${entry.inventory.faces.length} face`);
  }
  return changed;
}

/** Fold a freshly locked episode back into series memory (later episodes inherit without asking again). */
export function mergeSeriesCasting(seriesCasting,lock,episode){
  const next=structuredClone(seriesCasting??emptySeriesCasting(lock.series));
  next.updatedAt=nowIso();
  for(const [category,source] of [['characters','cast'],['locations','locations'],['props','props']]){
    for(const [key,entry] of Object.entries(lock[source])){
      const previous=next[category][key];
      const curated=previous&&previous.asset===entry.asset?Object.fromEntries(['posePalette','facePalette','omitFace'].filter(k=>previous[k]!==undefined).map(k=>[k,previous[k]])):{};
      next[category][key]={...previous,...entry,...curated,approvedIn:[...new Set([...(previous?.approvedIn??[]),episode])].sort()};
    }
  }
  return next;
}

export function renderBoard(draft,{series,episode,images={},archive={},unresolved=[]}){
  const lines=[`# Chặng 2 — Duyệt tài nguyên (Asset Pre-Approval) · ${series} / ${episode} / ${draft.scene}`,'',
    'Mỗi thực thể dưới đây cần một asset đã chọn trước khi vào chặng sau. Mục **inherited** đã được khóa ở tập trước (không cần duyệt lại, trừ khi bạn muốn đổi).','',
    '```powershell',`node visual-editor/pipeline/stage2-casting.mjs --series=${series} --episode=${episode} --scene=${draft.scene} --set-character=<alias>=<assetId>[:<kiểuMặt>]`,`node visual-editor/pipeline/stage2-casting.mjs --series=${series} --episode=${episode} --scene=${draft.scene} --lock`,'```',''];
  for(const [category,title] of [['characters','Nhân vật'],['locations','Bối cảnh'],['props','Đạo cụ']]){
    const entries=Object.entries(draft.entities[category]);
    if(!entries.length)continue;
    lines.push(`## ${title}`,'','| Alias | Trạng thái | Asset | Ghi chú |','|---|---|---|---|');
    for(const [key,e] of entries){
      const status={inherited:'✓ kế thừa',imported:'◐ nhập từ script cũ — cần khóa',chosen:'● đã chọn',new:'○ MỚI — cần chọn'}[e.status]??e.status;
      lines.push(`| \`${key}\` | ${status} | ${e.asset?`${e.assetName??''} \`${e.asset}\``:'—'} | ${[e.name,e.faceStyle?`kiểu mặt ${e.faceStyle}`:null,e.mentions?`${e.mentions} lần nhắc`:null].filter(Boolean).join(' · ')} |`);
    }
    lines.push('');
    for(const [key,e] of entries){
      const shots=images[`${category}/${key}`]??[];
      if(!shots.length&&!(e.candidates?.length))continue;
      lines.push(`### ${key}${e.name?` — ${e.name}`:''}`,'');
      for(const c of e.candidates??[])lines.push(`- Ứng viên \`${c.id}\` **${c.name}** (${c.type}, khớp ${c.score}${c.faceStyles?.length?`, kiểu mặt: ${c.faceStyles.join('/')}`:''})`);
      for(const a of archive[`${category}/${key}`]??[])lines.push(`- Kho PSD chưa nhập: \`${a.id}\` ${a.name??''} → \`psd_archive_extract\` rồi chọn`);
      for(const shot of shots)lines.push('',`![${shot.label}](${shot.file})`);
      lines.push('');
    }
  }
  if(unresolved.length)lines.push('## Tên chưa gán','',`Các tên xuất hiện nhiều trong truyện nhưng chưa có thực thể: ${unresolved.join(', ')}. Thêm bằng \`--add-character=alias:Truy vấn\`.`,'');
  return lines.join('\n');
}

async function fetchBoardImages({client,draft,catalog,paths,withImages}){
  const images={},archive={};
  const byId=new Map(catalog.map(a=>[a.id,a]));
  for(const [category,entities] of Object.entries(draft.entities)){
    for(const [key,entity] of Object.entries(entities)){
      const ids=entity.asset?[entity.asset]:(entity.candidates??[]).map(c=>c.id);
      if(entity.query&&!entity.asset){
        try{const hit=await client.json(`/api/psd-archive/search?q=${encodeURIComponent(entity.query)}&type=${category==='locations'?'backgrounds':category}&limit=3`);archive[`${category}/${key}`]=(hit.items??[]).slice(0,3);}catch{}
      }
      if(!withImages)continue;
      const shots=[];
      for(const id of ids.slice(0,3)){
        const asset=byId.get(id);if(!asset)continue;
        const kinds=category==='characters'?['poses','faces']:[Object.keys(asset.groups??{}).find(k=>asset.groups[k]?.length)];
        for(const kind of kinds.filter(Boolean)){
          const style=kind==='faces'&&entity.faceStyle?`&style=${encodeURIComponent(entity.faceStyle)}`:'';
          try{
            const {bytes}=await client.bytes(`/api/library/sheet?asset=${encodeURIComponent(id)}&kind=${kind}&limit=${SHEET_LIMIT}${style}`);
            const file=join(paths.boardsDir,`${draft.scene}-${category}-${key}-${sha256(id).slice(0,6)}-${kind}.png`);
            writeBytes(file,bytes);shots.push({label:`${asset.name} · ${kind}`,file:rel(paths.sceneDir,file)});
          }catch(error){shots.push({label:`(không chụp được ${asset.name} · ${kind}: ${error.message.slice(0,80)})`,file:''});}
        }
      }
      images[`${category}/${key}`]=shots.filter(s=>s.file);
    }
  }
  return {images,archive};
}

function applySets(draft,flags,getAll){
  for(const [flag,category] of [['set-character','characters'],['set-location','locations'],['set-prop','props']]){
    for(const spec of getAll(flag)){
      const eq=String(spec).indexOf('=');
      if(eq<1)fail(`--${flag}: cần dạng khóa=assetId, nhận "${spec}"`);
      const key=spec.slice(0,eq),[asset,faceStyle]=spec.slice(eq+1).split(/:(?=[a-z]+$)/);
      const entity=draft.entities[category][key];
      if(!entity)fail(`--${flag}: chưa có "${key}" trong draft (thêm bằng --add-${category.slice(0,-1)}=${key}:Truy vấn)`);
      if(entity.asset&&entity.asset!==asset){delete entity.posePalette;delete entity.facePalette;}
      Object.assign(entity,{asset,status:'chosen',...(faceStyle?{faceStyle}:{})});
      delete entity.candidates;
      delete entity.assetName;
    }
  }
}

function applyOmitFace(draft,getAll){
  for(const [flag,value] of [['omit-face',true],['keep-face',false]]){
    for(const key of getAll(flag).flatMap(v=>String(v).split(','))){
      const entity=draft.entities.characters[key.trim()];
      if(!entity)fail(`--${flag}: chưa có nhân vật "${key}" trong draft`);
      if(value)entity.omitFace=true;else delete entity.omitFace;
    }
  }
}

export async function main({flags,getAll},{client=new StudioClient({base:flags.studio}),log=console.log}={}){
  const base=episodePaths({series:flags.series,episode:flags.episode,root:flags.root?resolve(flags.root):undefined});
  const story=requireApprovedBeats(base,{allowUnapproved:Boolean(flags['allow-unapproved'])});
  const scene=selectScene(base,story,flags.scene);
  const paths=scenePaths(base,scene.id);
  const storyBeats={...story,scenes:[scene]};
  const seriesStored=readJson(paths.seriesCasting,emptySeriesCasting(flags.series));
  const episodeLockFile=join(paths.episodeDir,'casting-lock.json');
  const manual=['add-character','add-location','add-prop','set-character','set-location','set-prop','omit-face','keep-face'].some(k=>getAll(k).length)||flags['import-legacy']||flags.inventory;
  // A draft that only holds inherited/new rows (an earlier scan that stopped for approval) carries no human pick.
  const oldDraft=readJson(paths.castingDraft,null);
  const untouched=!draftHasPicks(oldDraft);
  const episodeLock=!manual&&!flags['no-episode-lock']&&!flags.lock&&!existsSync(paths.castingLock)&&untouched?readJson(episodeLockFile,null):null;
  const seriesMemory=episodeLock?episodeLockAsMemory(seriesStored,episodeLock):seriesStored;
  const text=scene.beats.map(b=>b.quote).join('\n');
  const before=story.scenes[story.scenes.indexOf(scene)-1];
  const prev=before && readJson(join(paths.scenesDir,before.id+'.json'),null);
  let priorLocation=prev?.location;
  for(const beat of prev?.beats??[]){
    priorLocation=beat.location??priorLocation;
    for(const cut of beat.cuts??[])priorLocation=cut.location??priorLocation;
  }
  const locations=Object.entries(seriesMemory.locations??{}).filter(([key,e])=>
    countMentions(text,[key,e.name,e.assetName,...(e.names??[]),...(e.keywords??[])].filter(Boolean)));
  if(!locations.length && priorLocation && seriesMemory.locations?.[priorLocation]) locations.push([priorLocation,seriesMemory.locations[priorLocation]]);
  // The episode lock has one place only: that is where this scene happens unless the text says otherwise.
  const lockedPlaces=Object.entries(episodeLock?.locations??{});
  if(!locations.length && lockedPlaces.length===1) locations.push([lockedPlaces[0][0],seriesMemory.locations[lockedPlaces[0][0]]]);
  const continuing=priorLocation && locations.some(([key])=>key===priorLocation);
  const props=scenePropsFor({text,castingLock:seriesMemory,seriesBible:loadSeriesBible(paths),direction:continuing?prev:null});
  const seriesCasting={...seriesMemory,locations:Object.fromEntries(locations),props:Object.fromEntries(props)};
  const catalog=await client.catalog();
  if(flags.inventory){
    const lock=readJson(paths.castingLock,null);
    if(!lock)throw Error('Chưa có casting-lock.json để bổ sung inventory');
    const changed=refreshLockInventory(lock,catalog);
    lock.scene=scene.id;
    writeJson(paths.castingLock,lock);
    for(const line of changed)log('  '+line);
    log(`✓ inventory: ${changed.length} nhân vật`);
    return {inventory:changed};
  }
  const legacy=flags['import-legacy']?parseLegacyScript(readFileSync(resolveFrom(process.cwd(),flags['import-legacy']),'utf8')):undefined;
  // Import only references used in this scene, even for an old full-episode script.
  if(legacy){
    for(const [category,entries] of Object.entries(legacy)){
      for(const [key,e] of Object.entries(entries)){
        const name=catalog.find(a=>a.id===e.asset)?.name;
        const mentioned=countMentions(text,[key,e.name,name,...(e.names??[])].filter(Boolean));
        if(!mentioned&&!(category!=='characters'&&seriesCasting[category]?.[key])&&!(category==='characters'&&continuing&&prev.cast?.includes(key)))delete entries[key];
      }
    }
  }
  const draft=buildCastingDraft({series:flags.series,episode:flags.episode,storyBeats,seriesCasting,previousDraft:episodeLock?undefined:readJson(paths.castingDraft,undefined),legacy,
    additions:{characters:getAll('add-character'),locations:getAll('add-location'),props:getAll('add-prop')},continuingCast:continuing?(prev.cast??[]):[],catalog});
  draft.scene=scene.id;
  applySets(draft,flags,getAll);applyOmitFace(draft,getAll);
  for(const entities of Object.values(draft.entities))for(const e of Object.values(entities))if(e.asset&&!e.assetName)e.assetName=catalog.find(a=>a.id===e.asset)?.name;

  if(episodeLock){
    const gaps=episodeLockGaps(draft,episodeLock);
    if(!gaps.length){
      const {errors,lock}=lockCasting({draft,catalog,series:flags.series,episode:flags.episode,storyBeatsDigest:storyBeats.review?.approvedDigest});
      if(!errors.length){
        Object.assign(lock,{scene:scene.id,derivedFrom:'episode-lock'});
        writeJson(paths.castingLock,lock);
        draft.status='locked';draft.derivedFrom='episode-lock';writeJson(paths.castingDraft,draft);
        log(`✓ ${scene.id}: casting-lock tự cắt từ casting-lock của tập (${Object.keys(lock.cast).join(', ')} · ${Object.keys(lock.locations).join(', ')}${Object.keys(lock.props).length?` · ${Object.keys(lock.props).join(', ')}`:''})\n  → ${paths.castingLock}`);
        return {lock,derived:true};
      }
      gaps.push(...errors);
    }
    log(`◐ ${scene.id}: chưa tự khóa từ casting-lock của tập — ${gaps.slice(0,6).join('; ')}${gaps.length>6?'…':''}`);
    draft.episodeLockGaps=gaps;
  }
  if(flags.lock){
    const {errors,lock}=lockCasting({draft,catalog,series:flags.series,episode:flags.episode,storyBeatsDigest:storyBeats.review?.approvedDigest,regenPalette:Boolean(flags['regen-palette'])});
    if(errors.length)fail('Chưa khóa được casting:\n  - '+errors.join('\n  - '),{code:'GATE_OPEN'});
    lock.scene=scene.id;
    writeJson(paths.castingLock,lock);
    writeJson(paths.seriesCasting,mergeSeriesCasting(seriesMemory,lock,flags.episode));
    draft.status='locked';writeJson(paths.castingDraft,draft);
    const count=Object.keys(lock.cast).length+Object.keys(lock.locations).length+Object.keys(lock.props).length;
    log(`✓ Đã khóa ${count} thực thể (${Object.keys(lock.cast).length} nhân vật, ${Object.keys(lock.locations).length} bối cảnh, ${Object.keys(lock.props).length} đạo cụ)\n  → ${paths.castingLock}\n  → ${paths.seriesCasting} (các tập sau tự kế thừa)`);
    return {lock};
  }
  const {images,archive}=await fetchBoardImages({client,draft,catalog,paths,withImages:!flags['no-images']});
  const covered=new Set(Object.values(draft.entities.characters).flatMap(e=>[e.name,...(e.names??[])].filter(Boolean).map(fold)));
  const freq=new Map();
  const allText=storyBeats.scenes.flatMap(s=>s.beats.map(b=>b.quote)).join(' ');
  for(const m of allText.matchAll(/(?<![\p{L}])\p{Lu}[\p{L}'’]{2,}(?:\s\p{Lu}[\p{L}'’]{2,})?/gu))freq.set(m[0],(freq.get(m[0])??0)+1);
  const unresolved=[...freq].filter(([name,n])=>n>=4&&![...covered].some(c=>fold(name).includes(c)||c.includes(fold(name)))).sort((a,b)=>b[1]-a[1]).slice(0,10).map(([n,c])=>`${n} (${c})`);
  writeJson(paths.castingDraft,draft);
  writeText(paths.boardMd,renderBoard(draft,{series:flags.series,episode:flags.episode,images,archive,unresolved}));
  const pending=Object.entries(draft.entities).flatMap(([c,es])=>Object.entries(es).filter(([,e])=>!e.asset||e.status==='imported').map(([k])=>`${c}.${k}`));
  log(`✓ Draft casting: ${Object.values(draft.entities).reduce((n,es)=>n+Object.keys(es).length,0)} thực thể, ${pending.length} cần duyệt/khóa.\n  → ${paths.castingDraft}\n  → ${paths.boardMd}${pending.length?`\nCòn mở: ${pending.slice(0,14).join(', ')}${pending.length>14?'…':''}`:'\nSẵn sàng: chạy lại với --lock.'}`);
  return {draft,pending};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await runCli(args=>main(args));
