import test from 'node:test';
import assert from 'node:assert/strict';
import { geminiService, ttsProviders, ttsService, voiceRegistry } from '../providers/index.mjs';

const contracts = [
  ['gemini', geminiService, ['getEffectiveApiKey', 'callGeminiWorker', 'callGeminiVisionWorker']],
  ['tts', ttsService, ['generateCueAudio']],
  ['tts-providers', ttsProviders, ['dispatchTtsGeneration']],
  ['voice-registry', voiceRegistry, ['getVoiceById']],
];

import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { registerHooks } from 'node:module';
import { removeTestFolder } from '../test-runtime.mjs';

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'doyin-editor-test-'));
  t.after(() => removeTestFolder(dir));
  return dir;
}

test('Studio starts and loads providers with Asset Hub imports blocked', async (t) => {
  const dir = await folder(t);
  const old = process.env.EDITOR_DATA_DIR;
  process.env.EDITOR_DATA_DIR = dir;
  t.after(() => {
    if (old === undefined) delete process.env.EDITOR_DATA_DIR;
    else process.env.EDITOR_DATA_DIR = old;
  });
  const attempts = [];
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const url =
        context.parentURL && /^[./]|^file:/.test(specifier)
          ? new URL(specifier, context.parentURL).href
          : specifier;
      if (/\/(backend|legacy|frontend)\//.test(url)) {
        attempts.push(url);
        throw Error('Asset Hub disabled');
      }
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  await import('../editor-api.mjs');
  await import('../agent-runtime/production.mjs');
  const { loadDiscoveryProvider } = await import('../providers/discovery.mjs');
  const provider = await loadDiscoveryProvider();
  assert.equal(typeof provider.fetchExternalCandidates, 'function');
  await Promise.all(contracts.map(([, load]) => load()));
  assert.deepEqual(attempts, []);
});

for (const [name, load, methods] of contracts) {
  test('Studio provider · ' + name, async () => {
    const api = await load();
    for (const key of methods) assert.equal(typeof api[key], 'function', key);
    if (name === 'voice-registry') {
      assert.ok(Array.isArray(api.VOICE_REGISTRY));
      assert.ok(api.DEFAULT_VOICE_ID);
    }
  });
}

test('Studio TTS measures an offline WAV with ffprobe and reuses equivalent settings', async (t) => {
  const root = await folder(t);
  const { generateCueAudio } = await ttsService();
  const cue = { cueId: 'test', sceneId: 'S01', text: 'Xin chào', providerSettings: { a: 1, b: 2 } };
  let calls = 0;
  const options = {
    outputRoot: root,
    remotionOutputRoot: root,
    dispatch: async ({ outputFile }) => {
      calls++;
      const wav = Buffer.alloc(44 + 16000);
      wav.write('RIFF');
      wav.writeUInt32LE(wav.length - 8, 4);
      wav.write('WAVEfmt ', 8);
      wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20);
      wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(8000, 24);
      wav.writeUInt32LE(16000, 28);
      wav.writeUInt16LE(2, 32);
      wav.writeUInt16LE(16, 34);
      wav.write('data', 36);
      wav.writeUInt32LE(16000, 40);
      await writeFile(outputFile, wav);
    },
  };
  const first = await generateCueAudio(cue, options);
  const replay = await generateCueAudio({ ...cue, providerSettings: { b: 2, a: 1 } }, options);
  assert.equal(first.durationSec, 1);
  assert.equal(replay.cacheHit, true);
  assert.equal(first.cacheKey, replay.cacheKey);
  assert.equal(calls, 1);
});

test('Gemini text and image requests are JSON and keep credentials out of URLs', async (t) => {
  const root = await folder(t);
  const env = { ...process.env };
  process.env.KEYS_FILE_PATH = join(root, 'absent');
  process.env.GEMINI_API_KEY = 'offline-test-only';
  t.after(() => {
    for (const k of ['KEYS_FILE_PATH', 'GEMINI_API_KEY']) {
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
  });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).search, '');
    assert.equal(options.headers['x-goog-api-key'], 'offline-test-only');
    requests.push(JSON.parse(options.body));
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] });
  });
  const api = await geminiService();
  assert.deepEqual(await api.callGeminiWorker('text', 'instructions'), { ok: true });
  await api.callGeminiVisionWorker('vision', [{ mimeType: 'image/png', base64: 'YWJj' }]);
  assert.equal(requests[0].systemInstruction.parts[0].text, 'instructions');
  assert.deepEqual(requests[1].contents[0].parts[1].inlineData, { mimeType: 'image/png', data: 'YWJj' });
});

test('Local discovery accepts only indexed PSDs inside the configured archive', async (t) => {
  const dir = await folder(t);
  const rootDir = join(dir, 'archive');
  await mkdir(rootDir);
  const path = join(rootDir, '古书卷轴.psd');
  const outside = join(dir, 'other.psd');
  await writeFile(path, 'fixture');
  await writeFile(outside, 'fixture');
  const { PsdArchiveIndex } = await import('../psd-archive.mjs');
  const { indexedSource, localDiscovery } = await import('../providers/discovery.mjs');
  const archive = new PsdArchiveIndex(':memory:', { rootDir });
  try {
    const id = indexedSource(archive, path);
    const found = await localDiscovery.fetchExternalCandidates(['古书卷轴'], 'prop', {}, archive);
    assert.equal(found.candidates.find(c => c.remoteId === id)?.picUrl, '/api/psd-archive/thumb?id=' + id);
    assert.throws(() => indexedSource(archive, outside), /ngoài kho/);
    const later = join(rootDir, 'later.psd');
    await writeFile(later, 'fixture');
    assert.throws(() => indexedSource(archive, later), /lập chỉ mục/);
  } finally {
    archive.close();
  }
});
