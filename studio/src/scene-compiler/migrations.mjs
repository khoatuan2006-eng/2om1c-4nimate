import { PLAN_VERSION } from '../composition/ir-versions.mjs';
import { fail } from './context.mjs';

function moveCaptionSettings(plan) {
  const { captionStyle, hideSubtitles, ...rest } = plan;
  if (captionStyle === undefined && hideSubtitles === undefined) return rest;
  if (rest.captions !== undefined) fail('dùng captions hoặc captionStyle/hideSubtitles, tránh khai báo đồng thời');
  return {
    ...rest,
    captions: {
      ...(captionStyle !== undefined ? { style: captionStyle } : {}),
      ...(hideSubtitles !== undefined ? { hidden: hideSubtitles } : {}),
    },
  };
}

const migrations = new Map([[1, plan => ({ ...moveCaptionSettings(plan), version: 2 })]]);

/** Normalize a Scene Plan for internal use. The input remains the source of saved plan identity. */
export function migrateScenePlan(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      (!migrations.has(input.version) && input.version !== PLAN_VERSION)) {
    fail(`cần version 1 đến ${PLAN_VERSION}`);
  }
  let plan = input;
  const warnings = [];
  while (plan.version < PLAN_VERSION) plan = migrations.get(plan.version)(plan);
  if (input.version !== plan.version) warnings.push(`plan v${input.version}, đã nâng lên v${plan.version}`);
  // Keep the old keys accepted in v2 during the deprecation window.
  if (input.captionStyle !== undefined || input.hideSubtitles !== undefined) {
    if (input.version === PLAN_VERSION) plan = moveCaptionSettings(plan);
    warnings.push('captionStyle/hideSubtitles đã cũ, dùng captions.style/captions.hidden với plan v2');
  }
  return { plan, warnings };
}
