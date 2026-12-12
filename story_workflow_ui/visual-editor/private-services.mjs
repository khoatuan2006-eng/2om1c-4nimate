// Private provider services live in backend/services/ (gitignored: voice and model provider APIs). Studio loads them on
// first use, so every Studio module still imports on a clean checkout (CI, a new machine); only a call that really
// needs a provider fails, with a message that says which one is missing.
const lazy = (specifier, label) => {
  let loading;
  // A runtime URL: the Vite config bundle must not try to include these files.
  return () => (loading ??= import(/* @vite-ignore */ new URL(specifier, import.meta.url).href).catch(error => {
    loading = undefined;
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    throw Object.assign(Error(`${label} chưa có trên máy này (${specifier} nằm ngoài git).`), { code: 'PRIVATE_SERVICE_MISSING', cause: error });
  }));
};

export const ttsService = lazy('../backend/services/tts.service.mjs', 'Dịch vụ TTS');
export const ttsProviders = lazy('../backend/services/tts-providers.service.mjs', 'Bộ điều phối TTS');
export const voiceRegistry = lazy('../backend/services/voice-registry.service.mjs', 'Danh sách giọng đọc');
export const geminiService = lazy('../backend/services/gemini.service.mjs', 'Dịch vụ Gemini');
