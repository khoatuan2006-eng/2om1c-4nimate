import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { patchCut, exploreCuts } from '../agent-runtime/director-v3c.mjs';
import { createAnthropicCompatibleProvider } from '../agent-runtime/providers.mjs';
import { production } from '../agent-runtime/production.mjs';

const cut = { shot: 'wide', ratio: 1, actors: [{who:'hero'}], fx: ['water'] };
const direction = { beats: [{ ref:'b1', cuts:[cut] }] };
test('V3-C isolates a patch, keeps timing, cast, effects and original', () => {
  for (const p of [{ratio:2},{actors:[]},{fx:[]},{actors:[{who:'other'}]},{shot:'wide'}]) {
    assert.equal(patchCut(direction,'b1.1',p), null);
  }
  const result = patchCut(direction,'b1.1',{shot:'close'});
  assert.equal(result.beats[0].cuts[0].shot,'close');
  assert.equal(cut.shot,'wide');
});
test('V3-C compares guarded alternatives, keeps original for invalid judge or unsafe merge', async t => {
  const folder = mkdtempSync(join(tmpdir(),'v3c-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const png = await sharp({create:{width:120,height:72,channels:3,background:'black'}}).png().toBuffer();
  for (const mode of ['accept','original','reject','conflict']) {
    let merged = 0;
    const result = await exploreCuts({
      folder, direction, maxCuts:1, rand:n=>n-1, images:[{cutId:'b1.1'}],
      packet:{boards:{cutImages:[{cutId:'b1.1',frame:17}]}},
      async ask(kind,prompt,images){
        if(kind==='propose') return {cuts:[{id:'b1.1',options:[
          {axis:'framing',patch:{shot:'close'}},{axis:'depth',patch:{shot:'bad'}},
        ]}]};
        assert.ok(images[0].base64);
        const board = Buffer.from(images[0].base64,'base64');
        for (const left of [0,392]) {
          const pixels = await sharp(board).extract({left,top:44,width:60,height:44}).raw().toBuffer();
          assert.ok(pixels.some(v => v > 180), 'letter must be visible in each column');
        }
        assert.ok(!prompt.includes('original'));
        return {choices:[{id:'b1.1',label:mode==='original'?'A':'B',observations:mode==='reject'?{}:{A:'small figures in distance',B:'clear focus on hero'},reason:'clearer expression at close range'}]};
      },
      async compile(d){
        const s=d.beats[0].cuts[0].shot;
        return s==='bad'||(s==='close'&& ++merged>1 && mode==='conflict') ? null : d;
      },
      async preview(plan,frames){assert.deepEqual(frames,[17]);return [png]},
    });
    assert.deepEqual(result.changed,mode==='accept'?['b1.1']:[]);
    assert.ok(existsSync(join(folder,'result.json')));
  }
});
test('Anthropic comparison sends labeled pixels to the reviewer model and reports usage',async()=>{
  const p=createAnthropicCompatibleProvider({apiKey:'fixture',model:'deepseek-v4-pro',reviewerModel:'claude-sonnet-4-6',fetchImpl:async(url,opts)=>{
    const b=JSON.parse(opts.body);
    assert.equal(b.model,'claude-sonnet-4-6');
    assert.equal(b.messages[0].content[2].type,'image');
    return new Response(JSON.stringify({content:[{type:'text',text:'{"cuts":[]}'}],usage:{input_tokens:110,output_tokens:5}}));
  }});
  const out=await p.compareCuts({prompt:'test',images:[{cutId:'b1',mimeType:'image/jpeg',base64:'YWJj'}]});
  assert.equal(out.usage.inputTokens,110);
  assert.deepEqual(out.json.cuts,[]);
});
test('production defaults to read-only and rejects exhausted or missing prerequisites',async t=>{
  const root=mkdtempSync(join(tmpdir(),'v3c-pre-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const flags={root,series:'demo',episode:'ep01',source:'src.txt'};
  const deps={env:{},client:{json:async()=>[]},log:()=>{},run:()=>assert.fail('paid run')};
  for(const opt of [{},{'real-api':'false'},{'real-api':true,preflight:true}]){
    const r=await production({flags:{...flags,...opt}},deps);
    assert.ok(r.blockers.length);
  }
  await assert.rejects(production({flags:{...flags,'real-api':true}},deps),/Chưa thể chạy/);
  await assert.rejects(production({flags:{...flags,'max-cost':-1}},deps),/Giới hạn/);
});
