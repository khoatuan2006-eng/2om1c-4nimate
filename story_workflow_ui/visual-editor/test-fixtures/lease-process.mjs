import {acquireDataLease} from '../storage/data-lease.mjs';
let release;
process.on('message',message=>{
 if(message==='acquire')try{release=acquireDataLease(process.argv[2]);process.send({type:'acquired',owner:release.owner});}catch(error){process.send({type:'refused',error:error.message});}
 if(message==='release'){release?.();process.send({type:'released'});if(process.connected)process.disconnect();}
});
process.send({type:'ready'});
