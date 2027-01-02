import globals from 'globals';
import { config as base } from './base.js';

/**
 * Node programs: command-line tools, scripts and test harnesses. The shared
 * base, with Node's globals in plain JavaScript, where no type check knows them.
 *
 * @type {import("eslint").Linter.Config[]}
 */
export const config = [
  ...base,
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: { globals: globals.node },
  },
  {
    rules: {
      // A program reads its environment when it runs, never in a build whose
      // result Turbo caches, so there is nothing to declare in `turbo.json`.
      'turbo/no-undeclared-env-vars': 'off',
      // `catch {}` says that a failed cleanup is fine to ignore.
      'no-empty': ['warn', { allowEmptyCatch: true }],
    },
  },
];

export default config;
