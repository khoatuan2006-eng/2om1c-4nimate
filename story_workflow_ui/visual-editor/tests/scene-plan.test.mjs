import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePlan,resolvePlan,compilePlan,buildScene,DEFAULT_STAGE} from '../scene-plan.mjs';
import {valueAt,validateDocument} from '../model.mjs';
import {inspectBeats} from '../production/beats.mjs';

const h=c=>c.repeat(64),part=(w,h2)=>({src:'library-assets/'+h('a')+'.png',left:0,top:0,width:w,height:h2});
const item=(id,name,extra={})=>({id:h(id),name,width:100,height:100,bbox:[0,0,100,100],...extra});
const catalog=[
  {id:'film/bg1',name:'Phòng vệ sinh',type:'backgrounds',collection:'film',canvas:[1920,1080],groups:{layers:[item('1','nền')]}},
  {id:'film/hero',name:'Nhật Thành',type:'characters',collection:'film',canvas:[900,1200],groups:{
    poses:[item('2','站立'),item('3','逃跑'),item('4','指责')],
    faces:[item('5','惊讶',{style:'bean'}),item('6','惊讶',{style:'detailed'}),item('7','生气',{style:'detailed'})]}},
  {id:'film/thug',name:'Canis',type:'characters',collection:'film',canvas:[900,1200],groups:{poses:[item('8','指责')],faces:[item('9','生气',{style:'detailed'})]}},
  {id:'film/fx',name:'Hiệu ứng va chạm',type:'effects',collection:'film',canvas:[1920,1080],groups:{props:[item('a','21')]}},
];
const prepare=async requests=>Object.fromEntries(Object.entries(requests).map(([key,r])=>{
  const owner=catalog.find(a=>a.id===r.catalogId);
  return [key,{name:owner.name,type:owner.type,width:owner.type==='backgrounds'||owner.type==='effects'?1920:400,height:owner.type==='backgrounds'||owner.type==='effects'?1080:1100,parts:[part(400,1100)]}];
}));
const plan=(over={})=>({version:1,id:'demo',title:'Demo',location:{asset:'Phòng vệ sinh'},cast:{hero:{asset:'Nhật Thành',faceStyle:'detailed'},canis:{asset:'Canis'}},
  transitions:{in:{type:'fade-black',frames:8},out:{type:'wipe-left',frames:10}},
  beats:[
    {id:'b1',quote:'Thấy gã đội trưởng Canis',frames:60,shot:'medium',actors:[{who:'hero',pose:'逃跑',face:'惊讶',at:'left',enter:'pop-in'},{who:'canis',pose:1,face:'生气',at:'right',depth:'mid'}],fx:[{effect:'Hiệu ứng va chạm',at:40,frames:10}],shake:true},
    {id:'b2',quote:'nhếch mép cười',frames:40,shot:'close',actors:[{who:'hero',pose:'指责',face:3,at:'center',exit:'fade-out'}]},
  ],...over});

test('a plan compiles into layers, keyframes, transitions and pending beats that pass document validation',async()=>{
  const scene=await buildScene(plan(),{catalog,prepareSelections:prepare}),d=scene.document;
  assert.equal(scene.source.duration,100);assert.deepEqual(scene.source.shots,[{from:0,to:60,label:'b1'},{from:60,to:100,label:'b2'}]);
  assert.doesNotThrow(()=>validateDocument(d,100));
  const ids=Object.keys(d.layers);assert.equal(ids.filter(i=>i.includes('/op-bg')).length,1);
  const hero=d.layers['demo/shot-0/op-b0-hero'],canis=d.layers['demo/shot-0/op-b0-canis'],close=d.layers['demo/shot-60/op-b1-hero'];
  assert.equal(hero.asset.from,0);assert.equal(hero.asset.to,60);assert.equal(close.asset.from,60);assert.equal(close.asset.to,100);
  assert.equal(valueAt(hero,0).opacity,0,'pop-in starts transparent');assert.equal(valueAt(hero,9).opacity,1);
  assert(Object.keys(canis.keys??{}).length>=2,'shake on every actor');assert.equal(valueAt(close,99).opacity,0.0,'exit fade-out ends transparent');
  assert(canis.base.x>hero.base.x,'right slot is right of left slot');
  assert(ids.some(i=>i.includes('op-b0-fx0')),'effect layer added');
  assert.deepEqual(d.transitions,{in:{type:'fade-black',frames:8},out:{type:'wipe-left',frames:10}});
  const beats=d.beats.items;assert.equal(beats.length,2);assert.equal(beats[0].review.status,'pending');assert.equal(beats[0].actor,'hero, canis');
  assert(beats[0].layerIds.every(i=>d.layers[i]),'beats link to real layers');assert(beats[0].action.includes('逃跑 + 惊讶'));
  assert.deepEqual(inspectBeats({duration:100,document:d}).errors.filter(e=>e.includes('layer')),[],'every beat is linked to layers');
});

test('shot size and depth control character height; later beats cut to a new layer',async()=>{
  const d=(await buildScene(plan(),{catalog,prepareSelections:prepare})).document,wide=d.layers['demo/shot-0/op-b0-hero'].base.scale,mid=d.layers['demo/shot-0/op-b0-canis'].base.scale,close=d.layers['demo/shot-60/op-b1-hero'].base.scale;
  assert(close>wide&&wide>mid,'close > medium(near) > medium(mid depth): '+[close,wide,mid]);
});

test('mixing face styles of one character is rejected: the agent must name a style and faces come only from it',()=>{
  assert.throws(()=>resolvePlan(plan({cast:{hero:{asset:'Nhật Thành'},canis:{asset:'Canis'}}}),catalog),/2 kiểu mặt/);
  const r=resolvePlan(plan(),catalog),use=r.uses.find(u=>u.who==='hero'&&u.beat===0);
  assert.equal(r.requests[use.key].itemIds[1],h('6'),'惊讶 resolves to the detailed one, not the bean one');
  assert.throws(()=>resolvePlan(plan({cast:{hero:{asset:'Canis',faceStyle:'bean'},canis:{asset:'Canis'}}}),catalog),/không có kiểu mặt bean/);
});

test('unknown names fail with the available choices instead of guessing',()=>{
  const bad=(over,re)=>assert.throws(()=>resolvePlan(plan(over),catalog),re);
  bad({beats:[{id:'b1',quote:'q',frames:30,actors:[{who:'hero',pose:'bay'}]}]},/Có: 1:站立 2:逃跑 3:指责/);
  bad({location:{asset:'Phòng ngủ'}},/không có trong catalog/);
  bad({beats:[{id:'b1',quote:'q',frames:30,actors:[{who:'hero',pose:1,face:'哭'}]}]},/mặt 哭/);
  bad({beats:[{id:'b1',quote:'q',frames:30,actors:[{who:'hero',pose:1,face:1}]}]},/thuộc kiểu bean/);
  bad({beats:[{id:'b1',quote:'q',frames:30,fx:[{effect:'Lửa'}]}]},/effect "Lửa"/);
});

test('plan validation rejects structural mistakes',()=>{
  const bad=(over,re)=>assert.throws(()=>validatePlan(plan(over)),re);
  bad({version:999},/version/);bad({beats:[]},/1–60 beat/);bad({extra:1},/trường lạ/);
  bad({beats:[{id:'b1',quote:'q',frames:3}]},/frames/);
  bad({beats:[{id:'b1',quote:'q',frames:30,camera:'orbit-360'}]},/camera phải thuộc/);
  bad({beats:[{id:'b1',quote:'q',frames:30,actors:[{who:'ghost',pose:1}]}]},/không có trong cast/);
  bad({beats:[{id:'b1',quote:'q',frames:30,actors:[{who:'hero',pose:1},{who:'hero',pose:2}]}]},/hai lần/);
  bad({beats:[{id:'b1',quote:'q',frames:30},{id:'b1',quote:'q',frames:30}]},/trùng/);
  bad({beats:[{id:'b1',quote:'q',frames:30,actors:[{who:'hero',pose:1,at:'nowhere'}]}]},/at không hợp lệ/);
});

test('stage data can be overridden per location (ground line and slots)',async()=>{
  const p=plan({transitions:undefined}),resolved=resolvePlan(p,catalog),selections=await prepare(resolved.requests);
  const base=compilePlan(p,resolved,selections).document.layers['demo/shot-0/op-b0-hero'],moved=compilePlan(p,resolved,selections,{stage:{groundY:900,slots:{left:400}}}).document.layers['demo/shot-0/op-b0-hero'];
  assert.notEqual(moved.base.y,base.base.y);assert.notEqual(moved.base.x,base.base.x);assert.equal(DEFAULT_STAGE.groundY,960);
});

test('kinetic 2D actor motions (leap-out-right, drop-in, walk-in-left) generate valid keyframes and motionEndX',async()=>{
  const p=plan({
    transitions:undefined,
    beats:[
      {id:'b1',quote:'Nhảy xuống',frames:45,shot:'medium',actors:[{who:'hero',pose:'逃跑',face:'惊讶',at:'center',motion:'leap-out-right'}]},
      {id:'b2',quote:'Đáp đất',frames:45,shot:'wide',actors:[{who:'hero',pose:'站立',face:'生气',at:'center',motion:'drop-in'}]},
      {id:'b3',quote:'Bước tới',frames:45,shot:'wide',actors:[{who:'hero',pose:'站立',face:'惊讶',at:'center',motion:'walk-in-left'}]},
    ],
  });
  const scene=await buildScene(p,{catalog,prepareSelections:prepare}),d=scene.document;
  assert.doesNotThrow(()=>validateDocument(d,135));
  const leap=d.layers['demo/shot-0/op-b0-hero'];
  const drop=d.layers['demo/shot-45/op-b1-hero'];
  const walk=d.layers['demo/shot-90/op-b2-hero'];
  assert(leap.keys.x?.length>=4 && leap.keys.y?.length>=4 && leap.keys.rotation?.length>=4 && leap.keys.scale?.length>=4,'leap-out-right animates x/y/rotation/scale');
  assert(leap.keys.x.at(-1).value > leap.keys.x[0].value,'leap-out-right moves right');
  assert(leap.keys.y.some(k=>k.value < leap.base.y - 100),'leap-out-right arcs upward first');
  assert(drop.keys.y?.length>=3 && drop.keys.scale?.length>=3 && drop.keys.rotation?.length>=2,'drop-in animates gravity fall + squash settle');
  assert(drop.keys.y[0].value < drop.base.y - 500,'drop-in starts high above frame');
  assert.equal(drop.keys.y.at(-1).value, drop.base.y,'drop-in settles at ground y');
  assert(walk.keys.x?.length>=2 && walk.keys.y?.length>=4 && walk.keys.rotation?.length>=4,'walk-in-left animates x + stride bob/tilt');
  assert.equal(walk.keys.x.at(-1).value, walk.base.x,'walk-in-left arrives at target x');
  const pChain=plan({
    transitions:undefined,
    persistStage:true,
    beats:[
      {id:'b1',quote:'Nhảy',frames:45,shot:'medium',actors:[{who:'hero',pose:'站立',face:'惊讶',at:'left',motion:'leap-out-right'}]},
      {id:'b2',quote:'Tiếp',frames:45,shot:'medium',actors:[{who:'hero',pose:'站立',face:'惊讶',at:'keep'}]},
    ],
  });
  const dChain=(await buildScene(pChain,{catalog,prepareSelections:prepare})).document;
  assert(dChain.layers['demo/shot-45/op-b1-hero'].base.x > dChain.layers['demo/shot-0/op-b0-hero'].base.x + 500,'motionEndX tracks leap-out-right for keep');
});

test('torso-anchor alignment compensates asymmetric pose bboxes both unflipped and flipped',async()=>{
  const asymCatalog=[
    catalog[0],
    {id:'film/asym',name:'AsymHero',type:'characters',collection:'film',canvas:[900,1200],groups:{
      poses:[
        item('1','站立',{width:451,height:1200,bbox:[205,0,656,1200]}),
        item('2','思考',{width:451,height:1200,bbox:[205,0,656,1200]}),
        item('3','右手介绍',{width:633,height:1200,bbox:[23,0,656,1200]}),
      ],
      faces:[item('4','认真',{style:'detailed'})],
    }},
  ];
  const asymPrepare=async requests=>Object.fromEntries(Object.entries(requests).map(([key,r])=>{
    const owner=asymCatalog.find(a=>a.id===r.catalogId);
    if(owner.type==='backgrounds')return [key,{name:owner.name,type:'backgrounds',width:1920,height:1080,parts:[part(1920,1080)]}];
    const pose=owner.groups.poses.find(p=>p.id===r.itemIds[0]);
    return [key,{name:owner.name,type:'characters',width:pose.width,height:pose.height,parts:[part(pose.width,pose.height)]}];
  }));
  const p=plan({
    transitions:undefined,
    cast:{hero:{asset:'AsymHero',faceStyle:'detailed'}},
    beats:[
      {id:'b1',quote:'Một',frames:30,shot:'medium',actors:[{who:'hero',pose:'站立',face:'认真',at:'left',look:'right'}]},
      {id:'b2',quote:'Hai',frames:30,shot:'medium',actors:[{who:'hero',pose:'右手介绍',face:'认真',at:'left',look:'right'}]},
      {id:'b3',quote:'Ba',frames:30,shot:'medium',actors:[{who:'hero',pose:'站立',face:'认真',at:'right',look:'left'}]},
      {id:'b4',quote:'Bốn',frames:30,shot:'medium',actors:[{who:'hero',pose:'右手介绍',face:'认真',at:'right',look:'left'}]},
    ],
  });
  const d=(await buildScene(p,{catalog:asymCatalog,prepareSelections:asymPrepare})).document;
  const centerX=l=>l.base.x+l.asset.width/2;
  const b1=d.layers['demo/shot-0/op-b0-hero'],b2=d.layers['demo/shot-30/op-b1-hero'];
  const b3=d.layers['demo/shot-60/op-b2-hero'],b4=d.layers['demo/shot-90/op-b3-hero'];
  assert(centerX(b2) < centerX(b1) - 40,'unflipped wide-left pose shifts box center left to keep torso aligned');
  assert(centerX(b4) > centerX(b3) + 40,'flipped wide-left pose shifts box center right to keep torso aligned');
});
