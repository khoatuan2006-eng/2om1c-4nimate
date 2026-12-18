export * from '../../studio/src/sfx-generator.mjs';
import * as api from '../../studio/src/sfx-generator.mjs';
if (import.meta.main) await api.runCommand();
