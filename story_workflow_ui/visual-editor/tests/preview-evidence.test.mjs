import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ProjectStore} from '../project-store.mjs';
import {capturePreviewEvidence,verifyPreviewEvidence} from '../preview-evidence.mjs';
import {previewEvidencePlugin} from '../server/preview-evidence-server.mjs';
import {freezeExportMedia,verifyExportMedia} from '../export/export-media.mjs';
import {StudioClient} from '../pipeline/common.mjs';
import {createHash} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN1sAAAAASUVORK5CYII=','base64');
const jpeg=Buffer.from([0xff,0xd8,0xff,0xe0,0x00,0x10,0x4a,0x46,0x49,0x46,0x00,0x01,0xff,0xd9]);
test('capture reuses verified frames after reopening, renders only misses, and preserves request order',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'doyin-frame-reuse-')),database=join(folder,'store.sqlite'),calls=[];
 let store=new ProjectStore(database);
 const capture=(frames,extra={})=>capturePreviewEvidence(store,'p',{sceneId:'S',documentRevision:0,frames,...extra},{
  mediaDirectory:folder,workDirectory:folder,includeImages:true,
  render:async({frames,imageFormat})=>{calls.push(frames);return frames.map(f=>Buffer.concat([imageFormat==='jpeg'?jpeg:png,Buffer.from([f])]));},
 });
 try{
  store.create('Fixture','p');store.addScene('p',{id:'S',title:'Draft',duration:90,shots:[]},{version:1,revision:0,layers:{}});
  const initial=await capture([3,5]);
  store.close();store=new ProjectStore(database);
  const mixed=await capture([5,2,3]);
  assert.deepEqual(calls,[[3,5],[2]]);
  assert.deepEqual(mixed.evidence.map(e=>e.frame),[5,2,3]);
  assert.deepEqual(mixed.images.map(b=>b.at(-1)),[5,2,3]);
  assert.deepEqual(mixed.evidence[0],initial.evidence[1]);
  assert.deepEqual(mixed.evidence[2],initial.evidence[0]);
  await writeFile(initial.evidence[1].path,Buffer.from('damaged'));
  const repaired=await capture([3,5]);
  assert.deepEqual(calls.at(-1),[5]);assert.notEqual(repaired.evidence[1].captureId,initial.evidence[1].captureId);
  await capture([3,5],{format:'jpeg'});await capture([3,5],{scale:0.5});
  const doc=store.getEdits('S','p');doc.layers['S/shot-0/object']={base:{x:20}};store.saveEdits('S',doc,'p');
  await capture([3,5],{documentRevision:1});
  assert.deepEqual(calls,[[3,5],[2],[5],[3,5],[3,5],[3,5]]);
 }finally{store.close();}
});
test('server-issued capture binds bytes, project, scene, frame and effective inputs; draft review metadata does not stale it',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'doyin-capture-test-')),store=new ProjectStore(':memory:');
 const options={mediaDirectory:folder,workDirectory:join(folder,'work'),render:async({frames})=>frames.map(()=>png)};
 try{
  store.create('Fixture','p');store.addScene('p',{id:'S',title:'Draft',duration:90,cues:[],shots:[]},{version:1,revision:0,layers:{}});
  store.addScene('p',{id:'Later',title:'Later draft',duration:30,cues:[],shots:[]},{version:1,revision:0,layers:{}});
  const result=await capturePreviewEvidence(store,'p',{sceneId:'S',documentRevision:0,frames:[0,30,60]},options),e=result.evidence[0];
  assert.equal(await verifyPreviewEvidence(store,store.get('p'),e,options),true);
  assert.deepEqual(await readFile(e.path),png);
  const later=store.getEdits('Later','p');later.layers['Later/shot-0/object']={base:{x:18}};store.saveEdits('Later',later,'p');
  assert.equal(await verifyPreviewEvidence(store,store.get('p'),e,options),true,'Editing another scene must preserve this scene capture');
  await assert.rejects(verifyPreviewEvidence(store,store.get('p'),{...e,captureId:'00000000-0000-0000-0000-000000000000'},options),/Unknown/);
  await assert.rejects(verifyPreviewEvidence(store,store.get('p'),{...e,frame:1},options),/mismatch/);
  await assert.rejects(verifyPreviewEvidence(store,store.get('p'),{...e,path:'arbitrary.png'},options),/mismatch/);
  let doc=store.getEdits('S','p');doc.storyChains={version:1,chains:{}};doc=store.saveEdits('S',doc,'p');
  assert.equal(await verifyPreviewEvidence(store,store.get('p'),e,options),true);
  doc.layers['S/shot-0/object']={base:{x:25}};store.saveEdits('S',doc,'p');
  await assert.rejects(verifyPreviewEvidence(store,store.get('p'),e,options),/mismatch/);
  const next=await capturePreviewEvidence(store,'p',{sceneId:'S',documentRevision:2,frames:[0]},options);
  await writeFile(next.evidence[0].path,Buffer.concat([png,Buffer.from('changed')]));
  await assert.rejects(verifyPreviewEvidence(store,store.get('p'),next.evidence[0],options),/bytes changed/);
 }finally{store.close();}
});
test('capture rejects stale selection, invalid ranges and changes during rendering without issuing receipts',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'doyin-capture-test-')),store=new ProjectStore(':memory:');
 const options={mediaDirectory:folder,workDirectory:folder,render:async()=>{throw Error('Should not render');}};
 try{
  store.create('Fixture','p');store.addScene('p',{id:'S',title:'Draft',duration:90},{version:1,revision:0,layers:{}});
  await assert.rejects(capturePreviewEvidence(store,'p',{sceneId:'S',documentRevision:5,frames:[0]},options),/revision/);
  await assert.rejects(capturePreviewEvidence(store,'p',{sceneId:'S',documentRevision:0,frames:[90]},options),/frames/);
  await assert.rejects(capturePreviewEvidence(store,'p',{sceneId:'S',documentRevision:0,frames:[0]}, {...options,render:async()=>{const doc=store.getEdits('S','p');doc.layers['S/shot-0/object']={base:{x:5}};store.saveEdits('S',doc,'p');return [png];}}),/changed during/);
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM meta WHERE key LIKE 'preview-capture:%'").get().n,0);
 }finally{store.close();}
});
test('one request may carry a whole scene of frames and an evidence scale; out-of-range values are refused',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'doyin-capture-test-')),store=new ProjectStore(':memory:');
 let seen=null;
 const options={mediaDirectory:folder,workDirectory:join(folder,'work'),render:async({frames,scale})=>{seen={n:frames.length,scale};return frames.map(()=>png);}};
 try{
  store.create('Fixture','p');store.addScene('p',{id:'S',title:'Draft',duration:300,cues:[],shots:[]},{version:1,revision:0,layers:{}});
  const frames=Array.from({length:40},(_,i)=>i*7);
  const r=await capturePreviewEvidence(store,'p',{sceneId:'S',documentRevision:0,frames,scale:0.5},options);
  assert.deepEqual(seen,{n:40,scale:0.5});
  assert.equal(r.evidence.length,40);assert.equal(r.evidence[0].scale,0.5);
  await capturePreviewEvidence(store,'p',{sceneId:'S',documentRevision:0,frames:[0]},options);
  assert.equal(seen.scale,1,'full size by default');
  await assert.rejects(capturePreviewEvidence(store,'p',{sceneId:'S',documentRevision:0,frames:[0],scale:2},options),/scale/);
  await assert.rejects(capturePreviewEvidence(store,'p',{sceneId:'S',documentRevision:0,frames:Array.from({length:65},(_,i)=>i)},options),/1–64/);
 }finally{store.close();}
});
test('Tier-2 receives PNGs with their saved receipts in one request',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'doyin-capture-http-')),store=new ProjectStore(':memory:');
 const plugin=previewEvidencePlugin({store,mediaDirectory:folder,workDirectory:folder,render:async({frames})=>frames.map(()=>png)});
 let middleware;
 plugin.configureServer({middlewares:{use:handler=>{middleware=handler;}}});
 const requests=[];
 const server=createServer((req,res)=>{requests.push(req.method);void middleware(req,res);});
 try{
  store.create('Fixture','p');store.addScene('p',{id:'S',title:'Draft',duration:90},{version:1,revision:0,layers:{}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const client=new StudioClient({base:`http://127.0.0.1:${server.address().port}`});
  const input={sceneId:'S',documentRevision:0,frames:[40,3],scale:0.5};
  const result=await client.previewEvidence('p',input);
  assert.deepEqual(requests,['POST']);
  assert.deepEqual(result.evidence.map(record=>record.frame),input.frames);
  assert.deepEqual(result.images,[png,png]);
  for(const record of result.evidence){
   assert.equal(await verifyPreviewEvidence(store,store.get('p'),record,{mediaDirectory:folder}),true);
  }
  await assert.rejects(client.previewEvidence('p',{...input,documentRevision:7}),error=>error.details?.status===409);
 }finally{
  await plugin.shutdown();
  await new Promise(resolve=>server.close(resolve));
  store.close();
 }
});
test('motion already written as keyframes in a cut window needs no extra capture',async()=>{
 const {keyedMotion}=await import('../pipeline/stage5-qa.mjs');
 const doc={layers:{
  bg:{camera:{keys:{x:[{frame:0,value:-18},{frame:133,value:18},{frame:134,value:0},{frame:192,value:0}]}}},
  prop:{keys:{x:[{frame:300,value:1500},{frame:314,value:940}]}},
  still:{keys:{y:[{frame:400,value:34},{frame:500,value:35}]}},
 }};
 assert.equal(keyedMotion(doc,2,66),true,'camera drift');
 assert.equal(keyedMotion(doc,136,163),false,'camera off in that cut');
 assert.equal(keyedMotion(doc,302,330),true,'a thrown prop');
 assert.equal(keyedMotion(doc,402,450),false,'1px is not visible movement');
});
test('JPEG capture format verifies receipts, serves over HTTP GET & multipart POST, and rejects mismatches',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'doyin-capture-jpeg-')),store=new ProjectStore(':memory:');
 let seenFormat=null;
 const plugin=previewEvidencePlugin({store,mediaDirectory:folder,workDirectory:folder,render:async({frames,imageFormat})=>{seenFormat=imageFormat;return frames.map(()=>jpeg);}});
 let middleware;
 plugin.configureServer({middlewares:{use:handler=>{middleware=handler;}}});
 const server=createServer((req,res)=>{void middleware(req,res);});
 try{
  store.create('Fixture','p');store.addScene('p',{id:'S',title:'Draft',duration:90},{version:1,revision:0,layers:{}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const client=new StudioClient({base});
  const result=await client.previewEvidence('p',{sceneId:'S',documentRevision:0,frames:[10,20],scale:0.5,format:'jpeg'});
  assert.equal(seenFormat,'jpeg');
  assert.deepEqual(result.images,[jpeg,jpeg]);
  assert.equal(result.evidence[0].format,'jpeg');
  assert.ok(result.evidence[0].url.endsWith('.jpg'));
  for(const record of result.evidence){
   assert.equal(await verifyPreviewEvidence(store,store.get('p'),record,{mediaDirectory:folder}),true);
   const getRes=await fetch(`${base}/api/preview-evidence/p/${record.captureId}`);
   assert.equal(getRes.status,200);
   assert.deepEqual(Buffer.from(await getRes.arrayBuffer()),jpeg);
  }
  const options={mediaDirectory:folder,workDirectory:folder,render:async({frames})=>frames.map(()=>png)};
  await assert.rejects(capturePreviewEvidence(store,'p',{sceneId:'S',documentRevision:0,frames:[0],format:'webp'},options),/png or jpeg/);
  await assert.rejects(capturePreviewEvidence(store,'p',{sceneId:'S',documentRevision:0,frames:[0],format:'jpeg'},options),/JPEG frames/);
 }finally{
  await plugin.shutdown();
  await new Promise(resolve=>server.close(resolve));
  store.close();
 }
});
test('freezeExportMedia skips audio cues and tracks when includeAudio is false',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'doyin-freeze-silent-'));
 const mediaRoot=join(folder,'media'),targetRoot=join(folder,'frozen');
 await mkdir(join(mediaRoot,'library-assets'),{recursive:true});
 const imgHash=createHash('sha256').update(png).digest('hex');
 const audioHash=createHash('sha256').update('missing-voice').digest('hex');
 await writeFile(join(mediaRoot,'library-assets',`${imgHash}.png`),png);
 const project={
  scenes:[{
   id:'S',kind:'scene-plan',
   document:{layers:{l1:{asset:{parts:[{src:`library-assets/${imgHash}.png`}]}}}},
   cues:[{publicPath:`audio/${audioHash}.mp3`,contentHash:audioHash}],
   audioTracks:[{publicPath:`audio/${audioHash}.mp3`,contentHash:audioHash}],
  }],
 };
 const records=await freezeExportMedia(project,mediaRoot,targetRoot,{includeAudio:false});
 assert.equal(records.length,1);
 assert.equal(records[0].path,`library-assets/${imgHash}.png`);
 await verifyExportMedia(targetRoot,records);
 await assert.rejects(freezeExportMedia(project,mediaRoot,join(folder,'frozen-full'),{includeAudio:true}),/Thiếu tài nguyên/);
});
