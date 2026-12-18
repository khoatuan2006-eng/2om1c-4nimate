export default [
  {
    ignores: ['**/*.local.*', '**/node_modules/**'],
  },
  {
    files: ['{agent,studio,assets,projects}/src/**/*.mjs', 'workspace-paths.mjs'],
    rules: {
      'no-dupe-args': 'error',
      'no-dupe-class-members': 'error',
      'no-duplicate-imports': 'error',
      'no-unreachable': 'error',
      'no-unexpected-multiline': 'error',
    },
  },
];
