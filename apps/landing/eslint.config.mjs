import { nextJsConfig } from '@repo/eslint-config/next-js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';

export default defineConfig([
  ...nextJsConfig,
  globalIgnores(['dist/**', '.cloudflare/**']),
  {
    // Run by node, not turbo, and drive a browser page: both sets of globals.
    files: ['scripts/**', 'scenes/**/*.{mjs,jsx}'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: { 'turbo/no-undeclared-env-vars': 'off' },
  },
  {
    // The landing deploys to Cloudflare Workers through Vinext, with no
    // Next image optimizer behind <Image />. Its images are files already
    // sized for where they show (captures, icons, figures), drawn with
    // their width and height so nothing shifts as they load.
    rules: { '@next/next/no-img-element': 'off' },
  },
  {
    // A link that opens a new tab names rel="noopener"; it keeps the
    // referrer, so the sites we link to see the visit came from Crystal.
    rules: {
      'react/jsx-no-target-blank': ['warn', { allowReferrer: true }],
    },
  },
]);
