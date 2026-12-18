#!/usr/bin/env node
import { editorRoot } from '../../../workspace-paths.mjs';
// Harness monitor: runs the evidence checks in modules.json against the repo and writes a self-contained
// index.html (LLM core in the middle, one arc per harness module, click an arc for its items).
//   node visual-editor/harness-monitor/build.mjs [--json]
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const HERE = import.meta.dirname,
  BASE = resolve(editorRoot),
  PREPRODUCTION = resolve(BASE, '../preproduction');
const seriesDirs = () =>
  existsSync(PREPRODUCTION)
    ? readdirSync(PREPRODUCTION, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => join(PREPRODUCTION, d.name))
    : [];
const jsonl = (f) =>
  existsSync(f)
    ? readFileSync(f, 'utf8')
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean)
    : [];
const WEIGHT = { done: 1, partial: 0.5, todo: 0 };

// Outcome measures from real runs (not from code presence): what a module is FOR, measured where it shows.
const OUTCOMES = {
  /** Guard runs that blocked before a scene's first clean guard, averaged over the 5 latest scenes (lower = better brief). */
  guardRoundsToClean() {
    const seq = new Map();
    for (const dir of seriesDirs())
      for (const r of jsonl(join(dir, 'metrics.jsonl'))) {
        if (r.event !== 'stage4_guard') continue;
        const k = `${r.series}/${r.episode}/${r.scene}`;
        if (!seq.has(k)) seq.set(k, { at: r.ts, counts: [] });
        seq.get(k).counts.push(r.errorsCount ?? 0);
      }
    const scenes = [...seq.entries()]
      .filter(([k]) => !/\/ep99\//.test(k))
      .sort((a, b) => String(a[1].at).localeCompare(String(b[1].at)))
      .slice(-5);
    if (!scenes.length) return null;
    const blocked = scenes.map(([k, v]) => {
      const i = v.counts.findIndex((c) => c === 0);
      return { scene: k, n: (i < 0 ? v.counts : v.counts.slice(0, i)).filter((c) => c > 0).length };
    });
    const avg = blocked.reduce((s, b) => s + b.n, 0) / blocked.length;
    return {
      value: +avg.toFixed(1),
      label: `${avg.toFixed(1)} lần chặn / cảnh`,
      detail: blocked.map((b) => `${b.scene.split('/').slice(1).join('/')}: ${b.n}`).join(' · '),
      better: 'lower',
      target: 1,
    };
  },
  /** Lessons in the M− memory (guard fixes + human corrections). */
  lessons() {
    const all = seriesDirs().flatMap((d) => jsonl(join(d, 'lessons.jsonl')));
    const human = all.filter((l) => l.source === 'human').length;
    return {
      value: all.length,
      label: `${all.length} bài học (${human} từ người duyệt)`,
      better: 'higher',
      target: 30,
    };
  },
  /** Human-labeled scenes and how many passed on the first label. */
  humanFirstPass() {
    const dir = join(BASE, 'evals/labeled');
    const snaps = existsSync(dir)
      ? readdirSync(dir)
          .filter((f) => f.endsWith('.json'))
          .map((f) => {
            try {
              return JSON.parse(readFileSync(join(dir, f), 'utf8'));
            } catch {
              return null;
            }
          })
          .filter(Boolean)
      : [];
    if (!snaps.length) return null;
    const pass = snaps.filter((s) => (s.labels?.verdict ?? s.verdict) === 'pass').length;
    return {
      value: pass / snaps.length,
      label: `${pass}/${snaps.length} cảnh người duyệt cho đạt`,
      better: 'higher',
      target: 0.8,
    };
  },
};

const METRICS = {
  rulesAutomated() {
    const { rules } = JSON.parse(readFileSync(join(BASE, 'ontology/rules.json'), 'utf8'));
    const auto = new Set([
      'rule-guards',
      'world-state',
      'stage4-guard',
      'pixel-checks',
      'storyboard',
      'stage1-verbatim',
      'asset-request',
      'process-gate',
    ]);
    const n = rules.filter((r) => (r.checks ?? []).some((c) => auto.has(c))).length;
    return { value: n, target: rules.length, label: `${n}/${rules.length} luật` };
  },
  labeledScenes() {
    const dir = join(BASE, 'evals/labeled');
    const n = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).length : 0;
    return { value: n, target: 20, label: `${n}/20 cảnh` };
  },
};

function runCheck(check) {
  if (check.file) {
    const ok = existsSync(join(BASE, check.file));
    return { ok, how: `file ${check.file}` };
  }
  if (check.grep) {
    const [file, needle] = check.grep,
      p = join(BASE, file);
    const ok = existsSync(p) && readFileSync(p, 'utf8').includes(needle);
    return { ok, how: `"${needle}" trong ${file}` };
  }
  if (check.metric) {
    const m = METRICS[check.metric]();
    const ratio = m.value / m.target;
    return { ok: ratio >= 1, partial: ratio > 0 && ratio < 1, how: `đo tự động: ${m.label}`, metric: m };
  }
  return { ok: false, how: 'check không hợp lệ' };
}

export function evaluate(spec) {
  const modules = spec.modules.map((m) => {
    const items = m.items.map((it) => {
      if (!it.check) return { ...it, status: it.state ?? 'todo', source: 'ghi tay' };
      const r = runCheck(it.check);
      const status = r.metric
        ? r.ok
          ? 'done'
          : r.partial
            ? 'partial'
            : 'todo'
        : r.ok
          ? it.state === 'partial'
            ? 'partial'
            : 'done'
          : 'todo';
      return { ...it, status, source: 'tự kiểm', how: r.how, metric: r.metric ?? null };
    });
    const pct = Math.round((100 * items.reduce((s, i) => s + WEIGHT[i.status], 0)) / items.length);
    const count = (s) => items.filter((i) => i.status === s).length;
    const criticalOpen = items.filter((i) => i.critical && i.status !== 'done').map((i) => i.title);
    let outcome = null;
    if (m.outcome && OUTCOMES[m.outcome]) {
      try {
        outcome = OUTCOMES[m.outcome]();
      } catch {
        outcome = null;
      }
    }
    return {
      ...m,
      items,
      pct,
      done: count('done'),
      partial: count('partial'),
      todo: count('todo'),
      criticalOpen,
      outcome,
    };
  });
  const overall = Math.round(modules.reduce((s, m) => s + m.pct, 0) / modules.length);
  return { core: spec.core, modules, overall, builtAt: new Date().toISOString() };
}

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function renderHtml(data) {
  return `<!DOCTYPE html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Harness monitor</title>
<style>
:root{--surface:#ffffff;--panel:#f6f6f6;--text:#191919;--muted:#666666;--track:#e4e4e4;--line:#d6d6d6;
--good:#0aac23;--warning:#fbb315;--critical:#dc3c3d;--na:#9c9c9c;--core:#257de0;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--surface:#191919;--panel:#222222;--text:#efefef;--muted:#9c9c9c;--track:#333333;--line:#3a3a3a;--core:#338ced;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;background:var(--surface);color:var(--text);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
header{padding:18px 24px 4px}h1{font-size:18px;margin:0}header p{margin:4px 0 0;color:var(--muted)}
main{display:flex;flex-wrap:wrap;gap:16px;padding:8px 24px 24px;align-items:flex-start}
#ring{flex:1 1 560px;max-width:780px;min-width:320px}#ring svg{width:100%;height:auto;display:block}
aside{flex:1 1 340px;max-width:520px;background:var(--panel);border-radius:10px;padding:16px 18px}
.seg{cursor:pointer;outline:none}.seg .track{fill:var(--track)}.seg:hover .track,.seg:focus-visible .track{fill:var(--line)}
.seg.sel .outline{stroke:var(--text);stroke-width:2;fill:none}.seg .outline{fill:none;stroke:transparent}
.lbl{fill:var(--text);font-size:14px;font-weight:600}.sub{fill:var(--muted);font-size:12px}
.legend{display:flex;gap:14px;flex-wrap:wrap;color:var(--muted);font-size:12px;margin:2px 0 0}
.badge{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;padding:2px 8px;border-radius:99px;border:1px solid var(--line)}
.dot{width:10px;height:10px;border-radius:50%;display:inline-block}
h2{font-size:16px;margin:0 0 6px}.pct{font-size:28px;font-weight:700}
ul.items{list-style:none;padding:0;margin:10px 0 0}ul.items li{display:grid;grid-template-columns:22px 1fr;gap:4px 6px;padding:6px 0;border-top:1px solid var(--line)}
.st{font-weight:700;text-align:center}.st.done{color:var(--good)}.st.partial{color:var(--warning)}.st.todo{color:var(--muted)}
.crit{margin:6px 0;font-weight:600}.out{margin:6px 0}.how{grid-column:2;color:var(--muted);font-size:12px}.ev{margin:8px 0;padding:8px 10px;border-left:3px solid var(--line);color:var(--text)}
.files{color:var(--muted);font-size:12px}code{font-size:12px}
#tip{position:fixed;pointer-events:none;background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:6px 9px;font-size:12px;display:none;box-shadow:0 2px 8px rgba(0,0,0,.15)}
details{padding:0 24px 24px}table{border-collapse:collapse;width:100%;max-width:900px;font-size:13px}td,th{border-bottom:1px solid var(--line);padding:5px 8px;text-align:left}
</style></head><body>
<header><h1>Harness monitor</h1><p>Tổng ${data.overall}% · dựng lúc ${esc(new Date(data.builtAt).toLocaleString('vi-VN'))} · % tính từ hạng mục: xong = 1, một phần = 0,5, chưa = 0</p>
<div class="legend" id="legend"></div></header>
<main><div id="ring"></div><aside id="panel" aria-live="polite"></aside></main>
<details><summary>Xem dạng bảng</summary><table id="tbl"></table></details>
<div id="tip" role="tooltip"></div>
<script>
const DATA=${JSON.stringify(data).replace(/</g, '\\u003c')};
const HEALTH={solid:{label:'Vững',icon:'✓',color:'var(--good)'},weak:{label:'Yếu',icon:'▲',color:'var(--warning)'},blocking:{label:'Gây khó',icon:'✖',color:'var(--critical)'},pending:{label:'Đã sửa, chờ kiểm',icon:'◷',color:'var(--warning)'},na:{label:'Không liên quan',icon:'–',color:'var(--na)'}};
const ST={done:'✓',partial:'◐',todo:'○'},STL={done:'xong',partial:'một phần',todo:'chưa'};
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const badge=h=>'<span class="badge"><span class="dot" style="background:'+HEALTH[h].color+'"></span>'+HEALTH[h].icon+' '+HEALTH[h].label+'</span>';
document.getElementById('legend').innerHTML=Object.keys(HEALTH).map(badge).join('')+'<span>Độ dài cung = % hạng mục xong · ⚑ = hạng mục then chốt còn mở · bấm một cung để xem chi tiết</span>';
const W=780,H=700,cx=390,cy=350,R0=142,R1=208,N=DATA.modules.length,GAP=1.6;
const pt=(r,a)=>[cx+r*Math.cos(a*Math.PI/180),cy+r*Math.sin(a*Math.PI/180)];
function sector(a0,a1,r0,r1){if(a1-a0<0.05)return '';const L=a1-a0>180?1:0,[x0,y0]=pt(r1,a0),[x1,y1]=pt(r1,a1),[x2,y2]=pt(r0,a1),[x3,y3]=pt(r0,a0);
return 'M'+x0+' '+y0+'A'+r1+' '+r1+' 0 '+L+' 1 '+x1+' '+y1+'L'+x2+' '+y2+'A'+r0+' '+r0+' 0 '+L+' 0 '+x3+' '+y3+'Z';}
let svg='<svg viewBox="0 0 '+W+' '+H+'" role="group" aria-label="Các module harness quanh lõi LLM">';
svg+='<g class="seg" id="core" tabindex="0" role="button" aria-label="Lõi LLM"><circle cx="'+cx+'" cy="'+cy+'" r="104" fill="var(--core)"/>'+
'<text x="'+cx+'" y="'+(cy-8)+'" text-anchor="middle" fill="#fff" font-size="26" font-weight="700">'+esc(DATA.core.title)+'</text>'+
'<text x="'+cx+'" y="'+(cy+18)+'" text-anchor="middle" fill="#fff" font-size="12">Tổng '+DATA.overall+'%</text></g>';
DATA.modules.forEach((m,i)=>{const span=360/N,a0=-90+i*span+GAP,a1=-90+(i+1)*span-GAP,mid=(a0+a1)/2,af=a0+(a1-a0)*m.pct/100;
const [lx,ly]=pt(R1+30,mid),anchor=Math.abs(lx-cx)<20?'middle':lx>cx?'start':'end';
svg+='<g class="seg" data-i="'+i+'" tabindex="0" role="button" aria-label="'+esc(m.name)+': '+m.pct+'%, '+HEALTH[m.health].label+'">'+
'<path class="track" d="'+sector(a0,a1,R0,R1)+'"/><path d="'+sector(a0,af,R0,R1)+'" fill="'+HEALTH[m.health].color+'"/>'+
'<path class="outline" d="'+sector(a0,a1,R0-3,R1+3)+'"/>'+
'<text class="lbl" x="'+lx+'" y="'+(ly-2)+'" text-anchor="'+anchor+'">'+esc(m.name)+'</text>'+
'<text class="sub" x="'+lx+'" y="'+(ly+15)+'" text-anchor="'+anchor+'">'+m.pct+'% · '+HEALTH[m.health].icon+' '+HEALTH[m.health].label+(m.criticalOpen.length?' · ⚑'+m.criticalOpen.length:'')+'</text></g>';});
document.getElementById('ring').innerHTML=svg+'</svg>';
const panel=document.getElementById('panel');
function showCore(){panel.innerHTML='<h2>'+esc(DATA.core.title)+' · '+esc(DATA.core.subtitle)+'</h2><p>'+esc(DATA.core.detail)+'</p><div class="pct">'+DATA.overall+'%</div><p class="files">Trung bình % của '+N+' module</p>'+
'<ul class="items">'+DATA.modules.map(m=>'<li><span class="st" style="color:'+HEALTH[m.health].color+'">'+HEALTH[m.health].icon+'</span><span>'+esc(m.name)+' — '+m.pct+'% · '+HEALTH[m.health].label+'</span></li>').join('')+'</ul>';}
function showModule(i){const m=DATA.modules[i];
panel.innerHTML='<h2>'+esc(m.name)+'</h2>'+badge(m.health)+'<div class="pct">'+m.pct+'%</div><p class="files">'+m.done+' xong · '+m.partial+' một phần · '+m.todo+' chưa</p>'+
(m.criticalOpen.length?'<p class="crit">⚑ Còn '+m.criticalOpen.length+' hạng mục then chốt: '+m.criticalOpen.map(esc).join('; ')+'</p>':'')+(m.outcome?'<p class="out"><b>Kết quả thật:</b> '+esc(m.outcome.label)+(m.outcome.detail?' <span class="how">('+esc(m.outcome.detail)+')</span>':'')+' · mục tiêu '+(m.outcome.better==='lower'?'≤ ':'≥ ')+esc(m.outcome.target<1&&m.outcome.target>0?Math.round(m.outcome.target*100)+'%':m.outcome.target)+'</p>':'')+'<div class="ev">'+esc(m.evidence)+'</div><p class="files">File chính: '+m.files.map(f=>'<code>'+esc(f)+'</code>').join(', ')+'</p>'+
'<ul class="items">'+m.items.map(it=>'<li><span class="st '+it.status+'" title="'+STL[it.status]+'">'+ST[it.status]+'</span><span>'+(it.critical?'⚑ ':'')+esc(it.title)+'</span><span class="how">'+STL[it.status]+' · '+esc(it.source)+(it.how?' · '+esc(it.how):'')+'</span></li>').join('')+'</ul>';}
function select(el){document.querySelectorAll('.seg').forEach(s=>s.classList.remove('sel'));el.classList.add('sel');el.id==='core'?showCore():showModule(+el.dataset.i);}
const tip=document.getElementById('tip');
document.querySelectorAll('.seg').forEach(el=>{el.addEventListener('click',()=>select(el));el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(el);}});
el.addEventListener('mousemove',e=>{const m=el.id==='core'?null:DATA.modules[+el.dataset.i];tip.innerHTML=m?'<b>'+esc(m.name)+'</b><br>'+m.pct+'% · '+HEALTH[m.health].icon+' '+HEALTH[m.health].label+'<br>'+m.done+' xong · '+m.partial+' một phần · '+m.todo+' chưa':'<b>LLM</b><br>Tổng '+DATA.overall+'%';
tip.style.display='block';tip.style.left=(e.clientX+14)+'px';tip.style.top=(e.clientY+14)+'px';});el.addEventListener('mouseleave',()=>tip.style.display='none');});
select(document.getElementById('core'));
document.getElementById('tbl').innerHTML='<tr><th>Module</th><th>%</th><th>Trạng thái</th><th>Then chốt còn mở</th><th>Kết quả thật</th><th>Xong</th><th>Một phần</th><th>Chưa</th></tr>'+DATA.modules.map(m=>'<tr><td>'+esc(m.name)+'</td><td>'+m.pct+'%</td><td>'+HEALTH[m.health].icon+' '+HEALTH[m.health].label+'</td><td>'+m.criticalOpen.length+'</td><td>'+esc(m.outcome?.label??'—')+'</td><td>'+m.done+'</td><td>'+m.partial+'</td><td>'+m.todo+'</td></tr>').join('');
</script></body></html>`;
}

export function main(argv = process.argv.slice(2)) {
  const spec = JSON.parse(readFileSync(join(HERE, 'modules.json'), 'utf8'));
  const data = evaluate(spec);
  const out = join(HERE, 'index.html');
  writeFileSync(out, renderHtml(data));
  if (argv.includes('--json')) console.log(JSON.stringify(data, null, 2));
  console.log(`✓ Harness monitor: tổng ${data.overall}% → ${out}`);
  for (const m of data.modules)
    console.log(
      `  ${m.name.padEnd(24)} ${String(m.pct).padStart(3)}%  ${m.health.padEnd(8)} (${m.done}/${m.partial}/${m.todo})${m.criticalOpen.length ? `  ⚑${m.criticalOpen.length}` : ''}${m.outcome ? `  · ${m.outcome.label}` : ''}`,
    );
  return data;
}

if (import.meta.main) main();
