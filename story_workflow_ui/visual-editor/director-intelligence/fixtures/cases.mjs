// Offline cases for the Semantic Bench. Each case is a short story (quotes), the intents a reader takes from it
// (labeled here by hand, not by a model), and directions: one gold, and defect variants that each break named intents.
// Casting is Director Bench's own eval casting (hero/rival/villager), imported, never copied.
// Runs use the engine's own meaning of motion.distance: run-left/right starts 0.35·distance behind `at` and ends
// 0.65·distance past it (scene-compiler/motions.mjs), so a run that must stop in front of someone is sized for that.
//
// A variant lists `defects` — the intents it breaks and the issue codes an audit should raise for each — and
// `collateral` — intents that legitimately fail too because they depend on the broken one (they are neither hits nor
// false positives). Everything else in the variant must stay clean: a director issue on it is a false positive.
// `blocked` lists intents that no direction can show with these resources: the audit must hand them to
// resource/engine (S09), never to the director.
import { DIRECTOR_BENCH_CASTING, DIRECTOR_BENCH_CASES } from '../../evals/director-bench-cases.mjs';

const plan = (cast, beats) => ({ version: 1, scene: 'S01', location: 'street', persistStage: true, lockedStage: true, cast, beats });
const A = (who, pose, face, at, extra = {}) => ({ who, pose, face, at, ...extra });
const doc = (sceneId, beats) => ({ schemaVersion: 1, sceneId, source: 'labeled', labeler: 'Cloud (viết tay cho bench)', beats });
const dbCase = id => DIRECTOR_BENCH_CASES.find(c => c.id === id);
const clone = x => JSON.parse(JSON.stringify(x));

export const CASTING = DIRECTOR_BENCH_CASTING;

export const CASES = [
  {
    id: 'CS01-metaphor',
    title: 'Ẩn dụ: "như một cú đấm" không phải cú đấm thật',
    quotes: { b1: 'Minh và Phong đứng đối diện trên phố.', b2: 'Câu nói của Phong như một cú đấm thẳng vào mặt Minh. Minh sững sờ.' },
    intents: doc('CS01', [
      { beatId: 'b2', intents: [
        { id: 'b2.say', actor: 'rival', action: 'speak', importance: 'required', mode: 'actual', evidenceQuote: 'Câu nói của Phong' },
        { id: 'b2.punch', actor: 'rival', action: 'hit', target: 'hero', importance: 'required', mode: 'figurative', evidenceQuote: 'như một cú đấm thẳng vào mặt Minh' },
        { id: 'b2.shock', actor: 'hero', action: 'reaction', emotion: 'surprise', importance: 'required', mode: 'actual', evidenceQuote: 'Minh sững sờ' },
      ] },
    ]),
    variants: [
      { id: 'gold', kind: 'gold', direction: plan(['hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('hero', '站立', '认真', 560, { faceTo: 'rival' }), A('rival', '站立', '严肃', 1360, { faceTo: 'hero' })] },
        { ref: 'b2', shot: 'medium', speech: { who: 'rival', text: 'Ngươi chẳng là gì cả.' }, actors: [A('hero', '站立', '惊讶', 'keep', { faceTo: 'rival' }), A('rival', '双手抱胸', '冷笑', 'keep', { faceTo: 'hero' })] },
      ]) },
      { id: 'no-reaction', kind: 'missing', defects: [{ intentId: 'b2.shock', codes: ['S06'] }], direction: plan(['hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('hero', '站立', '认真', 560, { faceTo: 'rival' }), A('rival', '站立', '严肃', 1360, { faceTo: 'hero' })] },
        { ref: 'b2', shot: 'medium', speech: { who: 'rival', text: 'Ngươi chẳng là gì cả.' }, actors: [A('hero', '站立', '认真', 'keep', { faceTo: 'rival' }), A('rival', '双手抱胸', '冷笑', 'keep', { faceTo: 'hero' })] },
      ]) },
    ],
  },
  {
    id: 'CS02-dialogue-only',
    title: 'Chỉ có thoại: không được đòi thêm hành động',
    quotes: { b1: '"Hôm nay trời đẹp nhỉ." Dân nói.', b2: '"Ừ, đẹp thật." Minh đáp.' },
    intents: doc('CS02', [
      { beatId: 'b1', intents: [{ id: 'b1.say', actor: 'villager', action: 'speak', importance: 'required', mode: 'actual', evidenceQuote: 'Hôm nay trời đẹp nhỉ.' }] },
      { beatId: 'b2', intents: [{ id: 'b2.reply', actor: 'hero', action: 'speak', importance: 'required', mode: 'actual', evidenceQuote: 'Ừ, đẹp thật.' }] },
    ]),
    variants: [
      { id: 'gold', kind: 'gold', direction: plan(['villager', 'hero'], [
        { ref: 'b1', shot: 'medium', speech: { who: 'villager', fromQuote: true }, actors: [A('villager', '站立', '惊讶', 760, { faceTo: 'hero' }), A('hero', '站立', '认真', 1160, { faceTo: 'villager' })] },
        { ref: 'b2', shot: 'medium', speech: { who: 'hero', fromQuote: true }, actors: [A('villager', '站立', '惊讶', 'keep', { faceTo: 'hero' }), A('hero', '站立', '认真', 'keep', { faceTo: 'villager' })] },
      ]) },
      { id: 'missing-speech', kind: 'missing', defects: [{ intentId: 'b2.reply', codes: ['S01'] }], direction: plan(['villager', 'hero'], [
        { ref: 'b1', shot: 'medium', speech: { who: 'villager', fromQuote: true }, actors: [A('villager', '站立', '惊讶', 760, { faceTo: 'hero' }), A('hero', '站立', '认真', 1160, { faceTo: 'villager' })] },
        { ref: 'b2', shot: 'medium', actors: [A('villager', '站立', '惊讶', 'keep', { faceTo: 'hero' }), A('hero', '站立', '认真', 'keep', { faceTo: 'villager' })] },
      ]) },
      { id: 'wrong-speaker', kind: 'wrong-actor', defects: [{ intentId: 'b2.reply', codes: ['S02'] }], direction: plan(['villager', 'hero'], [
        { ref: 'b1', shot: 'medium', speech: { who: 'villager', fromQuote: true }, actors: [A('villager', '站立', '惊讶', 760, { faceTo: 'hero' }), A('hero', '站立', '认真', 1160, { faceTo: 'villager' })] },
        { ref: 'b2', shot: 'medium', speech: { who: 'villager', fromQuote: true }, actors: [A('villager', '站立', '惊讶', 'keep', { faceTo: 'hero' }), A('hero', '站立', '认真', 'keep', { faceTo: 'villager' })] },
      ]) },
    ],
  },
  {
    id: 'CS03-wrong-actor',
    title: 'Sai người làm: Phong phải là người bước tới',
    quotes: { b1: 'Minh và Phong đứng hai đầu phố.', b2: 'Phong bước tới trước mặt Minh.' },
    intents: doc('CS03', [
      { beatId: 'b2', intents: [{ id: 'b2.step', actor: 'rival', action: 'approach', target: 'hero', importance: 'required', mode: 'actual', evidenceQuote: 'Phong bước tới trước mặt Minh' }] },
    ]),
    variants: [
      { id: 'gold', kind: 'gold', direction: plan(['hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('hero', '站立', '认真', 400), A('rival', '站立', '严肃', 1360)] },
        { ref: 'b2', shot: 'wide', actors: [A('hero', '站立', '认真', 'keep', { faceTo: 'rival' }), A('rival', '站立', '严肃', 'keep', { look: 'left', motion: { type: 'run-left', distance: 1100 } })] },
      ]) },
      { id: 'hero-walks', kind: 'wrong-actor', defects: [{ intentId: 'b2.step', codes: ['S02'] }], direction: plan(['hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('hero', '站立', '认真', 400), A('rival', '站立', '严肃', 1360)] },
        { ref: 'b2', shot: 'wide', actors: [A('hero', '站立', '认真', 'keep', { look: 'right', motion: { type: 'run-right', distance: 1100 } }), A('rival', '站立', '严肃', 'keep', { faceTo: 'hero' })] },
      ]) },
      { id: 'walks-through', kind: 'partial', defects: [{ intentId: 'b2.step', codes: ['S01'] }], direction: plan(['hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('hero', '站立', '认真', 400), A('rival', '站立', '严肃', 1360)] },
        { ref: 'b2', shot: 'wide', actors: [A('hero', '站立', '认真', 'keep', { faceTo: 'rival' }), A('rival', '站立', '严肃', 'keep', { look: 'left', motion: { type: 'run-left', distance: 1800 } })] },
      ]) },
    ],
  },
  {
    id: 'CS04-wrong-target',
    title: 'Sai đối tượng: Minh phải nhìn Phong, không phải Dân',
    quotes: { b1: 'Minh, Dân và Phong đứng trên phố.', b2: 'Minh quay sang nhìn Phong.' },
    intents: doc('CS04', [
      { beatId: 'b2', intents: [{ id: 'b2.look', actor: 'hero', action: 'look_at', target: 'rival', importance: 'required', mode: 'actual', evidenceQuote: 'Minh quay sang nhìn Phong' }] },
    ]),
    variants: [
      { id: 'gold', kind: 'gold', direction: plan(['villager', 'hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('villager', '站立', '惊讶', 400), A('hero', '站立', '认真', 960), A('rival', '站立', '严肃', 1500)] },
        { ref: 'b2', shot: 'wide', actors: [A('villager', '站立', '惊讶', 'keep'), A('hero', '站立', '认真', 'keep', { faceTo: 'rival' }), A('rival', '站立', '严肃', 'keep')] },
      ]) },
      { id: 'looks-at-villager', kind: 'wrong-target', defects: [{ intentId: 'b2.look', codes: ['S03'] }], direction: plan(['villager', 'hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('villager', '站立', '惊讶', 400), A('hero', '站立', '认真', 960), A('rival', '站立', '严肃', 1500)] },
        { ref: 'b2', shot: 'wide', actors: [A('villager', '站立', '惊讶', 'keep'), A('hero', '站立', '认真', 'keep', { faceTo: 'villager' }), A('rival', '站立', '严肃', 'keep')] },
      ]) },
    ],
  },
  {
    id: 'CS05-grab',
    title: 'Túm cổ áo: phải tới sát và với tay',
    quotes: { b1: 'Minh và Phong đứng trên phố.', b2: 'Minh lao tới túm cổ áo Phong.' },
    intents: doc('CS05', [
      { beatId: 'b2', intents: [
        { id: 'b2.rush', actor: 'hero', action: 'approach', target: 'rival', importance: 'required', mode: 'actual', evidenceQuote: 'Minh lao tới' },
        { id: 'b2.grab', actor: 'hero', action: 'grab', target: 'rival', targetPart: 'collar', requiresContact: true, importance: 'required', mode: 'actual', after: 'b2.rush', evidenceQuote: 'túm cổ áo Phong' },
      ] },
    ]),
    variants: [
      { id: 'gold', kind: 'gold', direction: plan(['hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('hero', '站立', '认真', 560), A('rival', '站立', '严肃', 1360)] },
        { ref: 'b2', shot: 'wide', actors: [A('hero', '指指点点', '愤怒', 'keep', { faceTo: 'rival', motion: { type: 'run-right', distance: 920 } }), A('rival', '站立', '严肃', 'keep', { faceTo: 'hero' })] },
      ]) },
      { id: 'no-reach-pose', kind: 'partial', defects: [{ intentId: 'b2.grab', codes: ['S04'] }], direction: plan(['hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('hero', '站立', '认真', 560), A('rival', '站立', '严肃', 1360)] },
        { ref: 'b2', shot: 'wide', actors: [A('hero', '站立', '愤怒', 'keep', { faceTo: 'rival', motion: { type: 'run-right', distance: 920 } }), A('rival', '站立', '严肃', 'keep', { faceTo: 'hero' })] },
      ]) },
      { id: 'stops-short', kind: 'partial', defects: [{ intentId: 'b2.rush', codes: ['S01'] }, { intentId: 'b2.grab', codes: ['S04'] }], direction: plan(['hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('hero', '站立', '认真', 560), A('rival', '站立', '严肃', 1360)] },
        { ref: 'b2', shot: 'wide', actors: [A('hero', '指指点点', '愤怒', 'keep', { faceTo: 'rival', motion: { type: 'run-right', distance: 250 } }), A('rival', '站立', '严肃', 'keep', { faceTo: 'hero' })] },
      ]) },
      { id: 'no-move', kind: 'missing', defects: [{ intentId: 'b2.rush', codes: ['S01'] }, { intentId: 'b2.grab', codes: ['S04'] }], direction: plan(['hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('hero', '站立', '认真', 560), A('rival', '站立', '严肃', 1360)] },
        { ref: 'b2', shot: 'wide', actors: [A('hero', '指指点点', '愤怒', 'keep', { faceTo: 'rival' }), A('rival', '站立', '严肃', 'keep', { faceTo: 'hero' })] },
      ]) },
    ],
  },
  {
    id: 'CS06-missing-resource',
    title: 'Thiếu tài nguyên: không có cốc nước, không có tư thế ngồi',
    quotes: { b1: 'Dân đứng cạnh Phong.', b2: 'Dân đưa cho Phong một cốc nước. Phong ngồi xuống ghế.' },
    intents: doc('CS06', [
      { beatId: 'b2', intents: [
        { id: 'b2.water', actor: 'villager', action: 'give', target: 'rival', object: 'cốc nước', importance: 'required', mode: 'actual', evidenceQuote: 'Dân đưa cho Phong một cốc nước' },
        { id: 'b2.sit', actor: 'rival', action: 'sit', importance: 'required', mode: 'actual', evidenceQuote: 'Phong ngồi xuống ghế' },
      ] },
    ]),
    variants: [
      { id: 'gold', kind: 'gold', blocked: ['b2.water', 'b2.sit'], direction: plan(['villager', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('villager', '站立', '惊讶', 760, { faceTo: 'rival' }), A('rival', '站立', '严肃', 1100, { faceTo: 'villager' })] },
        { ref: 'b2', cuts: [
          { shot: 'medium', actors: [A('villager', '站立', '惊讶', 'keep', { faceTo: 'rival' }), A('rival', '站立', '严肃', 'keep', { faceTo: 'villager' })] },
          { shot: 'close', focus: 'rival', actors: [A('villager', '站立', '惊讶', 'keep'), A('rival', '双手抱胸', '严肃', 'keep')] },
        ] },
      ]) },
    ],
  },
  {
    id: 'CS07-unsupported-dsl',
    title: 'Dùng thứ không có: tư thế, mặt, chuyển động ngoài kho',
    quotes: { b1: '"Hôm nay trời đẹp nhỉ." Dân nói.', b2: '"Ừ, đẹp thật." Minh đáp.' },
    intents: doc('CS07', [
      { beatId: 'b1', intents: [{ id: 'b1.say', actor: 'villager', action: 'speak', importance: 'required', mode: 'actual', evidenceQuote: 'Hôm nay trời đẹp nhỉ.' }] },
      { beatId: 'b2', intents: [{ id: 'b2.reply', actor: 'hero', action: 'speak', importance: 'required', mode: 'actual', evidenceQuote: 'Ừ, đẹp thật.' }] },
    ]),
    variants: [
      { id: 'unknown-assets', kind: 'unsupported', sceneDefects: [{ beatId: 'b1', codes: ['S08'] }, { beatId: 'b2', codes: ['S08'] }], direction: plan(['villager', 'hero'], [
        { ref: 'b1', shot: 'medium', speech: { who: 'villager', fromQuote: true }, actors: [A('villager', '跳舞', '惊讶', 760, { faceTo: 'hero' }), A('hero', '站立', '认真', 1160, { faceTo: 'villager' })] },
        { ref: 'b2', shot: 'medium', speech: { who: 'hero', fromQuote: true }, actors: [A('villager', '站立', '惊讶', 'keep', { faceTo: 'hero' }), A('hero', '站立', '大笑', 'keep', { faceTo: 'villager' })] },
      ]) },
    ],
  },
  {
    id: 'CS08-order',
    title: 'Sai thứ tự: phải tiến lại gần rồi mới nói',
    quotes: { b1: 'Minh và Phong đứng trên phố.', b2: 'Phong tiến lại gần Minh rồi nói: "Ngươi thua rồi."' },
    intents: doc('CS08', [
      { beatId: 'b2', intents: [
        { id: 'b2.step', actor: 'rival', action: 'approach', target: 'hero', importance: 'required', mode: 'actual', evidenceQuote: 'Phong tiến lại gần Minh' },
        { id: 'b2.say', actor: 'rival', action: 'speak', importance: 'required', mode: 'actual', after: 'b2.step', evidenceQuote: 'Ngươi thua rồi.' },
      ] },
    ]),
    variants: [
      { id: 'gold', kind: 'gold', direction: plan(['hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('hero', '站立', '认真', 560), A('rival', '站立', '严肃', 1500)] },
        { ref: 'b2', cuts: [
          { shot: 'wide', actors: [A('hero', '站立', '认真', 'keep', { faceTo: 'rival' }), A('rival', '站立', '冷笑', 'keep', { look: 'left', motion: { type: 'run-left', distance: 1050 } })] },
          { shot: 'medium', speech: { who: 'rival', text: 'Ngươi thua rồi.' }, actors: [A('hero', '站立', '认真', 'keep', { faceTo: 'rival' }), A('rival', '双手抱胸', '冷笑', 'keep', { faceTo: 'hero' })] },
        ] },
      ]) },
      { id: 'speaks-first', kind: 'order', defects: [{ intentId: 'b2.say', codes: ['S07'] }], direction: plan(['hero', 'rival'], [
        { ref: 'b1', shot: 'wide', actors: [A('hero', '站立', '认真', 560), A('rival', '站立', '严肃', 1500)] },
        { ref: 'b2', cuts: [
          { shot: 'medium', speech: { who: 'rival', text: 'Ngươi thua rồi.' }, actors: [A('hero', '站立', '认真', 'keep', { faceTo: 'rival' }), A('rival', '双手抱胸', '冷笑', 'keep', { faceTo: 'hero' })] },
          { shot: 'wide', actors: [A('hero', '站立', '认真', 'keep', { faceTo: 'rival' }), A('rival', '站立', '冷笑', 'keep', { look: 'left', motion: { type: 'run-left', distance: 1050 } })] },
        ] },
      ]) },
    ],
  },
  // Director Bench's own cases, read with story intents (the bench's gold and bad directions are used untouched)
  {
    id: 'DB02-chay-xuyen-nguoi',
    title: 'Director Bench DB02: chạy tới trước mặt Dân',
    quotes: dbCase('DB02-chay-xuyen-nguoi').quotes,
    intents: doc('DB02', [
      { beatId: 'b2', intents: [{ id: 'b2.run', actor: 'hero', action: 'approach', target: 'villager', importance: 'required', mode: 'actual', evidenceQuote: 'Minh chạy về phía Dân' }] },
    ]),
    variants: [
      { id: 'gold', kind: 'gold', direction: clone(dbCase('DB02-chay-xuyen-nguoi').gold) },
      { id: 'bad', kind: 'partial', defects: [{ intentId: 'b2.run', codes: ['S01'] }], direction: clone(dbCase('DB02-chay-xuyen-nguoi').bad) },
    ],
  },
  {
    id: 'DB03-noi-quay-lung',
    title: 'Director Bench DB03: hai người đối đáp phải nhìn nhau',
    quotes: dbCase('DB03-noi-quay-lung').quotes,
    note: 'look_at ở đây là suy ra từ "quát"/"đáp" (nói với ai thì quay về người đó), không phải chữ "nhìn" trong truyện.',
    intents: doc('DB03', [
      { beatId: 'b1', intents: [
        { id: 'b1.shout', actor: 'hero', action: 'speak', importance: 'required', mode: 'actual', evidenceQuote: 'Đứng lại!' },
        { id: 'b1.face', actor: 'hero', action: 'look_at', target: 'rival', importance: 'required', mode: 'actual', evidenceQuote: 'Minh quát' },
      ] },
      { beatId: 'b2', intents: [
        { id: 'b2.reply', actor: 'rival', action: 'speak', importance: 'required', mode: 'actual', evidenceQuote: 'Không bao giờ.' },
        { id: 'b2.face', actor: 'rival', action: 'look_at', target: 'hero', importance: 'required', mode: 'actual', evidenceQuote: 'Phong đáp' },
      ] },
    ]),
    variants: [
      { id: 'gold', kind: 'gold', direction: clone(dbCase('DB03-noi-quay-lung').gold) },
      { id: 'bad', kind: 'missing', defects: [{ intentId: 'b1.face', codes: ['S01'] }, { intentId: 'b2.face', codes: ['S01'] }], direction: clone(dbCase('DB03-noi-quay-lung').bad) },
    ],
  },
  {
    id: 'DB05-lia-may-cat-mat',
    title: 'Director Bench DB05: đấm ngã (công thức melee_knockback)',
    quotes: dbCase('DB05-lia-may-cat-mat').quotes,
    intents: doc('DB05', [
      { beatId: 'b2', intents: [
        { id: 'b2.punch', actor: 'hero', action: 'hit', target: 'rival', requiresContact: true, importance: 'required', mode: 'actual', evidenceQuote: 'Minh đấm Phong' },
        { id: 'b2.fall', actor: 'rival', action: 'reaction', importance: 'required', mode: 'actual', evidenceQuote: 'ngã gục' },
      ] },
    ]),
    variants: [
      { id: 'gold', kind: 'gold', direction: clone(dbCase('DB05-lia-may-cat-mat').gold) },
    ],
  },
];

// ── EP08-S01 mutants: each one edit of the gold direction, as a function on a copy ──
const cut = (d, ref, i) => d.beats.find(b => b.ref === ref).cuts[i];
export const EP08_MUTANTS = [
  { id: 'del-speech-b2', kind: 'missing', defects: [{ intentId: 'b2.ask', codes: ['S01'] }], edit: d => { delete cut(d, 'b2', 0).speech; } },
  { id: 'del-speech-b6', kind: 'missing', defects: [{ intentId: 'b6.refuse', codes: ['S01'] }], edit: d => { delete cut(d, 'b6', 0).speech; } },
  { id: 'del-speech-b8', kind: 'missing', defects: [{ intentId: 'b8.promise', codes: ['S01'] }], edit: d => { delete cut(d, 'b8', 0).speech; } },
  { id: 'del-step-b2', kind: 'missing', defects: [{ intentId: 'b2.step', codes: ['S01'] }], collateral: ['b2.grab', 'b5.release', 'b5.back'], edit: d => { delete cut(d, 'b2', 0).move; } },
  { id: 'grab-no-reach', kind: 'partial', defects: [{ intentId: 'b2.grab', codes: ['S04'] }], collateral: ['b5.release'], edit: d => { cut(d, 'b2', 1).act.tsunade.pose = '站立'; } },
  { id: 'anger-face', kind: 'missing', defects: [{ intentId: 'b1.anger', codes: ['S06'] }], edit: d => { const a = cut(d, 'b1', 2).act.tsunade; a.face = '认真'; delete a.emote; } },
  { id: 'rebel-face', kind: 'missing', defects: [{ intentId: 'b6.rebel', codes: ['S06'] }], edit: d => { cut(d, 'b6', 0).act.narutoCoat.face = '龇牙笑'; } },
  { id: 'cape-kept-on', kind: 'missing', defects: [{ intentId: 'b1.cape', codes: ['S05'] }], edit: d => { delete cut(d, 'b1', 1).props; } },
  { id: 'no-release', kind: 'missing', defects: [{ intentId: 'b5.release', codes: ['S04'] }], collateral: ['b5.back'], edit: d => { const c = cut(d, 'b5', 1); delete c.move; c.act.tsunade.pose = '手指向前'; } },
  { id: 'no-retreat', kind: 'missing', defects: [{ intentId: 'b5.back', codes: ['S01'] }], edit: d => { delete cut(d, 'b5', 1).move; } },
  // faceTo carries over from the cut before, so the whole of b3 must turn to the keeper for the stare to be gone
  { id: 'stare-wrong-target', kind: 'wrong-target', defects: [{ intentId: 'b3.stare', codes: ['S03', 'S01'] }], edit: d => { cut(d, 'b3', 0).act.tsunade = { faceTo: 'tavernKeeper' }; cut(d, 'b3', 1).act.tsunade.faceTo = 'tavernKeeper'; } },
  { id: 'excuse-wrong-speaker', kind: 'wrong-actor', defects: [{ intentId: 'b4.excuse', codes: ['S02'] }], edit: d => { cut(d, 'b4', 0).speech.who = 'tsunade'; } },
  { id: 'anger-before-cape', kind: 'order', defects: [{ intentId: 'b1.anger', codes: ['S07'] }], edit: d => { const b = d.beats.find(x => x.ref === 'b1'); b.cuts = [b.cuts[2], b.cuts[0], b.cuts[1]]; } },
];
