import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute,basename} from 'node:path';
import {voiceRegistry} from './private-services.mjs';
// The voice registry is a private service (backend/services/, outside git). Tests stub the audio provider and only need
// a valid voice id, so on a clean checkout (CI) the runtime gets this one fixture voice; elsewhere the real registry.
const FIXTURE_VOICE={id:'voice.capcut.mai.v1',name:'Mai',label:'Mai (fixture)',provider:'capcut'};
export const fixtureVoices=async()=>({DEFAULT_VOICE_ID:FIXTURE_VOICE.id,VOICE_REGISTRY:[FIXTURE_VOICE],getVoiceById:id=>{if(id&&id!==FIXTURE_VOICE.id)throw Error('Unknown voice: '+id);return FIXTURE_VOICE;}});
const privateVoicesMissing=()=>voiceRegistry().then(()=>false,error=>{if(error.code==='PRIVATE_SERVICE_MISSING')return true;throw error;});
// Each node:test file runs in a separate process; configure before importing route modules.
export async function testRuntime(options={}){
 if(options.audioGenerator&&!options.voices&&await privateVoicesMissing())options={...options,voices:fixtureVoices};
 const folder=await mkdtemp(join(tmpdir(),'doyin-editor-test-'));
 process.env.EDITOR_DATA_DIR=join(folder,'data');process.env.EDITOR_SKIP_LEGACY_MIGRATION='1';
 process.env.EDITOR_LIBRARY_DIR=join(folder,'library');process.env.EDITOR_FILM_LIBRARY_DIR=join(folder,'film-library');process.env.EDITOR_IMPORTS_DIR=join(folder,'imports');
 const frontendRoot=join(folder,'frontend');await mkdir(frontendRoot,{recursive:true});
 await writeFile(join(frontendRoot,'index.html'),'<!doctype html><title>Isolated editor fixture</title>');
 await mkdir(join(folder,'data','media','images'),{recursive:true});
 const {createEditorRuntime}=await import('./runtime-server.mjs');
 const {getProjectStore}=await import('./project-store.mjs');
 const app=await createEditorRuntime({frontendRoot,log:()=>{},...options}),address=await app.listen(0),base=`http://127.0.0.1:${address.port}`,store=getProjectStore();
 const request=(path,body,method='POST',origin=base)=>fetch(base+path,{method,headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
 return {folder,frontendRoot,base,store,app,request,async close(){await app.close();store.close();await removeTestFolder(folder);}};
}
export async function removeTestFolder(folder){
 const target=resolve(folder),rel=relative(resolve(tmpdir()),target);
 if(isAbsolute(rel)||rel.startsWith('..')||!basename(target).startsWith('doyin-editor-test-'))throw Error('Refusing to remove a folder outside isolated test storage.');
 await rm(target,{recursive:true,force:true});
}
/** Real episode data (script-analysis/, preproduction/) stays out of the public repo. Tests built on it read it here and
 *  are skipped on a clean checkout (CI) instead of failing: `const {value,skip}=await episodeJson('../script-analysis/…',import.meta.url)`. */
export async function episodeJson(path,base){
 const {readFile}=await import('node:fs/promises');
 try{return {value:JSON.parse(await readFile(new URL(path,base),'utf8')),skip:false};}
 catch(error){if(error.code!=='ENOENT')throw error;return {value:null,skip:'episode data not on this machine: '+path};}
}
