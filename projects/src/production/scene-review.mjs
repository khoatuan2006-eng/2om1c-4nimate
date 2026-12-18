// Human scene review for the production gate: "I watched this exact version of the scene, it is OK".
// Accepted only when Studio's own server-tracked playback (preview-playback.mjs) covered the whole scene for the
// current saved inputs. A later apply changes the scene fingerprint, so an old review stops counting by itself.
import {sceneEvidenceFingerprint} from '../../../story_workflow_ui/visual-editor/preview-evidence.mjs';
import {productionInputsDigest} from '../../../story_workflow_ui/visual-editor/production-inputs.mjs';

const key=(projectId,sceneId)=>'scene-review:'+projectId+':'+sceneId;
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
/** Frames at the very start/end that a viewer may miss (player start-up, last frame). */
export const PLAYBACK_EDGE_FRAMES=3;

/** Union of watched frame ranges from verified playback sessions of this scene's current inputs. */
export function watchedRanges(store,projectId,scene,{mediaDirectory=store.mediaDirectory}={}){
 const fingerprint=sceneEvidenceFingerprint(scene),digest=productionInputsDigest({scenes:[scene]},mediaDirectory);
 const rows=store.db.prepare("SELECT value FROM meta WHERE key LIKE 'preview-playback:%'").all().map(r=>JSON.parse(r.value));
 const spans=rows.filter(r=>r.projectId===projectId&&r.sceneId===scene.id&&r.fingerprint===fingerprint&&r.inputsDigest===digest)
  .flatMap(r=>(r.ranges??[]).map(p=>[p.from,p.to])).filter(([a,b])=>Number.isInteger(a)&&Number.isInteger(b)&&b>a).sort((a,b)=>a[0]-b[0]);
 const merged=[];for(const [a,b] of spans){const last=merged.at(-1);if(last&&a<=last[1]+1)last[1]=Math.max(last[1],b);else merged.push([a,b]);}
 return merged;
}

/** True when the merged ranges cover the whole scene (allowing a few edge frames). */
export function coversScene(ranges,duration,edge=PLAYBACK_EDGE_FRAMES){
 return ranges.some(([a,b])=>a<=edge&&b>=duration-edge);
}

export function readSceneReview(store,projectId,sceneId){
 const row=store.db.prepare('SELECT value FROM meta WHERE key=?').get(key(projectId,sceneId));
 return row?JSON.parse(row.value):null;
}

/** Valid review = recorded for this scene's current fingerprint (any re-apply invalidates it). */
export function currentSceneReview(store,project,scene){
 const review=readSceneReview(store,project.id,scene.id);
 return review&&review.fingerprint===sceneEvidenceFingerprint(scene)?review:null;
}

export function markSceneReviewed(store,projectId,input,{mediaDirectory=store.mediaDirectory,now=()=>new Date().toISOString()}={}){
 const project=store.get(projectId),scene=project.scenes.find(s=>s.id===input?.sceneId);
 if(!scene)fail('Không có cảnh '+input?.sceneId,404);
 if(input.documentRevision!==scene.document.revision)fail('Cảnh đã đổi phiên bản — tải lại rồi xem lại trước khi đánh dấu.',409);
 if(!['ok','issue'].includes(input.verdict))fail('verdict phải là ok hoặc issue');
 const note=typeof input.note==='string'?input.note.trim().slice(0,2000):'';
 if(input.verdict==='issue'&&!note)fail('Ghi chú lỗi khi đánh dấu "issue".');
 const ranges=watchedRanges(store,projectId,scene,{mediaDirectory});
 if(input.verdict==='ok'&&!coversScene(ranges,scene.duration)){
  const seen=ranges.reduce((n,[a,b])=>n+(b-a),0);
  fail('Chưa xem hết cảnh ở phiên bản này trong Studio (đã xem '+Math.round(100*seen/scene.duration)+'%). Phát lại từ đầu đến cuối rồi đánh dấu.',409);
 }
 const review={sceneId:scene.id,documentRevision:scene.document.revision,fingerprint:sceneEvidenceFingerprint(scene),verdict:input.verdict,note,watched:ranges,at:now()};
 store.db.prepare('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)').run(key(projectId,scene.id),JSON.stringify(review));
 return review;
}
