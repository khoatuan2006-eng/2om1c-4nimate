import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {PsdArchiveIndex,STRUCT_VERSION,classifyPsdStructure,cleanPsdName,guessPsdType,indexPsdLayers} from '../psd-archive.mjs';

test('PsdArchiveIndex scans nested PSD directories and searches via Vietnamese, English and Chinese queries',()=>{
  const dir=mkdtempSync(join(tmpdir(),'psd-archive-test-'));
  let idx;
  try{
    const root=join(dir,'oss');
    mkdirSync(join(root,'20251020'),{recursive:true});
    mkdirSync(join(root,'20251022'),{recursive:true});
    writeFileSync(join(root,'20251020','一刀斩劈山_1760972119483.psd'),'mock-psd-1');
    writeFileSync(join(root,'20251020','红发香克斯海贼_1760972119484.psd'),'mock-psd-2');
    writeFileSync(join(root,'20251022','夜晚港口甲板背景_1760972119485.psd'),'mock-psd-3');
    writeFileSync(join(root,'20251022','古书卷轴_1760972119486.psd'),'mock-psd-4');

    assert.equal(cleanPsdName('一刀斩劈山_1760972119483.psd'),'一刀斩劈山');
    assert.equal(guessPsdType('一刀斩劈山'),'effects');
    assert.equal(guessPsdType('夜晚港口甲板背景'),'backgrounds');
    assert.equal(guessPsdType('古书卷轴'),'props');

    idx=new PsdArchiveIndex(join(dir,'psd-archive.sqlite'),{rootDir:root});
    const scan=idx.scan();
    assert.equal(scan.scanned,4);
    assert.equal(idx.count(),4);

    // Search in Vietnamese (with and without diacritics)
    const pirate=idx.search('hai tac');
    assert.equal(pirate.total,1);
    assert.equal(pirate.items[0].name,'红发香克斯海贼');

    const slash=idx.search('chém',{type:'effects'});
    assert.equal(slash.total,1);
    assert.equal(slash.items[0].name,'一刀斩劈山');

    const book=idx.search('sách');
    assert.equal(book.total,1);
    assert.equal(book.items[0].guessedType,'props');

    // Marking extracted persists across re-scan
    idx.markExtracted(pirate.items[0].id,pirate.items[0].id);
    idx.scan();
    const after=idx.search('hai tac');
    assert.equal(after.items[0].extractedCatalogId,'import/'+pirate.items[0].id);
  }finally{
    if(idx)idx.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

// Layer structures read from real archive PSDs (names, kinds, canvas coverage, opacity of full-frame layers; no
// pixels). Flash exports put every item sheet on a flat white 背景 stage, so "1920×1080 with few layers" is no scene.
const L=(name,kind,cov,opq,flat)=>({name,kind,cov,...(opq==null?{}:{opq}),...(flat==null?{}:{flat})});
const STAGE=L('背景','pixel',1,1,true);
const REAL=[
  // [author name, layout, layer count, expected]
  ['飞镖，回旋镖，简易短剑，手里剑',[STAGE,L('元件 250001','smartobject',.23),L('元件 250002','smartobject',.224),L('元件 250003','smartobject',.163),L('元件 250004','smartobject',.158)],5,'props'],
  ['项链礼物，戒指，手表，U盘，子弹，漏斗，煤油灯，塑料脸盆',[STAGE,...[.234,.152,.252,.162,.12,.2,.19,.32].map((c,i)=>L('元件 9000'+(i+1),'smartobject',c))],9,'props'],
  ['石像正常，石像呆滞，石像严肃，石像绷不住了，伪佛像',[STAGE,...[.267,.186,.193,.236,.29].map((c,i)=>L('元件 1000'+(i+1),'smartobject',c))],6,'props'],
  ['水之呼吸',[L('图层 1','pixel',.994,.702,false)],1,'effects'],
  ['水之呼吸2',[L('图层 1','pixel',.997,.254,false)],1,'effects'],
  ['水球',[L('图层 1','pixel',.408)],1,'effects'],
  ['水球防护罩',[STAGE,L('35','smartobject',.562)],2,'effects'],
  ['水龙卷',[STAGE,L('3','smartobject',.929)],2,'effects'],
  ['城市街道2',[L('图层 1','pixel',1,1,false)],1,'backgrounds'],
  ['夜晚街道',[STAGE,L('夜晚街道','smartobject',1,.996,false)],2,'backgrounds'],
  ['带铁栏杆窗户的房间',[],0,'backgrounds'],
  ['地震地面凹起场景',[L('图层 1','pixel',.698)],1,'backgrounds'],
  ['血手',[STAGE,L('30','smartobject',.526)],2,'characters'],
  ['战斗机2',[L('元件 1','smartobject',.789)],1,'characters'],
  ['红眼黑鸦',[L('图层 1','pixel',.425)],1,'characters'],
];

test('classifyPsdStructure: real archive layouts — item sheets on the white stage are props, full-frame water is an effect, opaque frames are scenes',()=>{
  for(const [name,layout,layers,expected] of REAL){
    const [w,h]=name==='红眼黑鸦'?[1229,749]:[1920,1080];
    const got=classifyPsdStructure({w,h,layers,groups:{},layout},{name,guessedType:guessPsdType(name)}).structType;
    assert.equal(got,expected,name);
  }
  // the structure alone decides a scene / an effect frame, whatever the filename guessed
  const scene=classifyPsdStructure({w:1920,h:1080,layers:1,layout:[L('图层 1','pixel',1,1,false)]},{name:'某处',guessedType:'characters'});
  assert.equal(scene.structType,'backgrounds');
  const frame=classifyPsdStructure({w:1920,h:1080,layers:1,layout:[L('图层 1','pixel',.99,.3,false)]},{name:'某处',guessedType:'characters'});
  assert.equal(frame.structType,'effects');
  const sheet=classifyPsdStructure({w:1920,h:1080,layers:3,layout:[STAGE,L('元件 1','smartobject',.2),L('元件 2','smartobject',.2)]},{name:'某处',guessedType:'backgrounds'});
  assert.equal(sheet.structType,'props','a sheet stays a sheet even when its name has a scenery word');
  // a character template (pose + face groups) on a 900×1200 canvas: the man in a crow mask is not a crow
  const crowMan=classifyPsdStructure({w:900,h:1200,layers:152,groups:{动作:['站立','逃跑'],表情:['大喊']},layout:[L('动作','group',.724),L('表情','group',.017)]},{name:'乌鸦',guessedType:'characters'});
  assert.deepEqual([crowMan.structType,crowMan.poses,crowMan.faces],['characters',['站立','逃跑'],['大喊']]);
  // rows from the names-only reader (no layout) keep the filename guess instead of the old "landscape ≤8 layers" rule
  assert.equal(classifyPsdStructure({w:1920,h:1080,layers:5,groups:{}},{name:'飞镖，手里剑',guessedType:'props'}).structType,'props');
});

test('guessPsdType: techniques named by their look are effects; creatures and objects are not',()=>{
  for(const n of ['水之呼吸','风之呼吸风龙卷','水球','水球防护罩','水龙卷','冰柱攻击','水波攻击2','森林保护罩阵法','螺旋丸球'])assert.equal(guessPsdType(n),'effects',n);
  for(const [n,t] of [['蓝斑水龙兽','characters'],['红眼黑鸦','characters'],['夜晚街道','backgrounds'],['塑料瓶装水','characters'],['水车，冰箱开门，龙蛋','props']])assert.equal(guessPsdType(n),t,n);
});

const pythonWithPsdTools=()=>{
  for(const exe of ['python','python3']){
    if(spawnSync(exe,['-c','import PIL, psd_tools'],{encoding:'utf8'}).status===0)return exe;
  }
  return null;
};

test('indexPsdLayers re-reads rows classified by an older version and files sheets, effect frames and scenes by layout',async t=>{
  const py=pythonWithPsdTools();
  if(!py)return t.skip('python with Pillow + psd_tools not available');
  const dir=mkdtempSync(join(tmpdir(),'psd-layout-test-'));
  let idx;
  try{
    const root=join(dir,'oss','20251020');
    mkdirSync(root,{recursive:true});
    // psd_tools writes layer names in MacRoman: ASCII layer names; the stage is recognised by its flat colour
    const make=String.raw`
import sys
from PIL import Image
from psd_tools import PSDImage
from psd_tools.api.layers import PixelLayer
def doc(path, layers):
    psd = PSDImage.new('RGBA', (320, 180))
    for name, im, top, left in layers:
        psd.append(PixelLayer.frompil(im, psd, name, top=top, left=left))
    psd.save(path)
root = sys.argv[1]
white = Image.new('RGBA', (320, 180), (255, 255, 255, 255))
doc(root + '/sheet_1760000000001.psd', [('stage', white, 0, 0), ('item 1', Image.new('RGBA', (60, 40), (200, 0, 0, 255)), 20, 20), ('item 2', Image.new('RGBA', (60, 40), (0, 200, 0, 255)), 100, 200)])
scene = Image.linear_gradient('L').resize((320, 180)).convert('RGBA')
doc(root + '/scene_1760000000002.psd', [('layer 1', scene, 0, 0)])
water = Image.new('RGBA', (320, 180), (0, 0, 0, 0))
water.paste((30, 120, 220, 255), (0, 0, 320, 50))
doc(root + '/water_1760000000003.psd', [('layer 1', water, 0, 0)])
`;
    const mk=spawnSync(py,['-c',make,root],{encoding:'utf8'});
    assert.equal(mk.status,0,mk.stderr);
    idx=new PsdArchiveIndex(join(dir,'psd-archive.sqlite'),{rootDir:join(dir,'oss')});
    idx.scan();
    // a v1 row (names only) that filed the sheet as a background
    const sheet=idx.db.prepare("SELECT * FROM psd_files WHERE name='sheet'").get();
    idx.db.prepare('INSERT INTO psd_struct(id,mtime_ms,width,height,layers,struct_type,top_json,poses_json,faces_json,indexed_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(sheet.id,sheet.mtime_ms,320,180,3,'backgrounds','[]','[]','[]',new Date().toISOString());
    const r=await indexPsdLayers(idx,{python:py,concurrency:1});
    assert.deepEqual([r.indexed,r.failed,r.remaining],[3,0,0],'the stale v1 row is read again');
    const types=Object.fromEntries(idx.db.prepare('SELECT f.name, st.struct_type, st.version, st.layout_json FROM psd_files f JOIN psd_struct st ON st.id=f.id').all().map(x=>[x.name,[x.struct_type,x.version,JSON.parse(x.layout_json).length]]));
    assert.deepEqual(types,{sheet:['props',STRUCT_VERSION,3],scene:['backgrounds',STRUCT_VERSION,1],water:['effects',STRUCT_VERSION,1]});
    assert.equal((await indexPsdLayers(idx,{python:py})).indexed,0,'incremental: nothing to read the second time');
  }finally{
    if(idx)idx.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test('search finds files by their translated author name: "nước" → water effects, "quạ" → crows (not graffiti), "thủy lao" → the water shield',()=>{
  const dir=mkdtempSync(join(tmpdir(),'psd-names-test-'));
  let idx;
  try{
    const root=join(dir,'oss','20251020');
    mkdirSync(root,{recursive:true});
    for(const n of ['水之呼吸2','水球防护罩','红眼黑鸦','乌鸦','涂鸦长廊','飞镖，回旋镖，简易短剑，手里剑'])writeFileSync(join(root,n+'_1760970000000.psd'),'x');
    idx=new PsdArchiveIndex(join(dir,'a.sqlite'),{rootDir:join(dir,'oss')});
    idx.scan();
    const names=q=>idx.search(q).items.map(i=>i.name).sort();
    assert.deepEqual(names('nước'),['水之呼吸2','水球防护罩'],'trailing copy number dropped before the lookup');
    assert.deepEqual(names('quạ'),['乌鸦','红眼黑鸦']);
    assert.deepEqual(names('crow'),['乌鸦','红眼黑鸦']);
    assert.deepEqual(names('thủy lao'),['水球防护罩']);
    assert.deepEqual(names('phi tiêu'),['飞镖，回旋镖，简易短剑，手里剑'],'a sheet item is translated too');
  }finally{
    if(idx)idx.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
