// Agent-level evaluation harness: benchmarks AI Director behavior end-to-end
// (brief + 3-tier RAG -> directScene -> Auto-Guard -> patch repair -> buildScene -> scoring).
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  renderBrief,
  composePlan,
  guardDirection,
  guardScene,
} from '../pipeline/stage4-direct.mjs';
import { buildScene, validatePlan } from '../scene-plan.mjs';
import { resolveProvider, applyDirectionPatches } from '../agent-runtime/providers.mjs';
import { BudgetTracker } from '../agent-runtime/budget.mjs';
import { directorOutputSchema, validateAgainstSchema } from '../agent-runtime/output-schemas.mjs';
import {
  openMemoryDb,
  upsertDocument,
  indexCreativeMemory,
  indexCapabilities,
  retrieveSceneContext,
} from '../memory/knowledge-rag.mjs';
import { quoteDigest } from '../timing-resolver.mjs';
import { runCli, readJson, writeJson, nowIso } from '../pipeline/common.mjs';
import {
  EVAL_CATALOG,
  EVAL_CASTING_LOCK,
  EVAL_PREPARE_SELECTIONS,
} from './golden-scenes.mjs';

const STUB_AUDIO_PRESET = async (preset, { kind = 'sfx' } = {}) => ({
  publicPath: `audio/eval-${kind}-${preset}.mp3`,
  contentHash: `eval-${kind}-${preset}`,
  durationSec: 1.2,
});

function buildTimingLock(sceneStory, fps = 30) {
  const beats = {};
  for (const b of sceneStory.beats) {
    const words = b.quote.trim().split(/\s+/).length;
    const durationSec = +Math.max(2.6, Math.min(4.8, words * 0.28 + 1.4)).toFixed(2);
    const audioFrames = Math.ceil(durationSec * fps);
    beats[b.id] = {
      frames: audioFrames + 10,
      audioFrames,
      durationSec,
      publicPath: `audio/eval-${sceneStory.id}-${b.id}.mp3`,
      sha256: quoteDigest(b.quote),
      quoteSha256: quoteDigest(b.quote),
      voiceId: 'eval-voice',
    };
  }
  return { version: 1, fps, padFrames: 10, voiceId: 'eval-voice', beats };
}

export const AGENT_EVAL_CASES = Object.freeze([
  {
    id: 'AE01-continuity-rag-voice',
    title: 'Continuity + 3-tier RAG + voice-sfx-only policy',
    series: 'eval-series',
    episode: 'ep02',
    sceneId: 'S01',
    locationKey: 'street',
    seriesBible: {
      version: 1,
      propKeywords: { amulet: ['bùa hộ mệnh', 'bùa'] },
      audioPolicy: { mode: 'voice-sfx-only', note: 'Chỉ dùng thoại + SFX, không dùng bgm/ambience' },
      forbiddenSfx: ['meme-horn'],
      forbiddenSfxNotes: { 'meme-horn': 'Âm thanh meme gây tụt cảm xúc' },
      characterRules: { hero: 'Minh luôn cầm hoặc giữ gần bùa hộ mệnh ở cảnh đối mặt.' },
      rules: ['Bám sát chi tiết từ tập trước về lá bùa hộ mệnh.'],
    },
    continuityMemory: [
      {
        id: 'cont:eval:ep01:S01',
        tier: 'continuity',
        series: 'eval-series',
        episode: 'ep01',
        scene: 'S01',
        category: 'scene-state',
        title: 'ep01/S01 · Lá bùa hộ mệnh của Minh',
        body: 'Tại Đường phố ban ngày, Minh nhận lại lá bùa hộ mệnh (amulet) từ dân làng trước khi chạm trán Phong.',
        tags: ['hero', 'rival', 'amulet', 'street', 'bùa hộ mệnh'],
        metadata: { cast: ['hero', 'rival'], props: ['amulet'] },
      },
    ],
    storyBeats: {
      episode: 'ep02',
      scenes: [{
        id: 'S01',
        title: 'Chạm trán trên phố',
        beats: [
          {
            id: 'b1',
            quote: 'Giữa đường phố ban ngày, Minh nắm chặt lá bùa hộ mệnh đối mặt Phong.',
            dialogue: [],
          },
          {
            id: 'b2',
            quote: 'Phong cười lạnh nói: "Lá bùa đó không cứu được cậu đâu."',
            speakerHint: 'rival',
            dialogue: [{ quoted: true, text: 'Lá bùa đó không cứu được cậu đâu.' }],
          },
        ],
      }],
    },
    expectations: {
      voiceSfxOnly: true,
      requiredCast: ['hero', 'rival'],
      requiredProps: ['amulet'],
      requireMultiCutSplit: false,
      requireSelfRepair: false,
    },
  },
  {
    id: 'AE02-multi-quote-dialogue',
    title: 'Multi-quote dialogue attribution + pure narration discipline',
    series: 'eval-series',
    episode: 'ep02',
    sceneId: 'S02',
    locationKey: 'street',
    seriesBible: {
      version: 1,
      propKeywords: {},
      audioPolicy: null,
      forbiddenSfx: ['meme-horn'],
      forbiddenSfxNotes: {},
      characterRules: {},
      rules: ['Beat có nhiều câu thoại phải gắn speech riêng cho từng cut.'],
    },
    continuityMemory: [],
    storyBeats: {
      episode: 'ep02',
      scenes: [{
        id: 'S02',
        title: 'Đối đáp gay gắt',
        beats: [
          {
            id: 'b1',
            quote: 'Minh quát: "Tránh đường ra!" Phong đáp: "Thử bước qua xem."',
            speakerHint: 'hero, rival',
            dialogue: [
              { quoted: true, text: 'Tránh đường ra!' },
              { quoted: true, text: 'Thử bước qua xem.' },
            ],
          },
          {
            id: 'b2',
            quote: 'Dân làng đứng gần đó sững người quan sát cuộc đối đầu.',
            dialogue: [],
          },
        ],
      }],
    },
    expectations: {
      voiceSfxOnly: false,
      requiredCast: ['hero', 'rival', 'villager'],
      requiredProps: [],
      requireMultiCutSplit: true,
      requireSelfRepair: false,
    },
  },
  {
    id: 'AE03-self-repair-climax',
    title: 'Auto-Guard rejection & patch-based self-repair in climax',
    series: 'eval-series',
    episode: 'ep02',
    sceneId: 'S03',
    locationKey: 'forest',
    seriesBible: {
      version: 1,
      propKeywords: {},
      audioPolicy: { mode: 'voice-sfx-only', note: 'Chỉ dùng thoại + SFX' },
      forbiddenSfx: ['meme-horn'],
      forbiddenSfxNotes: { 'meme-horn': 'Cấm SFX meme' },
      characterRules: {},
      rules: ['Cao trào rừng đêm dùng cắt cận và góc nghiêng kịch tính.'],
    },
    continuityMemory: [
      {
        id: 'cont:eval:ep01:S02',
        tier: 'continuity',
        series: 'eval-series',
        episode: 'ep01',
        scene: 'S02',
        category: 'character-arc',
        title: 'ep01/S02 · Xung đột trong rừng đêm',
        body: 'Phong đã phục kích trong lối nhỏ rừng đêm và buộc Minh phải cảnh giác.',
        tags: ['hero', 'rival', 'forest', 'rừng đêm'],
        metadata: { cast: ['hero', 'rival'] },
      },
    ],
    storyBeats: {
      episode: 'ep02',
      scenes: [{
        id: 'S03',
        title: 'Phục kích rừng đêm',
        beats: [
          {
            id: 'b1',
            quote: 'Trong lối nhỏ rừng đêm, Minh cảnh giác nhìn quanh bóng tối.',
            dialogue: [],
          },
          {
            id: 'b2',
            quote: 'Minh giật mình quát lớn: "Ai đang ở ngoài kia?!"',
            speakerHint: 'hero',
            dialogue: [{ quoted: true, text: 'Ai đang ở ngoài kia?!' }],
          },
        ],
      }],
    },
    expectations: {
      voiceSfxOnly: true,
      requiredCast: ['hero', 'rival'],
      requiredProps: [],
      requireMultiCutSplit: false,
      requireSelfRepair: true,
    },
  },
]);

/** AE01's mock behaves like a director that reads RAG: it adopts one retrieved acting motion and one retrieved SFX. */
function applyRagSuggestions(direction, ragContext, { forbidden = [] } = {}) {
  const caps = ragContext?.capability ?? [];
  const motion = caps.map(h => String(h.metadata?.ontologyId ?? '')).find(id => /^motion:(nod|shake|tremble|sigh|recoil|jump-shock|lean-in|slump|step-in)$/.test(id))?.split(':')[1];
  const sfx = caps.find(h => h.category === 'audio-sfx' && h.metadata?.preset && !forbidden.includes(h.metadata.preset))?.metadata?.preset;
  const b1 = direction.beats[0];
  const hero = b1?.actors?.find(a => a.who === 'hero');
  if (motion && hero && !hero.motion) hero.motion = motion;
  if (sfx && b1) b1.sfx = sfx;
  return direction;
}

function mockDirectForCase(evalCase, input) {
  if (evalCase.id === 'AE01-continuity-rag-voice') {
    return applyRagSuggestions({
      version: 1,
      scene: 'S01',
      planId: 'EP02-S01',
      title: 'Chạm trán trên phố',
      location: 'street',
      persistStage: true,
      flatCamera: true,
      lockedStage: true,
      cast: ['hero', 'rival'],
      beats: [
        {
          ref: 'b1',
          _intent: 'Thiết lập toàn cảnh đường phố với Minh giữ bùa hộ mệnh',
          shot: 'wide',
          camera: 'drift',
          mood: 'tension',
          sfx: 'footsteps',
          props: [{ id: 'amulet1', prop: 'amulet', at: 620, height: 110 }],
          actors: [
            { who: 'hero', pose: '站立', face: '认真', at: 'left', flip: true },
            { who: 'rival', pose: '双手抱胸', face: '严肃', at: 'right' },
          ],
        },
        {
          ref: 'b2',
          _intent: 'Góc qua vai đẩy cận vào Phong cười lạnh đáp trả',
          shot: 'close',
          angle: 'ots',
          camera: 'push-in',
          speech: { who: 'rival', fromQuote: true },
          sfx: 'tension-hit',
          actors: [
            { who: 'hero', pose: '站立', face: '惊讶', at: 'keep' },
            { who: 'rival', pose: '双手抱胸', face: '冷笑', at: 'keep', motion: 'lean-in' },
          ],
        },
      ],
    }, input?.ragContext, { forbidden: evalCase.seriesBible?.forbiddenSfx ?? [] });
  }

  if (evalCase.id === 'AE02-multi-quote-dialogue') {
    return {
      version: 1,
      scene: 'S02',
      planId: 'EP02-S02',
      title: 'Đối đáp gay gắt',
      location: 'street',
      persistStage: true,
      flatCamera: true,
      lockedStage: true,
      cast: ['hero', 'rival', 'villager'],
      beats: [
        {
          ref: 'b1',
          cuts: [
            {
              _intent: 'Cắt trung vào Minh chỉ thẳng tay quát lớn',
              ratio: 0.5,
              shot: 'medium',
              camera: 'push-snap',
              speech: { who: 'hero', text: 'Tránh đường ra!' },
              actors: [
                { who: 'hero', pose: '指指点点', face: '愤怒', at: 'left', flip: true, speaking: 'excited' },
                { who: 'rival', pose: '双手抱胸', face: '严肃', at: 'right', faceTo: 'hero' },
              ],
            },
            {
              _intent: 'Đảo góc sang Phong cười lạnh thách thức lại',
              ratio: 0.5,
              shot: 'close',
              angle: 'reverse',
              camera: 'push-in',
              speech: { who: 'rival', text: 'Thử bước qua xem.' },
              actors: [
                { who: 'rival', pose: '双手抱胸', face: '冷笑', at: 'keep', speaking: 'calm' },
                { who: 'hero', pose: '站立', face: '愤怒', at: 'keep' },
              ],
            },
          ],
        },
        {
          ref: 'b2',
          _intent: 'Cảnh rộng kéo ra thấy dân làng đứng sững sờ quan sát',
          shot: 'wide',
          camera: 'pull-out',
          actors: [
            { who: 'villager', pose: '站立', face: '惊讶', at: 'center-right', emote: 'shock' },
          ],
        },
      ],
    };
  }

  if (evalCase.id === 'AE03-self-repair-climax') {
    const isRepair = Boolean(input.currentDirection && ((input.attempt ?? 1) >= 2 || (input.round ?? 1) >= 2));
    if (!isRepair) {
      // Deliberate defects: missing _intent on b1, narration fromQuote, and forbidden meme-horn SFX.
      return {
        version: 1,
        scene: 'S03',
        planId: 'EP02-S03',
        title: 'Phục kích rừng đêm',
        location: 'forest',
        persistStage: true,
        flatCamera: true,
        lockedStage: true,
        cast: ['hero', 'rival'],
        beats: [
          {
            ref: 'b1',
            shot: 'wide',
            camera: 'drift',
            speech: { who: 'hero', fromQuote: true },
            sfx: 'meme-horn',
            actors: [{ who: 'hero', pose: '站立', face: '认真', at: 'center' }],
          },
          {
            ref: 'b2',
            _intent: 'Minh giật mình quay lại quát trong bóng đêm',
            shot: 'close',
            camera: 'push-snap',
            speech: { who: 'hero', fromQuote: true },
            actors: [{ who: 'hero', pose: '站立', face: '惊讶', at: 'keep', motion: 'jump-shock' }],
          },
        ],
      };
    }
    return {
      patches: [
        {
          ref: 'b1',
          set: {
            _intent: 'Rừng đêm u tối, Minh cảnh giác quan sát bốn phía',
            mood: 'tension',
            camera: 'handheld',
            sfx: 'footsteps',
            actors: [
              { who: 'hero', pose: '站立', face: '认真', at: 'left', flip: true },
              { who: 'rival', pose: '双手抱胸', face: '严肃', at: 'right' },
            ],
          },
          remove: ['speech'],
        },
        {
          ref: 'b2',
          set: {
            _intent: 'Minh giật mình bật dậy quát lớn trước bóng tối',
            lines: 'focus',
            sfx: 'tension-hit',
            actors: [
              { who: 'hero', pose: '站立', face: '惊讶', at: 'keep', motion: 'jump-shock', speaking: 'excited' },
              { who: 'rival', pose: '双手抱胸', face: '冷笑', at: 'keep' },
            ],
          },
        },
      ],
    };
  }

  throw new Error(`No mock strategy defined for eval case ${evalCase.id}`);
}

function collectDirectionCorpus(direction) {
  return JSON.stringify(direction ?? {}).toLowerCase();
}

const GENERIC_SIGNALS = new Set(['left', 'right', 'center', 'true', 'false', 'wide', 'medium', 'close', 'near', 'mid', 'far', 'off', 'keep']);

/** Every concrete value a RAG hit suggests: all quoted values in its title ("a|b", "x" / "y", "leap-out-left|right"),
 *  continuity props, audio presets and ontology term names. Generic slot/shot words are dropped. */
export function extractRagSignals(ragContext) {
  if (!ragContext) return [];
  const signals = new Set();
  const add = v => { const t = String(v ?? '').trim().toLowerCase(); if (t.length >= 3 && !GENERIC_SIGNALS.has(t)) signals.add(t); };
  for (const tier of ['continuity', 'creative', 'capability']) {
    for (const item of ragContext[tier] ?? []) {
      for (const m of String(item.title ?? '').matchAll(/"([^"]+)"/g)) {
        let prefix = '';
        for (const part of m[1].split('|').map(p => p.trim())) {
          if (part.includes('-')) { prefix = part.slice(0, part.lastIndexOf('-') + 1); add(part); }
          else add(prefix ? prefix + part : part);
        }
      }
      for (const p of item.metadata?.props ?? []) add(p);
      if (item.metadata?.preset) add(item.metadata.preset);
      if (item.metadata?.ontologyId) add(String(item.metadata.ontologyId).split(':').slice(1).join(':'));
    }
  }
  return [...signals];
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A signal counts only as a whole JSON value/token, not as a substring of another name. */
const usesSignal = (corpus, sig) => new RegExp(`(?<![a-z0-9-])${escapeRe(sig)}(?![a-z0-9-])`).test(corpus);

/** Score Story Fidelity, Policy Compliance, and RAG Utilization on a finalized direction + guard/compile outcome. */
export function scoreAgentDirection({ evalCase, direction, composed, guard, compileOk, ragContext, useRag = true, outputSchema = null }) {
  const beats = Array.isArray(direction?.beats) ? direction.beats : [];
  const storyBeats = evalCase.storyBeats.scenes[0].beats;
  const corpus = collectDirectionCorpus(direction);
  const exp = evalCase.expectations ?? {};

  // 1. Story Fidelity (0..1)
  const storyChecks = [];
  const expectedRefs = storyBeats.map(b => b.id);
  const actualRefs = beats.map(b => b.ref);
  storyChecks.push(expectedRefs.every((id, idx) => actualRefs[idx] === id));
  for (const castAlias of exp.requiredCast ?? []) {
    storyChecks.push((direction?.cast ?? []).includes(castAlias));
  }
  for (const propAlias of exp.requiredProps ?? []) {
    storyChecks.push(corpus.includes(`"prop":"${propAlias.toLowerCase()}"`) || corpus.includes(`"${propAlias.toLowerCase()}"`));
  }
  for (const sb of storyBeats) {
    const dirBeat = beats.find(b => b.ref === sb.id);
    if (!dirBeat) { storyChecks.push(false); continue; }
    const quotedCount = (sb.dialogue ?? []).filter(d => d.quoted).length;
    if (quotedCount >= 2) {
      const cutSpeeches = (dirBeat.cuts ?? []).filter(c => c.speech && typeof c.speech === 'object' && typeof c.speech.text === 'string');
      storyChecks.push(!dirBeat.speech?.fromQuote && cutSpeeches.length >= 2);
    } else if (quotedCount === 1) {
      const hasSpeech = Boolean(dirBeat.speech || (dirBeat.cuts ?? []).some(c => c.speech));
      storyChecks.push(hasSpeech);
    } else {
      storyChecks.push(dirBeat.speech?.fromQuote !== true);
    }
  }
  const storyFidelity = storyChecks.length
    ? +(storyChecks.filter(Boolean).length / storyChecks.length).toFixed(3)
    : 1;

  // 2. Policy Compliance (0..1)
  const dirGuardErrors = guardDirection(direction ?? {}).errors;
  const composeErrors = composed?.errors ?? ['compose missing'];
  const guardErrors = guard?.errors ?? [];
  const forbidden = new Set((evalCase.seriesBible?.forbiddenSfx ?? []).map(s => String(s).toLowerCase()));
  const usedSfx = [];
  for (const b of beats) {
    for (const c of [b, ...(b.cuts ?? [])]) {
      const list = Array.isArray(c.sfx) ? c.sfx : c.sfx ? [c.sfx] : [];
      for (const s of list) usedSfx.push(String(typeof s === 'string' ? s : s?.preset ?? '').toLowerCase());
      for (const a of c.actors ?? []) if (a.enterSfx) usedSfx.push(String(a.enterSfx).toLowerCase());
    }
  }
  const hasForbiddenSfx = usedSfx.some(s => forbidden.has(s));
  const violatesVoiceOnly = Boolean(exp.voiceSfxOnly && (direction?.bgm || direction?.ambience));
  // structured outputs: the final direction must decode under the same schema the providers send
  const schemaErrors = outputSchema ? validateAgainstSchema(direction ?? {}, outputSchema) : [];
  const policyChecks = [
    schemaErrors.length === 0,
    dirGuardErrors.length === 0,
    composeErrors.length === 0,
    guardErrors.length === 0,
    Boolean(compileOk),
    !hasForbiddenSfx,
    !violatesVoiceOnly,
  ];
  const policyCompliance = +(policyChecks.filter(Boolean).length / policyChecks.length).toFixed(3);

  // 3. RAG Utilization (0..1)
  const ragSignals = useRag ? extractRagSignals(ragContext) : [];
  const ragMatched = ragSignals.filter(sig => usesSignal(corpus, sig));
  const ragUtilization = !useRag || ragSignals.length === 0
    ? 0
    : +Math.min(1, ragMatched.length / Math.min(4, ragSignals.length)).toFixed(3);

  const passed = storyFidelity === 1 && policyCompliance === 1;
  return {
    storyFidelity,
    policyCompliance,
    ragUtilization,
    ragSignalsTotal: ragSignals.length,
    ragMatched,
    schemaErrors,
    passed,
  };
}

/** Run all agent evaluation cases against `mock`, `gemini`, or `openai` provider. */
export async function runAgentEval({
  providerName = 'mock',
  model,
  repairModel,
  apiKey,
  baseUrl,
  useRag = true,
  maxRounds = 2,
  maxCostUsd = 5.0,
  cases = AGENT_EVAL_CASES,
  fetchImpl,
} = {}) {
  const workDir = mkdtempSync(join(tmpdir(), 'agent-eval-'));
  const budget = new BudgetTracker({ maxCostUsd, maxTotalCalls: Math.max(20, cases.length * (maxRounds + 2)) });
  const results = [];

  try {
    const dbPath = join(workDir, 'memory.sqlite');
    const db = openMemoryDb(dbPath);
    try {
      indexCreativeMemory(db);
      indexCapabilities(db);
      for (const c of cases) {
        for (const doc of c.continuityMemory ?? []) upsertDocument(db, doc);
      }
    } finally {
      db.close();
    }

    const mediaDir = join(workDir, 'media');
    mkdirSync(join(mediaDir, 'audio'), { recursive: true });

    for (const c of cases) {
      const caseDir = join(workDir, c.id);
      mkdirSync(caseDir, { recursive: true });
      const sceneStory = c.storyBeats.scenes[0];
      const timingLock = buildTimingLock(sceneStory);
      const timingPath = join(caseDir, 'timing-lock.json');
      writeJson(timingPath, timingLock);
      for (const b of sceneStory.beats) {
        writeFileSync(join(mediaDir, timingLock.beats[b.id].publicPath), 'EVAL_AUDIO');
      }

      const ragContext = useRag
        ? retrieveSceneContext(dbPath, {
          series: c.series,
          episode: c.episode,
          sceneText: sceneStory.beats.map(b => b.quote).join(' '),
          cast: Object.keys(EVAL_CASTING_LOCK.cast),
          location: c.locationKey,
          audioPolicy: c.seriesBible?.audioPolicy,
          excludePresets: c.seriesBible?.forbiddenSfx ?? [],
        })
        : null;

      const outputSchema = directorOutputSchema({ sceneId: c.sceneId, storyBeats: c.storyBeats, castingLock: EVAL_CASTING_LOCK });
      const briefMarkdown = renderBrief({
        sceneId: c.sceneId,
        episode: c.episode,
        series: c.series,
        storyBeats: c.storyBeats,
        castingLock: EVAL_CASTING_LOCK,
        timingLock,
        seriesBible: c.seriesBible,
        ragContext,
      });

      const ragSectionsPresent = briefMarkdown.includes('## 2d.')
        || briefMarkdown.includes('## 2e.')
        || briefMarkdown.includes('## 2f.');

      const provider = providerName === 'mock'
        ? resolveProvider({ provider: 'mock', model })
        : resolveProvider({ provider: providerName, model, repairModel, apiKey, baseUrl, fetchImpl });

      const directFn = providerName === 'mock'
        ? async input => {
          const out = mockDirectForCase(c, input);
          const isRepair = Boolean(input.currentDirection && ((input.attempt ?? 1) >= 2 || (input.round ?? 1) >= 2));
          const direction = isRepair ? applyDirectionPatches(input.currentDirection, out) : out;
          return {
            direction,
            usage: { inputTokens: Math.round(briefMarkdown.length / 4), outputTokens: 320 },
            durationMs: 1,
            model: model ?? 'mock-agent',
          };
        }
        : input => provider.directScene(input);

      const caseT0 = Date.now();
      let currentDirection = null;
      let composed = null;
      let guard = null;
      let compileOk = false;
      let compileError = null;
      let turns = 0;
      let guardFailureOnFirstTurn = false;
      let caseCost = 0;
      let caseInTokens = 0;
      let caseOutTokens = 0;

      for (let attempt = 1; attempt <= Math.max(1, maxRounds); attempt++) {
        budget.assertWithinBudget();
        turns = attempt;
        const guardErrors = attempt === 1
          ? []
          : [
            ...guardDirection(currentDirection).errors,
            ...(composed?.errors ?? []),
            ...(guard?.errors ?? []),
            ...(compileError ? [compileError] : []),
          ];

        const res = await directFn({
          briefMarkdown,
          ragContext,
          outputSchema,
          currentDirection,
          guardErrors,
          attempt,
          round: attempt,
        });
        currentDirection = res.direction;
        const call = budget.recordCall({
          role: attempt === 1 ? 'director' : 'director-repair',
          scene: c.id,
          model: res.model ?? model ?? providerName,
          inputTokens: res.usage?.inputTokens ?? 0,
          outputTokens: res.usage?.outputTokens ?? 0,
          durationMs: res.durationMs ?? 0,
        });
        caseCost = +(caseCost + call.costUsd).toFixed(6);
        caseInTokens += call.inputTokens;
        caseOutTokens += call.outputTokens;

        const dirGuard = guardDirection(currentDirection);
        composed = composePlan({
          direction: currentDirection,
          storyBeats: c.storyBeats,
          castingLock: EVAL_CASTING_LOCK,
          timingLock,
          paths: { timingLock: timingPath },
          config: {},
        });
        guard = composed.plan && !composed.errors.length
          ? guardScene({ plan: composed.plan, timingLock, castingLock: EVAL_CASTING_LOCK, seriesBible: c.seriesBible })
          : { errors: [], warnings: [], stats: {} };

        const forbidden = new Set((c.seriesBible?.forbiddenSfx ?? []).map(s => String(s).toLowerCase()));
        const sfxViolations = [];
        for (const b of currentDirection?.beats ?? []) {
          for (const cut of [b, ...(b.cuts ?? [])]) {
            const list = Array.isArray(cut.sfx) ? cut.sfx : cut.sfx ? [cut.sfx] : [];
            for (const s of list) {
              const name = String(typeof s === 'string' ? s : s?.preset ?? '').toLowerCase();
              if (forbidden.has(name)) sfxViolations.push(`forbidden sfx: ${name}`);
            }
          }
        }

        compileOk = false;
        compileError = null;
        const blockingCount = dirGuard.errors.length + composed.errors.length + guard.errors.length + sfxViolations.length;
        if (blockingCount === 0 && composed.plan) {
          try {
            const built = await buildScene(composed.plan, {
              catalog: EVAL_CATALOG,
              prepareSelections: EVAL_PREPARE_SELECTIONS,
              prepareAudioPreset: STUB_AUDIO_PRESET,
              mediaDirectory: mediaDir,
            });
            validatePlan(built.resolved ? composed.plan : composed.plan);
            compileOk = Boolean(built?.document && built.authoringOps > 0);
          } catch (err) {
            compileError = err.message;
          }
        }

        if (blockingCount === 0 && compileOk) break;
        if (attempt === 1) guardFailureOnFirstTurn = true;
      }

      const scores = scoreAgentDirection({
        evalCase: c,
        direction: currentDirection,
        composed,
        guard,
        compileOk,
        ragContext,
        useRag,
        outputSchema,
      });

      const repaired = guardFailureOnFirstTurn && turns >= 2 && scores.passed;
      const errors = [
        ...guardDirection(currentDirection ?? {}).errors,
        ...(composed?.errors ?? []),
        ...(guard?.errors ?? []),
        ...(compileError ? [compileError] : []),
      ];

      results.push({
        id: c.id,
        title: c.title,
        passed: scores.passed,
        compileOk,
        turns,
        repaired,
        storyFidelity: scores.storyFidelity,
        policyCompliance: scores.policyCompliance,
        ragUtilization: scores.ragUtilization,
        ragSectionsPresent,
        ragMatched: scores.ragMatched,
        schemaErrors: scores.schemaErrors,
        errorsCount: errors.length,
        warningsCount: (guard?.warnings ?? []).length,
        errors,
        warnings: guard?.warnings ?? [],
        tokens: { input: caseInTokens, output: caseOutTokens },
        costUsd: caseCost,
        durationMs: Date.now() - caseT0,
      });
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }

  const passedCount = results.filter(r => r.passed).length;
  const compilePassed = results.filter(r => r.compileOk).length;
  const repairedCount = results.filter(r => r.repaired).length;
  const avg = key => results.length
    ? +(results.reduce((s, r) => s + r[key], 0) / results.length).toFixed(3)
    : 0;

  return {
    version: 1,
    generatedAt: nowIso(),
    mode: 'agent',
    provider: providerName,
    model: model ?? (providerName === 'mock' ? 'mock-agent' : 'default'),
    useRag,
    summary: {
      casesTotal: results.length,
      casesPassed: passedCount,
      passRate: results.length ? +(passedCount / results.length).toFixed(3) : 1,
      compilePassed,
      repairedCount,
      avgStoryFidelity: avg('storyFidelity'),
      avgPolicyCompliance: avg('policyCompliance'),
      avgRagUtilization: avg('ragUtilization'),
      totalCalls: budget.totalCalls,
      inputTokens: budget.inputTokens,
      outputTokens: budget.outputTokens,
      estimatedCostUsd: budget.estimatedCostUsd,
    },
    results,
  };
}

/** Compare current agent eval report against a saved baseline report. */
export function compareAgentEval(current, baseline) {
  if (!baseline || current?.mode !== 'agent' || baseline?.mode !== 'agent') return null;
  const prevMap = new Map((baseline.results ?? []).map(r => [r.id, r]));
  const regressedCases = [], improvedCases = [];
  for (const cur of current.results ?? []) {
    const prev = prevMap.get(cur.id);
    if (!prev) continue;
    if (prev.passed && !cur.passed) regressedCases.push(cur.id);
    else if (!prev.passed && cur.passed) improvedCases.push(cur.id);
  }
  return {
    passRateDelta: +(current.summary.passRate - baseline.summary.passRate).toFixed(3),
    storyFidelityDelta: +(current.summary.avgStoryFidelity - baseline.summary.avgStoryFidelity).toFixed(3),
    policyComplianceDelta: +(current.summary.avgPolicyCompliance - baseline.summary.avgPolicyCompliance).toFixed(3),
    ragUtilizationDelta: +(current.summary.avgRagUtilization - baseline.summary.avgRagUtilization).toFixed(3),
    costDeltaUsd: +(current.summary.estimatedCostUsd - baseline.summary.estimatedCostUsd).toFixed(6),
    regressedCases,
    improvedCases,
  };
}

export function formatAgentEvalReport(report, comparison = null) {
  const s = report.summary;
  const lines = [
    `# Agent Eval Report · ${report.provider} (${report.model}) · RAG=${report.useRag ? 'ON' : 'OFF'}`,
    '',
    `- **Cases:** ${s.casesPassed}/${s.casesTotal} pass (${Math.round(s.passRate * 100)}%) · **Compile:** ${s.compilePassed}/${s.casesTotal} · **Self-repaired:** ${s.repairedCount}`,
    `- **Averages:** Story Fidelity=${s.avgStoryFidelity} · Policy Compliance=${s.avgPolicyCompliance} · RAG Utilization=${s.avgRagUtilization}`,
    `- **Budget:** ${s.totalCalls} calls · in=${s.inputTokens} tok · out=${s.outputTokens} tok · est=\$${s.estimatedCostUsd.toFixed(6)}`,
    '',
    '| Case | Pass | Turns | Fidelity | Policy | RAG | Cost (\$) | Time |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const r of report.results) {
    lines.push(`| ${r.id} | ${r.passed ? 'PASS' : 'FAIL'} | ${r.turns}${r.repaired ? ' (repaired)' : ''} | ${r.storyFidelity} | ${r.policyCompliance} | ${r.ragUtilization} | ${r.costUsd.toFixed(6)} | ${r.durationMs}ms |`);
    for (const err of r.errors) lines.push(`  - error: ${err}`);
  }
  if (comparison) {
    lines.push('', `## So sánh baseline: passRateDelta=${comparison.passRateDelta}, fidelityDelta=${comparison.storyFidelityDelta}, policyDelta=${comparison.policyComplianceDelta}, ragDelta=${comparison.ragUtilizationDelta}`);
    if (comparison.regressedCases.length) lines.push(`- Tụt hạng: ${comparison.regressedCases.join(', ')}`);
    if (comparison.improvedCases.length) lines.push(`- Cải thiện: ${comparison.improvedCases.join(', ')}`);
  }
  return lines.join('\n');
}

export async function main({ flags }, { log = console.log } = {}) {
  const useRag = !flags['no-rag'];
  const report = await runAgentEval({
    providerName: typeof flags.provider === 'string' ? flags.provider : 'mock',
    model: typeof flags.model === 'string' ? flags.model : undefined,
    repairModel: typeof flags['repair-model'] === 'string' ? flags['repair-model'] : undefined,
    useRag,
    maxRounds: flags['max-rounds'] ? Number(flags['max-rounds']) : 2,
    maxCostUsd: flags['max-cost'] ? Number(flags['max-cost']) : 5.0,
  });
  const baseline = flags.compare ? readJson(resolve(String(flags.compare)), null) : null;
  const comparison = compareAgentEval(report, baseline);
  if (flags.out) writeJson(resolve(String(flags.out)), report);
  log(flags.json ? JSON.stringify({ report, comparison }, null, 2) : formatAgentEvalReport(report, comparison));
  if (report.summary.casesPassed < report.summary.casesTotal) process.exitCode = 1;
  return { report, comparison };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await runCli(args => main(args));
}
