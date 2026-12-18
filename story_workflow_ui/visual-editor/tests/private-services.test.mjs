import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { geminiService, ttsProviders, ttsService, voiceRegistry } from '../private-services.mjs';

const contracts = [
  ['gemini', geminiService, ['getEffectiveApiKey', 'callGeminiWorker', 'callGeminiVisionWorker']],
  ['tts', ttsService, ['generateCueAudio']],
  ['tts-providers', ttsProviders, ['dispatchTtsGeneration']],
  ['voice-registry', voiceRegistry, ['getVoiceById']],
];

for (const [name, load, methods] of contracts) {
  test('Studio private adapter · ' + name, async t => {
    const path = new URL('../../backend/services/' + name + '.service.mjs', import.meta.url);
    if (!existsSync(path)) {
      await assert.rejects(load(), { code: 'PRIVATE_SERVICE_MISSING' });
      return t.skip('Private adapter absent on this checkout');
    }
    const api = await load();
    for (const key of methods) assert.equal(typeof api[key], 'function', key);
    if (name === 'voice-registry') {
      assert.ok(Array.isArray(api.VOICE_REGISTRY));
      assert.ok(api.DEFAULT_VOICE_ID);
    }
  });
}
