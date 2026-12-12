import {spawn,fork} from 'node:child_process';
import {containRenderProcess} from '../render-containment.mjs';
const mode=process.argv[2];
if(mode==='leaf'){setInterval(()=>{},1000);}
else if(mode==='branch'){
 const leaf=spawn(process.execPath,[import.meta.filename,'leaf'],{detached:true,windowsHide:true,stdio:'ignore'});leaf.unref();
 process.send({type:'branch',pid:process.pid,leafPid:leaf.pid},()=>process.disconnect());setInterval(()=>{},1000);
}else{
 const containment=await containRenderProcess();
 const branch=fork(import.meta.filename,['branch'],{detached:true,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
 branch.once('message',message=>{branch.unref();process.send({type:'ready',...containment,branchPid:message.pid,leafPid:message.leafPid});});
 process.on('message',message=>{
  if(message==='exit'){process.disconnect();process.exit(0);}
  if(message==='lose-guardian')containment.guardian.kill();
 });
}
