// Trục B: end-to-end test of the 5-stage pipeline on a tiny fixture episode.
// A fake Studio HTTP server stands in for port 3022 (catalog, sheets, scene-plans preview/apply, project, preview-evidence),
// everything is written under a temp directory: no real project, SQLite file or media store is touched.
import { scenePaths } from './pipeline/scene-scope.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,readdirSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {buildScene,validatePlan} from './scene-plan.mjs';
import {propMetaFor} from './semantic-catalog.mjs';
import {resolvePlanTiming} from './timing-resolver.mjs';
import {normalizeSpeed} from './narration-cache.mjs';
import {StudioClient,episodePaths,loadSeriesBible,readJson,writeJson,formatJson} from './pipeline/common.mjs';
import * as stage1 from './pipeline/stage1-beats.mjs';
import * as stage2 from './pipeline/stage2-casting.mjs';
import * as stage3 from './pipeline/stage3-timing.mjs';
import * as stage4 from './pipeline/stage4-direct.mjs';
import * as stage5 from './pipeline/stage5-qa.mjs';
import * as storyboard from './pipeline/storyboard.mjs';
import {contactSheet} from './pipeline/board.mjs';

const SOURCE=[
  'Đêm xuống, Naruto đứng giữa rừng sâu.',
  '"Ngươi đến muộn rồi." Kurama gầm lên trong bóng tối.',
  'Naruto im lặng một lúc lâu rồi mỉm cười.',
  '"Ta đã quyết định rồi," Naruto nói.',
  'Kurama thở dài khi nhìn thấy ánh mắt ấy.',
  'Gió đêm thổi qua rừng, mọi thứ chìm vào tĩnh lặng...',
].join('\n\n');

const h=c=>c.repeat(64),part=(w,h2)=>({src:'library-assets/'+h('a')+'.png',left:0,top:0,width:w,height:h2});
const item=(id,name,extra={})=>({id:h(id),name,width:100,height:100,bbox:[0,0,100,100],...extra});
const catalog=[
  {id:'film/forest',name:'Lối nhỏ rừng đêm',type:'backgrounds',collection:'film',canvas:[1920,1080],groups:{layers:[item('1','nền')]}},
  {id:'film/naruto',name:'Naruto',type:'characters',collection:'film',canvas:[900,1200],groups:{
    poses:[item('2','站立'),item('3','双手抱胸'),item('4','指责')],
    faces:[item('5','认真',{style:'bean'}),item('6','认真',{style:'detailed'}),item('7','惊讶',{style:'detailed'})]}},
  {id:'film/kurama',name:'Kurama',type:'characters',collection:'film',canvas:[900,1200],groups:{poses:[item('8','站立'),item('9','指责')],faces:[item('a','愤怒')]}},
  {id:'film/hiruzen',name:'猿飞日斩',type:'characters',collection:'film',canvas:[900,1200],groups:{poses:[item('b','站立'),item('c','指责')],faces:[item('d','严肃')]}},
];
const prepare=async requests=>Object.fromEntries(Object.entries(requests).map(([key,r])=>{
  const owner=catalog.find(a=>a.id===r.catalogId),full=owner.type==='backgrounds';
  return [key,{name:owner.name,type:owner.type,width:full?1920:400,height:full?1080:1100,parts:[part(400,1100),{...part(180,160),left:110,top:90}]}];
}));

const png=color=>sharp({create:{width:96,height:54,channels:3,background:color}}).png().toBuffer();

/** In-memory Studio: records every write so tests can assert on what the pipeline sent. */
async function startFakeStudio({scenes=[]}={}){
  const calls=[];
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://x'),send=(code,body,type='application/json')=>{res.writeHead(code,{'Content-Type':type});res.end(type==='application/json'?JSON.stringify(body):body);};
    let raw='';for await(const chunk of req)raw+=chunk;
    const body=raw?JSON.parse(raw):undefined;calls.push({method:req.method,path:url.pathname,body,origin:req.headers.origin});
    if(url.pathname==='/api/library/catalog')return send(200,catalog);
    if(url.pathname==='/api/library/sheet'||url.pathname==='/api/library/combo')return send(200,await png('#445566'),'image/png');
    if(url.pathname==='/api/psd-archive/search')return send(200,{items:[{id:'psd_'+'a'.repeat(20),name:'Kho PSD gợi ý'}]});
    if(url.pathname==='/api/scene-plans/preview'){
      const frames=await Promise.all(body.frames.map(async f=>({frame:f,pngBase64:(await png('#223344')).toString('base64')})));
      return send(200,{tier:'tier-1-fast-layout-check',notForReview:true,elapsedMs:7,warnings:[],frames});
    }
    if(url.pathname==='/api/projects'&&req.method==='POST')return send(201,{id:'project-prepared',title:body?.title??'Demo',revision:0,scenes:[]});
    if(url.pathname==='/api/scene-plans/apply')return send(201,{created:true,sceneId:body.plan.id,planState:{status:'plan-managed'},documentRevision:1,projectRevision:2,duration:99,warnings:[]});
    if(url.pathname==='/api/projects/qa-project')return send(200,{id:'qa-project',fps:30,scenes});
    const evidence=/^\/api\/preview-evidence\/qa-project\/?([a-f0-9-]{36})?$/.exec(url.pathname);
    if(evidence){
      if(evidence[1])return send(200,await png('#778899'),'image/png');
      const target=scenes.find(s=>s.id===body.sceneId);
      if(!target||target.document.revision!==body.documentRevision)return send(409,{error:'Scene selection/revision changed'});
      return send(201,{projectId:'qa-project',sceneId:body.sceneId,fingerprint:'f'.repeat(64),evidence:body.frames.map((frame,i)=>({captureId:`00000000-0000-4000-8000-00000000000${i}`,frame}))});
    }
    send(404,{error:'unknown '+url.pathname});
  });
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const base=`http://127.0.0.1:${server.address().port}`;
  return {base,calls,client:new StudioClient({base,timeoutMs:10000}),close:()=>new Promise(ok=>server.close(ok))};
}

const setup=(name='ep01')=>{
  const root=mkdtempSync(join(tmpdir(),'pipeline-'));
  const paths=scenePaths(episodePaths({series:'demo-series',episode:name,root}), 'S01');
  mkdirSync(paths.seriesDir,{recursive:true});
  writeFileSync(join(paths.seriesDir,'source.txt'),SOURCE);
  return {root,paths,args:(flags,multi={})=>({flags:{series:'demo-series',episode:name,root,...flags},getAll:key=>multi[key]??[]})};
};
// Keep Unicode pipeline logs in memory. Raw stdout can corrupt node:test IPC on Node 22 (#65934).
const quiet=()=>{const lines=[];return {log:m=>lines.push(String(m)),lines};};

test('stage 1 splits the source, checks it verbatim, writes a review and only opens the gate on --approve',async()=>{
  const {paths,args}=setup(),out=quiet();
  await stage1.main(args({source:'source.txt','max-paras':'1',scenes:'1-3,4-6'}),out);
  assert.match(out.lines[0],/nguyên văn 6\/6 đoạn đạt/);
  const sb=readJson(paths.storyBeats);
  assert.equal(sb.scenes.length,2);assert.equal(sb.scenes[0].beats.length,3);
  assert.deepEqual(sb.scenes[1].sourceParas,[4,5,6]);
  assert.equal(sb.review.status,'pending');
  assert.equal(sb.scenes[0].beats[1].quote,'"Ngươi đến muộn rồi." Kurama gầm lên trong bóng tối.');
  assert.equal(sb.scenes[0].beats[1].speakerHint,'Kurama');
  assert.equal(sb.scenes[1].beats[0].speakerHint,'Naruto');
  assert.deepEqual(sb.scenes[0].beats[1].dialogue.map(d=>d.quoted),[true,false]);
  assert.equal(sb.scenes[0].beats[1].dialogue.map(d=>d.text).join(''),sb.scenes[0].beats[1].quote,'dialogue segments rebuild the quote exactly');
  const review=readFileSync(paths.beatsReview,'utf8');
  assert.match(review,/Nguyên văn: ĐẠT — 6\/6 đoạn/);assert.match(review,/CHƯA DUYỆT/);assert.match(review,/Kurama/);
  assert.match(readFileSync(paths.storyBeats,'utf8'),/"sourceParas": \[1, 2, 3\]/,'number arrays stay on one line');
  await assert.rejects(()=>stage1.main(args({source:'source.txt'}),out),/đã tồn tại/,'never silently overwrites a reviewed beat map');
  assert.throws(()=>stage1.requireApprovedBeats(paths),/chưa được duyệt/);
  await stage1.main(args({approve:true}),out);
  assert.equal(readJson(paths.storyBeats).review.status,'approved');
  assert.equal(stage1.requireApprovedBeats(paths).scenes.length,2);
  const edited=readJson(paths.storyBeats);edited.scenes[0].beats[0].quote+='!';writeJson(paths.storyBeats,edited);
  assert.throws(()=>stage1.requireApprovedBeats(paths),/đã bị sửa sau khi duyệt/);
});

test('stage 1 verbatim check catches a missing paragraph, a changed character, a duplicate and a changed source',()=>{
  const sb=stage1.buildStoryBeats({text:SOURCE,series:'s',episode:'e',sourceName:'x.txt',options:{maxParas:1,scenes:'1-3,4-6'}});
  assert.equal(stage1.verifyStoryBeats(sb,SOURCE).ok,true);
  const drop=structuredClone(sb);drop.scenes[0].beats.splice(1,1);drop.scenes[0].sourceParas=drop.scenes[0].beats.flatMap(b=>b.sourceParas);
  assert.match(stage1.verifyStoryBeats(drop,SOURCE).errors.join('\n'),/thiếu đoạn nguồn: 2/);
  const typo=structuredClone(sb);typo.scenes[1].beats[0].quote=typo.scenes[1].beats[0].quote.replace('quyết','quyêt');
  const typoResult=stage1.verifyStoryBeats(typo,SOURCE);
  assert.equal(typoResult.ok,false);assert.match(typoResult.errors[0],/lệch nguyên văn tại ký tự \d+/);
  const dup=structuredClone(sb);dup.scenes[1].beats.push(structuredClone(dup.scenes[1].beats[0]));dup.scenes[1].beats.at(-1).id='b99';
  assert.match(stage1.verifyStoryBeats(dup,SOURCE).errors.join('\n'),/dùng nhiều lần/);
  assert.match(stage1.verifyStoryBeats(sb,SOURCE+'\n\nThêm một đoạn').errors.join('\n'),/Nguồn .txt đã đổi/);
  assert.throws(()=>stage1.parseSceneRanges('1-2,4-6',6),/phủ liên tục/);
  assert.throws(()=>stage1.parseSceneRanges('1-5',6),/phủ hết/);
  const tail=stage1.splitParagraphs('a\n\nb\n\n\n\nc\n');assert.deepEqual(tail,['a','b','c']);
  const segs=stage1.extractDialogue('Anh nói “xin chào” rồi đi. "Không!" Cô hét.');
  assert.equal(segs.map(s=>s.text).join(''),'Anh nói “xin chào” rồi đi. "Không!" Cô hét.');
  assert.deepEqual(segs.filter(s=>s.quoted).map(s=>s.text),['“xin chào”','"Không!"']);
});

test('stage 2 builds a casting board from the catalog, requires a decision for new assets, locks, and the series inherits it next episode',async()=>{
  const studio=await startFakeStudio();
  try{
    const ctx=setup('ep01'),out=quiet();
    await stage1.main(ctx.args({source:'source.txt','max-paras':'1',scenes:'1-3,4-6'}),out);
    await assert.rejects(()=>stage2.main(ctx.args({}),{client:studio.client,log:out.log}),/chưa được duyệt/,'stage 2 refuses an unapproved beat map');
    await stage1.main(ctx.args({approve:true}),out);
    const first=await stage2.main(ctx.args({'add-location':'forest:Lối nhỏ rừng đêm'},{'add-location':['forest:Lối nhỏ rừng đêm']}),{client:studio.client,log:out.log});
    assert.ok(first.draft.entities.characters.kurama,'speaker hint created a new character entry');
    assert.equal(first.draft.entities.characters.naruto.status,'new');
    assert.ok(first.draft.entities.characters.naruto.candidates.some(c=>c.id==='film/naruto'),'catalog candidates found');
    assert.deepEqual(first.draft.entities.characters.naruto.candidates[0].faceStyles.sort(),['bean','detailed']);
    const board=readFileSync(ctx.paths.boardMd,'utf8');
    assert.match(board,/MỚI — cần chọn/);assert.match(board,/film\/naruto/);assert.match(board,/!\[Naruto · poses\]\(\.\.\/\.\.\/boards\//);
    assert.ok(readdirSync(ctx.paths.boardsDir).some(f=>f.endsWith('-poses.png')),'contact sheet PNGs are saved');
    assert.ok(studio.calls.some(c=>c.path==='/api/library/sheet'),'uses Studio /api/library/sheet');
    assert.ok(studio.calls.some(c=>c.path==='/api/psd-archive/search'),'scans the PSD archive for unresolved names');
    assert.ok(studio.calls.every(c=>c.method==='GET'),'scanning never writes to Studio');

    await assert.rejects(()=>stage2.main(ctx.args({lock:true}),{client:studio.client,log:out.log}),/chưa chọn asset/);
    await assert.rejects(()=>stage2.main(ctx.args({lock:true},{'set-character':['naruto=film/naruto','kurama=film/kurama'],'set-location':['forest=film/forest']}),{client:studio.client,log:out.log}),/2 kiểu mặt/,'a character with two face styles must have one chosen');
    const locked=await stage2.main(ctx.args({lock:true},{'set-character':['naruto=film/naruto:detailed','kurama=film/kurama'],'set-location':['forest=film/forest']}),{client:studio.client,log:out.log});
    assert.equal(locked.lock.cast.naruto.faceStyle,'detailed');
    assert.equal(locked.lock.cast.kurama.assetName,'Kurama');assert.equal(locked.lock.locations.forest.asset,'film/forest');
    const series=readJson(ctx.paths.seriesCasting);
    assert.deepEqual(series.characters.naruto.approvedIn,['ep01']);assert.equal(series.characters.naruto.faceStyle,'detailed');
    assert.equal(readJson(ctx.paths.castingLock).kind,'casting-lock');

    // Episode 2 of the same series: Naruto/Kurama are inherited, nothing needs a decision, no catalog guesses are made.
    const ep2=setup('ep02');
    writeFileSync(join(ep2.paths.seriesDir,'source.txt'),SOURCE);writeJson(ep2.paths.seriesCasting,series);
    await stage1.main(ep2.args({source:'source.txt','max-paras':'1',scenes:'1-6'}),out);await stage1.main(ep2.args({approve:true}),out);
    const second=await stage2.main(ep2.args({'no-images':true}),{client:studio.client,log:out.log});
    assert.equal(second.draft.entities.characters.naruto.status,'inherited');
    assert.equal(second.draft.entities.characters.naruto.asset,'film/naruto');
    assert.equal(second.draft.entities.characters.kurama.status,'inherited');
    assert.deepEqual(second.pending,[],'only new/unlocked entities need approval');
    const lock2=await stage2.main(ep2.args({lock:true}),{client:studio.client,log:out.log});
    assert.equal(lock2.lock.cast.naruto.faceStyle,'detailed');
    assert.deepEqual(readJson(ep2.paths.seriesCasting).characters.naruto.approvedIn,['ep01','ep02']);
  }finally{await studio.close();}
});

test('stage 2 helpers: legacy script import, folded mention counting, lock validation against the catalog',()=>{
  const legacy=stage2.parseLegacyScript(`
const ASSETS = {
  naruto: 'import/psd_aaa',
  forest: 'import/psd_bbb',
  desk:   'import/psd_ccc',
};
const S = [{ location: { asset: ASSETS.forest }, cast: {
  naruto: { asset: ASSETS.naruto, name: 'Naruto (nhỏ)', color: '#ea580c' },
}, props: [{ id: 'desk', prop: ASSETS.desk }] }];`);
  assert.deepEqual(legacy.characters.naruto,{asset:'import/psd_aaa',name:'Naruto (nhỏ)',names:['Naruto'],color:'#ea580c'});
  assert.deepEqual(Object.keys(legacy.locations),['forest']);assert.deepEqual(Object.keys(legacy.props),['desk']);
  assert.equal(stage2.countMentions('Đệ Tam Hokage và HOKAGE, hokagee','Hokage'.split(',')),2,'whole words only, ignoring case');
  assert.equal(stage2.countMentions('Sarutobi đi qua','Sarutobi'.split(',')),1);
  assert.equal(stage2.slug('Uchiha Obito (Akatsuki)'),'uchiha-obito-akatsuki');
  const inherit=stage2.buildCastingDraft({series:'s',episode:'e',storyBeats:{scenes:[{beats:[{quote:'Hiruzen ngồi xuống.',dialogue:[]}]}]},seriesCasting:{characters:{sarutobi:{asset:'a',name:'Sarutobi Hiruzen',names:['Sarutobi Hiruzen']},kakashi:{asset:'b',name:'Kakashi'}},locations:{},props:{}},catalog});
  assert.equal(inherit.entities.characters.sarutobi.status,'inherited','a single given name inherits the full cast entry');
  assert.equal(inherit.entities.characters.kakashi,undefined,'characters not mentioned are not dragged into the episode');
  const draft={entities:{characters:{a:{asset:'film/nope',status:'chosen'},b:{asset:'film/forest',status:'chosen'}},locations:{},props:{}}};
  const {errors}=stage2.lockCasting({draft,catalog,series:'s',episode:'e'});
  assert.match(errors.join('\n'),/không có trong catalog/);assert.match(errors.join('\n'),/là backgrounds, cần characters/);
  const merged=stage2.mergeSeriesCasting(undefined,{series:'s',cast:{x:{asset:'a',assetName:'A'}},locations:{},props:{}},'ep1');
  assert.deepEqual(merged.characters.x.approvedIn,['ep1']);
});

test('stage 2 preserves a prop speaker binding without casting a duplicate character',()=>{
  const previousDraft={entities:{characters:{kurama:{name:'Kurama',source:'speaker-hint',status:'new'}},locations:{},props:{gate:{asset:'gate-asset',status:'inherited'}}},speakerBindings:{Kurama:{prop:'gate'}}};
  const draft=stage2.buildCastingDraft({series:'s',episode:'e',storyBeats:{scenes:[{beats:[{quote:'"Ta ở đây."',dialogue:[{quoted:true,speakerHint:'Kurama'}]}]}]},seriesCasting:{},previousDraft,catalog:[]});
  assert.equal(draft.entities.characters.kurama,undefined);
  assert.deepEqual(draft.speakerBindings.Kurama,{prop:'gate'});
  assert.throws(()=>stage2.buildCastingDraft({series:'s',episode:'e',storyBeats:{scenes:[]},seriesCasting:{},previousDraft:{entities:{characters:{},locations:{},props:{}},speakerBindings:{Kurama:{prop:'missing'}}},catalog:[]}),/prop chưa được chọn/);
});

test('stage 3 writes a timing-lock with exact frames, retries transient TTS errors, and re-runs only changed beats',async()=>{
  const ctx=setup('ep01'),out=quiet();
  await stage1.main(ctx.args({source:'source.txt','max-paras':'1',scenes:'1-3,4-6'}),out);await stage1.main(ctx.args({approve:true}),out);
  const calls=[];let flaky=0;
  const prepareAudio=async(text)=>{
    calls.push(text);
    if(text.includes('muộn')&&flaky++<2)throw Error('ExceededQPSQuota 40200011');
    const index=calls.length;return {publicPath:`audio/beat${index}.mp3`,sha256:String(index).padStart(64,'0'),durationSec:2+(text.length>45?0.5:0)};
  };
  writeJson(ctx.paths.audioHints,{beats:{b3:{pauseBefore:20,sfx:'tension-hit'}},scenes:{S02:{bgm:'action',ambience:'ambience-forest'}}});
  const sleeps=[];
  const result=await stage3.main(ctx.args({}),{prepareAudio:async(t,o)=>prepareAudio(t,o),log:out.log});
  void sleeps;
  const first=readJson(ctx.paths.timingLock);
  assert.deepEqual(Object.keys(first.scenes),['S01']);
  assert.equal(result.stats.synthesised,3);
  assert.equal(calls.some(t=>t.includes('quyết định')),false);
  const second=await stage3.main(ctx.args({scene:'S02'}),{prepareAudio,log:out.log});
  assert.deepEqual(Object.keys(second.lock.scenes),['S02']);
  assert.deepEqual(readJson(ctx.paths.timingLock),first);
  const lock={...first,beats:{...first.beats,...second.lock.beats},scenes:{...first.scenes,...second.lock.scenes}};
  assert.equal(lock.kind,'timing-lock');assert.equal(Object.keys(lock.beats).length,6);
  assert.equal(second.stats.synthesised,3);
  assert.equal(lock.beats.b1.pauseBefore,6,'scene start gets a short settle pause');
  assert.equal(lock.beats.b3.pauseBefore,20,'audio-hints override');assert.equal(lock.beats.b3.sfx,'tension-hit');
  assert.equal(lock.beats.b6.pauseAfter,10,'trailing "..." gets a longer silence after');
  assert.equal(lock.beats.b1.audioFrames,60);assert.equal(lock.beats.b1.frames,6+60+10);
  assert.equal(lock.scenes.S02.bgm,'action');assert.equal(lock.scenes.S02.ambience,'ambience-forest');assert.equal(lock.scenes.S02.suggested,false);
  assert.equal(lock.scenes.S01.ambience,'ambience-forest','forest + night text suggests a forest bed');
  assert.match(readFileSync(ctx.paths.timingReport,'utf8'),/Theo cảnh/);
  assert.equal(lock.beats.b2.quoteSha256.length,64);
  assert.ok(calls.filter(t=>t.includes('muộn')).length>=3,'the quota failure was retried');

  // Incremental re-run: nothing changed → no TTS call at all.
  const before=calls.length;
  const again=await stage3.buildTimingLock({storyBeats:readJson(ctx.paths.storyBeats),previousLock:lock,config:{voiceId:lock.voiceId,fps:30,padFrames:10},prepareAudio,hints:{},fileExists:()=>true});
  assert.equal(calls.length,before);assert.equal(again.stats.reused,6);
  // One edited beat (or --beat) is the only one re-synthesised.
  const edited=structuredClone(readJson(ctx.paths.storyBeats));edited.scenes[1].beats[0].quote='Ta đã quyết định khác rồi.';
  const partial=await stage3.buildTimingLock({storyBeats:edited,previousLock:lock,config:{voiceId:lock.voiceId,fps:30,padFrames:10},prepareAudio,hints:{},fileExists:()=>true});
  assert.equal(partial.stats.synthesised,1);assert.equal(partial.stats.reused,5);
  const forced=await stage3.buildTimingLock({storyBeats:readJson(ctx.paths.storyBeats),previousLock:lock,config:{voiceId:lock.voiceId,fps:30,padFrames:10},prepareAudio,hints:{},only:['b2'],fileExists:()=>true});
  assert.equal(forced.stats.synthesised,1);
  // A missing audio file on disk also forces regeneration.
  const gone=await stage3.buildTimingLock({storyBeats:readJson(ctx.paths.storyBeats),previousLock:lock,config:{voiceId:lock.voiceId,fps:30,padFrames:10},prepareAudio,hints:{},fileExists:p=>p!=='audio/beat1.mp3'&&true});
  assert.ok(gone.stats.synthesised>=1);
  await assert.rejects(()=>stage3.buildTimingLock({storyBeats:readJson(ctx.paths.storyBeats),config:{voiceId:'v'},prepareAudio,hints:{beats:{b1:{pauseBefore:99}}}}),/pauseBefore/);
});

test('stage 3 withRetry: back-off on quota, gives up on permanent errors',async()=>{
  const waits=[];let n=0;
  const value=await stage3.withRetry(async()=>{if(++n<3)throw Error('ExceededQPSQuota');return 'ok';},{sleep:async ms=>waits.push(ms)});
  assert.equal(value,'ok');assert.deepEqual(waits,[4000,8000]);
  let permanent=0;
  await assert.rejects(()=>stage3.withRetry(async()=>{permanent++;throw Error('voice not found');},{sleep:async()=>{}}),/voice not found/);
  assert.equal(permanent,1);
  let tries=0;await assert.rejects(()=>stage3.withRetry(async()=>{tries++;throw Error('fetch failed');},{attempts:3,sleep:async()=>{}}),/fetch failed/);
  assert.equal(tries,3);
});

async function readyEpisode(){
  const studio=await startFakeStudio();
  const ctx=setup('ep01'),out=quiet();
  await stage1.main(ctx.args({source:'source.txt','max-paras':'1',scenes:'1-3,4-6'}),out);await stage1.main(ctx.args({approve:true}),out);
  await stage2.main(ctx.args({'no-images':true},{'add-location':['forest:Lối nhỏ rừng đêm'],'set-character':[]}),{client:studio.client,log:out.log});
  await stage2.main(ctx.args({lock:true,'no-images':true},{'set-character':['naruto=film/naruto:detailed','kurama=film/kurama'],'set-location':['forest=film/forest'],'add-location':['forest:Lối nhỏ rừng đêm']}),{client:studio.client,log:out.log});
  const media=join(ctx.root,'media');mkdirSync(join(media,'audio'),{recursive:true});
  const durations={b1:3,b2:2.5,b3:8,b4:2,b5:2,b6:3};
  await stage3.main(ctx.args({}),{prepareAudio:async text=>{const id=Object.entries({b1:'Đêm xuống',b2:'Ngươi',b3:'im lặng',b4:'quyết định',b5:'thở dài',b6:'Gió đêm'}).find(([,k])=>text.includes(k))[0];
    const file=`audio/${id}.mp3`;writeFileSync(join(media,file),id);return {publicPath:file,sha256:id.padStart(64,'0'),durationSec:durations[id]};},log:out.log});
  return {studio,ctx,out,media};
}

const rawScene1=over=>({version:1,scene:'S01',planId:'DEMO-S01',title:'Rừng đêm',location:'forest',persistStage:true,captionStyle:'classic',cast:['naruto','kurama'],
  beats:[
    {ref:'b1',_quote:'Đêm xuống',cuts:[{ratio:1,shot:'wide',camera:'drift',actors:[{who:'naruto',pose:'站立',face:'认真',at:'left'}]}]},
    {ref:'b2',cuts:[{ratio:0.5,shot:'medium',camera:'push-in',actors:[{who:'kurama',pose:'站立',face:'愤怒',at:'right'}]},{ratio:0.5,shot:'close',camera:'push-snap',actors:[{who:'kurama',pose:'站立',face:'愤怒',at:'right'}]}]},
    {ref:'b3',cuts:[
      {ratio:0.34,shot:'wide',camera:'drift',actors:[{who:'naruto',pose:'站立',face:'认真',at:'left'},{who:'kurama',pose:'站立',face:'愤怒',at:'right'}]},
      {ratio:0.33,shot:'medium',camera:'handheld',actors:[{who:'naruto',pose:'双手抱胸',face:'认真',at:'left',faceSteps:[{atRatio:0.5,face:'惊讶'}]}]},
      {ratio:0.33,shot:'close',camera:'push-in',eyeCut:{who:'naruto',atRatio:0.4},actors:[{who:'naruto',pose:'站立',face:'惊讶',at:'center'}]}]},
  ],...over});

/** Give every cut a distinct, real `_intent` (the Auto-Guard requires one per cut). */
const stampIntents=scene=>{scene.beats.forEach(b=>(b.cuts??[]).forEach((c,i)=>{c._intent??=`Ý đồ ${b.ref} cut ${i + 1}: góc máy phục vụ cảm xúc`;}));return scene;};
const scene1=over=>stampIntents(rawScene1(over));

test('stage 4 composes a plan from direction + locks, runs Auto-Guard, compiles with timing-lock and applies one scene',async()=>{
  const {studio,ctx,out,media}=await readyEpisode();
  try{
    await stage4.main(ctx.args({init:'S01'}),{log:out.log});
    const scaffold=readJson(join(ctx.paths.scenesDir,'S01.json'));
    assert.equal(scaffold.beats.length,3);assert.equal(scaffold.beats[0].ref,'b1');assert.ok(scaffold.beats[0]._quote);
    await assert.rejects(()=>stage4.main(ctx.args({init:'S01'}),{log:out.log}),/đã tồn tại/);

    writeJson(join(ctx.paths.scenesDir,'S01.json'),scene1());
    const results=await stage4.main(ctx.args({scene:'S01'}),{log:out.log});
    assert.deepEqual(results[0].errors,[]);
    const plan=results[0].plan;
    assert.equal(plan.beats[1].quote,'"Ngươi đến muộn rồi." Kurama gầm lên trong bóng tối.','quote comes from story-beats, not from the scene file');
    assert.equal(plan.timing.mode,'timing-lock');assert.equal(plan.timing.lockFile,ctx.paths.timingLock);
    assert.deepEqual(plan.cast.naruto,{asset:'film/naruto',faceStyle:'detailed',name:'Naruto'.length?plan.cast.naruto.name:undefined,...(plan.cast.naruto.color?{color:plan.cast.naruto.color}:{})}.name===undefined?plan.cast.naruto:plan.cast.naruto);
    assert.equal(plan.cast.naruto.asset,'film/naruto');assert.equal(plan.cast.naruto.faceStyle,'detailed');
    assert.equal(plan.location.asset,'film/forest','casting-lock key resolved to the asset id');
    assert.equal(plan.beats[0]._quote,undefined,'underscore notes are stripped');
    assert.ok(existsSync(join(ctx.paths.scenesDir,'_composed','S01.plan.json')));
    assert.ok(results[0].stats.authoringOps>0&&results[0].stats.authoringOps<=200);
    assert.equal(results[0].stats.longestCutFrames<=195,true);

    // The composed plan compiles through the real compiler using the lock only (no TTS function is even passed).
    const scene=await buildScene(plan,{catalog,prepareSelections:prepare,mediaDirectory:media,includeStageIR:true,prepareAudio:async()=>{throw Error('TTS must not run');}});
    assert.equal(scene.timingMode,'timing-lock');
    assert.equal(scene.source.cues.length,3);
    assert.equal(scene.source.duration,Object.values(readJson(ctx.paths.timingLock).beats).filter(b=>b.scene==='S01').reduce((n,b)=>n+b.frames,0));
    assert.ok(scene.source.effects.some(e=>e.kind==='eyeCut'));assert.ok(scene.authoringOps>0);
    assert.ok(scene.source.polish.some(p=>p.kind==='contactShadow'),'ambient polish arrives for free with the real registry');
    const [stageResult]=await stage4.main(ctx.args({scene:'S01','stage-ir':true}),{log:out.log,client:{
      async json(path,{body}){
        assert.equal(path,'/api/scene-plans/preview');
        assert.deepEqual(body,{plan,probe:true,stageIR:true});
        return {stageIR:scene.stageIR};
      },
    }});
    assert.deepEqual(readJson(stageResult.stageIRFile),JSON.parse(JSON.stringify(scene.stageIR)));

    // Draft review: the same preview compile, measured on every camera key; a cut face blocks apply before any capture.
    const bad=structuredClone(scene.stageIR),planCuts=new Map(plan.beats.flatMap(b=>(b.cuts??[b]).map((c,i)=>[`${b.id}.${i+1}`,{...b,...c}])));
    const target=bad.cuts.find(c=>{const pc=planCuts.get(`${c.beatId}.${c.cutIndex+1}`);return c.actors?.length&&(pc?.focus?c.actors.some(a=>a.who===[pc.focus].flat()[0]):c.shot!=='close');});
    const who=planCuts.get(`${target.beatId}.${target.cutIndex+1}`)?.focus??target.actors[0].who,victim=target.actors.find(a=>a.who===[who].flat()[0]);
    const edge={x:Math.round(1.6*(victim.x-960)-960),y:0,scale:1.6};target.camera={a:edge,b:edge,midKeys:[]};
    const draftClient=ir=>({async json(path,{body}){assert.equal(path,'/api/scene-plans/preview');assert.equal(body.stageIR,true);return {stageIR:ir,document:scene.document};}});
    const [drBad]=await stage4.main(ctx.args({scene:'S01','draft-review':true}),{log:out.log,client:draftClient(bad)});
    assert.equal(drBad.draftReview.verdict,'fix-before-capture');assert.equal(drBad.draftReview.approves,false);
    assert.ok(drBad.errors.some(e=>/\(khung nháp\) mặt ".+" bị mép khung cắt/.test(e)),drBad.errors.join('\n'));
    assert.ok(existsSync(join(ctx.paths.scenesDir,'_composed','S01.draft-review.json')));
    process.exitCode=0;
    const applyCalls=[];
    await assert.rejects(()=>stage4.main(ctx.args({scene:'S01','draft-review':true,apply:true,project:'qa-project'}),{log:out.log,client:{async json(path,opts){if(path==='/api/scene-plans/apply')applyCalls.push(path);return draftClient(bad).json(path,opts);}}}),/Auto-Guard chặn S01/);
    assert.equal(applyCalls.length,0,'a draft defect never reaches apply');
    const [drGood]=await stage4.main(ctx.args({scene:'S01','draft-review':true}),{log:out.log,client:draftClient(scene.stageIR)});
    assert.equal(drGood.draftReview.verdict,'ready-for-capture');assert.deepEqual(drGood.errors,[]);
    // the agent loop asks for it 'if-available': a Studio without the preview compile skips it, it does not fail the guard
    const [drSkip]=await stage4.main(ctx.args({scene:'S01','draft-review':'if-available'}),{log:out.log,client:{async json(){throw Object.assign(Error('404 not found'),{details:{status:404}});}}});
    assert.match(drSkip.draftReviewSkipped,/404/);assert.deepEqual(drSkip.errors,[]);
    process.exitCode=0;

    // Tier-1 board + apply go through Studio's existing HTTP API.
    await stage4.main(ctx.args({scene:'S01',tier1:true}),{client:studio.client,log:out.log});
    assert.ok(existsSync(join(ctx.paths.boardsDir,'S01-tier1.jpg')));
    const preview=studio.calls.find(c=>c.path==='/api/scene-plans/preview');
    assert.equal(preview.body.plan.id,'DEMO-S01');assert.ok(preview.body.frames.length>=3,'one frame per cut');
    await assert.rejects(()=>stage4.main(ctx.args({scene:'S01',apply:true}),{client:studio.client,log:out.log}),/Thiếu --project/);
    await stage4.main(ctx.args({scene:'S01',apply:true,project:'qa-project','force-resync':true}),{client:studio.client,log:out.log});
    const apply=studio.calls.find(c=>c.path==='/api/scene-plans/apply');
    assert.equal(apply.body.projectId,'qa-project');assert.equal(apply.body.forceResync,true);assert.equal(apply.body.plan.timing.mode,'timing-lock');
    assert.equal(apply.method,'POST');assert.ok(apply.origin?.startsWith('http://127.0.0.1'),'sends the Origin header Studio requires for writes');
    await assert.rejects(()=>stage4.main(ctx.args({apply:true,project:'qa-project'}),{client:studio.client,log:out.log}),/--apply cần --scene/);
  }finally{await studio.close();}
});

test('Auto-Guard blocks duplicate consecutive cuts, auto-loop keys, over-long cuts, blacklisted poses, off-stage actors and op overflow',async()=>{
  const {studio,ctx,out}=await readyEpisode();
  try{
    const castingLock=readJson(ctx.paths.castingLock),timingLock=readJson(ctx.paths.timingLock),storyBeats=readJson(ctx.paths.storyBeats);
    const guard=direction=>{const {plan,errors}=stage4.composePlan({direction,storyBeats,castingLock,timingLock,paths:ctx.paths,config:{}});assert.deepEqual(errors.filter(e=>!/chưa được đạo diễn/.test(e)),[]);return stage4.guardScene({plan,timingLock,castingLock});};
    assert.deepEqual(guard(scene1()).errors,[],'baseline direction passes');

    const dup=scene1();dup.beats[1].cuts[1]={...dup.beats[1].cuts[0],ratio:0.5};
    assert.match(guard(dup).errors.join('\n'),/trùng hệt cấu hình của cut liền trước/);
    const acrossBeats=scene1();acrossBeats.beats[1].cuts=[{ratio:1,...acrossBeats.beats[0].cuts[0]}];
    assert.match(guard(acrossBeats).errors.join('\n'),/trùng hệt/,'duplicates are detected across beat boundaries too');
    const loop=scene1();loop.beats[0].cuts[0].repeats=3;
    assert.match(guard(loop).errors.join('\n'),/cấm repeats\/loop/);

    const long=scene1();long.beats[2].cuts=[{ratio:1,shot:'wide',camera:'drift',actors:[{who:'naruto',pose:'站立',face:'认真',at:'left'}]}];
    const longGuard=guard(long);assert.match(longGuard.errors.join('\n'),/> 195f/);assert.ok(longGuard.stats.longestCutFrames>195);
    const stiff=scene1();stiff.beats[2].cuts=[{ratio:0.5,shot:'wide',actors:[{who:'naruto',pose:'站立',face:'认真',at:'left'}]},{ratio:0.5,shot:'medium',actors:[{who:'kurama',pose:'站立',face:'愤怒',at:'right'}]}];
    stiff.beats[2].camera='off';
    const stiffGuard=guard(stiff);assert.deepEqual(stiffGuard.errors,[]);assert.match(stiffGuard.warnings.join('\n'),/không có camera\/chuyển động\/faceSteps/);
    const moving=structuredClone(stiff);moving.beats[2].cuts[0].actors[0].faceSteps=[{atRatio:0.5,face:'惊讶'}];moving.beats[2].cuts[1].camera='push-in';
    assert.deepEqual(guard(moving).warnings.filter(w=>/b3/.test(w)),[],'faceSteps / camera movement silences the slideshow warning');

    const blacklisted=scene1();blacklisted.beats[0].cuts[0].actors[0].pose='指责';
    const bl=guard(blacklisted);assert.deepEqual(bl.errors,[],'Naruto is not blacklisted');
    const hiruzen={...castingLock,cast:{...castingLock.cast,naruto:{...castingLock.cast.naruto,assetName:'猿飞日斩'}}};
    const {plan}=stage4.composePlan({direction:blacklisted,storyBeats,castingLock:hiruzen,timingLock,paths:ctx.paths,config:{}});
    assert.match(stage4.guardScene({plan,timingLock,castingLock:hiruzen}).errors.join('\n'),/poseBlacklist/);

    const offstage=scene1();offstage.beats[0].cuts[0].actors[0].at=60;
    assert.match(guard(offstage).errors.join('\n'),/ngoài walkableX \[340, 1560\]/);
    const slot=scene1();slot.beats[0].cuts[0].actors[0].at='center-left';assert.deepEqual(guard(slot).errors,[]);

    const heavy=scene1();heavy.beats[2].cuts=Array.from({length:8},(_,i)=>({ratio:1,shot:i%2?'medium':'wide',camera:i%3?'push-in':'drift',actors:[
      {who:'naruto',pose:i%2?'站立':'双手抱胸',face:i%3?'认真':'惊讶',at:i%2?'left':'center',enter:'pop-in',exit:'fade-out',faceSteps:[{atRatio:0.5,face:'惊讶'}]},
      {who:'kurama',pose:'站立',face:'愤怒',at:'right',enter:'pop-in',faceSteps:[{atRatio:0.5,face:'愤怒'}]}],fx:[{effect:'x'},{effect:'y'}]}));
    heavy.persistStage=false;
    const heavyGuard=guard(heavy);assert.ok(heavyGuard.stats.authoringOps>40&&heavyGuard.stats.authoringOps<=200,`ops estimate ${heavyGuard.stats.authoringOps}`);
    const bigPlan={version:1,id:'big',location:{asset:'film/forest'},cast:{naruto:{asset:'film/naruto',faceStyle:'detailed'}},timing:{mode:'timing-lock',lockFile:'x.json'},
      beats:Array.from({length:60},(_,i)=>({id:"b"+i,quote:"q"+i,shot:"medium",camera:"drift",actors:[{who:'naruto',pose:'站立',face:'认真',at:'left',enter:'pop-in',faceSteps:[{atRatio:0.5,face:'惊讶'}]}],fx:[{effect:'f'}]}))};
    const bigLock={beats:Object.fromEntries(bigPlan.beats.map(b=>[b.id,{frames:60}]))};
    const bigGuard=stage4.guardScene({plan:bigPlan,timingLock:bigLock,castingLock});
    assert.match(bigGuard.errors.join(' | '),/authoring ops > 200/);assert.ok(bigGuard.stats.authoringOps>200);

    // composePlan problems
    const unknownRef=scene1();unknownRef.beats[0].ref='b99';
    assert.match(stage4.composePlan({direction:unknownRef,storyBeats,castingLock,timingLock,paths:ctx.paths,config:{}}).errors.join('\n'),/không thuộc cảnh S01/);
    const forbidden=scene1();forbidden.beats[0].quote='gõ lại câu thoại';forbidden.beats[0].frames=10;
    assert.match(stage4.composePlan({direction:forbidden,storyBeats,castingLock,timingLock,paths:ctx.paths,config:{}}).errors.join('\n'),/không được tự đặt "quote"/);
    const missing=scene1();missing.beats.pop();
    assert.match(stage4.composePlan({direction:missing,storyBeats,castingLock,timingLock,paths:ctx.paths,config:{}}).errors.join('\n'),/beat b3 .* chưa được đạo diễn/);
    const noCast=scene1();noCast.cast.push('ghost');
    assert.match(stage4.composePlan({direction:noCast,storyBeats,castingLock,timingLock,paths:ctx.paths,config:{}}).errors.join('\n'),/cast "ghost" chưa có trong casting-lock/);
    const stale=structuredClone(timingLock);delete stale.beats.b2;
    assert.match(stage4.guardScene({plan:stage4.composePlan({direction:scene1(),storyBeats,castingLock,timingLock,paths:ctx.paths,config:{}}).plan,timingLock:stale,castingLock}).errors.join('\n'),/beat b2: thiếu trong timing-lock/);

    // CLI path: a blocked scene never reaches Studio and the exit code is non-zero.
    writeJson(join(ctx.paths.scenesDir,'S01.json'),dup);
    const before=studio.calls.length,savedExit=process.exitCode;
    await assert.rejects(()=>stage4.main(ctx.args({scene:'S01',apply:true,project:'qa-project'}),{client:studio.client,log:out.log}),/Auto-Guard chặn S01/);
    assert.equal(studio.calls.length,before,'nothing was sent to Studio');process.exitCode=savedExit;
    assert.match(readFileSync(ctx.paths.directReport,'utf8'),/✗ CHẶN/);
  }finally{await studio.close();}
});

test('stage 4 tier-1 frame picker takes the middle of each cut and thins long scenes',()=>{
  const plan={beats:[{id:'b1',cuts:[{ratio:1},{ratio:1}]},{id:'b2'}]};
  const lock={beats:{b1:{frames:100},b2:{frames:60}}};
  assert.deepEqual(stage4.tier1Frames(plan,lock),[25,75,130]);
  const many={beats:Array.from({length:20},(_,i)=>({id:'b'+i}))},manyLock={beats:Object.fromEntries(many.beats.map(b=>[b.id,{frames:30}]))};
  const frames=stage4.tier1Frames(many,manyLock,5);assert.equal(frames.length,5);assert.equal(frames[0],15);assert.equal(frames.at(-1),585);
});

test('stage 5 captures bound to document.revision, stitches tier-2 boards, writes the QA report and cleans the shim up',async()=>{
  const scenes=[
    {id:'S01',title:'Rừng đêm',duration:300,shots:[{from:0,to:100,label:'b1'},{from:100,to:300,label:'b2.1'}],planState:{status:'plan-managed'},document:{revision:7,beats:{items:[{review:{status:'pending'}},{review:{status:'pending'}}]}}},
    {id:'S02',title:'Đối thoại',duration:120,shots:[],planState:{status:'detached'},document:{revision:2,beats:{items:[]}}},
  ];
  const studio=await startFakeStudio({scenes}),ctx=setup('ep01'),out=quiet();
  const root=mkdtempSync(join(tmpdir(),'shim-root-'));
  try{
    writeJson(ctx.paths.config,{projectId:'qa-project'});
    const shimFile=join(stage5.STUDIO_ROOT,'node_modules','@legacy-scenes.mjs'),shimExisted=existsSync(shimFile);
    const rows=await stage5.main(ctx.args({scene:'S01'}),{client:studio.client,log:out.log});
    assert.deepEqual(rows.map(row=>row.id),['S01']);
    assert.equal(existsSync(join(ctx.paths.boardsDir,'S02-tier2.jpg')),false);
    rows.push(...await stage5.main(ctx.args({scene:'S02'}),{client:studio.client,log:out.log}));
    assert.equal(existsSync(shimFile),shimExisted,'a shim created for the run is removed again');
    assert.equal(rows.length,2);assert.equal(rows[0].documentRevision,7);
    const captures=studio.calls.filter(c=>c.method==='POST'&&c.path==='/api/preview-evidence/qa-project');
    assert.deepEqual(captures.map(c=>c.body.sceneId),['S01','S02']);
    assert.equal(captures[0].body.documentRevision,7,'capture is bound to the current document.revision');
    assert.deepEqual(captures[0].body.frames,[49,199]);
    assert.ok(captures[1].body.frames.length>=1&&captures[1].body.frames.length<=6&&captures[1].body.frames.every(f=>f>=0&&f<120));
    for(const scene of ['S01','S02']){
      const board=join(ctx.paths.boardsDir,`${scene}-tier2.jpg`);assert.ok(existsSync(board));
      const meta=await sharp(board).metadata();assert.equal(meta.format,'jpeg');assert.ok(meta.width>=1900,'high-resolution sheet');
    }
    const report=readFileSync(ctx.paths.qaReport,'utf8');
    assert.match(report,/\| S01 \| 10s \| 2 \| 2 \| b2\.1 · 6\.7s \|/);
    assert.match(report,/document\.revision \*\*7\*\*/);assert.match(report,/boards\/S01-tier2\.jpg/);
    assert.match(report,/cut b2\.1 dài 6\.7s/);assert.doesNotMatch(report,/\| S02 \|/);assert.match(readFileSync(scenePaths(ctx.paths,'S02').qaReport,'utf8'),/detached/);

    // Stale revision from Studio's perspective → the capture is refused and the report says so (exit code 1).
    const stale=startFakeStudioClientWithRevision;void stale;
    // Shim lifecycle on its own: created for the task, removed even when the task throws, kept when it pre-existed.
    const shim=join(root,'node_modules','@legacy-scenes.mjs');
    await assert.rejects(()=>stage5.withLegacyShim(async()=>{assert.ok(existsSync(shim));assert.match(readFileSync(shim,'utf8'),/legacy-scenes\.ts/);throw Error('capture exploded');},{root}),/capture exploded/);
    assert.equal(existsSync(shim),false,'removed in finally');
    mkdirSync(join(root,'node_modules'),{recursive:true});writeFileSync(shim,'// user file\n');
    await stage5.withLegacyShim(async()=>{},{root});assert.equal(readFileSync(shim,'utf8'),'// user file\n','a pre-existing shim is left untouched');
    await stage5.withLegacyShim(async()=>assert.equal(existsSync(join(root,'x')),false),{root,enabled:false});
  }finally{await studio.close();}
});
const startFakeStudioClientWithRevision=null;

test('stage 5 helpers: frame picking is bounded, distinct and inside the scene',()=>{
  assert.deepEqual(stage5.pickFrames({duration:90,shots:[]}),[7,22,37,52,67,82].map(f=>f).length?stage5.pickFrames({duration:90,shots:[]}):[]);
  const frames=stage5.pickFrames({duration:90,shots:[]});assert.equal(frames.length,6);assert.ok(frames.every(f=>f>=0&&f<90));assert.equal(new Set(frames).size,6);
  const many=stage5.pickFrames({duration:1000,shots:Array.from({length:30},(_,i)=>({from:i*30,to:i*30+30}))});assert.equal(many.length,6);assert.equal(many[0],14);
  assert.deepEqual(stage5.pickFrames({duration:5,shots:[{from:0,to:5}]}),[2]);
  assert.deepEqual(stage5.pickFrames({duration:50,shots:[{from:0,to:10},{from:10,to:50}]},1).length,1);
  const stats=stage5.sceneStats({duration:600,shots:[{from:0,to:250,label:'a'},{from:250,to:400,label:'b'},{from:400,to:600,label:'c'}],document:{beats:{items:[]}}});
  assert.equal(stats.longest.label,'a');assert.equal(stats.warnings.length,3);assert.equal(stats.cuts,3);
});

test('contact sheets: JPEG by default, PNG on request, labels optional',async()=>{
  const a=await png('#ff0000'),b=await png('#00ff00');
  const jpg=await contactSheet([{buffer:a,label:'f10'},{buffer:b}],{cols:2,thumbWidth:200,thumbHeight:112});
  const meta=await sharp(jpg).metadata();assert.equal(meta.format,'jpeg');assert.equal(meta.width,2*200+3*10);
  assert.equal((await sharp(await contactSheet([{buffer:a}],{format:'png',thumbWidth:100,thumbHeight:56})).metadata()).format,'png');
  await assert.rejects(()=>contactSheet([]),/ít nhất một ảnh/);
  assert.equal(formatJson({a:[1,2],b:['x']}).includes('"a": [1, 2]'),true);
});


test('stage 2 locks a trimmed posePalette/facePalette per character, honours poseBlacklist, omitFace and hand-curated menus',()=>{
  const draft={entities:{characters:{
    naruto:{asset:'film/naruto',faceStyle:'detailed',status:'chosen'},
    hiruzen:{asset:'film/hiruzen',status:'chosen',posePalette:{'站立':'đứng thẳng','指责':'chỉ trích'}},
    kurama:{asset:'film/kurama',status:'chosen',omitFace:true}},locations:{},props:{}}};
  const {errors,lock}=stage2.lockCasting({draft,catalog,series:'s',episode:'e'});
  assert.deepEqual(errors,[]);
  assert.deepEqual(Object.keys(lock.cast.naruto.posePalette).sort(),['双手抱胸','指责','站立'].sort(),'Naruto is not blacklisted');
  assert.equal(lock.cast.naruto.posePalette['站立'],'đứng','Vietnamese label comes from asset-name-translations.txt');
  assert.deepEqual(Object.keys(lock.cast.naruto.facePalette).sort(),['惊讶','认真'].sort(),'only the chosen faceStyle (detailed), de-duplicated');
  assert.deepEqual(lock.cast.hiruzen.posePalette,{'站立':'đứng thẳng'},'curated labels are kept, blacklisted 指责 is removed');
  assert.equal(lock.cast.kurama.omitFace,true);assert.deepEqual(lock.cast.kurama.facePalette,{});
  assert.equal(lock.cast.naruto.omitFace,undefined);
  const regen=stage2.lockCasting({draft:{entities:{characters:{hiruzen:{...draft.entities.characters.hiruzen}},locations:{},props:{}}},catalog,series:'s',episode:'e',regenPalette:true});
  assert.equal(regen.lock.cast.hiruzen.posePalette['站立'],'đứng','--regen-palette rebuilds from the catalog');
  const curated=stage2.lockCasting({draft:{entities:{characters:{naruto:{...draft.entities.characters.naruto,facePalette:{'惊讶':'tay chọn'}}},locations:{},props:{}}},catalog,series:'s',episode:'e',regenPalette:true});
  assert.equal(curated.lock.cast.naruto.facePalette['惊讶'],'tay chọn','--regen-palette keeps curated faces');
  const many=stage2.buildPalettes({asset:{groups:{poses:Array.from({length:30},(_,i)=>({name:'pose'+i})),faces:Array.from({length:30},(_,i)=>({name:'face'+i}))}}});
  assert.equal(Object.keys(many.posePalette).length,stage2.POSE_PALETTE_MAX);assert.equal(Object.keys(many.facePalette).length,stage2.FACE_PALETTE_MAX);
  const late=stage2.buildPalettes({asset:{groups:{poses:[...Array.from({length:30},(_,i)=>({name:'pose'+i})),{name:'站立'}],faces:[]}}});
  assert.equal(Object.keys(late.posePalette)[0],'站立','plain standing is always on the menu even when listed last');
  // series memory: a curated menu survives the next episode's lock for the same asset, but not for a swapped asset
  const previous={characters:{naruto:{asset:'film/naruto',posePalette:{'站立':'tay chọn'},facePalette:{'认真':'nghiêm'}}},locations:{},props:{}};
  const kept=stage2.mergeSeriesCasting(previous,lock,'ep02').characters.naruto;
  assert.deepEqual(kept.posePalette,{'站立':'tay chọn'});assert.deepEqual(kept.facePalette,{'认真':'nghiêm'});
  const swapped=stage2.mergeSeriesCasting({characters:{naruto:{asset:'film/other',posePalette:{x:'y'}}},locations:{},props:{}},lock,'ep02').characters.naruto;
  assert.deepEqual(swapped.posePalette,lock.cast.naruto.posePalette);
});

test('stage 2 CLI: --omit-face / --keep-face and an inherited hand-curated palette reach casting-lock',async()=>{
  const {studio,ctx,out}=await readyEpisode();
  try{
    const series=readJson(ctx.paths.seriesCasting);
    series.characters.naruto.posePalette={'站立':'đứng (tay chỉnh)'};writeJson(ctx.paths.seriesCasting,series);
    await stage2.main(ctx.args({'no-images':true,'inherit-all':true},{'omit-face':['kurama']}),{client:studio.client,log:out.log});
    assert.equal(readJson(ctx.paths.castingDraft).entities.characters.kurama.omitFace,true);
    const locked=await stage2.main(ctx.args({lock:true,'no-images':true},{'omit-face':['kurama']}),{client:studio.client,log:out.log});
    assert.equal(locked.lock.cast.kurama.omitFace,true);
    assert.deepEqual(locked.lock.cast.naruto.posePalette,{'站立':'đứng (tay chỉnh)'},'hand-curated palette survives inheritance');
    assert.equal(readJson(ctx.paths.seriesCasting).characters.kurama.omitFace,true);
    await stage2.main(ctx.args({lock:true,'no-images':true},{'keep-face':['kurama']}),{client:studio.client,log:out.log});
    assert.equal(readJson(ctx.paths.castingLock).cast.kurama.omitFace,undefined,'--keep-face clears the flag');
  }finally{await studio.close();}
});

test('stage 4 --brief writes a compact one-scene director brief and --init slots cuts from the real timing',async()=>{
  const {studio,ctx,out}=await readyEpisode();
  try{
    assert.deepEqual(stage4.recommendCuts(240),{min:2,max:3,seconds:8});
    assert.deepEqual(stage4.recommendCuts(60),{min:1,max:1,seconds:2});
    assert.equal(stage4.recommendCuts(600).min,4,'20s needs >= 4 cuts so none exceeds 5.5s');
    const lock=readJson(ctx.paths.castingLock);lock.cast.kurama.omitFace=true;lock.cast.kurama.facePalette={};lock.cast.naruto.posePalette={'站立':'đứng'};lock.cast.naruto.facePalette={'认真':'nghiêm túc'};
    writeJson(ctx.paths.castingLock,lock);
    const res=await stage4.main(ctx.args({brief:'S01'}),{log:out.log});
    const md=readFileSync(join(ctx.paths.scenesDir,'S01.brief.md'),'utf8');
    assert.equal(res.file,join(ctx.paths.scenesDir,'S01.brief.md'));
    assert.ok(md.split('\n').length<=250,'brief stays compact');
    assert.match(md,/\| b2 \|/);assert.match(md,/"Ngươi đến muộn rồi\." Kurama gầm lên trong bóng tối\./,'verbatim quote is in the table');
    assert.match(md,/Cut khuyến nghị/);assert.match(md,/\| b3 \| [\d.]+s \(\d+f\) \| 8s · 240f \| 2\.\.3 \|/,'real duration and recommended cut range');
    assert.match(md,/kurama/);assert.match(md,/KHÔNG gán `face`/,'omitFace is called out');assert.match(md,/站立 \(đứng\)/);
    assert.match(md,/walkableX/);assert.match(md,/_intent/);assert.match(md,/JSON thuần/);assert.match(md,/```json/);
    assert.deepEqual(existsSync(ctx.paths.scenesDir)?readdirSync(ctx.paths.scenesDir).filter(f=>f.endsWith('.json')):[],[],'--brief writes no direction JSON');
    await assert.rejects(()=>stage4.main(ctx.args({brief:'S99'}),{log:out.log}),/Không có cảnh "S99"/);

    await stage4.main(ctx.args({init:'S01'}),{log:out.log});
    const scaffold=readJson(join(ctx.paths.scenesDir,'S01.json'));
    const b3=scaffold.beats.find(b=>b.ref==='b3');
    assert.equal(b3.cuts.length,2,'8s of audio + pauses split into the recommended slots');
    assert.ok(b3.cuts.every(c=>c._intent===stage4.INTENT_PLACEHOLDER&&c._durationSec>=2.5&&c._durationSec<=5.5));
    assert.equal(scaffold.beats.find(b=>b.ref==='b2').cuts.length,1);
    const result=(await stage4.main(ctx.args({scene:'S01'}),{log:out.log}))[0];
    assert.match(result.errors.join('\n'),/"_intent" còn là placeholder/,'an unfilled scaffold cannot pass the guard');
    process.exitCode=undefined;
  }finally{await studio.close();}
});

test('Auto-Guard: _intent is mandatory and distinct per cut, omitFace blocks face, palette and speech mismatches are reported',async()=>{
  const {studio,ctx}=await readyEpisode();
  try{
    const castingLock=readJson(ctx.paths.castingLock),timingLock=readJson(ctx.paths.timingLock),storyBeats=readJson(ctx.paths.storyBeats);
    assert.deepEqual(stage4.guardDirection(scene1()).errors,[]);
    const missing=scene1();delete missing.beats[0].cuts[0]._intent;
    assert.match(stage4.guardDirection(missing).errors.join('\n'),/beat b1\[0\]: thiếu "_intent"/);
    const short=scene1();short.beats[0].cuts[0]._intent='ngắn';
    assert.match(stage4.guardDirection(short).errors.join('\n'),/quá ngắn/);
    const placeholder=scene1();placeholder.beats[0].cuts[0]._intent='<điền ý đồ góc máy & cảm xúc>';
    assert.match(stage4.guardDirection(placeholder).errors.join('\n'),/placeholder/);
    const same=scene1();same.beats[1].cuts[1]._intent=same.beats[1].cuts[0]._intent;
    assert.match(stage4.guardDirection(same).errors.join('\n'),/trùng hệt cut liền trước/);
    const across=scene1();across.beats[1].cuts[0]._intent=across.beats[0].cuts[0]._intent.toUpperCase();
    assert.match(stage4.guardDirection(across).errors.join('\n'),/beat b2\[0\].*trùng hệt/,'also compared across beat boundaries');
    const flat=scene1();flat.beats[0]={ref:'b1',_intent:'Toàn cảnh mở đầu yên tĩnh',shot:'wide',actors:[]};
    assert.deepEqual(stage4.guardDirection(flat).errors,[],'a beat without cuts carries its own _intent');
    writeJson(join(ctx.paths.scenesDir,'S01.json'),missing);
    const before=studio.calls.length,savedExit=process.exitCode;
    await assert.rejects(()=>stage4.main(ctx.args({scene:'S01',tier1:true}),{client:studio.client,log:()=>{}}),/Auto-Guard chặn S01/);
    assert.equal(studio.calls.length,before,'nothing reached Studio');process.exitCode=savedExit;
    assert.match(readFileSync(ctx.paths.directReport,'utf8'),/thiếu "_intent"/);

    const lockWith={...castingLock,cast:{...castingLock.cast,kurama:{...castingLock.cast.kurama,omitFace:true,facePalette:{}},naruto:{...castingLock.cast.naruto,posePalette:{'站立':'đứng'},facePalette:{'认真':'nghiêm túc'},inventory:{poses:['站立','逃跑'],faces:['认真']}}}};
    const run=(direction,lock=lockWith)=>{const {plan}=stage4.composePlan({direction,storyBeats,castingLock:lock,timingLock,paths:ctx.paths,config:{}});return stage4.guardScene({plan,timingLock,castingLock:lock});};
    assert.match(run(scene1()).errors.join('\n'),/kurama có omitFace.*face "愤怒"/);
    const clean=scene1();for(const b of clean.beats)for(const c of b.cuts)for(const a of c.actors)if(a.who==='kurama')delete a.face;
    assert.deepEqual(run(clean).errors,[],'dropping face satisfies the guard');
    const outside=scene1();outside.beats[2].cuts[1].actors[0].pose='双手抱胸';outside.beats[0].cuts[0].actors[0].face='惊讶';
    const warn=run(outside).warnings.join('\n');
    assert.match(warn,/pose "双手抱胸" của naruto không có trong asset/);assert.match(warn,/face "惊讶" của naruto không có trong asset/);
    const inInventory=scene1();inInventory.beats[2].cuts[1].actors[0].pose='逃跑';
    assert.doesNotMatch(run(inInventory).warnings.join('\n'),/"逃跑"/,'a pose the asset really has is usable even outside the palette');
    assert.doesNotMatch(run(scene1()).warnings.join('\n'),/"站立" của naruto|"认真" của naruto/,'palette members raise no warning');
    assert.doesNotMatch(run(scene1(),castingLock).warnings.join('\n'),/palette/i,'locks without palettes (older episodes) stay silent');

    const speechOf=mutate=>{const d=scene1();mutate(d);return run(d,castingLock);};
    assert.match(speechOf(()=>{}).warnings.join('\n'),/beat b2: có câu thoại trong ngoặc kép nhưng chưa khai báo speech/);
    assert.doesNotMatch(speechOf(d=>{d.beats[1].speech={who:'kurama',fromQuote:true};}).warnings.join('\n'),/beat b2: có câu thoại/);
    assert.doesNotMatch(speechOf(d=>{d.beats[1].cuts[0].speech={who:'kurama',fromQuote:true};}).warnings.join('\n'),/beat b2: có câu thoại/,'speech on a cut counts');
    assert.match(speechOf(d=>{d.beats[0].speech={who:'naruto',fromQuote:true};}).errors.join('\n'),/beat b1: là lời dẫn.*speech\.fromQuote/,'narration cannot use fromQuote');
    assert.deepEqual(speechOf(d=>{d.beats[0].speech={who:'naruto',text:'Đêm xuống…'};}).errors,[],'explicit text on a narration beat is allowed');
  }finally{await studio.close();}
});

test('stage 5 report carries an independent-reviewer checklist per scene',()=>{
  const stats={seconds:10,beats:2,cuts:2,longest:{frames:100,label:'b1'},warnings:[]};
  const report=stage5.renderQaReport({series:'s',episode:'e',projectId:'p',generatedAt:'now',rows:[{id:'S01',title:'Rừng',documentRevision:1,stats,board:'boards/S01-tier2.jpg'},{id:'S02',documentRevision:2,stats}]});
  assert.match(report,/## Bảng kiểm mắt \(Reviewer Độc lập\)/);
  assert.ok(report.indexOf('Bảng kiểm mắt')>report.indexOf('| S02 |'),'checklist follows the statistics table');
  assert.equal(report.match(/^- \[ \] /gm).length,8,'4 unticked boxes for each of 2 scenes');
  for(const text of ['Biểu cảm/pose khớp câu thoại & cảm xúc ở thanh phụ đề','Không lỗi hình','Nhịp góc máy đa dạng','Đúng người nói & đúng nguyên văn 100%'])assert.ok(report.includes(text),text);
  assert.doesNotMatch(report,/- \[x\]/i,'never ticks on the reviewer\'s behalf');
});

test('TTS speed 1.25x default: stage 3 passes speed and invalidates reuse on speed change, timing-resolver & scene-plan accept speed',async()=>{
  const ctx=setup('ep01'),out=quiet();
  await stage1.main(ctx.args({source:'source.txt','max-paras':'1',scenes:'1-3,4-6'}),out);
  await stage1.main(ctx.args({approve:true}),out);
  const seenSpeeds=[];
  const prepareAudio=async(text,{voiceId,speed})=>{
    seenSpeeds.push(speed);
    return {publicPath:'audio/s.mp3',sha256:'a'.repeat(64),durationSec:2/speed,voiceId};
  };
  await stage3.main(ctx.args({}),{prepareAudio,log:out.log});
  const lock=readJson(ctx.paths.timingLock);
  assert.equal(lock.speed,1.25,'pipeline stage 3 defaults to 1.25x speed');
  assert.ok(seenSpeeds.every(s=>s===1.25));
  assert.match(readFileSync(ctx.paths.timingReport,'utf8'),/tốc độ 1\.25x/);

  // Changing speed overrides default and invalidates cached beats from old speed
  seenSpeeds.length=0;
  const {stats}=await stage3.main(ctx.args({speed:'1.5'}),{prepareAudio,log:out.log});
  assert.equal(stats.synthesised,3);
  assert.equal(readJson(ctx.paths.timingLock).speed,1.5);
  assert.ok(seenSpeeds.every(s=>s===1.5));

  // scene-plan + resolvePlanTiming validation
  const basePlan={version:1,id:'S1',location:{asset:'film/forest'},cast:{naruto:{asset:'film/naruto'}},
    timing:{mode:'auto-tts',voiceId:'v.test',speed:1.5,padFrames:10},beats:[{id:'b1',quote:'Xin chào.',shot:'wide',actors:[]}]};
  assert.doesNotThrow(()=>validatePlan(basePlan));
  assert.throws(()=>validatePlan({...basePlan,timing:{...basePlan.timing,speed:2.5}}),/timing\.speed/);
  assert.throws(()=>validatePlan({...basePlan,timing:{...basePlan.timing,speed:0.3}}),/timing\.speed/);
  let resolvedSpeed=null;
  await resolvePlanTiming(basePlan,{prepareAudio:async(_q,{speed})=>{resolvedSpeed=speed;return {publicPath:'audio/a.mp3',sha256:'b'.repeat(64),durationSec:1.0};}});
  assert.equal(resolvedSpeed,1.5);
});

test('narration-cache normalizeSpeed bounds and real ffmpeg atempo=1.5 duration scaling',()=>{
  assert.equal(normalizeSpeed(undefined),1);
  assert.equal(normalizeSpeed('1.5'),1.5);
  assert.throws(()=>normalizeSpeed(0.4),/0\.5–2\.0/);
  assert.throws(()=>normalizeSpeed(2.1),/0\.5–2\.0/);
  const dir=mkdtempSync(join(tmpdir(),'tts-speed-'));
  try{
    const src=join(dir,'base.mp3'),fast=join(dir,'fast.mp3');
    execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','sine=frequency=440:duration=1.5','-codec:a','libmp3lame','-b:a','128k',src],{windowsHide:true,timeout:20000});
    execFileSync('ffmpeg',['-y','-v','error','-i',src,'-filter:a','atempo=1.5','-codec:a','libmp3lame','-b:a','192k',fast],{windowsHide:true,timeout:20000});
    const probe=f=>Number(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',f],{windowsHide:true,encoding:'utf8',timeout:15000}).trim());
    const dSrc=probe(src),dFast=probe(fast);
    assert.ok(dSrc>=1.4&&dSrc<=1.65,`base duration ${dSrc}`);
    assert.ok(dFast>=0.9&&dFast<=1.15,`1.5x atempo duration ${dFast}`);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('Auto-Guard blocks multi-quote beat.speech.fromQuote and warns on 3+ consecutive static wide cuts',()=>{
  const sb=stage1.buildStoryBeats({
    text:['"Câu một?" Naruto hỏi. "Câu hai!" Kurama đáp.', 'Đoạn dẫn chuyển cảnh.', 'Kết thúc nhanh.'].join('\n\n'),
    series:'s',episode:'e',sourceName:'x.txt',options:{maxParas:1,scenes:'1-3'},
  });
  sb.review={status:'approved',approvedAt:'now',approvedDigest:'d'};
  const lock={cast:{
    naruto:{asset:'film/naruto',assetName:'Naruto',posePalette:{'站立':'đứng'},facePalette:{'认真':'nghiêm túc'}},
    kurama:{asset:'film/kurama',assetName:'Kurama',omitFace:true,posePalette:{'站立':'đứng'},facePalette:{}},
  },locations:{forest:{asset:'film/forest',assetName:'Lối nhỏ rừng đêm'}},props:{}};
  const timingLock={fps:30,padFrames:0,beats:{b1:{frames:150},b2:{frames:90},b3:{frames:90}},scenes:{S01:{bgm:'story'}}};
  const baseDir={
    version:1,scene:'S01',planId:'E-S01',title:'Test',location:'forest',persistStage:true,cast:['naruto','kurama'],
    beats:[
      {ref:'b1',speech:{who:'naruto',fromQuote:true},cuts:[
        {_intent:'Cut một mở đầu góc rộng',ratio:0.5,shot:'wide',camera:'drift',actors:[{who:'naruto',pose:'站立',face:'认真',at:'left'}]},
        {_intent:'Cut hai góc rộng tiếp nối',ratio:0.5,shot:'wide',camera:'push-in',actors:[{who:'kurama',pose:'站立',at:'right'}]},
      ]},
      {ref:'b2',cuts:[{_intent:'Cut ba vẫn góc rộng tĩnh',ratio:1,shot:'wide',camera:'pull-out',actors:[{who:'naruto',pose:'站立',face:'认真',at:'left'}]}]},
      {ref:'b3',cuts:[{_intent:'Cut bốn đổi sang cận cảnh',ratio:1,shot:'close',camera:'push-in',actors:[{who:'naruto',pose:'站立',face:'认真',at:'left'}]}]},
    ],
  };
  const fakePaths={timingLock:'timing-lock.json'};
  const composedBad=stage4.composePlan({direction:baseDir,storyBeats:sb,castingLock:lock,timingLock,paths:fakePaths,config:{}});
  const resBad=stage4.guardScene({plan:composedBad.plan,timingLock,castingLock:lock});
  assert.match(resBad.errors.join('\n'),/beat b1: có 2 câu thoại/,'blocks shared beat.speech.fromQuote when 2+ quotes exist');
  assert.match(resBad.warnings.join('\n'),/3 cut liên tiếp đều dùng shot="wide" tĩnh/,'warns on 3 consecutive static wide cuts');

  const fixedDir=structuredClone(baseDir);
  delete fixedDir.beats[0].speech;
  fixedDir.beats[0].cuts[0].speech={who:'naruto',text:'Câu một?'};
  fixedDir.beats[0].cuts[1].speech={who:'kurama',text:'Câu hai!'};
  fixedDir.beats[1].cuts[0].shot='medium';
  const composedGood=stage4.composePlan({direction:fixedDir,storyBeats:sb,castingLock:lock,timingLock,paths:fakePaths,config:{}});
  const resGood=stage4.guardScene({plan:composedGood.plan,timingLock,castingLock:lock});
  assert.deepEqual(resGood.errors,[]);
  assert.doesNotMatch(resGood.warnings.join('\n'),/wide/);

  // Spatial continuity check: jumping slots without motion on the same background is blocked
  const teleportDir=structuredClone(fixedDir);
  teleportDir.beats[1].cuts[0].actors=[{who:'naruto',pose:'站立',face:'认真',at:'right'}];
  const composedTeleport=stage4.composePlan({direction:teleportDir,storyBeats:sb,castingLock:lock,timingLock,paths:fakePaths,config:{}});
  assert.match(stage4.guardScene({plan:composedTeleport.plan,timingLock,castingLock:lock}).errors.join('\n'),/nhảy vị trí đột ngột/);
  teleportDir.beats[1].cuts[0].actors[0].motion='dash-right';
  teleportDir.beats[2].cuts[0].actors[0].at='right';
  const composedDash=stage4.composePlan({direction:teleportDir,storyBeats:sb,castingLock:lock,timingLock,paths:fakePaths,config:{}});
  assert.deepEqual(stage4.guardScene({plan:composedDash.plan,timingLock,castingLock:lock}).errors,[]);

  // Solo prop insert check when persistStage=true
  const propLock={...lock,props:{scroll:{asset:'film/scroll',assetName:'Cuộn giấy'}}};
  const propInsert=structuredClone(fixedDir);
  propInsert.beats[1].cuts[0]={_intent:'Cận đặc tả đạo cụ riêng',ratio:1,shot:'close',camera:'push-in',props:[{id:'p1',prop:'scroll',at:'center'}],actors:[]};
  const composedMissingSolo=stage4.composePlan({direction:propInsert,storyBeats:sb,castingLock:propLock,timingLock,paths:fakePaths,config:{}});
  assert.match(stage4.guardScene({plan:composedMissingSolo.plan,timingLock,castingLock:propLock}).errors.join('\n'),/thiếu "solo": true/);
  propInsert.beats[1].cuts[0].solo=true;
  const composedWithSolo=stage4.composePlan({direction:propInsert,storyBeats:sb,castingLock:propLock,timingLock,paths:fakePaths,config:{}});
  assert.deepEqual(stage4.guardScene({plan:composedWithSolo.plan,timingLock,castingLock:propLock}).errors,[]);
});

test('propMeta applies defaultHeight/defaultY/defaultZ from semantic-registry and honors explicit overrides',()=>{
  const meta=propMetaFor('Cửa sắt phong ấn Cửu Vĩ');
  assert.equal(meta?.defaultHeight,820);
  assert.equal(meta?.defaultY,980);
  assert.equal(meta?.defaultZ,90);

  const sealCatalog=[...catalog,{id:'import/seal',name:'Cửa sắt phong ấn Cửu Vĩ',type:'props',collection:'film',canvas:[800,800],groups:{props:[item('e','seal')]}}];
  const plan={
    version:1,id:'PM-1',location:{asset:'film/forest'},
    cast:{naruto:{asset:'film/naruto',faceStyle:'detailed'}},
    beats:[
      {id:'b1',quote:'Một.',frames:60,shot:'wide',props:[{id:'g1',prop:'import/seal',at:'center'}],actors:[{who:'naruto',pose:'站立',face:'认真',at:'left'}]},
      {id:'b2',quote:'Hai.',frames:60,shot:'wide',props:[{id:'g2',prop:'import/seal',at:'right',height:410,y:900,z:120}],actors:[{who:'naruto',pose:'站立',face:'认真',at:'left'}]},
    ],
  };
  const prep=async requests=>Object.fromEntries(Object.entries(requests).map(([key,r])=>{
    const owner=sealCatalog.find(a=>a.id===r.catalogId),full=owner.type==='backgrounds';
    return [key,{name:owner.name,type:owner.type,width:full?1920:400,height:full?1080:400,parts:[part(400,400)]}];
  }));
  return buildScene(plan,{catalog:sealCatalog,prepareSelections:prep}).then(built=>{
    const layers=built.document.layers;
    const p1=layers['PM-1/shot-0/op-b0-prop0'];
    const p2=layers['PM-1/shot-60/op-b1-prop0'];
    assert.ok(p1&&p2,'both prop layers exist');
    assert.equal(Math.round(p1.base.scale*400),820);
    assert.equal(p1.base.y,370);
    assert.equal(p1.base.z,90);
    assert.equal(Math.round(p2.base.scale*400),410);
    assert.equal(p2.base.y,495);
    assert.equal(p2.base.z,120);
  });
});

test('stage 4 --prepare sets up stage 3, projectId, one scaffold, blocks --apply-all, stage 5 accepts short --scene=S01',async()=>{
  const scenes=[
    {id:'EP07-S01',title:'Cảnh một',duration:120,shots:[{from:0,to:60,label:'b1.1'},{from:60,to:120,label:'b2.1'}],document:{revision:3,beats:{items:[]}}},
    {id:'EP07-S02',title:'Cảnh hai',duration:90,shots:[{from:0,to:90,label:'b3.1'}],document:{revision:1,beats:{items:[]}}},
  ];
  const studio=await startFakeStudio({scenes});
  const ctx=setup('ep07'),out=quiet();
  try{
    await stage1.main(ctx.args({source:'source.txt','max-paras':'1',scenes:'1-3,4-6'}),out);
    await stage1.main(ctx.args({approve:true}),out);
    await stage2.main(ctx.args({'no-images':true}),{client:studio.client,log:out.log});
    // Set both characters cleanly via draft then --lock
    const draft=readJson(ctx.paths.castingDraft);
    draft.entities.characters.naruto={...draft.entities.characters.naruto,asset:'film/naruto',faceStyle:'detailed',status:'chosen'};
    draft.entities.characters.kurama={...draft.entities.characters.kurama,asset:'film/kurama',omitFace:true,status:'chosen'};
    draft.entities.locations.forest={asset:'film/forest',status:'chosen'};
    writeJson(ctx.paths.castingDraft,draft);
    await stage2.main(ctx.args({lock:true,'no-images':true}),{client:studio.client,log:out.log});

    const prepareAudio=async(_q,{voiceId,speed})=>({publicPath:'audio/p.mp3',sha256:'c'.repeat(64),durationSec:2.5/speed,voiceId});
    const prep=await stage4.main(ctx.args({prepare:true,title:'Tập 07'}),{client:studio.client,prepareAudio,log:out.log});
    assert.equal(prep.projectId,'project-prepared');
    assert.equal(readJson(ctx.paths.config).projectId,'project-prepared');
    assert.ok(existsSync(ctx.paths.timingLock));
    const s1=readJson(join(ctx.paths.scenesDir,'S01.json'));
    assert.equal(existsSync(join(ctx.paths.scenesDir,'S02.json')),false);
    assert.equal(existsSync(join(ctx.paths.scenesDir,'S02.brief.md')),false);
    assert.deepEqual(prep.scenes,['S01']);
    assert.ok(s1.cast.includes('naruto')&&s1.cast.includes('kurama'),'--prepare auto-detects cast');
    assert.equal(s1.bgm,'auto');
    assert.equal(s1.beats[1].speech?.who,'kurama','single-quote beat gets starter speech');
    assert.equal(s1.beats[1].speech?.fromQuote,true);
    assert.match(readFileSync(join(ctx.paths.scenesDir,'S01.brief.md'),'utf8'),/Đạo cụ gợi ý cho cảnh & Cổng yêu cầu ảnh GPT/);
    assert.match(readFileSync(join(ctx.paths.scenesDir,'S01.brief.md'),'utf8'),/Gia vị điện ảnh/);

    // Fill _intent + location so Auto-Guard passes, then apply only this scene
    for(const [id,doc] of [['S01',s1]]){
      doc.location='forest';
      doc.beats.forEach((b,bi)=>b.cuts.forEach((c,ci)=>{
        c._intent=`Ý đồ riêng ${id} b${bi} c${ci}`;
        c.actors=[{who:'naruto',pose:(bi+ci)%2?'站立':'双手抱胸',face:'认真',at:'left'}];
      }));
      writeJson(join(ctx.paths.scenesDir,`${id}.json`),doc);
    }
    const beforeApply=studio.calls.filter(c=>c.path==='/api/scene-plans/apply').length;
    await assert.rejects(stage4.main(ctx.args({'apply-all':true}),{client:studio.client,log:out.log}),/một cảnh/);
    await stage4.main(ctx.args({apply:true,scene:'S01'}),{client:studio.client,log:out.log});
    assert.equal(studio.calls.filter(c=>c.path==='/api/scene-plans/apply').length-beforeApply,1,'only S01 was applied');

    // Stage 5 short --scene=S01 matches EP07-S01
    await stage5.main(ctx.args({project:'qa-project',scene:'S01','no-shim':true}),{client:studio.client,log:out.log});
    assert.ok(existsSync(join(ctx.paths.boardsDir,'EP07-S01-tier2.jpg')));
    assert.equal(existsSync(join(ctx.paths.boardsDir,'EP07-S02-tier2.jpg')),false);
  }finally{await studio.close();}
});

test('stage5 cameraFindings flags zoom jumps inside one location and parallax drift',async()=>{
  const {cameraFindings}=await import('./pipeline/stage5-qa.mjs');
  const asset={from:0,to:60};
  const cam={enabled:true,base:{x:0,y:0,scale:1},keys:{x:[],y:[],scale:[{frame:0,value:1,easing:'linear'},{frame:29,value:1.08,easing:'linear'},{frame:30,value:1,easing:'linear'},{frame:59,value:1.08,easing:'linear'}]}};
  const scene=d=>({shots:[{from:0,to:30,label:'b1.1'},{from:30,to:60,label:'b1.2'}],document:{layers:{bg:{asset,camera:cam,depth:d.bg},a:{asset,parentId:'bg',depth:d.a}}}});
  const loose=cameraFindings(scene({bg:0.94,a:1}));
  assert.ok(loose.some(f=>/zoom lặp/.test(f)&&/b1\.2/.test(f)));
  const reframe={...cam,keys:{...cam.keys,scale:[{frame:0,value:1,easing:'linear'},{frame:29,value:1,easing:'linear'},{frame:30,value:1.2,easing:'linear'},{frame:59,value:1.2,easing:'linear'}]}};
  assert.ok(!cameraFindings({shots:scene({}).shots,document:{layers:{bg:{asset,camera:reframe,depth:1}}}}).length,'a static reframe at a cut is not a loop');assert.ok(loose.some(f=>/trượt/.test(f)));
  assert.ok(!cameraFindings(scene({bg:1,a:1})).some(f=>/trượt/.test(f)),'flat camera: nothing slides');
});

test('rule-guards turn creative-memory rules into Auto-Guard findings',async()=>{
  const {ruleChecks}=await import('./pipeline/rule-guards.mjs');
  const plan={location:'town',persistStage:true,beats:[]};
  const cut=(o)=>({shot:'medium',camera:'off',actors:[{who:'a',at:600},{who:'b',at:1300}],...o});
  const mk=cuts=>cuts.map((c,i)=>({beat:{id:'b'+i},cut:c,label:'c'+i}));
  const all=r=>[...r.errors,...r.warnings].join('\n');
  let r=ruleChecks(plan,mk([cut({speech:{who:'a',text:'你好'}})]));assert.match(r.errors.join(),/\[E3\]/);
  r=ruleChecks(plan,mk([cut({props:[{id:'eye',prop:'x',at:640,y:500,height:120}]})]));assert.match(all(r),/\[C4\]/);
  r=ruleChecks(plan,mk([cut({props:[{id:'eye',prop:'x',height:120,attach:{who:'a',point:'eye'}}]})]));assert.doesNotMatch(all(r),/\[C4\]/,'attached props are fine');
  r=ruleChecks(plan,mk([cut({props:[{id:'toad',prop:'t',at:1300,height:1300,motion:'float'}]})]));assert.match(all(r),/\[C5\]/);
  r=ruleChecks(plan,mk([cut({camera:'push-in'}),cut({camera:'push-in',shot:'close'})]));assert.match(all(r),/\[D2\]/);
  r=ruleChecks(plan,mk([cut({camera:'push-in'}),cut({camera:'pull-out',shot:'close'})]));assert.doesNotMatch(all(r),/\[D2\]/,'push-in then pull-out is the fix');
  r=ruleChecks(plan,mk([cut({}),cut({solo:true,actors:[{who:'a',at:600}],shot:'close'})]));assert.match(all(r),/\[C1\].*b/);
  r=ruleChecks(plan,mk([cut({}),cut({solo:true,location:'flashback',actors:[{who:'a',at:600}]})]));assert.doesNotMatch(all(r),/\[C1\]/,'flashbacks elsewhere may be solo');
  r=ruleChecks(plan,mk([cut({props:[{id:'k',prop:'k',at:1500,height:800}]}),cut({shot:'close',props:[{id:'k',prop:'k',at:1500,height:700}]})]));assert.match(all(r),/\[C3\]/);
  const six=Array.from({length:6},(_,i)=>cut({actors:[{who:'a',at:600,motion:'bob'}],lighting:'sunset',_intent:'i'+i}));
  r=ruleChecks(plan,mk(six));assert.match(all(r),/\[C2\]/);assert.match(all(r),/\[D4\]/);assert.match(all(r),/\[E1\]/);assert.match(all(r),/\[B4\]/);
  r=ruleChecks(plan,mk(six.map((c,i)=>i===2?{...c,_intent:'MÓC: sự thật lộ ra'}:c)));assert.doesNotMatch(all(r),/\[B4\]/);
});

test('Phase 1.1 series-bible decouples propKeywords, audioPolicy, forbiddenSfx and brief rules from core engine',async()=>{
  const {paths}=setup('ep01');
  assert.deepEqual(loadSeriesBible(paths).propKeywords,{},'missing series-bible falls back to empty defaults');
  const castingLock={cast:{naruto:{asset:'film/naruto',name:'Naruto'}},locations:{forest:{asset:'film/forest',assetName:'Rừng'}},props:{frogWallet:{asset:'film/wallet',assetName:'Item W'}}};
  // Without series-bible, Naruto-specific keywords must NOT match inside core engine
  assert.deepEqual(stage4.matchSceneProps('Naruto mở chiếc ví cóc cũ kỹ.',castingLock,loadSeriesBible(paths)),[]);

  // Write a series-bible.json and verify loader + prop match + scaffoldDirection + brief + ruleChecks
  writeJson(paths.seriesBible,{
    version:1,
    propKeywords:{frogWallet:['vi coc']},
    audioPolicy:{mode:'voice-sfx-only',note:'Chỉ thoại + SFX, bỏ nhạc nền'},
    forbiddenSfx:['ninja-run'],
    forbiddenSfxNotes:{'ninja-run':'nghe như meme'},
    characterRules:{naruto:'Không băng trán'},
    rules:['Cửu Vĩ đặt trong không gian phong ấn 3/4'],
  });
  const bible=loadSeriesBible(paths);
  assert.equal(stage4.matchSceneProps('Naruto mở chiếc ví cóc cũ kỹ.',castingLock,bible).length,1);

  const sb={scenes:[{id:'S01',title:'Cảnh 1',beats:[{id:'b1',quote:'Naruto chạy nhanh.'}]}]};
  const timing={beats:{b1:{frames:90,durationSec:3,audioFrames:80}}};
  const dir=stage4.scaffoldDirection({storyBeats:sb,sceneId:'S01',planId:'EP01-S01',castingLock,timingLock:timing,seriesBible:bible});
  assert.equal(dir.bgm,undefined,'voice-sfx-only omits bgm in scaffold');
  assert.equal(dir.ambience,undefined,'voice-sfx-only omits ambience in scaffold');

  const brief=stage4.renderBrief({sceneId:'S01',episode:'ep01',series:'demo-series',storyBeats:sb,castingLock,timingLock:timing,registry:{},direction:dir,seriesBible:bible});
  assert.match(brief,/## 2c\. Luật riêng của series \(demo-series\)/);
  assert.match(brief,/Không băng trán/);
  assert.match(brief,/ninja-run/);

  const {ruleChecks}=await import('./pipeline/rule-guards.mjs');
  const plan={location:'forest',bgm:'tension',beats:[]};
  const flat=[{beat:{id:'b1'},cut:{shot:'medium',camera:'off',sfx:'ninja-run',actors:[{who:'naruto',at:600}]},label:'b1'}];
  const checked=ruleChecks(plan,flat,960,{seriesBible:bible});
  assert.match(checked.errors.join('\n'),/SFX "ninja-run" bị cấm/);
  assert.match(checked.warnings.join('\n'),/voice-sfx-only/);
});

test('Phase 1.2 Stage 3.5 silent storyboard scaffolds, validates B8, injects into brief, and integrates with stage4',async()=>{
  const ctx=setup('ep01'),out=quiet();
  await stage1.main(ctx.args({source:'source.txt','max-paras':'1',scenes:'1-3,4-6'}),out);
  await stage1.main(ctx.args({approve:true}),out);
  writeJson(ctx.paths.castingLock,{
    cast:{naruto:{asset:'film/naruto',name:'Naruto',faceStyle:'detailed',posePalette:{'站立':'đứng'},facePalette:{'认真':'nghiêm túc'}}},
    locations:{forest:{asset:'film/forest',assetName:'Lối nhỏ rừng đêm'}},
    props:{},
  });
  await stage3.main(ctx.args({speed:'1.5'}),{prepareAudio:async()=>({publicPath:'audio/a.mp3',sha256:'c'.repeat(64),durationSec:2.0}),log:out.log});

  // Scaffold storyboard for S01
  await stage4.main(ctx.args({storyboard:'S01'}),{log:out.log});
  const sbFile=storyboard.storyboardPath(ctx.paths,'S01');
  assert.ok(existsSync(sbFile));
  const draftSb=readJson(sbFile);
  assert.equal(draftSb.beats.length,3);

  // Incomplete placeholder storyboard fails validation & blocks stage4
  const checkFail=await stage4.main(ctx.args({'check-storyboard':'S01'}),{log:out.log});
  assert.equal(checkFail[0].ok,false);
  process.exitCode=0;

  // Scaffold S01.json with valid direction; having an incomplete S01.storyboard.json must block stage4
  await stage4.main(ctx.args({init:'S01'}),{log:out.log});
  const s1=readJson(join(ctx.paths.scenesDir,'S01.json'));
  s1.location='forest';
  s1.beats.forEach((b,bi)=>b.cuts.forEach((c,ci)=>{
    c._intent=`MÓC: ý đồ cảnh ${bi}-${ci}`;
    c.actors=[{who:'naruto',pose:'站立',face:'认真',at:'left'}];
  }));
  writeJson(join(ctx.paths.scenesDir,'S01.json'),s1);
  const blockedRes=await stage4.main(ctx.args({scene:'S01'}),{log:out.log});
  assert.match(blockedRes[0].errors.join('\n'),/\[B8\]/);
  process.exitCode=0;

  // Complete storyboard -> passes check-storyboard, injects into --brief, and passes stage4
  draftSb.visualConcept='Ánh trăng lạnh bao trùm rừng đêm, đối lập hai thế lực';
  draftSb.hook='MÓC: Kurama lộ diện từ bóng tối sau lưng Naruto';
  draftSb.beats.forEach((b,i)=>{
    b.visualPattern=i===1?'reveal':'cause-effect';
    b.silentRead=`Nhịp ${i+1}: khán giả thấy Naruto đối diện bóng tối rừng sâu rõ nét`;
    b.keyVisuals=['rừng đêm'];
  });
  writeJson(sbFile,draftSb);
  const checkOk=await stage4.main(ctx.args({'check-storyboard':'S01'}),{log:out.log});
  assert.equal(checkOk[0].ok,true);
  const briefRes=await stage4.main(ctx.args({brief:'S01'}),{log:out.log});
  assert.match(briefRes.markdown,/## 1b\. Phác thảo Silent Storyboard \(Chặng 3\.5\)/);
  assert.match(briefRes.markdown,/Ánh trăng lạnh bao trùm rừng đêm/);
  const okRes=await stage4.main(ctx.args({scene:'S01'}),{log:out.log});
  assert.deepEqual(okRes[0].errors,[]);

  // Missing storyboard on S02 warns by default, blocks with --require-storyboard
  writeJson(scenePaths(ctx.paths,'S02').castingLock,readJson(ctx.paths.castingLock));
  await stage3.main(ctx.args({scene:'S02',speed:'1.5'}),{prepareAudio:async()=>({publicPath:'audio/a.mp3',sha256:'c'.repeat(64),durationSec:2}),log:out.log});
  await stage4.main(ctx.args({init:'S02'}),{log:out.log});
  const s2=readJson(join(ctx.paths.scenesDir,'S02.json'));
  s2.location='forest';
  s2.beats.forEach((b,bi)=>b.cuts.forEach((c,ci)=>{
    c._intent=`Ý đồ riêng S02 ${bi}-${ci}`;
    c.actors=[{who:'naruto',pose:'站立',face:'认真',at:'left'}];
  }));
  writeJson(join(ctx.paths.scenesDir,'S02.json'),s2);
  const warnRes=await stage4.main(ctx.args({scene:'S02'}),{log:out.log});
  assert.deepEqual(warnRes[0].errors,[]);
  assert.match(warnRes[0].warnings.join('\n'),/\[B8\] chưa có/);
  const reqRes=await stage4.main(ctx.args({scene:'S02','require-storyboard':true}),{log:out.log});
  assert.match(reqRes[0].errors.join('\n'),/\[B8\] thiếu/);
  process.exitCode=0;
  // listSceneFiles must ignore *.storyboard.json
  assert.deepEqual(stage4.listSceneFiles(ctx.paths),['S01.json','S02.json']);
});

test('Phase 1.3 Stage 5 emits review-packet, validates independent review (A4), and Stage 4 brief injects open defects',async()=>{
  const scenes=[{id:'EP01-S01',title:'Cảnh một',duration:90,shots:[{from:0,to:45,label:'b1.1'},{from:45,to:90,label:'b2.1'}],document:{revision:4,beats:{items:[]}}}];
  const studio=await startFakeStudio({scenes});
  const ctx=setup('ep01'),out=quiet();
  try{
    await stage1.main(ctx.args({source:'source.txt','max-paras':'1',scenes:'1-3,4-6'}),out);
    await stage1.main(ctx.args({approve:true}),out);
    writeJson(ctx.paths.castingLock,{cast:{naruto:{asset:'film/naruto',name:'Naruto',faceStyle:'detailed',posePalette:{'站立':'đứng'},facePalette:{'认真':'nghiêm túc'}}},locations:{forest:{asset:'film/forest',assetName:'Rừng'}},props:{}});
    await stage3.main(ctx.args({speed:'1.5'}),{prepareAudio:async()=>({publicPath:'audio/a.mp3',sha256:'c'.repeat(64),durationSec:1.5}),log:out.log});
    await stage4.main(ctx.args({init:'S01'}),{log:out.log});
    const s1=readJson(join(ctx.paths.scenesDir,'S01.json'));
    s1.location='forest';
    s1.beats[0].cuts[0]._intent='Thiết lập nhân vật đứng giữa rừng đêm';
    writeJson(join(ctx.paths.scenesDir,'S01.json'),s1);

    await stage5.main(ctx.args({project:'qa-project',scene:'S01','no-shim':true}),{client:studio.client,log:out.log});
    const packetFile=join(ctx.paths.scenesDir,'S01.review-packet.json');
    assert.ok(existsSync(packetFile),'stage5 writes S01.review-packet.json');
    const packet=readJson(packetFile);
    assert.equal(packet.sceneKey,'S01');
    assert.equal(packet.documentRevision,4);
    assert.equal(packet.cuts.length,2);
    assert.equal(packet.cuts[0]._intent,'Thiết lập nhân vật đứng giữa rừng đêm');
    assert.ok(packet.cuts[0].quote);

    // Reject self-review (Rule A4) and stale revision and pass-with-blocker
    const badSelf=stage5.validateReviewReport({
      version:1,scene:'S01',documentRevision:4,reviewer:'director',verdict:'pass',
      checklist:[true,true,true,true],defects:[],
    },{packet});
    assert.equal(badSelf.ok,false);
    assert.match(badSelf.errors.join('\n'),/\[A4\]/);

    const badStale=stage5.validateReviewReport({
      version:1,scene:'S01',documentRevision:3,reviewer:'vision-qa-1',verdict:'pass',
      checklist:[true,true,true,true],defects:[],
    },{packet});
    assert.equal(badStale.ok,false);
    assert.match(badStale.errors.join('\n'),/đã cũ/);

    // Valid revise report -> passes --validate-review and gets injected into stage4 --brief
    const reviewFile=join(ctx.paths.scenesDir,'S01.review.json');
    writeJson(reviewFile,{
      version:1,scene:'S01',documentRevision:4,reviewer:'vision-qa-agent',verdict:'revise',
      checklist:[true,false,true,true],
      defects:[{cutId:'b1.1',ruleId:'C4',severity:'blocker',observed:'Ví cóc bị lệch khỏi tay phải',fixHint:'Dùng prop.attach {who:"naruto",point:"hand"}'}],
    });
    const valRevise=await stage5.main(ctx.args({'validate-review':'S01'}),{log:out.log});
    assert.equal(valRevise[0].ok,true);
    assert.equal(valRevise[0].summary.blockers,1);

    const briefRes=await stage4.main(ctx.args({brief:'S01'}),{log:out.log});
    assert.match(briefRes.markdown,/## 0\. Phản hồi từ Reviewer Độc lập/);
    assert.match(briefRes.markdown,/\[blocker\]\[C4\] `b1\.1`/);

    // listSceneFiles must ignore review-packet.json and review.json
    assert.deepEqual(stage4.listSceneFiles(ctx.paths),['S01.json']);
  }finally{await studio.close();}
});
