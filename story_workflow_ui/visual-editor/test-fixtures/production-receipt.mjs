// Isolated fixtures for worker/transport tests only. Never an application approval API.
import {productionFingerprint} from '../production/production-workflow.mjs';
import {productionInputsDigest} from '../production-inputs.mjs';
export function fixtureProductionReceipt(store,projectId,action='complete'){
 const project=store.get(projectId),receipt={version:1,action,fingerprint:productionFingerprint(project),inputsDigest:productionInputsDigest(project,store.mediaDirectory),at:new Date().toISOString()};
 store.db.prepare('INSERT OR REPLACE INTO meta VALUES(?,?)').run('production-transition:'+projectId,JSON.stringify(receipt));return receipt;
}
