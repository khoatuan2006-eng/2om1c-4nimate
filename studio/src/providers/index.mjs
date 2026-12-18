// Lazy imports keep provider startup out of preview-only requests.
export const ttsService = () => import('./tts.service.mjs');
export const ttsProviders = () => import('./tts-providers.service.mjs');
export const voiceRegistry = () => import('./voice-registry.service.mjs');
export const geminiService = () => import('./gemini.service.mjs');
