// Stage 1 — Script & Beat Breakdown.
//   node visual-editor/pipeline/stage1-beats.mjs --series=<s> --episode=<e> --source=<file.txt> [--paras-per-scene=12]
//        [--scenes=1-14,15-31] [--max-chars=380] [--max-paras=3] [--force]        → story-beats.json + 01-beats-review.md
//   node visual-editor/pipeline/stage1-beats.mjs --series=<s> --episode=<e> --verify   (re-check verbatim after hand edits)
//   node visual-editor/pipeline/stage1-beats.mjs --series=<s> --episode=<e> --approve  (gate: the user signs off the beat map)
// Contract: every paragraph of the source appears exactly once, in order, and every beat quote equals its source
// paragraphs joined by one space — character for character. Nothing downstream runs on an unapproved beat map.
import {existsSync,readFileSync} from 'node:fs';
import {basename,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PIPELINE_VERSION,episodePaths,fail,nowIso,readJson,resolveFrom,runCli,sha256,stableStringify,writeJson,writeText} from './common.mjs';

export const BEAT_ID=/^[a-zA-Z0-9_-]{1,40}$/;
export const CHARS_PER_SECOND=14;          // Vietnamese TTS pace used for estimates before real audio exists
export const LONG_BEAT_SECONDS=15;
const SPEECH_VERBS='nói|hỏi|đáp|quát|gầm|hét|thét|cười|khẽ nói|lạnh lùng nói|trầm giọng|thở dài|thì thầm|lẩm bẩm|ra lệnh|gào|reo|kêu|trả lời|nhắc|cất giọng|lên tiếng|mở lời';
const NAME_STOP=new Set(['Câu','Lời','Giọng','Tiếng','Một','Những','Mọi','Sau','Khi','Nhưng','Tất','Thế','Đó','Này','Hắn','Nàng','Người']);
const NAME='\\p{Lu}[\\p{L}\'’-]*(?:\\s+\\p{Lu}[\\p{L}\'’-]*){0,2}';
const BEFORE=new RegExp(`(${NAME})\\s+(?:${SPEECH_VERBS})[^"“”]{0,40}$`,'u');
const AFTER=new RegExp(`^[\\s,.!?…-]*(${NAME})\\s+(?:${SPEECH_VERBS})`,'u');

/** Paragraphs are blank-line separated (the convention used by every existing source file); a file without blank lines falls back to one paragraph per line. */
export function splitParagraphs(text){
  const normalized=String(text).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim();
  const byBlank=normalized.split(/\n\s*\n/).map(p=>p.trim()).filter(Boolean);
  return byBlank.length>1||!normalized.includes('\n')?byBlank:normalized.split('\n').map(p=>p.trim()).filter(Boolean);
}

/** Split one quote into narration / "quoted dialogue" segments that concatenate back to the exact input. */
export function extractDialogue(quote){
  const segments=[];let cursor=0,open=null;
  const push=(end,quoted)=>{if(end>cursor)segments.push({text:quote.slice(cursor,end),quoted,start:cursor,end});cursor=end;};
  for(let i=0;i<quote.length;i++){
    const ch=quote[i];
    if(open===null&&(ch==='"'||ch==='“')){push(i,false);open=ch==='"'?'"':'”';}
    else if(open!==null&&ch===open){push(i+1,true);open=null;}
  }
  if(open!==null)push(quote.length,true);   // unterminated quote: keep it as dialogue so no character is lost
  else push(quote.length,false);
  return segments.map(seg=>{
    if(!seg.quoted)return seg;
    const before=quote.slice(Math.max(0,seg.start-90),seg.start),after=quote.slice(seg.end,seg.end+90);
    const pick=m=>m&&!NAME_STOP.has(m[1].trim().split(/\s+/)[0])?m:null;
    const hit=pick(BEFORE.exec(before))??pick(AFTER.exec(after));
    return {...seg,speakerHint:hit?hit[1].trim():null};
  });
}

const firstQuotedSpeaker=segments=>segments.find(s=>s.quoted&&s.speakerHint)?.speakerHint??null;
const startsWithQuote=text=>/^["“]/.test(text);

/** Greedy, deterministic paragraph → beat grouping. A single over-long paragraph stays whole (its beat is split into cuts later). */
export function groupBeats(paraIndices,paras,{maxChars=380,maxParas=3}={}){
  const beats=[];let current=[];
  const size=group=>group.reduce((n,i)=>n+paras[i-1].length,0)+Math.max(0,group.length-1);
  for(const index of paraIndices){
    if(current.length){
      const tooBig=size([...current,index])>maxChars||current.length>=maxParas;
      const dialogueCue=startsWithQuote(paras[index-1])&&size(current)>150;
      if(tooBig||dialogueCue){beats.push(current);current=[];}
    }
    current.push(index);
  }
  if(current.length)beats.push(current);
  return beats;
}

/** `1-14,15-31` → [[1..14],[15..31]]; validates a contiguous cover of 1..total. */
export function parseSceneRanges(spec,total){
  const ranges=String(spec).split(',').map(part=>{
    const m=/^(\d+)-(\d+)$/.exec(part.trim());
    if(!m)fail(`--scenes: "${part}" không đúng dạng a-b`);
    return [Number(m[1]),Number(m[2])];
  });
  let expect=1;
  for(const [a,b] of ranges){
    if(a!==expect||b<a)fail(`--scenes phải phủ liên tục 1..${total} (gặp ${a}-${b}, mong đợi bắt đầu từ ${expect})`);
    expect=b+1;
  }
  if(expect!==total+1)fail(`--scenes phải phủ hết ${total} đoạn (mới tới ${expect-1})`);
  return ranges;
}

function defaultRanges(total,perScene){
  const ranges=[];
  for(let a=1;a<=total;a+=perScene)ranges.push([a,Math.min(total,a+perScene-1)]);
  if(ranges.length>1){const last=ranges.at(-1);if(last[1]-last[0]+1<Math.ceil(perScene/3)){ranges.pop();ranges.at(-1)[1]=last[1];}}
  return ranges;
}

export function buildStoryBeats({text,series,episode,sourceName,options={}}){
  const paras=splitParagraphs(text);
  if(!paras.length)fail('Nguồn truyện rỗng');
  const perScene=Number(options.parasPerScene??12);
  const ranges=options.scenes?parseSceneRanges(options.scenes,paras.length):defaultRanges(paras.length,perScene);
  let beatNo=0;
  const scenes=ranges.map(([a,b],si)=>{
    const indices=Array.from({length:b-a+1},(_,k)=>a+k);
    const beats=groupBeats(indices,paras,{maxChars:Number(options.maxChars??380),maxParas:Number(options.maxParas??3)}).map(group=>{
      const quote=group.map(i=>paras[i-1]).join(' ');
      const dialogue=extractDialogue(quote);
      return {
        id:`b${++beatNo}`,sourceParas:group,quote,
        speakerHint:firstQuotedSpeaker(dialogue),
        dialogue:dialogue.map(({text:t,quoted,speakerHint})=>({text:t,quoted,...(quoted?{speakerHint:speakerHint??null}:{})})),
        chars:quote.length,estSeconds:+(quote.length/CHARS_PER_SECOND).toFixed(1),
      };
    });
    return {id:`S${String(si+1).padStart(2,'0')}`,title:options.titles?.[si]??`Cảnh ${si+1} (đặt tên)`,sourceParas:indices,beats};
  });
  return {
    version:PIPELINE_VERSION,kind:'story-beats',series,episode,
    source:{file:sourceName,sha256:sha256(String(text).replace(/^\uFEFF/,'')),paragraphs:paras.length,chars:paras.reduce((n,p)=>n+p.length,0)},
    review:{status:'pending'},scenes,
  };
}

/** Digest of the part of the file a human signs off (structure + quotes); titles and notes do not invalidate approval. */
export const beatsDigest=sb=>sha256(stableStringify(sb.scenes.map(s=>({id:s.id,beats:s.beats.map(b=>({id:b.id,p:b.sourceParas,q:b.quote}))}))));

/** Hard verbatim check. Returns {ok, errors[], stats}; never throws so the CLI can print every problem at once. */
export function verifyStoryBeats(sb,text){
  const errors=[],paras=splitParagraphs(text),seenIds=new Set(),used=[];
  if(sb?.kind!=='story-beats'||!Array.isArray(sb.scenes))return {ok:false,errors:['story-beats.json sai định dạng (kind/scenes)'],stats:{}};
  if(sb.source?.sha256!==sha256(String(text).replace(/^\uFEFF/,'')))errors.push('Nguồn .txt đã đổi so với lúc tách beat (sha256 khác); chạy lại stage1 --force hoặc cập nhật beats');
  const firstDiff=(a,b)=>{let i=0;while(i<a.length&&i<b.length&&a[i]===b[i])i++;return i;};
  let quoteChars=0,beatCount=0;
  for(const scene of sb.scenes){
    const sceneParas=[];
    for(const beat of scene.beats??[]){
      beatCount++;
      if(!BEAT_ID.test(beat.id??'')||seenIds.has(beat.id))errors.push(`beat id trùng/không hợp lệ: ${beat.id}`);seenIds.add(beat.id);
      if(!Array.isArray(beat.sourceParas)||!beat.sourceParas.length||beat.sourceParas.some(i=>!Number.isInteger(i)||i<1||i>paras.length)){errors.push(`beat ${beat.id}: sourceParas không hợp lệ`);continue;}
      const expected=beat.sourceParas.map(i=>paras[i-1]).join(' ');
      if(beat.quote!==expected){const at=firstDiff(beat.quote??'',expected);errors.push(`beat ${beat.id}: quote lệch nguyên văn tại ký tự ${at} (có "${String(beat.quote??'').slice(at,at+24)}", nguồn "${expected.slice(at,at+24)}")`);}
      const rebuilt=(beat.dialogue??[]).map(d=>d.text).join('');
      if(beat.dialogue&&rebuilt!==beat.quote)errors.push(`beat ${beat.id}: các đoạn thoại ghép lại không bằng quote (mất/thừa ký tự)`);
      used.push(...beat.sourceParas);sceneParas.push(...beat.sourceParas);quoteChars+=expected.length;
    }
    if(stableStringify(scene.sourceParas)!==stableStringify(sceneParas))errors.push(`cảnh ${scene.id}: sourceParas không khớp các beat của nó`);
  }
  const expectedOrder=paras.map((_,i)=>i+1);
  if(stableStringify(used)!==stableStringify(expectedOrder)){
    const counts=new Map();for(const i of used)counts.set(i,(counts.get(i)??0)+1);
    const missing=expectedOrder.filter(i=>!counts.has(i)),dup=[...counts].filter(([,n])=>n>1).map(([i])=>i);
    if(missing.length)errors.push(`thiếu đoạn nguồn: ${missing.slice(0,12).join(', ')}${missing.length>12?'…':''}`);
    if(dup.length)errors.push(`đoạn nguồn dùng nhiều lần: ${dup.slice(0,12).join(', ')}`);
    if(!missing.length&&!dup.length)errors.push('thứ tự đoạn nguồn bị đảo (phải tăng dần 1..N xuyên suốt tập)');
  }
  const sourceChars=paras.reduce((n,p)=>n+p.length,0),joiners=used.length-beatCount;
  if(!errors.length&&quoteChars-joiners!==sourceChars)errors.push(`tổng ký tự beat (${quoteChars-joiners}) khác nguồn (${sourceChars})`);
  return {ok:errors.length===0,errors,stats:{paragraphs:paras.length,beats:beatCount,scenes:sb.scenes.length,sourceChars}};
}

const clip=(text,n)=>text.length>n?text.slice(0,n-1)+'…':text;
const mmss=sec=>`${Math.floor(sec/60)}:${String(Math.round(sec%60)).padStart(2,'0')}`;

export function renderBeatsReview(sb,verification){
  const totalSec=sb.scenes.flatMap(s=>s.beats).reduce((n,b)=>n+b.estSeconds,0);
  const lines=[
    `# Chặng 1 — Duyệt nhịp truyện · ${sb.series} / ${sb.episode}`,'',
    `- Nguồn: \`${sb.source.file}\` — ${sb.source.paragraphs} đoạn, ${sb.source.chars} ký tự (sha256 \`${sb.source.sha256.slice(0,12)}…\`)`,
    `- ${sb.scenes.length} cảnh · ${sb.scenes.reduce((n,s)=>n+s.beats.length,0)} beat · thời lượng ước tính ${mmss(totalSec)} (${CHARS_PER_SECOND} ký tự/giây, chưa có TTS thật)`,
    `- **Nguyên văn: ${verification.ok?`ĐẠT — ${verification.stats.paragraphs}/${verification.stats.paragraphs} đoạn, ${verification.stats.sourceChars} ký tự khớp từng ký tự`:'KHÔNG ĐẠT'}**`,
    ...verification.errors.map(e=>`  - ✗ ${e}`),'',
    '## Cổng duyệt','',
    'Đọc bảng bên dưới; sửa `story-beats.json` nếu muốn gộp/tách beat (giữ `sourceParas` + `quote` đúng nguồn), rồi chạy:','',
    '```powershell',`node visual-editor/pipeline/stage1-beats.mjs --series=${sb.series} --episode=${sb.episode} --verify`,`node visual-editor/pipeline/stage1-beats.mjs --series=${sb.series} --episode=${sb.episode} --approve`,'```','',
    'Trạng thái hiện tại: **'+(sb.review?.status==='approved'?'ĐÃ DUYỆT':'CHƯA DUYỆT')+'**','',
  ];
  for(const scene of sb.scenes){
    const sec=scene.beats.reduce((n,b)=>n+b.estSeconds,0),speakers=[...new Set(scene.beats.flatMap(b=>b.dialogue.filter(d=>d.quoted&&d.speakerHint).map(d=>d.speakerHint)))];
    lines.push(`## ${scene.id} — ${scene.title}`,'',`Đoạn ${scene.sourceParas[0]}–${scene.sourceParas.at(-1)} · ${scene.beats.length} beat · ~${mmss(sec)}${speakers.length?` · người nói gợi ý: ${speakers.join(', ')}`:''}`,'',
      '| Beat | Đoạn | Ký tự | ~giây | Thoại | Người nói | Mở đầu |','|---|---|---:|---:|---:|---|---|');
    for(const b of scene.beats){
      const dlg=b.dialogue.filter(d=>d.quoted).length;
      lines.push(`| ${b.id} | ${b.sourceParas.length>1?`${b.sourceParas[0]}–${b.sourceParas.at(-1)}`:b.sourceParas[0]} | ${b.chars} | ${b.estSeconds}${b.estSeconds>LONG_BEAT_SECONDS?' ⚠':''} | ${dlg} | ${b.speakerHint??'—'} | ${clip(b.quote,64).replace(/\|/g,'\\|')} |`);
    }
    const long=scene.beats.filter(b=>b.estSeconds>LONG_BEAT_SECONDS);
    if(long.length)lines.push('',`⚠ ${long.map(b=>`${b.id} (~${b.estSeconds}s → cần ≥ ${Math.ceil(b.estSeconds/3.5)} cut)`).join('; ')}`);
    lines.push('');
  }
  return lines.join('\n');
}

export function requireApprovedBeats(paths,{allowUnapproved=false}={}){
  const sb=readJson(paths.storyBeats);
  if(allowUnapproved)return sb;
  if(sb.review?.status!=='approved')fail(`story-beats.json chưa được duyệt. Đọc ${basename(paths.beatsReview)} rồi chạy stage1 --approve (hoặc thêm --allow-unapproved để thử nháp).`,{code:'GATE_CLOSED'});
  if(sb.review.approvedDigest!==beatsDigest(sb))fail('story-beats.json đã bị sửa sau khi duyệt; chạy stage1 --verify rồi --approve lại.',{code:'GATE_STALE'});
  return sb;
}

export async function main({flags},{log=console.log}={}){
  const paths=episodePaths({series:flags.series,episode:flags.episode,root:flags.root?resolve(flags.root):undefined});
  const sourceOf=sb=>resolveFrom(paths.seriesDir,flags.source??sb?.source?.file??fail('Thiếu --source=<file.txt>'));
  if(flags.verify||flags.approve){
    const sb=readJson(paths.storyBeats),text=readFileSync(sourceOf(sb),'utf8'),verification=verifyStoryBeats(sb,text);
    if(flags.approve){
      if(!verification.ok)fail('Không duyệt được vì nguyên văn chưa đạt:\n  - '+verification.errors.join('\n  - '));
      sb.review={status:'approved',approvedAt:nowIso(),approvedDigest:beatsDigest(sb)};
    }else sb.review={...(sb.review??{}),status:sb.review?.approvedDigest===beatsDigest(sb)?sb.review.status:'pending'};
    writeJson(paths.storyBeats,sb);writeText(paths.beatsReview,renderBeatsReview(sb,verification));
    log(verification.ok?`✓ nguyên văn đạt (${verification.stats.paragraphs} đoạn, ${verification.stats.beats} beat)${flags.approve?' — ĐÃ DUYỆT':''}`:'✗ nguyên văn chưa đạt:\n  - '+verification.errors.join('\n  - '));
    if(!verification.ok)process.exitCode=1;
    return;
  }
  if(existsSync(paths.storyBeats)&&!flags.force)fail(`${paths.storyBeats} đã tồn tại (có thể đã duyệt). Thêm --force để tách lại từ đầu, hoặc dùng --verify.`);
  const sourceFile=sourceOf(),text=readFileSync(sourceFile,'utf8');
  const sb=buildStoryBeats({text,series:flags.series,episode:flags.episode,sourceName:basename(sourceFile),options:{parasPerScene:flags['paras-per-scene'],scenes:flags.scenes,maxChars:flags['max-chars'],maxParas:flags['max-paras']}});
  const verification=verifyStoryBeats(sb,text);
  if(!verification.ok)fail('Tách beat tạo ra nội dung lệch nguyên văn (lỗi chương trình):\n  - '+verification.errors.join('\n  - '));
  writeJson(paths.storyBeats,sb);writeText(paths.beatsReview,renderBeatsReview(sb,verification));
  log(`✓ ${sb.scenes.length} cảnh, ${sb.scenes.reduce((n,s)=>n+s.beats.length,0)} beat, nguyên văn ${verification.stats.paragraphs}/${verification.stats.paragraphs} đoạn đạt.\n  → ${paths.storyBeats}\n  → ${paths.beatsReview}\nĐọc bản review rồi chạy lại với --approve để mở cổng cho các chặng sau.`);
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await runCli(main);
