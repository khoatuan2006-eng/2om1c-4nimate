// Trục A: motion-comic polish (ambient grade, contact shadow, idle/pose-pop, faceSteps, eyeCut, focusRack,
// foreground, pauses, timing-lock, bgm + ambience, event SFX, new camera presets, poseBlacklist).
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {buildScene,validatePlan,buildAudioTracks,facesOnHead,resolvePlan,compilePlan} from '../scene-plan.mjs';
import {resolvePlanTiming,quoteDigest,estimateDraftFrames} from '../audio/timing-resolver.mjs';
import {microMotionAt,idleParamsFor,resolveAmbientGrade,applyDepthAtmosphere,gradeFilterString,focusRackProgress,eyeCutProgress,reactionCornerProgress,FOREGROUND_NAMES} from '../composition/fx-presets.mjs';
import {valueAt} from '../model.mjs';
import {STAGE_IR_VERSION} from '../composition/ir-versions.mjs';
import {SWARM_EXITS,swarmPaths} from '../composition/bug-swarm.mjs';
import {composePlan,guardScene} from '../pipeline/stage4-direct.mjs';
import {FACE_CUT_MIN,faceCutShare,faceOnScreen} from '../pipeline/draft-review.mjs';

const h=c=>c.repeat(64),part=(w,h2)=>({src:'library-assets/'+h('a')+'.png',left:0,top:0,width:w,height:h2});
const item=(id,name,extra={})=>({id:h(id),name,width:100,height:100,bbox:[0,0,100,100],...extra});
const catalog=[
  {id:'film/bg1',name:'Phòng vệ sinh',type:'backgrounds',collection:'film',canvas:[1920,1080],groups:{layers:[item('1','nền')]}},
  {id:'film/hero',name:'Nhật Thành',type:'characters',collection:'film',canvas:[900,1200],groups:{
    poses:[item('2','站立'),item('3','逃跑'),item('4','指责')],
    faces:[item('6','惊讶',{style:'detailed'}),item('7','生气',{style:'detailed'}),item('b','认真',{style:'detailed'})]}},
  {id:'film/thug',name:'Canis',type:'characters',collection:'film',canvas:[900,1200],groups:{poses:[item('8','指责'),item('c','站立')],faces:[item('9','生气',{style:'detailed'})]}},
  {id:'film/fx',name:'Hiệu ứng va chạm',type:'effects',collection:'film',canvas:[1920,1080],groups:{props:[item('a','21')]}},
  {id:'film/prop1',name:'Bàn gỗ',type:'props',collection:'film',canvas:[400,400],groups:{props:[item('d','bàn')]}},
];
const prepare=async requests=>Object.fromEntries(Object.entries(requests).map(([key,r])=>{
  const owner=catalog.find(a=>a.id===r.catalogId);
  const full=owner.type==='backgrounds'||owner.type==='effects';
  return [key,{name:owner.name,type:owner.type,width:full?1920:400,height:full?1080:1100,parts:[part(400,1100),{...part(180,160),left:110,top:90}]}];
}));
const registry={version:1,poseFacing:{},fxMeta:{},characterMeta:{},poseBlacklist:{'Canis':['指责']},locationStages:{
  'Phòng vệ sinh':{ambientGrade:{brightness:0.8,contrast:1.1,saturate:0.9,tint:'rgba(20, 40, 100, 0.2)',rimLight:'rgba(147, 197, 253, 0.4)',shadowOpacity:0.5},foregroundPreset:'leaves-edge'},
}};
const plan=(over={})=>({version:1,id:'polish',title:'Polish',location:{asset:'Phòng vệ sinh'},cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'},canis:{asset:'Canis'}},
  beats:[
    {id:'b1',quote:'Câu một',frames:90,shot:'medium',actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left'},{who:'canis',pose:'站立',face:'生气',at:'right',depth:'mid'}]},
    {id:'b2',quote:'Câu hai',frames:60,shot:'medium',actors:[{who:'hero',pose:'逃跑',face:'惊讶',at:'left'},{who:'canis',pose:'站立',face:'生气',at:'right',depth:'mid'}]},
  ],...over});
const build=(p,opts={})=>buildScene(p,{catalog,prepareSelections:prepare,registry,...opts});
const polishOf=(scene,kind)=>(scene.source.polish??[]).filter(fx=>fx.kind===kind);
const withBeat=(beat,extra={})=>plan({beats:[{id:'b1',quote:'Câu một',frames:90,shot:'medium',actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left'}],...beat}],...extra});

test('ambientGrade: location stage supplies a grade per actor layer; plan/cut/actor can override or switch it off',async()=>{
  const base=await build(plan());
  const grades=polishOf(base,'actorGrade');
  assert.equal(grades.length,4,'every actor layer in every cut is graded by default');
  assert.equal(grades[0].brightness,0.8);assert.equal(grades[0].tint,'rgba(20, 40, 100, 0.2)');assert.equal(grades[0].shadowOpacity,0.5);
  assert.equal((base.source.effects??[]).some(fx=>fx.kind==='actorGrade'),false,'automatic grade is not mixed into authored effects');

  const actorOff=await build(withBeat({actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',ambientGrade:false}]}));
  assert.equal(polishOf(actorOff,'actorGrade').length,0);
  const cutOverride=await build(withBeat({ambientGrade:{brightness:0.6}}));
  assert.equal(polishOf(cutOverride,'actorGrade')[0].brightness,0.6);
  assert.equal(polishOf(cutOverride,'actorGrade')[0].contrast,1.1,'unspecified fields keep the stage value');
  const planOff=await build(withBeat({},{ambientGrade:false}));
  assert.equal(polishOf(planOff,'actorGrade').length,0);
  const noRegistryGrade=await build(plan(),{registry:{version:1,locationStages:{}}});
  assert.equal(polishOf(noRegistryGrade,'actorGrade').length,0,'locations without a grade stay ungraded (backward compatible)');
  assert.throws(()=>validatePlan(withBeat({ambientGrade:{brightness:9}})),/ambientGrade/);
  assert.throws(()=>validatePlan(withBeat({ambientGrade:{tint:'red;}'}})),/ambientGrade/);
});

test('resolveAmbientGrade / gradeFilterString are pure and layered',()=>{
  assert.equal(resolveAmbientGrade(undefined,undefined),null);
  assert.equal(resolveAmbientGrade({brightness:0.9},false),null);
  assert.equal(resolveAmbientGrade({brightness:0.9},false,{contrast:1.2}).contrast,1.2);
  const g=resolveAmbientGrade({brightness:0.9,tint:'rgba(1,2,3,0.2)',rimLight:'rgba(9,9,9,0.4)'});
  assert.match(gradeFilterString(g,'ag-x'),/brightness\(0\.9\).*url\(#ag-x\).*drop-shadow\(0 -2px 2px rgba\(9,9,9,0\.4\)\)/);
  assert.doesNotMatch(gradeFilterString(resolveAmbientGrade({brightness:0.9})),/url|drop-shadow/);
});

test('contactShadow follows each full-framing actor and can be switched off',async()=>{
  const scene=await build(plan());
  const shadows=polishOf(scene,'contactShadow');
  assert.equal(shadows.length,4);
  const hero=shadows.find(s=>s.layerId.includes('b0-hero'));
  const heroLayer=scene.document.layers[hero.layerId];
  assert.equal(hero.opacity,0.5,'shadow strength comes from the grade');
  assert.ok(hero.z<heroLayer.base.z,'shadow sits just under the actor');
  assert.equal(hero.from,heroLayer.asset.from);assert.equal(hero.to,heroLayer.asset.to);
  const off=await build(withBeat({actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',contactShadow:false}]}));
  assert.equal(polishOf(off,'contactShadow').length,0);
  const cutOff=await build(withBeat({contactShadow:false}));
  assert.equal(polishOf(cutOff,'contactShadow').length,0);
  const portrait=await build(withBeat({shot:'close'}));
  assert.equal(polishOf(portrait,'contactShadow').length,0,'portrait framing has no feet to ground');
  const sil=await build(withBeat({actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',silhouette:true}]}));
  assert.equal(polishOf(sil,'contactShadow').length,0);assert.equal(polishOf(sil,'actorGrade').length,0);
  assert.throws(()=>validatePlan(withBeat({actors:[{who:'hero',pose:'站立',contactShadow:'yes'}]})),/contactShadow/);
});

test('P0.2 Props → Polish suppresses shadows only for clipped layers in the current cut',async()=>{
  const hero={who:'hero',pose:'站立',face:'惊讶',at:600};
  const canis={who:'canis',pose:'站立',face:'生气',at:1350};
  const scene=await build(withBeat({frames:120,cuts:[
    {shot:'wide',actors:[{...hero,behindProp:'counter',faceSteps:[{atRatio:.5,face:'认真'}]},canis],
      props:[{id:'counter',prop:'Bàn gỗ',at:600,y:960,height:300,z:500,contactShadow:true}]},
    {shot:'wide',actors:[{...hero,at:'keep'},{...canis,at:'keep'}]},
  ]},{lockedStage:true,persistStage:true}));
  const clips=polishOf(scene,'actorClip');
  assert.deepEqual(clips.map(({layerId,from,to})=>[layerId,from,to]),[
    ['polish/shot-0/op-b0c0-hero',0,30],['polish/shot-30/op-b0c0-hero-f1',30,60],
  ]);
  const shadows=polishOf(scene,'contactShadow').map(p=>p.layerId);
  assert.deepEqual(shadows,[
    'polish/shot-0/op-b0c0-canis','polish/shot-0/op-b0c0-prop0',
    'polish/shot-60/op-b0c1-hero','polish/shot-60/op-b0c1-canis','polish/shot-60/op-b0c1-prop0',
  ]);
});

test('P0.2 Dialogue → FX preserves the first emote decision and explicit sides',async()=>{
  const withEmote=emote=>build(withBeat({
    frames:90,shot:'close',quote:'"Bây giờ cậu có thể nghe tôi nói được rồi."',
    speech:{who:'hero',fromQuote:true,side:'right'},
    actors:[{who:'hero',pose:'站立',face:'惊讶',at:'center',emote,
      faceSteps:[{atRatio:.5,face:'认真',emote:'question'}]}],
  }));
  const auto=await withEmote('shock');
  const explicit=await withEmote({type:'shock',side:'right'});
  assert.ok(auto.source.panels.some(p=>p.style==='speech'&&p.speakerLayerId==='polish/shot-0/op-b0-hero'));
  const sides=scene=>scene.source.effects.filter(fx=>fx.kind==='emote').map(fx=>[fx.preset,fx.side]);
  assert.deepEqual(sides(auto),[['shock','left'],['question','auto']]);
  assert.deepEqual(sides(explicit),[['shock','right'],['question','auto']]);
});

test('idle breathing: default on, deterministic per-actor phase, bounded scaleY, skipped for strong motion or idle:none',async()=>{
  const scene=await build(plan());
  const micro=polishOf(scene,'microMotion');
  const heroIdle=micro.find(m=>m.layerId.includes('b0-hero')),canisIdle=micro.find(m=>m.layerId.includes('b0-canis'));
  assert.ok(heroIdle.idle&&canisIdle.idle);
  assert.ok(heroIdle.period>=72&&heroIdle.period<=90,'period 72–90 frames');
  assert.notEqual(heroIdle.phase,canisIdle.phase,'neighbours do not breathe in lockstep');
  assert.deepEqual({period:heroIdle.period,phase:heroIdle.phase},idleParamsFor('hero'),'phase is a pure function of the actor id');
  let min=Infinity,max=-Infinity;
  for(let f=0;f<300;f++){const {sy,sx}=microMotionAt({from:1000,idle:true,period:heroIdle.period,phase:heroIdle.phase},f);min=Math.min(min,sy);max=Math.max(max,sy);assert.equal(sx,1);}
  assert.ok(min>=1&&max<=1.012+1e-9&&max>1.011,`scaleY stays in [1, 1.012] (got ${min}..${max})`);

  const none=await build(withBeat({actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',idle:'none',posePop:false}]}));
  assert.equal(polishOf(none,'microMotion').length,0);
  const dashing=await build(withBeat({actors:[{who:'hero',pose:'逃跑',face:'惊讶',at:'left',motion:'dash-right',posePop:false}]}));
  assert.equal(polishOf(dashing,'microMotion').length,0,'strong motion replaces breathing');
  assert.throws(()=>validatePlan(withBeat({actors:[{who:'hero',pose:'站立',idle:'wobble'}]})),/idle/);
});

test('pose-pop: fires on enter and on a pose change between cuts, not when only the face changes',async()=>{
  const scene=await build(plan());
  const pops=polishOf(scene,'microMotion').filter(m=>m.pop);
  const heroPops=pops.filter(m=>m.layerId.includes('hero'));
  assert.equal(heroPops.length,2,'hero enters in b1 and changes pose 站立→逃跑 in b2');
  assert.ok(!pops.some(m=>m.layerId.includes('b1-canis')),'unchanged pose does not pop again');
  const beginning=microMotionAt({from:10,pop:true,popFrames:6},10),settled=microMotionAt({from:10,pop:true,popFrames:6},16);
  assert.ok(beginning.sx>1.025&&beginning.sy<0.975,'squash-and-stretch at the start');
  assert.deepEqual(settled,{sx:1,sy:1},'settles to exactly 1 after the pop');
  const optOut=await build(plan({beats:[{id:'b1',quote:'x',frames:60,actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',posePop:false,idle:'none'}]}]}));
  assert.equal(polishOf(optOut,'microMotion').length,0);
});

test('faceSteps compile to contiguous same-placement layers and share motion',async()=>{
  const p=withBeat({frames:100,actors:[{who:'hero',pose:'站立',face:'认真',at:'left',motion:'dash-right',faceSteps:[{atRatio:0.55,face:'惊讶',emote:'shock'}]}]});
  const scene=await build(p),layers=scene.document.layers;
  const ids=Object.keys(layers).filter(id=>id.includes('hero'));
  assert.equal(ids.length,2);
  const [a,b]=ids.map(id=>layers[id]).sort((x,y)=>x.asset.from-y.asset.from);
  assert.equal(a.asset.from,0);assert.equal(a.asset.to,55);assert.equal(b.asset.from,55);assert.equal(b.asset.to,100);
  assert.deepEqual([a.base.x,a.base.y,a.base.scale,a.base.flipX],[b.base.x,b.base.y,b.base.scale,b.base.flipX],'no jump in placement');
  for(const f of [0,30,54,55,56,80,99])assert.equal(Math.round(valueAt(a,f).x),Math.round(valueAt(b,f).x),`same dash trajectory at frame ${f}`);
  assert.ok(scene.source.effects.some(fx=>fx.kind==='emote'&&fx.preset==='shock'&&fx.from===55),'step emote fires at the switch');
  assert.match(scene.document.beats.items[0].action,/认真|惊讶/);
  assert.throws(()=>validatePlan(withBeat({actors:[{who:'hero',pose:'站立',faceSteps:[{atRatio:0.6,face:'a'},{atRatio:0.4,face:'b'}]}]})),/tăng dần/);
  assert.throws(()=>validatePlan(withBeat({actors:[{who:'hero',pose:'站立',faceSteps:[{atRatio:0.5}]}]})),/face hoặc pose/);
  await assert.rejects(()=>build(withBeat({actors:[{who:'hero',pose:'站立',face:'认真',at:'left',faceSteps:[{atRatio:0.5,face:'không-có-mặt-này'}]}]})),/không có trong/);
});

test('faceSteps: exit fade lands on the last layer, shake is clipped per layer and persistStage carries the final face',async()=>{
  const p=plan({persistStage:true,beats:[
    {id:'b1',quote:'x',frames:90,shot:'medium',shake:{at:30,frames:40},actors:[{who:'hero',pose:'站立',face:'认真',at:'left',exit:'fade-out',faceSteps:[{atRatio:0.5,face:'惊讶'}]}]},
    {id:'b2',quote:'y',frames:60,shot:'medium',actors:[]},
  ]});
  const scene=await build(p),layers=scene.document.layers;
  const last=Object.values(layers).find(l=>l.asset.from===45&&l.asset.to===90&&l.asset.name);
  assert.ok(last,'second face layer exists');
  assert.ok((last.base.opacity!==undefined)||(last.keys?.opacity?.length>0),'fade-out is on the last face layer');
  const carried=Object.entries(layers).find(([id,l])=>id.includes('b1-hero')&&l.asset.from===90);
  assert.ok(carried,'carried actor exists in the next beat');
});

test('eyeCut compiles to an effect bound to the active face layer; face override adds a hidden crop layer',async()=>{
  const p=withBeat({frames:90,eyeCut:{who:'hero',side:'top',style:'slash',atRatio:0.5,durationFrames:24}});
  const scene=await build(p);
  const fx=scene.source.effects.find(e=>e.kind==='eyeCut');
  assert.equal(fx.from,45);assert.equal(fx.to,69);assert.equal(fx.side,'top');assert.equal(fx.style,'slash');
  assert.ok(scene.document.layers[fx.layerId].asset.parts.length>=1,'crop reads existing media of the actor layer');
  const override=await build(withBeat({frames:90,eyeCut:{who:'hero',face:'生气'}}));
  const fx2=override.source.effects.find(e=>e.kind==='eyeCut');
  assert.equal(override.document.layers[fx2.layerId].base.opacity,0,'override layer is invisible on stage');
  assert.equal(override.document.layers[fx2.layerId].asset.from,fx2.from);
  assert.ok(eyeCutProgress(fx,fx.from)<0.05&&eyeCutProgress(fx,fx.from+12)>0.99&&eyeCutProgress(fx,fx.to-1)<0.4,'slide in, hold, slide out');
  assert.throws(()=>validatePlan(withBeat({eyeCut:{who:'ghost'}})),/không có trong cast/);
  assert.throws(()=>validatePlan(withBeat({eyeCut:{who:'hero',style:'zigzag'}})),/eyeCut.style/);
  assert.throws(()=>validatePlan(withBeat({eyeCut:{who:'hero',durationFrames:5}})),/durationFrames/);
  const warn=await build(withBeat({frames:90,eyeCut:{who:'canis'}}));
  assert.ok(warn.warnings.some(w=>/eyeCut bị bỏ/.test(w)),'absent actor yields a warning instead of a broken effect');
});

test('focusRack hands DoF from group A to group B in one shot without static dimming',async()=>{
  const p=plan({beats:[{id:'b1',quote:'x',frames:100,shot:'medium',focusRack:{from:['hero'],to:['canis'],atRatio:0.4,spanFrames:20},actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left'},{who:'canis',pose:'站立',face:'生气',at:'right'}]}]});
  const scene=await build(p),rack=scene.source.effects.find(e=>e.kind==='focusRack');
  assert.equal(rack.rackFrom,40);assert.equal(rack.rackTo,60);
  assert.equal(rack.fromLayerIds.length,1);assert.equal(rack.toLayerIds.length,1);
  const dof=scene.source.effects.find(e=>e.kind==='dof');
  assert.ok(dof&&!dof.dimLayerIds?.length,'racked actors are not statically dimmed');
  assert.ok(!dof.actorLayerIds.includes(rack.fromLayerIds[0])&&!dof.actorLayerIds.includes(rack.toLayerIds[0]),'racked actors are not double-filtered');
  assert.equal(focusRackProgress(rack,30),0);assert.equal(focusRackProgress(rack,70),1);
  const mid=focusRackProgress(rack,50);assert.ok(mid>0.4&&mid<0.6);
  assert.throws(()=>validatePlan(withBeat({focusRack:{from:['hero'],to:['hero']}})),/không được trùng/);
  assert.throws(()=>validatePlan(withBeat({focus:'hero',focusRack:{from:['hero'],to:['canis']}})),/focus/);
  assert.throws(()=>validatePlan(withBeat({focusRack:{from:['hero'],to:['canis'],spanFrames:2}})),/spanFrames/);
});

test('foreground: registry default, per-cut preset and per-cut off',async()=>{
  const stageDefault=await build(plan());
  const fgs=stageDefault.source.effects.filter(e=>e.kind==='foreground');
  assert.equal(fgs.length,2);assert.equal(fgs[0].preset,'leaves-edge');assert.ok(fgs[0].bgLayerId);
  const off=await build(withBeat({foreground:false}));
  assert.equal(off.source.effects?.filter(e=>e.kind==='foreground').length??0,0);
  const custom=await build(withBeat({foreground:{preset:'sunbeams',opacity:0.5}}));
  const fg=custom.source.effects.find(e=>e.kind==='foreground');
  assert.equal(fg.preset,'sunbeams');assert.equal(fg.opacity,0.5);
  assert.deepEqual([...FOREGROUND_NAMES],['leaves-edge','embers-near','mist-low','sunbeams']);
  assert.throws(()=>validatePlan(withBeat({foreground:'fog'})),/foreground/);
  const bare=await build(plan(),{registry:{version:1,locationStages:{}}});
  assert.equal(bare.source.effects?.filter(e=>e.kind==='foreground').length??0,0);
});

test('camera presets push-snap (overshoot then settle) and handheld (organic jitter) compile into bg camera keys',async()=>{
  const snap=await build(withBeat({frames:90,camera:'push-snap'}));
  const cam=Object.values(snap.document.layers).find(l=>l.camera)?.camera;
  const scales=cam.keys.scale;
  const peak=Math.max(...scales.map(k=>k.value)),end=scales.at(-1).value;
  assert.ok(peak>end+0.02,'overshoots past the settled scale');assert.ok(end>1.05&&end<1.1);
  const hand=await build(withBeat({frames:90,camera:{type:'handheld',intensity:1.5}}));
  const hcam=Object.values(hand.document.layers).find(l=>l.camera)?.camera;
  assert.ok(hcam.keys.x.length>15,'many small keys');
  assert.ok(new Set(hcam.keys.x.map(k=>k.value)).size>3,'x is not constant');
  assert.ok(hcam.keys.scale.every(k=>k.value>=1.04),'stays pushed in so jitter never reveals the edge');
  assert.throws(()=>validatePlan(withBeat({camera:'spin'})),/camera/);
});

test('poseBlacklist rejects known-bad poses before compiling',async()=>{
  const bad=plan({beats:[{id:'b1',quote:'x',frames:60,actors:[{who:'canis',pose:'指责',face:'生气',at:'right'}]}]});
  await assert.rejects(()=>build(bad),/poseBlacklist/);
  const ok=plan({beats:[{id:'b1',quote:'x',frames:60,actors:[{who:'hero',pose:'指责',face:'惊讶',at:'left'}]}]});
  await build(ok);
});

test('pauseBefore/pauseAfter add silence around narration; the cue starts after pauseBefore',async()=>{
  const prepareAudio=async()=>({durationSec:2,publicPath:'audio/aa.mp3',sha256:'aa'});
  const p=plan({timing:{mode:'auto-tts',padFrames:12,fps:30},beats:[
    {id:'b1',quote:'Câu một',shot:'medium',pauseBefore:10,pauseAfter:20,actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left'}]},
    {id:'b2',quote:'Câu hai',shot:'medium',actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left'}]},
  ]});
  const timed=await resolvePlanTiming(p,{prepareAudio});
  assert.equal(timed.plan.beats[0].frames,10+60+12+20);
  assert.equal(timed.cues[0].from,10);assert.equal(timed.cues[0].to,70);
  assert.equal(timed.cues[1].from,102,'next beat begins after the whole padded first beat');
  assert.equal(timed.plan.beats[1].frames,72,'beats without pauses are unchanged');
  const scene=await build(p,{prepareAudio});
  assert.equal(scene.source.duration,102+72);
  assert.equal(scene.source.cues[0].from,10);
  const draft=await resolvePlanTiming(plan({timing:{mode:'draft'},beats:[{id:'b1',quote:'Một hai ba',pauseBefore:5,pauseAfter:7,shot:'medium'}]}));
  assert.equal(draft.plan.beats[0].frames,estimateDraftFrames('Một hai ba')+12);
  assert.throws(()=>validatePlan(withBeat({pauseBefore:46})),/pauseBefore/);
  assert.throws(()=>validatePlan(withBeat({pauseAfter:-1})),/pauseAfter/);
  await assert.rejects(()=>resolvePlanTiming(plan({timing:{mode:'draft'},beats:[{id:'b1',quote:'x',frames:30,pauseBefore:60}]})),/pauseBefore/);
});

test('timing-lock reuses prepared audio without calling TTS and rejects stale quotes',async()=>{
  const media=mkdtempSync(join(tmpdir(),'timing-lock-'));
  mkdirSync(join(media,'audio'),{recursive:true});writeFileSync(join(media,'audio','lock1.mp3'),'x');writeFileSync(join(media,'audio','lock2.mp3'),'y');
  const lock={version:1,voiceId:'voice.test',beats:{
    b1:{quoteSha256:quoteDigest('Câu một'),audioFrames:60,pauseBefore:6,pauseAfter:4,publicPath:'audio/lock1.mp3',sha256:'11',durationSec:2,voiceId:'voice.test'},
    b2:{quoteSha256:quoteDigest('Câu hai'),audioFrames:30,publicPath:'audio/lock2.mp3',sha256:'22',durationSec:1,voiceId:'voice.test'},
  }};
  const lockFile=join(media,'timing-lock.json');writeFileSync(lockFile,JSON.stringify(lock));
  const p=plan({timing:{mode:'timing-lock',lockFile},beats:[
    {id:'b1',quote:'Câu một',shot:'medium',actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left'}]},
    {id:'b2',quote:'Câu hai',shot:'medium',actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left'}]},
  ]});
  const noTts=async()=>{throw Error('TTS must not be called in timing-lock mode');};
  const timed=await resolvePlanTiming(p,{prepareAudio:noTts,mediaDirectory:media});
  assert.equal(timed.timingMode,'timing-lock');
  assert.equal(timed.plan.beats[0].frames,6+60+12+4);assert.equal(timed.cues[0].from,6);assert.equal(timed.cues[0].publicPath,'audio/lock1.mp3');
  assert.equal(timed.cues[1].from,82+0);assert.equal(timed.plan.beats[1].frames,42);
  const scene=await build(p,{prepareAudio:noTts,mediaDirectory:media});
  assert.equal(scene.timingMode,'timing-lock');assert.equal(scene.source.duration,82+42);
  const changed=plan({timing:{mode:'timing-lock',lockFile},beats:[{id:'b1',quote:'Câu MỘT khác',shot:'medium'},{id:'b2',quote:'Câu hai',shot:'medium'}]});
  await assert.rejects(()=>resolvePlanTiming(changed,{prepareAudio:noTts,mediaDirectory:media}),/đã đổi so với timing-lock/);
  const missing=plan({timing:{mode:'timing-lock',lockFile},beats:[{id:'b9',quote:'x',shot:'medium'}]});
  await assert.rejects(()=>resolvePlanTiming(missing,{prepareAudio:noTts,mediaDirectory:media}),/thiếu beat "b9"/);
  await assert.rejects(()=>resolvePlanTiming(p,{prepareAudio:noTts,mediaDirectory:join(media,'elsewhere')}),/không còn trong kho/);
  assert.throws(()=>validatePlan(plan({timing:{mode:'timing-lock'}})),/lockFile/);
  const overridden=plan({timing:{mode:'timing-lock',lockFile},beats:[{id:'b1',quote:'Câu một',shot:'medium',pauseBefore:0,pauseAfter:0},{id:'b2',quote:'Câu hai',shot:'medium'}]});
  assert.equal((await resolvePlanTiming(overridden,{mediaDirectory:media})).plan.beats[0].frames,72,'a beat can override the locked pauses');
});

test('bgm/ambience sections start on their cut, cross-fade, and can be silent',async()=>{
  const mock=async(preset,{kind})=>({preset,kind,publicPath:'audio/'+preset+'.mp3',durationSec:1});
  const beats=[{id:'b1',quote:'a',frames:100,cuts:[{ratio:.6},{ratio:.4}]},{id:'b2',quote:'b',frames:90},{id:'b3',quote:'c',frames:80}];
  const tracks=await buildAudioTracks({id:'P',beats,bgm:[{preset:'story'},{at:'b1.2',preset:'action'},{at:'b3',preset:'tension'}],ambience:[{preset:'ambience-rain'},{at:'b2',preset:'off'}]},{prepareAudioPreset:mock});
  assert.deepEqual(tracks.map(t=>[t.id,t.preset,t.from,t.to]),[['P-bgm','story',0,84],['P-bgm-2','action',60,214],['P-bgm-3','tension',190,270],['P-ambience','ambience-rain',0,100]]);
  const real=plan({}).beats[0].id;
  assert.throws(()=>validatePlan(plan({bgm:[{preset:'story'},{at:'khong-co',preset:'action'}]})),/bgm\[1\]\.at/);
  assert.throws(()=>validatePlan(plan({bgm:[{preset:'story'},{at:real,preset:'action'}]})),/tăng dần/);
  assert.throws(()=>validatePlan(plan({ambience:[{preset:'story'}]})),/ambience-\*/);
});

test('duplicate face names resolve to the set on this head; effects drop under speech',async()=>{
  const faces=[{name:'大笑',bbox:[392,186,502,278]},{name:'大笑',bbox:[327,246,495,369]},{name:'无表情',bbox:[385,180,509,270]}];
  assert.deepEqual(facesOnHead(faces,307),[faces[1]]);assert.equal(facesOnHead(faces).length,3);
  const [t]=await buildAudioTracks({id:'P',beats:[{id:'b1',quote:'a',frames:100,sfx:{preset:'beast-roar',volume:0.4}}]},{prepareAudioPreset:async(preset)=>({preset,publicPath:'audio/x.mp3',durationSec:1})});
  assert.equal(t.volume,0.4);assert.equal(t.duckVolume,0.12);
});

test('insect swarm is deterministic, leaves the host in every direction and comes back',async()=>{
  const fx={mode:'scatter',x:960,y:600,targets:SWARM_EXITS,from:0,to:100};
  assert.deepEqual(swarmPaths(fx,50),swarmPaths(fx,50));assert.notDeepEqual(swarmPaths(fx,50),swarmPaths(fx,51));
  const pts=f=>swarmPaths(f[0],f[1]).flatMap(p=>[...p.d.matchAll(/L(-?[\d.]+) (-?[\d.]+)/g)].map(m=>[+m[1],+m[2]]));
  const far=(list)=>list.reduce((n,[x,y])=>n+Math.hypot(x-960,y-600),0)/list.length;
  assert.ok(pts([fx,50]).length>1000);assert.ok(far(pts([fx,10]))<far(pts([fx,90])));
  const back={...fx,mode:'gather'};assert.ok(far(pts([back,10]))>far(pts([back,90])));
  for(const [sx,sy] of [[-1,-1],[1,-1],[-1,1],[1,1]])assert.ok(pts([fx,70]).some(([x,y])=>(x-960)*sx>400&&(y-600)*sy>0));
  assert.throws(()=>validatePlan(withBeat({swarm:{mode:'cloud',who:'hero'}})),/swarm\.mode/);
  for(const mode of ['tornado','rope'])assert.throws(()=>validatePlan(withBeat({swarm:{mode,who:'hero'}})),/đúng 1 điểm/);
  const tornado={mode:'tornado',x:1400,y:1000,targets:[[700,1000]],from:0,to:100},midX=f=>{const p=pts([tornado,f]);return p.reduce((n,[x])=>n+x,0)/p.length;};assert.ok(midX(30)-midX(95)>400);
  const burst={mode:'burst',x:900,y:1000,from:0,to:60};assert.ok(pts([burst,59]).every(([,y])=>y>940));
  const rope={mode:'rope',x:1300,y:640,targets:[[480,730]],from:0,to:90};assert.ok(Math.min(...pts([rope,10]).map(p=>p[0]))>1000&&pts([rope,85]).some(([x])=>x<480));
  const wall={mode:'wall',x:960,y:700,from:0,to:150};assert.ok(Math.min(...pts([wall,6]).map(p=>p[1]))>Math.min(...pts([wall,45]).map(p=>p[1]))+200);
  assert.throws(()=>validatePlan(withBeat({swarm:{mode:'scatter',who:'ghost'}})),/swarm cần who/);
  const scene=await build(withBeat({swarm:{mode:'scatter',who:'hero'}})),out=scene.source.effects.find(e=>e.kind==='swarm');
  const two=await build(withBeat({swarm:[{mode:'wall',who:'hero'},{mode:'burst',x:500,y:1000}]}));assert.equal(new Set(two.source.effects.filter(e=>e.kind==='swarm').map(e=>e.id)).size,2);
  assert.equal(out.targets.length,4);assert.ok(out.y<900&&out.from===0&&out.to===90);
});

test('bgm and ambience play together, both duck under speech; event SFX attach to transitions and entrances',async()=>{
  const calls=[];
  const prepareAudioPreset=async(preset,{kind})=>{calls.push(`${kind}:${preset}`);return {preset,kind,publicPath:`audio/${preset}.mp3`,contentHash:'sha256:'+h('b'),sha256:h('b'),durationSec:1};};
  const p=plan({bgm:'tension',ambience:{preset:'ambience-fire',volume:0.15},beats:[
    {id:'b1',quote:'x',frames:60,shot:'medium',cutTransition:{type:'shutter',sfx:'whoosh'},actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',enter:'pop-in',enterSfx:'sparkle'}]},
    {id:'b2',quote:'y',frames:60,shot:'medium',sfx:'door',actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left'}]},
  ]});
  const scene=await build(p,{prepareAudioPreset});
  const tracks=scene.source.audioTracks;
  const bgm=tracks.find(t=>t.role==='bgm'),amb=tracks.find(t=>t.role==='ambience');
  assert.equal(bgm.preset,'tension');assert.equal(amb.preset,'ambience-fire');assert.equal(amb.volume,0.15);
  assert.ok(amb.duckVolume<amb.volume,'ambience ducks under dialogue');
  assert.deepEqual([amb.from,amb.to],[0,120]);
  const sfx=tracks.filter(t=>t.role==='sfx').map(t=>`${t.preset}@${t.from}`).sort();
  assert.deepEqual(sfx,['door@60','sparkle@0','whoosh@0']);
  assert.ok(calls.includes('bgm:ambience-fire'));
  assert.throws(()=>validatePlan(plan({ambience:'tension'})),/ambience-\*/);
  assert.throws(()=>validatePlan(plan({ambience:{preset:'ambience-fire',volume:3}})),/volume/);
  assert.throws(()=>validatePlan(withBeat({cutTransition:{type:'shutter',sfx:'boom'}})),/cutTransition.sfx/);
  assert.throws(()=>validatePlan(withBeat({actors:[{who:'hero',pose:'站立',enterSfx:'boom'}]})),/enterSfx/);
});

test('generated micro-SFX presets are registered with the preparer',async()=>{
  const {SFX_PRESET_FILES,BGM_PRESET_FILES}=await import('../audio-presets.mjs');
  const {SFX_PRESET_NAMES,BGM_PRESET_NAMES}=await import('../composition/fx-presets.mjs');
  for(const n of ['whoosh','splash','door','fire-boom','tension-hit','sparkle'])assert.ok(SFX_PRESET_FILES[n]&&SFX_PRESET_NAMES.includes(n),n);
  for(const n of ['ambience-fire','ambience-forest','ambience-cave'])assert.ok(BGM_PRESET_FILES[n]&&BGM_PRESET_NAMES.includes(n),n);
  assert.deepEqual(Object.keys(SFX_PRESET_FILES).sort(),[...SFX_PRESET_NAMES].sort(),'name list and file table cannot drift apart');
  assert.deepEqual(Object.keys(BGM_PRESET_FILES).sort(),[...BGM_PRESET_NAMES].sort());
});

test('ComicFxOverlays stays browser-safe: no media loaders and no Node imports',()=>{
  const src=['../ComicFxOverlays.tsx',...readdirSync(new URL('../overlays/',import.meta.url)).filter(name=>/\.tsx?$/.test(name)).map(name=>'../overlays/'+name)].map(file=>readFileSync(new URL(file,import.meta.url),'utf8')).join('\n');
  const code=src.split('\n').filter(l=>!/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  assert.doesNotMatch(code,/staticFile\s*\(|<Img\b|<Audio\b|from ['"]node:/);
  const created=readFileSync(new URL('../ui/CreatedScene.tsx',import.meta.url),'utf8');
  assert.match(created,/<Img\b/,'media for the eye crop lives in CreatedScene.tsx');
});

test('registry ambientGrade declarations are valid for every shipped location and the 8 required scenes exist',async()=>{
  const {loadSemanticRegistry,ambientGradeFor}=await import('../semantic-catalog.mjs');
  const real=loadSemanticRegistry();
  for(const name of ['Lối nhỏ rừng đêm','Bãi trống rừng đêm','Thị trấn cháy ban đêm','Mật huyệt Akatsuki','Hang đá · Akatsuki','Văn phòng Hokage','Bờ suối trong rừng','Không gian phong ấn Cửu Vĩ']){
    const g=ambientGradeFor(name,real);
    assert.ok(g,name+' has a valid ambientGrade');
    assert.ok(g.brightness<=1.05&&g.shadowOpacity>0);
  }
  assert.deepEqual(real.poseBlacklist['猿飞日斩'],['指责']);
});

test('lockedStage: the cast keeps one size and place per location and the camera makes the shot size',async()=>{
  const shots=[{shot:'wide'},{shot:'medium'},{shot:'close',focus:'hero'},{shot:'close',angle:'reverse',focus:'canis'},{shot:'medium',angle:'ots',focus:'hero'}];
  const cuts=shots.map(s=>({...s,ratio:0.2,actors:[{who:'hero',pose:'站立',face:'惊讶',at:600,look:'right'},{who:'canis',pose:'站立',face:'生气',at:1300,look:'left'}]}));
  const p=plan({persistStage:true,lockedStage:true,beats:[{id:'b1',quote:'Câu một',frames:150,cuts}]});
  const scene=await build(p),layers=Object.entries(scene.document.layers);
  for(const who of ['hero','canis']){
    const mine=layers.filter(([id])=>id.includes('/op-b')&&id.endsWith('-'+who)).map(([,l])=>[l.base.x,l.base.y,l.base.scale,l.depth].join());
    assert.equal(mine.length,shots.length);assert.equal(new Set(mine).size,1,who+' never changes size or place');
  }
  const cam=layers.map(([,l])=>l).find(l=>l.camera?.enabled).camera,at=f=>valueAt({base:cam.base,keys:cam.keys},f);
  assert.equal(at(0).scale,1);assert.ok(at(30).scale>1.1&&at(60).scale>at(30).scale);
  assert.ok(at(60).x<at(90).x,'close shots travel to their target');
  for(let f=0;f<150;f++){const v=at(f);assert.ok(Math.abs(v.x)<=960*(v.scale-1)+1&&Math.abs(v.y)<=540*(v.scale-1)+1,'background always covers the frame');}
});

test('director DSL carries marks and acting, bounds camera cuts, and lowers move and recipe exit',async()=>{
  const castingLock={
    cast:{
      hero:{asset:'film/hero',assetName:'Nhật Thành',faceStyle:'detailed',posePalette:{站立:'đứng'},facePalette:{惊讶:'ngạc nhiên'}},
      canis:{asset:'film/thug',assetName:'Canis',faceStyle:'detailed',posePalette:{站立:'đứng'},facePalette:{生气:'giận'}},
    },
    locations:{room:{asset:'film/bg1',assetName:'Phòng vệ sinh'}},
    props:{table:{asset:'film/prop1',assetName:'Bàn gỗ'}},
  };
  const storyBeats={episode:'ep01',scenes:[{id:'S01',title:'Quán',beats:[
    {id:'b1',quote:'Nhật Thành ngập ngừng.'},
    {id:'b2',quote:'Nhật Thành nói: "Đi thôi."',speakerHint:'hero'},
    {id:'b3',quote:'Nhật Thành bước ra cửa.'},
    {id:'b4',quote:'Canis đứng lại.'},
  ]}]};
  const direction={
    stage:{location:'room',blocking:{hero:'left',canis:'under:table'},props:{table:'right'}},
    beats:[
      {ref:'b1',cuts:[
        {_intent:'MÓC: Giữ sự ngập ngừng của Nhật Thành',shot:'medium',on:'hero',act:{hero:'逃跑 / 认真'},speech:{who:'hero',text:'Chữ thừa'}},
        {_intent:'Đưa Canis vào khung để lộ vị trí',shot:'two-shot',on:['hero','canis'],camera:'push-in'},
      ]},
      {ref:'b2',cuts:[{_intent:'Nhật Thành đổi giọng ở gần cửa',shot:'close',on:'hero',at:{hero:1810}}]},
      {ref:'b3',recipe:'walk_out',with:{who:'hero',exit:'right'}},
      {ref:'b4',cuts:[{_intent:'Giữ Canis đứng lại sau câu thoại',shot:'medium',on:'canis',move:{canis:'center'}}]},
    ],
  };
  const timingLock={beats:{b1:{frames:60},b2:{frames:45},b3:{frames:45},b4:{frames:45}}};
  const {plan:p,errors,warnings,rawMarks}=composePlan({direction,storyBeats,castingLock,timingLock,paths:{timingLock:'fixture.json'}});
  assert.deepEqual(errors,[]);
  assert.ok(Buffer.byteLength(JSON.stringify(direction,null,2))<5000);
  assert.ok(warnings.some(w=>w.includes('[raw-at]')));
  assert.ok(warnings.some(w=>w.includes('bỏ bong bóng')));
  const guarded=guardScene({plan:p,castingLock,timingLock,rawMarks});
  assert.deepEqual(guarded.errors,[]);
  assert.ok(guarded.warnings.some(w=>w.includes('ngoài walkableX')));
  const [first,second]=p.beats[0].cuts;
  assert.notEqual(first.actors[1].yOffset,0);
  assert.equal(first.props[0].z,500);
  assert.equal(first.actors[1].at,first.props[0].at);
  assert.equal(first.speech,undefined);
  assert.equal(second.shot,'medium');
  assert.deepEqual(second.focus,['hero','canis']);
  assert.deepEqual(second.actors[0],{...first.actors[0],at:'keep'});
  assert.deepEqual(p.beats[1].speech,{who:'hero',fromQuote:true});
  assert.equal(p.beats[2].cuts[0].actors[0].face,'认真');
  assert.deepEqual(p.beats[3].cuts[0].leave,['hero']);
  assert.deepEqual(p.beats[3].cuts[0].actors.map(a=>a.who),['canis']);
  const scene=await build({...p,timing:undefined,beats:p.beats.map(b=>({...b,frames:timingLock.beats[b.id].frames}))});
  const layers=scene.document.layers;
  const hero0=layers['ep01-S01/shot-0/op-b0c0-hero'];
  const hero1=layers['ep01-S01/shot-30/op-b0c1-hero'];
  assert.deepEqual(hero1.base,hero0.base);
  const cam=Object.values(layers).find(l=>l.camera?.enabled).camera;
  const at=frame=>valueAt({base:cam.base,keys:cam.keys},frame);
  const leap=(from,to)=>Math.abs(at(to).x-at(from).x)+960*Math.abs(at(to).scale-at(from).scale);
  assert.ok(leap(29,30)<=120,'same-size cut stays inside the displacement bound');
  // the close on Nhật Thành at 1810 can't stay inside the 250 px bound and show him (the bounded start used to leave
  // him fully off the edge: C1), so it starts on his framing; the same-size cut above keeps its bound
  const {stageIR}=await build({...p,timing:undefined,beats:p.beats.map(b=>({...b,frames:timingLock.beats[b.id].frames}))},{includeStageIR:true});
  const close=stageIR.cuts.find(c=>c.beatId==='b2');
  assert.ok(faceCutShare(faceOnScreen(close.actors.find(a=>a.who==='hero'),close.camera.a))<FACE_CUT_MIN,'the close shows its subject from its first frame');
  const exitLayer=layers['ep01-S01/shot-105/op-b2c0-hero'];
  assert.ok(exitLayer.keys.x.at(-1).value-exitLayer.keys.x[0].value>400,'exit starts on the existing mark and walks offstage');
});

test('P0 uses prepared sprite width, reports large overlap once, and preserves deliberate layering',async()=>{
  const actors=[{who:'hero',pose:'站立',at:900},{who:'canis',pose:'站立',at:1020}];
  const props=[{prop:'film/prop1',id:'table',at:900,y:575,height:400,z:500}];
  const cuts=[{shot:'wide',actors,props},{shot:'close',focus:'hero',actors}];
  const staged=withBeat({frames:90,cuts},{persistStage:true,lockedStage:true,stageContinuity:true});
  const result=await build(staged);
  const hits=result.warnings.filter(w=>w.includes('[bbox]'));
  assert.equal(hits.filter(w=>w.includes('"canis" che')).length,1);
  assert.equal(hits.filter(w=>w.includes('"table" che')&&w.includes('"hero"')).length,1);
  assert.ok(hits.every(w=>/\d+ px²/.test(w)));
  const narrow=async reqs=>Object.fromEntries(Object.entries(await prepare(reqs)).map(([key,a])=>[key,a.type==='characters'?{...a,width:130}:a]));
  const narrowResult=await build(staged,{prepareSelections:narrow});
  assert.ok(!narrowResult.warnings.some(w=>w.includes('[bbox] "canis" che')));
  const deliberate=structuredClone(staged);
  for(const cut of deliberate.beats[0].cuts) cut.actors[0].behindProp='table';
  assert.ok(!(await build(deliberate)).warnings.some(w=>w.includes('[bbox] "table" che')&&w.includes('"hero"')));
  assert.ok(!(await build({...staged,stageContinuity:false})).warnings.some(w=>w.includes('[bbox]')));
});

test('optional Stage IR describes carried blocking, pose pieces, camera, attachments and beat dialogue',async()=>{
  const p=withBeat({frames:120,quote:'"Ta có chuyện muốn nói với cậu ngay bây giờ."',speech:{who:'hero',fromQuote:true},cuts:[
    {shot:'wide',actors:[{who:'hero',pose:'站立',face:'惊讶',at:600,faceSteps:[{atRatio:0.5,pose:'逃跑',face:'认真'}]},
      {who:'canis',pose:'站立',face:'生气',at:1300}],props:[{id:'table',prop:'Bàn gỗ',at:1000,height:200},
      {id:'token',prop:'Bàn gỗ',attach:{who:'hero',point:'chest'},height:55}]},
    {shot:'close',focus:'hero',camera:'push-in'},
  ]},{persistStage:true,lockedStage:true});
  const plain=await build(p);
  const {stageIR,...compiled}=await build(p,{includeStageIR:true});
  assert.deepEqual(compiled,plain,'IR has no effect on the source, document, warnings or operations');
  assert.deepEqual((await build(p,{includeStageIR:true})).stageIR,stageIR);
  assert.equal(stageIR.version,STAGE_IR_VERSION);
  assert.equal(stageIR.sceneId,p.id);
  const [wide,close]=stageIR.cuts;
  assert.deepEqual(stageIR.cuts.map(c=>[c.beatId,c.cutIndex,c.from,c.to]),[['b1',0,0,60],['b1',1,60,120]]);
  assert.deepEqual(wide.actors.map(a=>[a.who,a.x,a.y,a.h]),close.actors.map(a=>[a.who,a.x,a.y,a.h]));
  assert.deepEqual(wide.actors[0].pieces.map(a=>[a.from,a.to,a.pose,a.face]),[[0,30,'站立','惊讶'],[30,60,'逃跑','认真']]);
  assert.equal(close.actors[0].pose,'逃跑','carried actor starts with the last pose from the preceding cut');
  assert.ok(close.camera.a.scale>wide.camera.a.scale);
  assert.deepEqual(close.props.map(({id,x,y,h,w})=>[id,x,y,h,w])[0],['table',1000,960,200,200*400/1100]);
  assert.equal(wide.attachments.length,2,'one attachment layer per pose piece');
  for(const c of stageIR.cuts) for(const a of c.attachments) assert.equal(compiled.document.layers[a.layerId].parentId,a.parentLayerId);
  const bubbles=stageIR.cuts.flatMap(c=>c.bubbles);
  assert.ok(bubbles.length>0);
  for(const c of stageIR.cuts) for(const b of c.bubbles){
    assert.ok(b.from>=c.from&&b.to<=c.to&&b.to>b.from);
    assert.equal(b.text,compiled.source.panels.find(p=>p.id===b.id).text);
  }
});

test('intro motion-graphics: hideSubtitles, titleCard, slashWave, beatPulse and beatPulseEnvelope',async()=>{
  const {beatPulseEnvelope}=await import('../composition/fx-presets.mjs');
  assert.equal(beatPulseEnvelope(0,15),0.5);
  assert.equal(beatPulseEnvelope(1,15),1);
  assert.ok(beatPulseEnvelope(10,15)<beatPulseEnvelope(3,15)&&beatPulseEnvelope(10,15)>=0);
  assert.equal(beatPulseEnvelope(16,15),1,'repeats cleanly every interval');

  const p=withBeat({
    slashWave:{style:'cross-slash',color:'crimson',x:960,y:480,at:4,frames:20,angle:-24},
    beatPulse:{color:'gold',interval:12,intensity:0.9,style:'chromatic-bars'},
    titleCard:{style:'hero-title',kicker:'MỞ ĐẦU',title:'NARUTO HẮC HÓA',subtitle:'PHẦN I',theme:'crimson',crest:'spiral',at:8,frames:60},
  },{hideSubtitles:true});
  const scene=await build(p);
  assert.deepEqual(scene.source.subtitleCues,[],'hideSubtitles clears bottom subtitle cues');
  const sw=scene.source.effects.find(fx=>fx.kind==='slashWave');
  const bp=scene.source.effects.find(fx=>fx.kind==='beatPulse');
  const tc=scene.source.effects.find(fx=>fx.kind==='titleCard');
  assert.equal(sw.style,'cross-slash');assert.equal(sw.from,4);assert.equal(sw.to,24);assert.equal(sw.angle,-24);
  assert.equal(bp.style,'chromatic-bars');assert.equal(bp.interval,12);assert.equal(bp.from,0);assert.equal(bp.to,90);
  assert.equal(tc.style,'hero-title');assert.equal(tc.title,'NARUTO HẮC HÓA');assert.equal(tc.from,8);assert.equal(tc.to,68);assert.equal(tc.crest,'spiral');

  assert.throws(()=>validatePlan(withBeat({titleCard:{style:'hero-title'}})),/titleCard thiếu title/);
  assert.throws(()=>validatePlan(withBeat({slashWave:{style:'unknown'}})),/slashWave\.style/);
  assert.throws(()=>validatePlan(withBeat({beatPulse:{interval:2}})),/beatPulse\.interval/);
  assert.throws(()=>validatePlan(plan({hideSubtitles:'yes'})),/hideSubtitles/);
});

test('dissolve cross-fades the outgoing cut and a held letterbox stays still',async()=>{
  const actors=[{who:'hero',pose:'站立',face:'惊讶',at:'left'}];
  const scene=await build(plan({beats:[{id:'b1',quote:'Câu một',frames:90,cuts:[{ratio:1,shot:'medium',actors,letterbox:{height:7,hold:true}},{ratio:1,shot:'close',actors,letterbox:{height:7,hold:true},cutTransition:'dissolve'}]}]}));
  const ct=scene.source.effects.find(fx=>fx.kind==='cutTransition');
  assert.equal(ct.preset,'dissolve');assert.equal(ct.from,45);assert.equal(ct.to,59);
  assert.ok(scene.source.effects.filter(fx=>fx.kind==='letterbox').every(fx=>fx.hold===true));
  assert.throws(()=>validatePlan(withBeat({letterbox:{hold:'yes'}})),/letterbox\.hold/);
});

test('anime v2 effects: cel aura, jagged splitPanel, explosion-burst transition, and bgm startFrom',async()=>{
  const p=plan({
    bgm:[{preset:'action',startFrom:165,volume:0.8}],
    beats:[{
      id:'b1',quote:'Câu một',frames:90,shot:'medium',
      cutTransition:'explosion-burst',
      splitPanel:{slant:6,gutter:24,jagged:true,accentColor:'#38bdf8'},
      actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',aura:{type:'rage',style:'cel',intensity:1.2}}],
    }],
  });
  // Stand-in audio: this test checks the bgm startFrom field, not the music file (which is outside git).
  const scene=await build(p,{prepareAudioPreset:async(preset,{kind})=>({preset,kind,publicPath:`audio/${preset}.mp3`,contentHash:'sha256:'+preset,sha256:preset,durationSec:30})});
  const bgm=scene.source.audioTracks.find(t=>t.role==='bgm');
  assert.equal(bgm.startFrom,165);
  const aura=scene.source.effects.find(fx=>fx.kind==='aura');
  assert.equal(aura.style,'cel');assert.equal(aura.intensity,1.2);
  const split=scene.source.effects.find(fx=>fx.kind==='splitPanel');
  assert.equal(split.jagged,true);
  const ct=scene.source.effects.find(fx=>fx.kind==='cutTransition');
  assert.equal(ct.preset,'explosion-burst');assert.equal(ct.to-ct.from,18);

  assert.throws(()=>validatePlan(withBeat({actors:[{who:'hero',pose:'站立',aura:{type:'rage',style:'neon'}}]})),/aura\.style/);
  assert.throws(()=>validatePlan(withBeat({splitPanel:{jagged:'yes'}})),/splitPanel\.jagged/);
  assert.throws(()=>validatePlan(plan({bgm:{preset:'action',startFrom:-5}})),/startFrom/);
});

test('cinema craft styles: ink aura, cinema-title, and cinema-tag validate and compile cleanly',async()=>{
  const p=withBeat({
    actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',aura:{type:'rage',style:'ink'}}],
    titleCard:{style:'cinema-title',title:'NARUTO\nHẮC HÓA',subtitle:'KHI ANH HÙNG QUAY LƯNG',side:'left',at:4,frames:60},
  });
  const s1=await build(p);
  assert.equal(s1.source.effects.find(fx=>fx.kind==='aura').style,'ink');
  assert.equal(s1.source.effects.find(fx=>fx.kind==='titleCard').style,'cinema-title');
  const s2=await build(withBeat({titleCard:{style:'cinema-tag',title:'ĐỐI ĐẦU',side:'left',y:790,at:6,frames:30}}));
  assert.equal(s2.source.effects.find(fx=>fx.kind==='titleCard').style,'cinema-tag');
});

test('beatPunch jolts on each hit, covers the frame edges and settles; soft titles compile',async()=>{
  const {beatPunchAt}=await import('../composition/fx-presets.mjs');
  const fx={hits:[[10,1],[24,.5]]};
  assert.equal(beatPunchAt(fx,9),null);assert.equal(beatPunchAt(fx,23),null,'at rest before the next hit');
  for(let f=10;f<40;f++){const p=beatPunchAt(fx,f);if(p)assert.ok((p.scale-1)*960>=Math.abs(p.x)&&(p.scale-1)*540>=Math.abs(p.y),'no bare edge at '+f);}
  assert.ok(beatPunchAt(fx,10).scale>beatPunchAt(fx,24).scale&&beatPunchAt(fx,24).scale>1);
  const src=readFileSync(new URL('../ui/SoftTitle.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(src,/staticFile/,'the font is bundled: exports copy only media owned by the scene');
});

test('atmospheric depth attenuates mid/far grades while keeping near exact and opacity 1',async()=>{
  assert.equal(applyDepthAtmosphere(null,'far'),null,'ungraded layers stay ungraded');
  const baseGrade={brightness:0.8,contrast:1.1,saturate:0.9,tint:'rgba(20, 40, 100, 0.2)',rimLight:'rgba(147, 197, 253, 0.4)',shadowOpacity:0.5};
  const gNear=applyDepthAtmosphere(baseGrade,'near');
  const gMid=applyDepthAtmosphere(baseGrade,'mid');
  const gFar=applyDepthAtmosphere(baseGrade,'far');
  assert.deepEqual(gNear,baseGrade);
  assert.ok(gFar.contrast<gMid.contrast&&gMid.contrast<gNear.contrast,'contrast softens with distance');
  assert.ok(gFar.saturate<gMid.saturate&&gMid.saturate<gNear.saturate,'saturation softens with distance');
  assert.match(gMid.tint,/0\.24\)$/);
  assert.match(gFar.tint,/0\.3\)$/);
  assert.equal(gFar.rimLight,null,'far plane drops rim light');

  const scene=await build(plan({beats:[{id:'b1',quote:'Ba tầng sâu',frames:90,shot:'wide',actors:[
    {who:'hero',pose:'站立',face:'惊讶',at:'left',depth:'near'},
    {who:'canis',pose:'站立',face:'生气',at:'center',depth:'mid'},
    {who:'canis',pose:'站立',face:'生气',at:'right',depth:'far'},
  ].slice(0,2)}]}));
  const grades=polishOf(scene,'actorGrade');
  const nearG=grades.find(g=>g.layerId.includes('hero'));
  const midG=grades.find(g=>g.layerId.includes('canis'));
  assert.equal(nearG.contrast,1.1);
  assert.ok(midG.contrast<nearG.contrast&&midG.saturate<nearG.saturate);

  const farScene=await build(withBeat({actors:[{who:'hero',pose:'站立',face:'惊讶',at:'right',depth:'far'}]}));
  const farG=polishOf(farScene,'actorGrade')[0];
  assert.ok(farG.contrast<midG.contrast&&farG.rimLight===null);
  for(const l of Object.values(farScene.document.layers)){
    if(l.asset?.type==='characters')assert.equal(l.base.opacity??1,1,'Rule C1: never dim opacity to ghost');
  }
});

test('prop compositing: ambientGrade, depth Z-layering, attach inheritance, opt-out and opt-in contactShadow',async()=>{
  const scene=await build(withBeat({
    actors:[
      {who:'hero',pose:'站立',face:'惊讶',at:'left',depth:'near'},
      {who:'canis',pose:'站立',face:'生气',at:'right',depth:'mid',faceSteps:[{atRatio:0.5,face:'生气'}]},
    ],
    props:[
      {id:'desk',prop:'Bàn gỗ',at:'center',depth:'mid',contactShadow:true},
      {id:'glow',prop:'Bàn gỗ',at:1500,depth:'far',ambientGrade:false},
      {id:'emblem',prop:'Bàn gỗ',attach:{who:'canis',point:'eye'}},
      {id:'orb',prop:'Bàn gỗ',attach:{who:'hero',point:'chest'},ambientGrade:false},
    ],
  }));
  const grades=polishOf(scene,'actorGrade');
  const shadows=polishOf(scene,'contactShadow');
  const deskGrade=grades.find(g=>g.layerId.includes('prop0'));
  const glowGrade=grades.find(g=>g.layerId.includes('prop1'));
  const emblemGrades=grades.filter(g=>g.layerId.includes('prop2'));
  const orbGrades=grades.filter(g=>g.layerId.includes('prop3'));

  assert.ok(deskGrade,'standalone prop receives stage ambient grade + mid atmosphere');
  assert.ok(deskGrade.contrast<1.1&&deskGrade.saturate<0.9,'mid prop gets mid atmospheric attenuation');
  assert.equal(scene.document.layers[deskGrade.layerId].base.z,106,'mid standalone prop sits between far(100) and near(120)');
  assert.equal(glowGrade,undefined,'self-luminous prop opts out via ambientGrade: false');

  const glowLayer=Object.entries(scene.document.layers).find(([id])=>id.includes('prop1'))?.[1];
  assert.equal(glowLayer.base.z,92,'far standalone prop uses far plane Z');

  assert.equal(emblemGrades.length,2,'attached prop emits grade for every holder faceStep piece');
  const canisGrade=grades.find(g=>g.layerId.includes('canis'));
  assert.equal(emblemGrades[0].contrast,canisGrade.contrast,'attached prop inherits holder atmospheric grade');
  assert.equal(orbGrades.length,0,'attached glowing prop respects ambientGrade: false');

  const propShadow=shadows.find(s=>s.layerId.includes('prop0'));
  assert.ok(propShadow,'opt-in contactShadow created for grounded standalone prop');
  assert.ok(propShadow.z<106,'prop contact shadow sits just under prop');
  assert.equal(shadows.some(s=>s.layerId.includes('prop1')),false,'props without contactShadow:true do not get auto shadow');

  assert.throws(()=>validatePlan(withBeat({props:[{prop:'Bàn gỗ',depth:'sky'}]})),/prop\.depth/);
  assert.throws(()=>validatePlan(withBeat({props:[{prop:'Bàn gỗ',ambientGrade:{brightness:9}}]})),/prop\.ambientGrade/);
  assert.throws(()=>validatePlan(withBeat({props:[{prop:'Bàn gỗ',contactShadow:'yes'}]})),/prop\.contactShadow/);
});

test('1-shot acting motions jump-shock, lean-in and slump animate without triggering D4 loop warnings',async()=>{
  const {ruleChecks}=await import('../pipeline/rule-guards.mjs');
  const jumpScene=await build(withBeat({frames:60,actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',motion:'jump-shock'}]}));
  const jumpLayer=Object.values(jumpScene.document.layers).find(l=>l.asset?.type==='characters');
  assert.equal(jumpLayer.keys?.x,undefined,'jump-shock keeps horizontal axis locked');
  assert.ok(valueAt(jumpLayer,6).y<jumpLayer.base.y-20,'pops upward at peak shock');
  assert.equal(valueAt(jumpLayer,18).y,jumpLayer.base.y,'settles back to base Y');
  assert.equal(valueAt(jumpLayer,18).rotation,jumpLayer.base.rotation??0,'settles rotation');
  assert.equal(valueAt(jumpLayer,18).scale,jumpLayer.base.scale,'settles scale');

  const leanUnlocked=await build(withBeat({frames:60,actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',motion:'lean-in'}]}));
  const leanUnlockedLayer=Object.values(leanUnlocked.document.layers).find(l=>l.asset?.type==='characters');
  assert.ok(valueAt(leanUnlockedLayer,14).x>leanUnlockedLayer.base.x,'left actor leans inward (+x)');
  assert.ok(valueAt(leanUnlockedLayer,14).rotation>(leanUnlockedLayer.base.rotation??0),'tilts forward');
  assert.ok(valueAt(leanUnlockedLayer,14).scale>leanUnlockedLayer.base.scale,'unlocked lean scales slightly closer');

  const leanLocked=await build(withBeat({frames:60,actors:[{who:'hero',pose:'站立',face:'惊讶',at:'right',motion:'lean-in'}]},{lockedStage:true}));
  const leanLockedLayer=Object.values(leanLocked.document.layers).find(l=>l.asset?.type==='characters');
  assert.ok(valueAt(leanLockedLayer,14).x<leanLockedLayer.base.x,'right actor leans inward (-x)');
  assert.equal(leanLockedLayer.keys?.scale,undefined,'lockedStage: lean-in preserves actor scale');

  const slumpScene=await build(withBeat({frames:60,actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',motion:'slump'}]}));
  const slumpLayer=Object.values(slumpScene.document.layers).find(l=>l.asset?.type==='characters');
  assert.ok(valueAt(slumpLayer,12).y>slumpLayer.base.y&&valueAt(slumpLayer,22).y>valueAt(slumpLayer,12).y,'slump sinks downward progressively');
  assert.ok(valueAt(slumpLayer,22).scale<slumpLayer.base.scale,'slump compresses scale subtly');

  const sixBeats=Array.from({length:6},(_,i)=>({id:`b${i+1}`,quote:'Một câu thoại',frames:60,shot:'medium',actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',motion:['jump-shock','lean-in','slump'][i%3]}]}));
  const flat=sixBeats.map((b,i)=>({beat:b,cut:b,label:`beat b${i+1}`}));
  const rc=ruleChecks(plan({beats:sixBeats}),flat);
  assert.equal(rc.warnings.some(w=>w.includes('[D4]')),false,'1-shot acting motions never trigger [D4] loop dizziness');
});

test('reactionCorner compiles in-cut reuse, face overrides, off-screen cast, guards, and CreatedScene media scoping',async()=>{
  const {ruleChecks}=await import('../pipeline/rule-guards.mjs');
  const {guardScene}=await import('../pipeline/stage4-direct.mjs');
  const longWithRc=guardScene({
    plan:plan({beats:[{id:'b1',quote:'Câu dài có ô phản ứng',shot:'wide',reactionCorner:{who:'hero'},actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left'}]}]}),
    timingLock:{fps:30,beats:{b1:{frames:120}}},
  });
  assert.equal(longWithRc.warnings.some(w=>/slideshow/.test(w)),false,'reactionCorner satisfies long-cut movement check');
  const rcFx={from:10,to:46};
  assert.equal(reactionCornerProgress(rcFx,9),0);
  assert.equal(reactionCornerProgress(rcFx,10),0);
  assert.ok(reactionCornerProgress(rcFx,25)>0.99);
  assert.equal(reactionCornerProgress(rcFx,46),0);

  // Live in-cut actor reuse (hero on left -> auto chooses top-right, zero extra hidden layers)
  const reuse=await build(withBeat({frames:90,reactionCorner:{who:'hero',style:'cinema',label:'Sững sờ'}}));
  const fxReuse=reuse.source.effects.find(e=>e.kind==='reactionCorner');
  assert.equal(fxReuse.corner,'top-right');
  assert.equal(fxReuse.style,'cinema');
  assert.equal(fxReuse.label,'Sững sờ');
  assert.equal(fxReuse.from,23);assert.equal(fxReuse.to,59);
  assert.ok(reuse.document.layers[fxReuse.layerId].base.opacity===undefined||reuse.document.layers[fxReuse.layerId].base.opacity===1,'reuses active actor layer');

  // Face override OR off-screen cast creates hidden layer (opacity 0)
  const offScreen=await build(withBeat({frames:90,reactionCorner:{who:'canis',face:'生气',corner:'bottom-right',style:'dark',atRatio:0.2,durationFrames:30}}));
  const fxOff=offScreen.source.effects.find(e=>e.kind==='reactionCorner');
  assert.equal(fxOff.corner,'bottom-right');
  assert.equal(fxOff.style,'dark');
  assert.equal(offScreen.document.layers[fxOff.layerId].base.opacity,0,'off-screen override layer stays hidden on stage');
  assert.equal(offScreen.document.layers[fxOff.layerId].asset.from,18);
  assert.equal(offScreen.document.layers[fxOff.layerId].asset.to,48);

  const created=readFileSync(new URL('../ui/CreatedScene.tsx',import.meta.url),'utf8');
  assert.match(created,/ReactionCornerImage/,'reactionCorner image crop lives in CreatedScene.tsx');

  const cjk=ruleChecks(plan(),[{beat:{id:'b1',quote:'x'},cut:{reactionCorner:{who:'hero',label:'震惊'}},label:'beat b1'}]);
  assert.ok(cjk.errors.some(e=>e.includes('[E3]')),'rule E3 catches CJK in reactionCorner.label');

  assert.throws(()=>validatePlan(withBeat({reactionCorner:{who:'ghost'}})),/không có trong cast/);
  assert.throws(()=>validatePlan(withBeat({reactionCorner:{who:'hero',corner:'center'}})),/reactionCorner\.corner/);
  assert.throws(()=>validatePlan(withBeat({reactionCorner:{who:'hero',style:'neon'}})),/reactionCorner\.style/);
  assert.throws(()=>validatePlan(withBeat({reactionCorner:{who:'hero',accent:'red;}'}})),/reactionCorner\.accent/);
  assert.throws(()=>validatePlan(withBeat({reactionCorner:{who:'hero',label:'Nhãn quá hai mươi bốn ký tự mất rồi'}})),/reactionCorner\.label/);
  assert.throws(()=>validatePlan(withBeat({reactionCorner:{who:'hero',durationFrames:8}})),/durationFrames/);
});
