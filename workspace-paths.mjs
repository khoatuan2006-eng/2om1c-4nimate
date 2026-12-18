import { resolve } from 'node:path';

// Disk locations shared by the four blocks. Keep the existing local stores in place.
export const workflowRoot = resolve(import.meta.dirname, 'story_workflow_ui');
export const editorRoot = resolve(workflowRoot, 'visual-editor');
export const preproductionRoot = resolve(workflowRoot, 'preproduction');
export const scratchRoot = resolve(workflowRoot, 'scratch');
export const audioLibraryRoot = resolve(workflowRoot, 'audio-library');
