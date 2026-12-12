import {spawn} from 'node:child_process';
import {open} from 'node:fs/promises';

// A phase finishes only after its child closes both output streams and its log
// is flushed. A startup or logging failure must never leave a running receipt.
export async function verificationPhase({entry,record,cwd,executable=process.execPath,args}){
 let log,child,result,error,writes=Promise.resolve();
 try{
  log=await open(entry.log,'wx');
  child=spawn(executable,args,{cwd,windowsHide:true,stdio:['ignore','pipe','pipe']});
  const capture=chunk=>{writes=writes.then(()=>log.write(chunk)).catch(cause=>{error??=cause;});};
  child.stdout.on('data',capture);child.stderr.on('data',capture);
  result=await new Promise(ok=>{
   child.once('error',cause=>{error??=cause;});
   child.once('close',(code,signal)=>ok({code,signal}));
  });
 }catch(cause){error??=cause;}
 finally{
  await writes;
  if(log){
   try{await log.sync();}catch(cause){error??=cause;}
   try{await log.close();}catch(cause){error??=cause;}
  }
 }
 Object.assign(entry,result??{code:null,signal:null},{finishedAt:new Date().toISOString(),status:!error&&result?.code===0?'pass':'fail'});
 if(error){entry.error=error.message;if(error.code)entry.errorCode=error.code;}
 await record();
 if(error)throw error;
 if(result?.code!==0)throw Error(entry.name+' failed; inspect '+entry.log);
 return entry;
}
