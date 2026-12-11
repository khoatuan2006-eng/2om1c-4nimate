// Index the layer tree (pose/face names, structural type) of every PSD in the archive, incrementally.
// node visual-editor/psd-archive-index.mjs [--limit=N] [--concurrency=N]
import {getPsdArchive,indexPsdLayers} from './psd-archive.mjs';
const arg=k=>process.argv.find(a=>a.startsWith('--'+k+'='))?.split('=')[1];
const archive=getPsdArchive();
let last=0;
const r=await indexPsdLayers(archive,{limit:arg('limit')?Number(arg('limit')):Infinity,concurrency:Number(arg('concurrency')??4),
  onProgress:p=>{if(p.done-last>=250||p.done===p.total){last=p.done;console.log(`${p.done}/${p.total} (lỗi ${p.failed})`);}}});
console.log(JSON.stringify(r));
