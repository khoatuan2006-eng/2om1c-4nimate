import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import sharp from 'sharp';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildScene} from '../scene-plan.mjs';
import {resolvePlanTiming} from '../audio/timing-resolver.mjs';
import {ProjectStore} from '../project-store.mjs';
import {scenePlanPlugin} from '../server/scene-plan-server.mjs';
import {validateDocument} from '../model.mjs';
import {computeDuckedVolume,sketchyRectPaths,activeCaptionWordIndex} from '../composition/fx-presets.mjs';

const h=c=>c.repeat(64);
const item=(id,name,extra={})=>({id:h(id),name,width:100,height:100,bbox:[0,0,100,100],...extra});
const catalog=[
  {id:'film/bg1',name:'Phòng vệ sinh',type:'backgrounds',collection:'film',canvas:[1920,1080],groups:{layers:[item('1','nền')]}},
  {id:'film/bg2',name:'Boong tàu ban đêm',type:'backgrounds',collection:'film',canvas:[1920,1080],groups:{layers:[item('6','nền đêm')]}},
  {id:'film/hero',name:'Nhật Thành',type:'characters',collection:'film',canvas:[900,1200],groups:{
    poses:[item('2','站立'),item('3','叉腰')],
    faces:[item('4','惊吓',{style:'detailed'}),item('5','坏笑',{style:'detailed'})]}},
  {id:'film/book',name:'Sách cổ',type:'props',collection:'film',canvas:[400,400],groups:{props:[item('7','sách')]}},
];

function makePrepare(bgRel,charRel){
  return async requests=>Object.fromEntries(Object.entries(requests).map(([key,r])=>{
    const owner=catalog.find(a=>a.id===r.catalogId);
    const isBg=owner.type==='backgrounds';
    return [key,{name:owner.name,type:owner.type,width:isBg?1920:400,height:isBg?1080:1100,parts:[{src:isBg?bgRel:charRel,left:0,top:0,width:isBg?1920:400,height:isBg?1080:1100}]}];
  }));
}

test('camera presets compile to bg.camera keyframes and parallax parentId/depth on actors',async()=>{
  const plan={
    version:1,id:'cam-demo',title:'Camera demo',
    location:{asset:'Phòng vệ sinh'},
    cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
    camera:'drift',
    beats:[
      {id:'b1',quote:'Nhịp một đẩy máy nhẹ',frames:60,shot:'medium',camera:'push-in',actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:'left',depth:'near'}]},
      {id:'b2',quote:'Nhịp hai tự kế thừa drift',frames:60,shot:'close',actors:[{who:'hero',pose:'chống nạnh',face:'坏笑',at:'center',depth:'mid'}]},
    ],
  };
  const bgRel=`library-assets/${h('b')}.png`,charRel=`library-assets/${h('c')}.png`;
  const scene=await buildScene(plan,{catalog,prepareSelections:makePrepare(bgRel,charRel)});
  const d=scene.document;
  assert.doesNotThrow(()=>validateDocument(d,120));
  const bg=d.layers['cam-demo/shot-0/op-bg'];
  const actor1=d.layers['cam-demo/shot-0/op-b0-hero'];
  const actor2=d.layers['cam-demo/shot-60/op-b1-hero'];
  assert.equal(bg.camera.enabled,true);
  assert.equal(bg.camera.keys.scale.length,4,'2 beats x (start, end) keyframes');
  assert.equal(bg.camera.keys.scale[0].value,1);
  assert(bg.camera.keys.scale[1].value>1.05,'push-in zooms in');
  assert.equal(actor1.parentId,'cam-demo/shot-0/op-bg');
  assert.equal(actor2.parentId,'cam-demo/shot-60/op-bg'.replace('shot-60','shot-0'));
  assert(actor1.depth>actor2.depth&&actor2.depth>bg.depth,'near > mid > bg parallax depth');
});

test('Timing Resolver supports auto-tts (measured cues + padFrames) and draft estimation',async()=>{
  const basePlan={
    version:1,id:'tts-demo',title:'TTS demo',
    location:{asset:'Phòng vệ sinh'},
    cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
    timing:{mode:'auto-tts',voiceId:'voice.test.v1',padFrames:12},
    beats:[
      {id:'b1',quote:'Câu thoại một ngắn gọn.',actors:[{who:'hero',pose:'đứng',at:'center'}]},
      {id:'b2',quote:'Câu thoại hai dài hơn một chút để kiểm tra.',actors:[{who:'hero',pose:'chống nạnh',at:'center'}]},
    ],
  };
  let calls=0;
  const mockAudio=async(text,{voiceId})=>{
    calls++;
    const durationSec=calls===1?1.5:2.0;
    return {status:'complete',text,voiceId,publicPath:`audio/${h(String(calls))}.mp3`,sha256:h(String(calls)),durationSec};
  };
  const timed=await resolvePlanTiming(basePlan,{prepareAudio:mockAudio});
  assert.equal(calls,2);
  assert.equal(timed.timingMode,'auto-tts');
  assert.equal(timed.plan.beats[0].frames,Math.ceil(1.5*30)+12);
  assert.equal(timed.plan.beats[1].frames,Math.ceil(2.0*30)+12);
  assert.equal(timed.cues.length,2);
  assert.equal(timed.cues[0].from,0);
  assert.equal(timed.cues[0].to,45);
  assert.equal(timed.cues[1].from,57);

  // Draft mode estimates frames without calling prepareAudio
  let draftCalls=0;
  const draftTimed=await resolvePlanTiming({...basePlan,timing:{mode:'draft'}},{prepareAudio:async()=>{draftCalls++;throw Error('should not call TTS');}});
  assert.equal(draftCalls,0);
  assert(draftTimed.plan.beats[0].frames>=45&&draftTimed.plan.beats[0].frames<=90);
  assert.equal(draftTimed.cues.length,0);
});

test('Detach Guard protects manual UI edits from scene-plan overwrite and HTTP API preview/apply work end-to-end',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'scene-plan-p3-'));
  let store,server;
  try{
    const mediaDir=join(dir,'media');
    mkdirSync(join(mediaDir,'library-assets'),{recursive:true});
    const bgBuf=await sharp({create:{width:1920,height:1080,channels:4,background:{r:30,g:60,b:90,alpha:1}}}).png().toBuffer();
    const charBuf=await sharp({create:{width:400,height:1100,channels:4,background:{r:200,g:80,b:60,alpha:1}}}).png().toBuffer();
    const bgRel=`library-assets/${h('b')}.png`,charRel=`library-assets/${h('c')}.png`;
    writeFileSync(join(mediaDir,bgRel),bgBuf);
    writeFileSync(join(mediaDir,charRel),charBuf);

    store=new ProjectStore(join(dir,'projects.sqlite'),{mediaDirectory:mediaDir});
    const project=store.create('Test Project');
    store.setMode(project.id,'draft');

    // Mount scenePlanPlugin on a local HTTP server
    const middlewares=[];
    scenePlanPlugin({
      store,mediaDirectory:mediaDir,
      catalogReader:async()=>catalog,
      prepareSelections:makePrepare(bgRel,charRel),
    }).configureServer({middlewares:{use:fn=>middlewares.push(fn)}});

    server=http.createServer((req,res)=>{
      let i=0;
      const next=()=>{const fn=middlewares[i++];if(fn)fn(req,res,next);else{res.statusCode=404;res.end();}};
      next();
    });
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const port=server.address().port;
    const post=(path,body)=>fetch(`http://127.0.0.1:${port}${path}`,{
      method:'POST',
      headers:{'Content-Type':'application/json','Origin':`http://127.0.0.1:${port}`},
      body:JSON.stringify(body),
    }).then(async r=>({status:r.status,json:await r.json()}));

    const plan={
      version:1,id:'ep02-p3',title:'Cảnh thử Pha 3',
      location:{asset:'Phòng vệ sinh'},
      cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
      camera:'drift',
      beats:[{id:'b1',quote:'Nhật Thành đứng nhìn quanh',frames:60,shot:'medium',actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:'center'}]}],
    };

    // 1. Tier-1 preview does not write SQLite
    const prev=await post('/api/scene-plans/preview',{plan,frames:[10]});
    assert.equal(prev.status,200);
    assert.equal(prev.json.tier,'tier-1-fast-layout-check');
    assert.equal(prev.json.notForReview,true);
    assert.equal(prev.json.frames.length,1);
    assert(prev.json.frames[0].pngBase64.length>100);
    const warmPreview=await post('/api/scene-plans/preview',{plan,frames:[10],incremental:true});
    assert.equal(warmPreview.status,200);
    assert.deepEqual(warmPreview.json.incremental,{compiledCuts:0,reusedCuts:1,renderedFrames:0,reusedFrames:1});
    assert.deepEqual(warmPreview.json.frames,prev.json.frames);
    assert.equal(store.get(project.id).scenes.length,0,'preview never writes to SQLite');
    const probe=await post('/api/scene-plans/preview',{plan,probe:true});
    const irProbe=await post('/api/scene-plans/preview',{plan,probe:true,stageIR:true});
    assert.equal(irProbe.status,200);
    const {stageIR,...sameProbe}=irProbe.json;
    assert.deepEqual(sameProbe,probe.json,'requesting Stage IR only adds the sidecar payload');
    assert.deepEqual(stageIR.cuts.map(c=>[c.beatId,c.actors[0].who,c.actors[0].x]),[['b1','hero',960]]);
    assert.equal(store.get(project.id).scenes.length,0,'Stage IR never writes to SQLite');
    const inspect=await post('/api/scene-plans/preview',{plan,passOptions:{onlyCut:'b1.1',dumpAfter:'camera',timePasses:true}});
    assert.equal(inspect.status,200);
    assert.equal(inspect.json.tier,'compiler-inspection');
    assert.equal(inspect.json.frames,undefined);
    assert.match(inspect.json.migrationWarnings[0],/plan v1, đã nâng lên v2/);
    assert.deepEqual(inspect.json.passReport.cuts[0].context.camSpan.b,stageIR.cuts[0].camera.b);
    assert.equal(store.get(project.id).scenes.length,0,'pass inspection never writes to SQLite');
    const invalidInspection=await post('/api/scene-plans/apply',{plan,projectId:project.id,passOptions:{timePasses:true}});
    assert.equal(invalidInspection.status,400);

    // 2. Apply creates scene as plan-managed
    const created=await post('/api/scene-plans/apply',{projectId:project.id,revision:project.revision,plan,incremental:true});
    assert.equal(created.status,201);
    assert.equal(created.json.created,true);
    assert.equal(created.json.planState.status,'plan-managed');
    assert.deepEqual(created.json.incremental,{compiledCuts:0,reusedCuts:1});

    // 3. Re-compile while plan-managed succeeds
    const plan2={...plan,beats:[{...plan.beats[0],quote:'Nhật Thành đổi tư thế',actors:[{who:'hero',pose:'chống nạnh',face:'坏笑',at:'left'}]}]};
    const updated=await post('/api/scene-plans/apply',{projectId:project.id,revision:created.json.projectRevision,documentRevision:created.json.documentRevision,plan:plan2});
    assert.equal(updated.status,200);
    assert.equal(updated.json.created,false);
    assert.equal(updated.json.documentRevision,created.json.documentRevision+1);

    // 4. Director edits manually on Studio UI -> scene becomes detached
    const docNow=store.getEdits('ep02-p3',project.id);
    docNow.layers['ep02-p3/shot-0/op-b0-hero'].base.x+=25;
    const savedManual=store.saveEdits('ep02-p3',docNow,project.id);
    assert.equal(store.get(project.id).scenes[0].planState.status,'detached');

    // 5. Compiler overwrite is blocked with 409 SCENE_DETACHED
    const blocked=await post('/api/scene-plans/apply',{projectId:project.id,revision:updated.json.projectRevision,documentRevision:savedManual.revision,plan});
    assert.equal(blocked.status,409);
    assert.equal(blocked.json.code,'SCENE_DETACHED');

    // 6. Explicit forceResync restores plan-managed and preserves history
    const resynced=await post('/api/scene-plans/apply',{projectId:project.id,revision:updated.json.projectRevision,documentRevision:savedManual.revision,plan,forceResync:true});
    assert.equal(resynced.status,200);
    assert.equal(resynced.json.planState.status,'plan-managed');
    assert(store.history('ep02-p3',project.id).length>=2,'edit_history keeps prior revisions');
  }finally{
    if(server)await new Promise(r=>server.close(r));
    if(store)store.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test('multi-location montage (beat.location), beat.props, beat.panel and automatic subtitleCues compile cleanly in one scene',async()=>{
  const plan={
    version:1,id:'montage-demo',title:'Montage + Prop + Panel',
    location:{asset:'Phòng vệ sinh'},
    cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
    camera:'drift',
    beats:[
      {id:'b1',quote:'Cảnh đầu ở phòng',frames:45,shot:'medium',actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:'left'}]},
      {
        id:'b2',quote:'Chuyển sang boong tàu ban đêm, mở bảng hệ thống cùng sách cổ.',frames:60,shot:'medium',
        location:{asset:'Boong tàu ban đêm'},
        camera:'push-in',
        actors:[{who:'hero',pose:'chống nạnh',face:'坏笑',at:'left'}],
        props:[{prop:'Sách cổ',at:'center',height:220,enter:'pop-in'}],
        panel:{title:'THIÊN PHÚ: [HỌC CÓ THU HOẠCH]',text:'• Bảo đảm lợi ích tối thiểu\n• Tập trung tăng rõ rệt',side:'right'},
      },
    ],
  };
  const bgRel=`library-assets/${h('b')}.png`,charRel=`library-assets/${h('c')}.png`;
  const scene=await buildScene(plan,{catalog,prepareSelections:makePrepare(bgRel,charRel)});
  assert.doesNotThrow(()=>validateDocument(scene.document,105));
  const ids=Object.keys(scene.document.layers);
  assert(ids.includes('montage-demo/shot-0/op-bg'),'first background segment');
  assert(ids.includes('montage-demo/shot-45/op-bg1'),'second background segment from beat.location');
  assert(ids.includes('montage-demo/shot-45/op-b1-prop0'),'prop layer added');
  assert.equal(scene.document.layers['montage-demo/shot-45/op-bg1'].camera.enabled,true,'second bg segment has its own camera');
  assert.equal(scene.document.layers['montage-demo/shot-45/op-b1-hero'].parentId,'montage-demo/shot-45/op-bg1','actor parents to its own beat location bg');
  assert.equal(scene.source.panels.length,1);
  assert.equal(scene.source.panels[0].title,'THIÊN PHÚ: [HỌC CÓ THU HOẠCH]');
  assert.equal(scene.source.subtitleCues.length,2,'auto subtitleCues generated for draft beats');
});

test('motion-comic FX presets (aura, cameraShake, focus/speed lines, impact flash) compile cleanly',async()=>{
  const plan={
    version:1,id:'fx-demo',title:'FX Presets',
    location:{asset:'Phòng vệ sinh'},
    cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
    beats:[{
      id:'b1',quote:'Phải trở nên mạnh mẽ!',frames:60,shot:'close',
      cameraShake:{at:4,frames:12,intensity:14},
      lines:'focus',
      flash:{at:4,frames:3,color:'gold'},
      actors:[{who:'hero',pose:'chống nạnh',face:'坏笑',at:'center',aura:'power'}],
    }],
  };
  const bgRel=`library-assets/${h('b')}.png`,charRel=`library-assets/${h('c')}.png`;
  const scene=await buildScene(plan,{catalog,prepareSelections:makePrepare(bgRel,charRel)});
  assert.doesNotThrow(()=>validateDocument(scene.document,60));
  const bg=scene.document.layers['fx-demo/shot-0/op-bg'];
  assert.equal(bg.camera.enabled,true,'cameraShake activates bg.camera automatically');
  assert(bg.camera.keys.x.length>=4,'cameraShake adds multiple jitter keyframes');
  const kinds=scene.source.effects.map(e=>e.kind);
  assert.deepEqual(kinds,['aura','lines','flash']);
  const aura=scene.source.effects.find(e=>e.kind==='aura');
  assert(aura.z<scene.document.layers['fx-demo/shot-0/op-b0-hero'].base.z,'aura sits behind actor');
});

test('beat.cuts splits long TTS quotes into dynamic sub-shots and actor.motion animates movement keyframes',async()=>{
  const plan={
    version:1,id:'dynamic-demo',title:'Multi-cut & Actor Motion',
    location:{asset:'Phòng vệ sinh'},
    cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
    beats:[
      {
        id:'b1',quote:'Một câu thoại rất dài năm giây được chia thành ba góc máy nối tiếp nhau để không bị đứng hình!',
        frames:150,
        cuts:[
          {ratio:0.3,shot:'wide',actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:'left',motion:'slide-in-left'}]},
          {ratio:0.35,shot:'medium',actors:[{who:'hero',pose:'chống nạnh',face:'坏笑',at:'center',motion:'step-in'}]},
          {ratio:0.35,shot:'close',actors:[{who:'hero',pose:'chống nạnh',face:'坏笑',at:'center',motion:'bob'}]},
        ],
      },
      {
        id:'b2',quote:'Nhịp đứng im quá lâu sẽ tự động phát cảnh báo',
        frames:120,shot:'medium',
        actors:[{who:'hero',pose:'đứng',at:'center',motion:'run-right'}],
      },
    ],
  };
  const bgRel=`library-assets/${h('b')}.png`,charRel=`library-assets/${h('c')}.png`;
  const scene=await buildScene(plan,{catalog,prepareSelections:makePrepare(bgRel,charRel)});
  assert.doesNotThrow(()=>validateDocument(scene.document,270));
  assert.equal(scene.source.shots.length,4,'b1 split into 3 visual cuts + b2 = 4 shots');
  assert.equal(scene.source.shots[0].from,0);
  assert.equal(scene.source.shots[0].to,45);
  assert.equal(scene.source.shots[2].to,150);
  // Actor motion keyframes exist on all animated layers
  const l0=scene.document.layers['dynamic-demo/shot-0/op-b0c0-hero'];
  const l1=scene.document.layers['dynamic-demo/shot-45/op-b0c1-hero'];
  const l2=scene.document.layers['dynamic-demo/shot-98/op-b0c2-hero'];
  const l3=scene.document.layers['dynamic-demo/shot-150/op-b1-hero'];
  assert(l0.keys.x.length>=2,'slide-in-left animates x');
  assert(l1.keys.x.length>=2&&l1.keys.scale.length>=2,'step-in animates x + scale');
  assert(l2.keys.y.length>=3,'bob animates subtle vertical breathing');
  assert(l3.keys.x.length>=2&&l3.keys.y.length>=5,'run-right animates x + running bounce y');
  // Warning emitted for b2 (>90f without cuts), NOT for b1 (each cut <= 53f)
  assert(scene.warnings.some(w=>w.includes('beat b2')&&w.includes('> 90f')),'warns when single visual cut exceeds 90f');
  assert(!scene.warnings.some(w=>w.includes('beat b1')),'no >90f warning when beat.cuts keeps each shot <= 90f');
});

test('at: keep carries an actor final X across cuts in the same location after dash motion',async()=>{
  const plan={
    version:1,id:'keep-demo',title:'Spatial Continuity',
    location:{asset:'Phòng vệ sinh'},
    cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
    beats:[{
      id:'b1',quote:'Nhật Thành lao sang phải rồi dừng lại đúng chỗ đó.',frames:90,
      cuts:[
        {ratio:0.5,shot:'medium',actors:[{who:'hero',pose:'đứng',at:'left',motion:{type:'dash-right',distance:200}}]},
        {ratio:0.5,shot:'medium',actors:[{who:'hero',pose:'chống nạnh',at:'keep'}]},
      ],
    }],
  };
  const bgRel=`library-assets/${h('b')}.png`,charRel=`library-assets/${h('c')}.png`;
  const scene=await buildScene(plan,{catalog,prepareSelections:makePrepare(bgRel,charRel)});
  const l1=scene.document.layers['keep-demo/shot-45/op-b0c1-hero'];
  const centerX=Math.round(l1.asset.left+l1.asset.width/2+l1.base.x);
  assert.equal(centerX,560+200,'second cut starts exactly where dash-right ended (560 + 200 = 760)');
});

test('rich motion-comic FX presets (mood, particles, impact, lightning, sfxText, speed-horiz, tracked aura.layerId) compile cleanly',async()=>{
  const plan={
    version:1,id:'rich-fx-demo',title:'Rich Comic FX',
    location:{asset:'Phòng vệ sinh'},
    cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
    beats:[{
      id:'b1',quote:'Hiệu ứng dày đặc không che mặt nhân vật.',frames:90,
      cuts:[
        {
          ratio:0.5,shot:'medium',
          mood:'tension',particles:'sparks',lines:'speed-horiz',
          lightning:{x:900,color:'#a855f7'},
          impact:{at:2,frames:10,x:640,y:520,color:'gold'},
          sfxText:{text:'VỤT!!',style:'speed',at:'top-left',start:2,frames:30},
          actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:'left',aura:'power',motion:'dash-right'}],
        },
        {
          ratio:0.5,shot:'close',
          mood:'danger',particles:'embers',
          sfxText:'GẦM!!',
          actors:[{who:'hero',pose:'chống nạnh',face:'坏笑',at:'keep',aura:'rage'}],
        },
      ],
    }],
  };
  const bgRel=`library-assets/${h('b')}.png`,charRel=`library-assets/${h('c')}.png`;
  const scene=await buildScene(plan,{catalog,prepareSelections:makePrepare(bgRel,charRel)});
  assert.doesNotThrow(()=>validateDocument(scene.document,90));
  const fx=scene.source.effects;
  const kinds=fx.map(e=>e.kind);
  for(const k of ['aura','mood','particles','lines','lightning','impact','sfxText']){
    assert(kinds.includes(k),'compiled effects include '+k);
  }
  const aura0=fx.find(e=>e.kind==='aura'&&e.from===0);
  assert.equal(aura0.layerId,'rich-fx-demo/shot-0/op-b0c0-hero','aura binds to exact actor layerId for motion tracking');
  const speedLines=fx.find(e=>e.kind==='lines');
  assert.equal(speedLines.preset,'speed-horiz');
  const mood=fx.find(e=>e.kind==='mood');
  assert(mood.z<speedLines.z&&speedLines.z<fx.find(e=>e.kind==='sfxText').z,'clean z-order: mood < lines < sfxText');
});

test('open-source motion-comic upgrades (cutTransition, filmBurn, halftone, letterbox, portalGlow, dof, debris, glitch sfxText, comic panel, zoom-punch, breathe, bgm auto-ducking + sfx) compile cleanly',async()=>{
  // 1. Auto-ducking volume curve lowers during active cue & recovers smoothly between cues
  const cues=[{from:20,to:60}];
  assert.equal(computeDuckedVolume(14,{baseVolume:0.30,duckVolume:0.10,cues,from:0,to:100,fadeIn:6,fadeOut:6,ramp:6}),0.30,'full volume before speech ramp');
  const midRamp=computeDuckedVolume(17,{baseVolume:0.30,duckVolume:0.10,cues,from:0,to:100,fadeIn:6,fadeOut:6,ramp:6});
  assert(midRamp<0.30&&midRamp>0.10,'smoothly ramps down into speech');
  assert.equal(computeDuckedVolume(35,{baseVolume:0.30,duckVolume:0.10,cues,from:0,to:100,fadeIn:6,fadeOut:6,ramp:6}),0.10,'ducked during active speech');
  assert.equal(computeDuckedVolume(70,{baseVolume:0.30,duckVolume:0.10,cues,from:0,to:100,fadeIn:6,fadeOut:6,ramp:6}),0.30,'recovers after speech');

  // 2. Deterministic sketchy double-ink rectangle paths
  const [p1,p2]=sketchyRectPaths(880,320,6,7);
  assert.equal(p1.startsWith('M '),true);
  assert.notEqual(p1,p2,'double ink passes are slightly distinct');
  assert.deepEqual(sketchyRectPaths(880,320,6,7),[p1,p2],'deterministic per seed');

  // 3. Full compilation with mocked audio preset + TTS timing
  const plan={
    version:1,id:'oss-fx-demo',title:'Open-Source Upgrades Demo',
    location:{asset:'Phòng vệ sinh'},
    cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
    timing:{mode:'auto-tts',voiceId:'voice.test.v1',padFrames:10},
    bgm:{preset:'action',volume:0.28,duckVolume:0.09},
    beats:[
      {
        id:'b1',quote:'Cú giật camera kèm hiệu ứng mới!',
        camera:'zoom-punch',
        cameraShake:{at:2,frames:12,intensity:14},
        cutTransition:'glitch-slam',
        dof:'soft',
        halftone:true,
        filmBurn:'warm',
        letterbox:true,
        portalGlow:{x:960,y:540,color:'#38bdf8'},
        particles:{type:'debris',x:960,y:500},
        sfxText:{text:'GLITCH!!',style:'glitch',at:'top-right'},
        sfx:[{preset:'impact',at:2,volume:0.9},{preset:'chime',at:15,volume:0.8}],
        panel:{title:'HỆ THỐNG',text:'[Cảnh báo]',style:'comic',side:'left'},
        actors:[{who:'hero',pose:'chống nạnh',face:'坏笑',at:'right',motion:'breathe'}],
      },
    ],
  };
  const bgRel=`library-assets/${h('b')}.png`,charRel=`library-assets/${h('c')}.png`;
  const mockAudio=async(text,{voiceId})=>({status:'complete',text,voiceId,publicPath:`audio/${h('a')}.mp3`,sha256:h('a'),durationSec:2.0});
  const mockPreset=async(preset,{kind})=>({preset,kind,publicPath:`audio/${h(kind==='bgm'?'d':'e')}.mp3`,contentHash:`sha256:${h(kind==='bgm'?'d':'e')}`,sha256:h(kind==='bgm'?'d':'e'),durationSec:kind==='bgm'?12.0:1.2});

  const scene=await buildScene(plan,{catalog,prepareSelections:makePrepare(bgRel,charRel),prepareAudio:mockAudio,prepareAudioPreset:mockPreset});
  assert.doesNotThrow(()=>validateDocument(scene.document,scene.source.duration));

  // Verify camera zoom-punch midKey + decaying shake
  const bgLayer=scene.document.layers['oss-fx-demo/shot-0/op-bg'];
  assert.equal(bgLayer.camera.enabled,true);
  assert(bgLayer.camera.keys.scale.length>=6,'zoom-punch + decaying shake produce rich scale keyframes');

  // Verify breathe motion keyframes on actor
  const actorLayer=scene.document.layers['oss-fx-demo/shot-0/op-b0-hero'];
  assert(actorLayer.keys.y.length>=4&&actorLayer.keys.scale.length>=4,'breathe motion generates y & scale keyframes');

  // Verify all new effects + DoF layer refs + panel style + audioTracks
  const fx=scene.source.effects;
  for(const k of ['dof','portalGlow','halftone','particles','filmBurn','letterbox','sfxText','cutTransition']){
    assert(fx.some(e=>e.kind===k),'effects contain '+k);
  }
  const dof=fx.find(e=>e.kind==='dof');
  assert.equal(dof.bgLayerId,'oss-fx-demo/shot-0/op-bg');
  assert.deepEqual(dof.actorLayerIds,['oss-fx-demo/shot-0/op-b0-hero']);
  assert.equal(scene.source.panels[0].style,'comic');
  assert.equal(scene.source.audioTracks.length,3,'1 bgm + 2 sfx audio tracks');
  assert.equal(scene.source.audioTracks[0].role,'bgm');
  assert.equal(scene.source.audioTracks[0].duckVolume,0.09);
  assert.equal(scene.source.audioTracks[1].preset,'impact');
  assert.equal(scene.source.audioTracks[2].preset,'chime');
});

test('anime wave-2 upgrades (impactFrame, actor.trail, 2D lighting, smoke/rain particles, splitPanel, highlight captionStyle) compile cleanly',async()=>{
  // 1. Character-weighted active word index progression
  const line='Một câu thoại có nhiều từ dài ngắn';
  assert.equal(activeCaptionWordIndex(line,0),0);
  const mid=activeCaptionWordIndex(line,0.5);
  assert(mid>=2&&mid<=5,'mid progress highlights middle word');
  assert.equal(activeCaptionWordIndex(line,1),line.split(' ').length-1);

  // 2. Full plan validation + compilation of items 2, 3, 4
  const plan={
    version:1,id:'wave2-oss-demo',title:'Wave 2 Upgrades',
    location:{asset:'Phòng vệ sinh'},
    cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
    captionStyle:'comic',
    beats:[
      {
        id:'b1',quote:'Khói pháo hoàng hôn và đòn va chạm!',highlightColor:'#38bdf8',
        frames:60,shot:'medium',
        lighting:'sunset',particles:'smoke',
        impactFrame:{at:4,frames:2,style:'invert'},
        splitPanel:{slant:10,gutter:16},
        actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:'left',motion:'dash-right',trail:{color:'cyan',copies:3,step:2}}],
      },
      {
        id:'b2',quote:'Đèn rọi trong cơn mưa đêm!',frames:60,shot:'close',
        lighting:{type:'spotlight',x:560,y:500,radius:440,darkness:0.65},
        particles:'rain',
        impactFrame:'crimson',
        actors:[{who:'hero',pose:'chống nạnh',face:'坏笑',at:'center',motion:'breathe'}],
      },
    ],
  };
  const bgRel=`library-assets/${h('b')}.png`,charRel=`library-assets/${h('c')}.png`;
  const scene=await buildScene(plan,{catalog,prepareSelections:makePrepare(bgRel,charRel)});
  assert.doesNotThrow(()=>validateDocument(scene.document,120));
  assert.equal(scene.source.captionStyle,'comic');
  assert.equal(scene.source.subtitleCues[0].highlightColor,'#38bdf8');
  const fx=scene.source.effects;
  for(const k of ['trail','lighting','particles','impactFrame','splitPanel']){
    assert(fx.some(e=>e.kind===k),'compiled effects include '+k);
  }
  const trail=fx.find(e=>e.kind==='trail');
  assert.equal(trail.layerId,'wave2-oss-demo/shot-0/op-b0-hero');
  assert.equal(trail.copies,3);
  const smoke=fx.find(e=>e.kind==='particles'&&e.preset==='smoke');
  const rain=fx.find(e=>e.kind==='particles'&&e.preset==='rain');
  assert(smoke.z===8420&&rain.z===8420,'weather particles layer cleanly above characters');
  const imp=fx.find(e=>e.kind==='impactFrame'&&e.from===4);
  assert.equal(imp.to,6,'2-frame impactFrame flash');
});

test('persistStage keeps actors & props fixed on the same background and focus dims non-focused objects instead of deleting them',async()=>{
  const plan={
    version:1,id:'persist-stage-demo',title:'Persist Stage & Focus',
    location:{asset:'Phòng vệ sinh'},
    persistStage:true,
    cast:{
      hero:{asset:'Nhật Thành',faceStyle:'detailed'},
      ally:{asset:'Nhật Thành',faceStyle:'detailed'},
    },
    beats:[
      {
        id:'b1',quote:'Nhấn mạnh nhân vật chính mà không xóa nhân vật phụ.',frames:120,
        cuts:[
          {
            ratio:1,shot:'wide',
            actors:[
              {who:'hero',pose:'đứng',face:'hoảng sợ',at:'left'},
              {who:'ally',pose:'chống nạnh',face:'坏笑',at:'right'},
            ],
          },
          {
            // ally omitted -> carried over automatically and dimmed because focus: 'hero'
            ratio:1,shot:'close',focus:'hero',
            actors:[{who:'hero',pose:'chống nạnh',face:'坏笑'}],
          },
          {
            // solo: true -> intentional inner monologue, ally NOT carried over
            ratio:1,shot:'close',solo:true,
            actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:'keep'}],
          },
          {
            // leave: ['ally'] -> ally explicitly exited
            ratio:1,shot:'medium',leave:['ally'],
            actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:'keep'}],
          },
        ],
      },
    ],
  };
  const bgRel=`library-assets/${h('b')}.png`,charRel=`library-assets/${h('c')}.png`;
  const scene=await buildScene(plan,{catalog,prepareSelections:makePrepare(bgRel,charRel)});
  assert.doesNotThrow(()=>validateDocument(scene.document,120));
  const layerIds=Object.keys(scene.document.layers);
  assert(layerIds.includes('persist-stage-demo/shot-30/op-b0c1-ally'),'ally is automatically carried over into cut 1');
  assert(!layerIds.includes('persist-stage-demo/shot-60/op-b0c2-ally'),'solo: true isolates hero for monologue');
  assert(!layerIds.includes('persist-stage-demo/shot-90/op-b0c3-ally'),'leave: [ally] removes ally cleanly');
  const dof1=scene.source.effects.find(e=>e.kind==='dof'&&e.from===30);
  assert(dof1,'focus generates a dof overlay');
  assert.deepEqual(dof1.dimLayerIds,['persist-stage-demo/shot-30/op-b0c1-ally'],'non-focused ally is dimmed/blurred');
  assert.deepEqual(dof1.actorLayerIds,['persist-stage-demo/shot-30/op-b0c1-hero'],'focused hero stays sharp');
});

test('placement guardrails prevent water-walking, obstacle overlap, actor eclipse, prop occlusion, and child/adult scale inversion',async()=>{
  const richCatalog=[
    ...catalog,
    {id:'film/sea',name:'Biển rộng · S06',type:'backgrounds',collection:'film',canvas:[1920,1080],groups:{layers:[item('a','biển')]}},
    {id:'film/alley',name:'Con hẻm cổ trong thị trấn',type:'backgrounds',collection:'film',canvas:[1920,1080],groups:{layers:[item('b','hẻm')]}},
    {id:'film/kid',name:'Trẻ em trong hồi ức',type:'characters',collection:'film',canvas:[900,1200],groups:{poses:[item('c','站立')],faces:[item('d','惊吓',{style:'detailed'})]}},
    {id:'film/dad',name:'Dân làng',type:'characters',collection:'film',canvas:[900,1200],groups:{poses:[item('e','站立')],faces:[item('f','惊吓',{style:'detailed'})]}},
    {id:'film/wb',name:'白胡子',type:'characters',collection:'film',canvas:[900,1200],groups:{poses:[item('g','站立')],faces:[]}},
  ];
  const prep=async requests=>Object.fromEntries(Object.entries(requests).map(([key,r])=>{
    const owner=richCatalog.find(a=>a.id===r.catalogId);
    const isBg=owner.type==='backgrounds';
    return [key,{name:owner.name,type:owner.type,width:isBg?1920:400,height:isBg?1080:1100,parts:[{src:`library-assets/${h(isBg?'b':'c')}.png`,left:0,top:0,width:isBg?1920:400,height:isBg?1080:1100}]}];
  }));
  const plan={
    version:1,id:'placement-guard',title:'Placement Guardrails',
    location:{asset:'Biển rộng · S06'},
    cast:{
      wb:{asset:'白胡子'},
      kid:{asset:'Trẻ em trong hồi ức',faceStyle:'detailed'},
      dad:{asset:'Dân làng',faceStyle:'detailed'},
      hero:{asset:'Nhật Thành',faceStyle:'detailed'},
    },
    beats:[
      {
        id:'b1',quote:'Cảnh biển tự cắt nửa thân (bust) và Râu Trắng cao hơn người thường.',frames:45,shot:'medium',
        actors:[
          {who:'wb',pose:'站立',at:'center'},
          {who:'hero',pose:'站立',at:'center'},
        ],
      },
      {
        id:'b2',quote:'Trong hẻm tránh giếng đá, trẻ em thấp hơn bố và rương gỗ tự lùi sau nhân vật.',frames:45,shot:'medium',
        location:{asset:'Con hẻm cổ trong thị trấn'},
        actors:[
          {who:'kid',pose:'站立',at:300},
          {who:'dad',pose:'站立',at:'left'},
        ],
        props:[
          {prop:'Sách cổ',at:'left',height:260},
        ],
      },
      {
        id:'b3',quote:'Cận cảnh shot: close tự động cắt chân dung (portrait) để thấy rõ biểu cảm.',frames:45,shot:'close',
        location:{asset:'Phòng vệ sinh'},
        actors:[{who:'hero',pose:'站立',at:'center'}],
      },
    ],
  };
  const scene=await buildScene(plan,{catalog:richCatalog,prepareSelections:prep});
  assert.doesNotThrow(()=>validateDocument(scene.document,135));
  const d=scene.document;
  const wb=d.layers['placement-guard/shot-0/op-b0-wb'];
  const hero=d.layers['placement-guard/shot-0/op-b0-hero'];
  // 1. Sea background triggers automatic bust framing (bottom edge below 1080 -> no water-walking)
  const wbBottom=wb.base.y+wb.asset.height/2+(wb.asset.height*wb.base.scale)/2;
  assert(wbBottom>1180,'sea background automatically frames bust-up (feet below bottom edge)');
  // 2. Anti-overlap separates two actors placed at identical 'center' slot
  const wbCenterX=wb.base.x+wb.asset.width/2;
  const heroCenterX=hero.base.x+hero.asset.width/2;
  assert(Math.abs(heroCenterX-wbCenterX)>=215,'two near actors at same slot are separated >= 220px');
  // 3. Whitebeard is taller than standard adult
  assert(wb.base.scale>hero.base.scale,'Whitebeard heightScale > standard adult');
  // 4. Alley stone well forbiddenZone pushes kid off x=300 into walkable corridor >= 660
  const kid=d.layers['placement-guard/shot-45/op-b1-kid'];
  const dad=d.layers['placement-guard/shot-45/op-b1-dad'];
  const kidCenterX=kid.base.x+kid.asset.width/2;
  assert(kidCenterX>=650,'actor nudged out of stone well forbidden zone into alley corridor');
  // 5. Child is strictly shorter than parent
  assert(kid.base.scale<dad.base.scale*0.75,'child heightScale strictly shorter than adult');
  // 6. Prop overlapping actor drops behind near actor (z < 120)
  const prop=d.layers['placement-guard/shot-45/op-b1-prop0'];
  assert(prop.base.z<dad.base.z,'overlapping prop automatically layers behind near actor');
  // 7. Portrait framing zooms head-and-shoulders close-up with feet well below bottom edge
  const portraitHero=d.layers['placement-guard/shot-90/op-b2-hero'];
  const portraitBottom=portraitHero.base.y+portraitHero.asset.height/2+(portraitHero.asset.height*portraitHero.base.scale)/2;
  assert(portraitBottom>1480&&portraitHero.base.scale>hero.base.scale,'portrait framing crops cleanly to head-and-shoulders');
});

test('flatCamera makes background and actors follow the camera together (no parallax drift)',async()=>{
  const plan={
    version:1,id:'flat-demo',title:'Flat camera demo',flatCamera:true,
    location:{asset:'Phòng vệ sinh'},
    cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
    beats:[
      {id:'b1',quote:'Nhịp một đẩy máy nhẹ',frames:60,shot:'medium',camera:'push-in',actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:'left',depth:'near'}],props:[{prop:'Sách cổ',at:1300}]},
      {id:'b2',quote:'Nhịp hai giữ nguyên',frames:60,shot:'medium',actors:[{who:'hero',pose:'chống nạnh',face:'坏笑',at:'left',depth:'mid'}]},
    ],
  };
  const scene=await buildScene(plan,{catalog,prepareSelections:makePrepare(`library-assets/${h('b')}.png`,`library-assets/${h('c')}.png`)});
  const d=scene.document;
  assert.doesNotThrow(()=>validateDocument(d,120));
  const bg=d.layers['flat-demo/shot-0/op-bg'];
  assert(bg.camera.keys.scale[1].value>1.05,'camera still moves');
  for(const [id,l] of Object.entries(d.layers)) if(l.parentId==='flat-demo/shot-0/op-bg') assert.equal(l.depth,1,id+' follows the camera exactly');
  assert.equal(bg.depth,1);
  await assert.rejects(()=>buildScene({...plan,flatCamera:'yes'},{catalog,prepareSelections:makePrepare('a','b')}),/flatCamera/);
});

test('flatCamera keeps angle shots glued to the background while the camera moves',async()=>{
  const {parallaxMatrix}=await import('../composition/parallax.mjs');
  const {worldMatrix,multiply,inverse}=await import('../composition/scene-graph.mjs');
  const plan={
    version:1,id:'flat-angle',title:'Flat angle demo',flatCamera:true,
    location:{asset:'Phòng vệ sinh'},
    cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
    beats:[{id:'b1',quote:'Góc thấp đẩy máy',frames:90,shot:'close',angle:'hero-low',camera:'push-in',actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:'left'}]}],
  };
  const d=(await buildScene(plan,{catalog,prepareSelections:makePrepare(`library-assets/${h('b')}.png`,`library-assets/${h('c')}.png`)})).document;
  const bgId='flat-angle/shot-0/op-bg',bg=d.layers[bgId];
  assert(bg.camera.keys.scale.at(-1).value>1.03,'camera moves inside the cut');
  const actorId=Object.keys(d.layers).find(id=>d.layers[id].parentId===bgId&&d.layers[id].asset?.kind!=='prop');
  assert.ok(actorId);assert.equal(d.layers[actorId].depth,1);
  const screen=(id,f)=>multiply(parallaxMatrix(d.layers,id,f),worldMatrix(d.layers,id,f));
  const {from,to}=d.layers[actorId].asset;
  const rel=f=>multiply(inverse(screen(bgId,f)),screen(actorId,f));
  const a=rel(from),b=rel(to-1);
  a.forEach((v,i)=>assert.ok(Math.abs(v-b[i])<1e-6,'actor keeps its place on the background (component '+i+')'));
});

test('prop.attach pins a prop to a character anchor and mirrors with the pose',async()=>{
  const {resolveAnchor}=await import('../pose-anchors.mjs');
  const anchors={A:{p:{hand:[0.2,0.6]}}};
  assert.deepEqual(resolveAnchor({asset:'A',pose:'p',x:500,placeX:520,y:1000,h:500,flipX:false},'hand',anchors),{x:620,y:700,calibrated:true});
  assert.deepEqual(resolveAnchor({asset:'A',pose:'p',x:500,placeX:480,y:1000,h:500,flipX:true},'hand',anchors),{x:380,y:700,calibrated:true});
  assert.equal(resolveAnchor({asset:'A',pose:'q',x:500,placeX:500,y:1000,h:500},'hand',anchors),null,'hands need calibration');
  const plan=(props)=>({version:1,id:'attach-demo',title:'Attach',location:{asset:'Phòng vệ sinh'},cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
    beats:[{id:'b1',quote:'Gắn đạo cụ',frames:60,shot:'medium',actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:700}],props}]});
  const opts={catalog,prepareSelections:makePrepare(`library-assets/${h('b')}.png`,`library-assets/${h('c')}.png`)};
  const scene=await buildScene(plan([{id:'gem',prop:'Sách cổ',height:100,attach:{who:'hero',point:'eye'}}]),opts);
  const L=scene.document.layers,gem=L['attach-demo/shot-0/op-b0-prop0'],hero=L['attach-demo/shot-0/op-b0-hero'];
  assert.ok(gem&&hero,'prop compiled');
  const {worldMatrix}=await import('../composition/scene-graph.mjs');
  const box=id=>{const m=worldMatrix(L,id,0),a=L[id].asset,s=Math.hypot(m[0],m[1]);return {cx:m[4]+m[0]*a.width/2,top:m[5],h:a.height*s,bottom:m[5]+a.height*s};};
  const g=box('attach-demo/shot-0/op-b0-prop0'),hb=box('attach-demo/shot-0/op-b0-hero');
  assert.ok(Math.abs(g.cx-700)<0.06*hb.h,'eye anchor sits over the torso (x '+g.cx+')');
  const eyeY=hb.bottom-0.8*hb.h;assert.ok(Math.abs((g.top+g.bottom)/2-eyeY)<2,'prop centred on the eye line');
  assert.equal(gem.parentId,'attach-demo/shot-0/op-b0-hero','attached prop is a child layer of its holder');
  await assert.rejects(()=>buildScene(plan([{prop:'Sách cổ',attach:{who:'hero',point:'hand'}}]),opts),/chưa hiệu chỉnh/);
  await assert.rejects(()=>buildScene(plan([{prop:'Sách cổ',at:300,attach:{who:'hero',point:'eye'}}]),opts),/bỏ at\/y/);
  await assert.rejects(()=>buildScene(plan([{prop:'Sách cổ',attach:{who:'nobody',point:'eye'}}]),opts),/không có trong cast/);
});

test('attached props are children: they keep their spot on a walking, tilted holder and on every face step',async()=>{
  const {worldMatrix,inverse,multiply}=await import('../composition/scene-graph.mjs');
  const plan={version:1,id:'child-demo',title:'Child',location:{asset:'Phòng vệ sinh'},cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},lockedStage:true,persistStage:true,
    beats:[{id:'b1',quote:'Vết máu đi theo người',frames:60,shot:'medium',actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:700,rotate:8,motion:'walk-in-left',faceSteps:[{atRatio:.5,face:'坏笑'}]}],props:[{id:'blood',prop:'Sách cổ',height:40,attach:{who:'hero',point:'eye'}}]}]};
  const scene=await buildScene(plan,{catalog,prepareSelections:makePrepare(`library-assets/${h('b')}.png`,`library-assets/${h('c')}.png`)}),L=scene.document.layers;
  assert.doesNotThrow(()=>validateDocument(scene.document,60));
  const kids=Object.entries(L).filter(([id])=>id.includes('-prop0'));assert.equal(kids.length,2,'one child per face piece');
  const rel=(id,f)=>multiply(inverse(worldMatrix(L,L[id].parentId,f)),worldMatrix(L,id,f));
  const first=rel(kids[0][0],0);
  for(const [id,l] of kids)for(const f of [l.asset.from,l.asset.from+9,l.asset.to-1]){assert.equal(L[l.parentId].asset.from,l.asset.from);rel(id,f).forEach((v,i)=>assert.ok(Math.abs(v-first[i])<1e-6,'frame '+f+' component '+i));}
});

test('lockedStage focus never blurs, darkens or fades the rest of the cast; focusProp frames a set prop',async()=>{
  const cast={hero:{asset:'Nhật Thành',faceStyle:'detailed'},ally:{asset:'Nhật Thành',faceStyle:'detailed'}};
  const two=()=>[{who:'hero',pose:'đứng',face:'hoảng sợ',at:600},{who:'ally',pose:'đứng',face:'hoảng sợ',at:1200}];
  const plan={version:1,id:'solid-demo',title:'Solid',location:{asset:'Phòng vệ sinh'},cast,lockedStage:true,persistStage:true,
    beats:[{id:'b1',quote:'Lấy nét một người',frames:90,cuts:[{ratio:1,shot:'wide',actors:two(),props:[{id:'book',prop:'Sách cổ',at:1500,height:200}]},{ratio:1,shot:'close',focus:'hero',actors:two()},{ratio:1,shot:'close',focusProp:'book',actors:two()}]}]};
  const opts={catalog,prepareSelections:makePrepare(`library-assets/${h('b')}.png`,`library-assets/${h('c')}.png`)},scene=await buildScene(plan,opts);
  assert.ok(!(scene.source.effects??[]).some(e=>e.kind==='dof'),'no depth-of-field overlay without an explicit dof');
  const bg=Object.values(scene.document.layers).find(l=>l.camera),keys=bg.camera.keys.scale,at=f=>keys.filter(k=>k.frame<=f).at(-1).value;
  assert.ok(at(60)>1.4,'camera pushes in on the prop');
  plan.beats[0].cuts[2].focusProp='nope';await assert.rejects(()=>buildScene(plan,opts),/focusProp/);
});

test('acting micro-motions nod/shake/tremble/sigh animate without moving the mark',async()=>{
  for(const motion of ['nod','shake','tremble','sigh']){
    const plan={version:1,id:'act-'+motion,title:motion,location:{asset:'Phòng vệ sinh'},cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},
      beats:[{id:'b1',quote:'Diễn '+motion,frames:60,shot:'medium',actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:700,motion}]}]};
    const d=(await buildScene(plan,{catalog,prepareSelections:makePrepare(`library-assets/${h('b')}.png`,`library-assets/${h('c')}.png`)})).document;
    assert.doesNotThrow(()=>validateDocument(d,60));
    const hero=d.layers[`act-${motion}/shot-0/op-b0-hero`];
    const fields=Object.entries(hero.keys??{}).filter(([,k])=>k.length>2);
    assert.ok(fields.length,motion+' adds keyframes');
    if(hero.keys.x?.length){assert.equal(hero.keys.x.at(-1).value,hero.base?.x??0,motion+' returns to its mark');}
  }
});

test('compile warns when a free-standing prop above the cast covers the feet of an actor standing beside it',async()=>{
  const plan=z=>({version:1,id:'feet-demo',title:'Feet',location:{asset:'Phòng vệ sinh'},cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'}},lockedStage:true,persistStage:true,
    beats:[{id:'b1',quote:'Bàn đè chân',frames:60,shot:'medium',actors:[{who:'hero',pose:'đứng',face:'hoảng sợ',at:700}],props:[{id:'table',prop:'Sách cổ',at:760,y:960,height:300,z}]}]});
  const opts={catalog,prepareSelections:makePrepare(`library-assets/${h('b')}.png`,`library-assets/${h('c')}.png`)};
  const bad=await buildScene(plan(520),opts);
  const hits=bad.warnings.filter(w=>/đè lên vùng chân/.test(w));
  assert.equal(hits.length,1,bad.warnings.join('\n'));
  assert.match(hits[0],/beat b1: đạo cụ "table" \(z 520\).*"hero"/);
  const ok=await buildScene(plan(90),opts);
  assert.deepEqual(ok.warnings.filter(w=>/đè lên vùng chân/.test(w)),[],'prop behind the cast is fine');
});
