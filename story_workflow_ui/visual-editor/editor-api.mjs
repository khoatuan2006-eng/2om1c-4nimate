import {assemblyPlugin} from './server/assembly-server.mjs';
import {productionWorkflowPlugin} from './server/production-workflow-server.mjs';
import {previewEvidencePlugin} from './server/preview-evidence-server.mjs';
import {previewPlaybackPlugin} from './server/preview-playback-server.mjs';
import {supplementalUploadPlugin} from './server/supplemental-server.mjs';
import {episodeWorkflowPlugin} from './server/episode-workflow-server.mjs';
import {projectPlugin} from './server/project-server.mjs';
import {authoringOperationsPlugin} from './server/authoring-operations-server.mjs';
import {scenePlanPlugin} from './server/scene-plan-server.mjs';
import {psdArchivePlugin} from './server/psd-archive-server.mjs';
import {scriptPlanPlugin} from './server/script-plan-server.mjs';
import {createdScenesPlugin,getAudioJobs} from './server/created-scenes-server.mjs';
import {exportPlugin,getExportJobs} from './server/export-server.mjs';
import {libraryPlugin} from './library-server.mjs';
import {mediaMiddleware} from './server/static-files.mjs';
import {mediaRoot} from './project-store.mjs';
import {backupPlugin,getBackupOperations} from './server/backup-server.mjs';
import {wallQuadPlugin} from './wall-quad-server.mjs';
export function installEditorApi(middlewares,{audioGenerator,voices}={}){
 middlewares.use(mediaMiddleware(mediaRoot));
 const adapter={middlewares};
 const captures=previewEvidencePlugin();
 for(const routes of [assemblyPlugin(),projectPlugin(),productionWorkflowPlugin(),previewPlaybackPlugin(),captures,supplementalUploadPlugin(),authoringOperationsPlugin(),scenePlanPlugin(),psdArchivePlugin(),scriptPlanPlugin(),createdScenesPlugin({generate:audioGenerator,voices}),episodeWorkflowPlugin(),exportPlugin(),libraryPlugin(),backupPlugin(),wallQuadPlugin()])routes.configureServer(adapter);
 const audio=getAudioJobs(),exports=getExportJobs();
 const backups=getBackupOperations();
 return {shutdown:async options=>{const results=await Promise.allSettled([audio.shutdown(options),exports.shutdown(options),backups.shutdown(),captures.shutdown()]);const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;}};
}
