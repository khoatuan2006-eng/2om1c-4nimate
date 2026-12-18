// Process lifecycle fixture only: does not render or claim media verification.
import {readFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {atomicWriteJsonSync} from '../storage/atomic-write.mjs';
const folder=process.argv[2],path=resolve(folder,'job.json'),job=JSON.parse(readFileSync(path,'utf8')),snapshot=JSON.parse(readFileSync(resolve(folder,'snapshot.json'),'utf8'));
const stubborn=snapshot.project.title==='ignore-cancel';
let grandchild;
if(stubborn)grandchild=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{windowsHide:true,stdio:'ignore'});
atomicWriteJsonSync(path,{...job,status:'rendering',workerPid:process.pid,grandchildPid:grandchild?.pid,updatedAt:new Date().toISOString()});
let timer;
const stop=()=>{if(stubborn)return;clearInterval(timer);atomicWriteJsonSync(path,{...job,status:'cancelled',workerPid:process.pid,updatedAt:new Date().toISOString()});if(process.connected)process.disconnect();};
timer=setInterval(()=>{if(existsSync(resolve(folder,'cancel.request')))stop();},30);
process.on('message',message=>{if(message==='cancel')stop();});
