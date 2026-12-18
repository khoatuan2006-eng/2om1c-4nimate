import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createRequire, registerHooks } from 'node:module';

const root = resolve(import.meta.dirname, '../../..');
const { parse } = createRequire(join(root, 'motion_intro/package.json'))('@babel/parser');
const blocks = ['agent', 'studio', 'assets', 'projects'];

test('the field contract shared with Agent is standalone', async () => {
  const hooks = registerHooks({
    resolve(name, context, next) {
      assert.ok(!context.parentURL?.includes('/plan-fields.mjs?check-isolation'), 'Field contract imports ' + name);
      return next(name, context);
    },
  });
  try {
    const fields = await import('../../../studio/src/scene-compiler/plan-fields.mjs?check-isolation');
    assert.equal(fields.misplacedFieldLevel('stage', 'cut'), 'plan');
  } finally {
    hooks.deregister();
  }
});

test('schema validation, catalog text and media paths load without SQLite', async () => {
  const hooks = registerHooks({
    resolve(name, context, next) {
      assert.notEqual(name, 'node:sqlite', 'Unexpected database dependency in ' + context.parentURL);
      return next(name, context);
    },
  });
  try {
    await import('../../../studio/src/scene-compiler/validate.mjs');
    await import('../../../studio/src/audio-presets.mjs');
    await import('../../../assets/src/semantic-catalog.mjs');
    await import('../../../projects/src/data-paths.mjs');
  } finally {
    hooks.deregister();
  }
});

function* sources(node) {
  if (!node || typeof node !== 'object') return;
  if (node.source?.type === 'StringLiteral') yield node.source;
  if (node.callee?.type === 'Import' || node.callee?.name === 'require') {
    if (node.arguments[0]?.type === 'StringLiteral') yield node.arguments[0];
  }
  for (const child of Object.values(node)) yield* sources(child);
}

for (const block of blocks) {
  test(block + ' runtime imports do not depend on the launcher or Agent tools', () => {
    const base = join(root, block, 'src');
    const violations = [];
    for (const name of readdirSync(base, { recursive: true })) {
      if (!/\.(mjs|tsx?|jsx?)$/.test(name) || /\.(local|test)\./.test(name)) continue;
      const file = join(base, name);
      const ast = parse(readFileSync(file, 'utf8'), {
        sourceType: 'module',
        plugins: ['jsx', 'typescript', 'importAttributes'],
      });
      for (const { value, loc } of sources(ast.program)) {
        if (!value.startsWith('.')) continue;
        const target = resolve(dirname(file), value);
        const owner = relative(root, target).split(sep)[0];
        const code = /\.(mjs|tsx?|jsx?)$/.test(value) || !/\.[^/]+$/.test(value);
        // Only offline diagnostic CLIs consume Agent benchmarks.
        const diagnostic = /^(layout|rhythm|sound|typography)[/\\]cli\.mjs$/.test(name);
        if (
          (owner === 'story_workflow_ui' && code) ||
          (owner === 'agent' && block !== 'agent' && !diagnostic)
        ) {
          violations.push(name + ':' + loc.start.line + ' → ' + value);
        }
      }
    }
    assert.deepEqual(violations, []);
  });
}
