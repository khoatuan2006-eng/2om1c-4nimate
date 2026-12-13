// Index the layer tree (pose/face names, top-layer layout, structural type) of every PSD in the archive, incrementally.
// node visual-editor/psd-archive-index.mjs [--limit=N] [--concurrency=N]
// Prints how many PSDs changed type (e.g. after a classifier version bump), with a few names per change.
import {getPsdArchive,indexPsdLayers} from './psd-archive.mjs';
const arg=k=>process.argv.find(a=>a.startsWith('--'+k+'='))?.split('=')[1];
const archive=getPsdArchive();
const typesNow=()=>new Map(archive.db.prepare('SELECT f.id, f.name, COALESCE(st.struct_type,f.guessed_type) AS type FROM psd_files f LEFT JOIN psd_struct st ON st.id=f.id AND st.mtime_ms=f.mtime_ms').all().map(r=>[r.id,r]));
archive.ensureScanned();
const before=typesNow();
let last=0;
const r=await indexPsdLayers(archive,{limit:arg('limit')?Number(arg('limit')):Infinity,concurrency:Number(arg('concurrency')??4),
  onProgress:p=>{if(p.done-last>=250||p.done===p.total){last=p.done;console.log(`${p.done}/${p.total} (lỗi ${p.failed})`);}}});
const changes=new Map();
for(const [id,now] of typesNow()){
  const was=before.get(id)?.type;
  if(was&&was!==now.type){const k=`${was} → ${now.type}`;if(!changes.has(k))changes.set(k,[]);changes.get(k).push(now.name);}
}
const counts={};for(const {type} of typesNow().values())counts[type]=(counts[type]??0)+1;
console.log(JSON.stringify({...r,types:counts,changed:Object.fromEntries([...changes].sort((a,b)=>b[1].length-a[1].length).map(([k,v])=>[k,{count:v.length,examples:v.slice(0,8)}]))},null,1));
