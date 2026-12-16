import test from 'node:test';import assert from 'node:assert/strict';import {readLiveWorkflow,auditCommand} from './status-core.mjs';
const studio={url:'http://127.0.0.1:3022/',projectId:'project-a',sceneId:'scene-a'};
test('project without selected scene still reads live revision and inventory',async()=>{let calls=0;const result=await readLiveWorkflow({...studio,sceneId:null},{fetchImpl:async()=>{calls++;return {ok:true,json:async()=>({id:'project-a',revision:95,scenes:[{id:'s1',document:{revision:2}}]})};}});assert.equal(calls,1);assert.equal(result.status,'project-ready');assert.equal(result.projectRevision,95);assert.equal(result.sceneCount,1);assert.deepEqual(result.sceneIds,['s1']);assert.equal(result.sceneId,null);});
test('no selected scene does not disguise an offline Studio as unconfigured',async()=>{const result=await readLiveWorkflow({...studio,sceneId:null},{fetchImpl:async()=>{throw Error('offline');}});assert.equal(result.status,'unavailable');});
test('live cursor comes from server, not old checkpoint revisions',async()=>{const result=await readLiveWorkflow(studio,{fetchImpl:async()=>({ok:true,json:async()=>({id:'project-a',revision:7,scenes:[{id:'scene-a',document:{revision:11}}],lockedPrefix:['locked-scene']})})});assert.equal(result.projectRevision,7);assert.equal(result.documentRevision,11);assert.equal(result.status,'ready');});
test('offline and wrong selections never fabricate a current revision',async()=>{const offline=await readLiveWorkflow(studio,{fetchImpl:async()=>{throw Error('offline');}});assert.equal(offline.status,'unavailable');assert.equal(offline.documentRevision,undefined);const missing=await readLiveWorkflow(studio,{fetchImpl:async()=>({ok:true,json:async()=>({id:'project-a',revision:2,scenes:[]})})});assert.equal(missing.status,'selection-missing');assert.equal(missing.documentRevision,null);});
test('audit command follows selected ids instead of stale copied command',()=>{const command=auditCommand({studio,production:{auditCommand:'obsolete',review:'review file.json'}});assert.match(command,/--project=project-a/);assert.match(command,/--scene=scene-a/);assert.match(command,/'--review=review file.json'/);assert.ok(!command.includes('obsolete'));});
test('pipeline episodes are listed newest first with their next-step command',async()=>{
 const {mkdtemp,mkdir,writeFile,utimes}=await import('node:fs/promises'),{join}=await import('node:path'),{tmpdir}=await import('node:os');
 const {pipelineEpisodes}=await import('./status-core.mjs');
 const root=await mkdtemp(join(tmpdir(),'status-pipeline-'));
 for(const [s,e,t] of [['a','ep01',1000],['a','ep02',3000],['b','ep01',2000]]){const d=join(root,s,e);await mkdir(d,{recursive:true});const f=join(d,'story-beats.json');await writeFile(f,'{}');await utimes(f,t,t);}
 await mkdir(join(root,'a','notes'),{recursive:true});
 const list=await pipelineEpisodes(root);
 assert.deepEqual(list.map(x=>x.series+'/'+x.episode),['a/ep02','b/ep01','a/ep01']);
 assert.match(list[0].nextCommand,/--series=a --episode=ep02 --next$/);
});
