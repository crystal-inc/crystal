import { nextJsConfig } from '@repo/eslint-config/next-js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';

export default defineConfig([
  ...nextJsConfig,
  globalIgnores(['dist/**']),
  {
    files: ['scripts/**'],
    languageOptions: { globals: globals.node },
  },
]);
