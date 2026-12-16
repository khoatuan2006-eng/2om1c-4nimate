export async function readLiveWorkflow(studio,{fetchImpl=fetch}={}){
 if(!studio?.url||!studio.projectId)return {status:'unconfigured',source:'Studio API'};
 try{
  const response=await fetchImpl(studio.url.replace(/\/$/,'')+'/api/projects/'+encodeURIComponent(studio.projectId),{signal:AbortSignal.timeout(2500)});
  if(!response.ok)throw Error('Studio API HTTP '+response.status);
  const project=await response.json();
  if(project.id!==studio.projectId)throw Error('Project identity mismatch');
  const scene=project.scenes.find(s=>s.id===studio.sceneId);
  return {status:scene?'ready':studio.sceneId?'selection-missing':'project-ready',source:'Studio API',selectionSource:'project profile; not browser selection',projectId:project.id,projectRevision:project.revision,sceneCount:project.scenes.length,sceneIds:project.scenes.map(s=>s.id),sceneId:studio.sceneId??null,documentRevision:scene?.document.revision??null,lockedPrefix:project.lockedPrefix??[],nextAction:scene?'inspect-current-scene':studio.sceneId?'select-existing-scene':'select-scene-or-read-episode-workflow'};
 }catch(error){return {status:'unavailable',source:'Studio API',reason:error.message,note:'No live revision confirmed; checkpoint history is not a fallback cursor.'};}
}
export function auditCommand(profile){
 if(!profile.production||!profile.studio?.sceneId||!profile.studio.projectId)return null;
 const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
 const args=['--project='+profile.studio.projectId,'--scene='+profile.studio.sceneId];
 if(profile.production.review)args.push('--review='+profile.production.review);
 if(profile.studio.url)args.push('--url='+profile.studio.url.replace(/\/$/,''));
 return 'node visual-editor/production-audit.mjs '+args.map(quote).join(' ');
}
/** Pipeline episodes (preproduction/<series>/<episode>) newest first: this is where per-scene production lives
 *  (agent-run.json, locks, directions). Studio profile state above only covers the editor project. */
export async function pipelineEpisodes(preproductionDir,{limit=3}={}){
 const fs=await import('node:fs/promises'),path=await import('node:path');
 const out=[];
 for(const series of await fs.readdir(preproductionDir,{withFileTypes:true}).catch(()=>[])){
  if(!series.isDirectory())continue;
  for(const ep of await fs.readdir(path.join(preproductionDir,series.name),{withFileTypes:true}).catch(()=>[])){
   if(!ep.isDirectory())continue;
   const dir=path.join(preproductionDir,series.name,ep.name);
   const beats=await fs.stat(path.join(dir,'story-beats.json')).catch(()=>null);if(!beats)continue;
   const run=await fs.stat(path.join(dir,'agent-run.json')).catch(()=>null);
   const scenes=await fs.stat(path.join(dir,'scenes')).catch(()=>null);
   const touched=Math.max(beats.mtimeMs,run?.mtimeMs??0,scenes?.mtimeMs??0);
   out.push({series:series.name,episode:ep.name,touchedAt:new Date(touched).toISOString(),hasAgentRun:Boolean(run),
    nextCommand:`node visual-editor/agent-runtime/orchestrator.mjs --series=${series.name} --episode=${ep.name} --next`});
  }
 }
 return out.sort((a,b)=>b.touchedAt.localeCompare(a.touchedAt)).slice(0,limit);
}
