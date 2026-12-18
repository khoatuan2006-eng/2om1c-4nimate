import { resolve } from 'node:path';
import { editorRoot } from '../../workspace-paths.mjs';

export const dataRoot = process.env.EDITOR_DATA_DIR
  ? resolve(process.env.EDITOR_DATA_DIR)
  : resolve(editorRoot, 'data');
export const mediaRoot = resolve(dataRoot, 'media');
export const jobsRoot = resolve(dataRoot, 'jobs');
