// Lifecycle fixture only. The parent exits without shutting down its worker.
import {resolve} from 'node:path';
import {ExportJobs} from '../export-jobs.mjs';
const root=resolve(process.argv[2]);
const jobs=new ExportJobs({root:resolve(root,'exports'),mediaRoot:resolve(root,'media'),workerPath:resolve(import.meta.dirname,'export-process.mjs')});
const job=await jobs.create({id:'parent-exit',title:'fixture',duration:30,sceneOrder:['one'],scenes:[{id:'one'}]},1);
process.send({id:job.id,workerPid:jobs.workers.get(job.id).child.pid},()=>process.exit(0));
