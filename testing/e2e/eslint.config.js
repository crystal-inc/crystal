import { config as node } from '@repo/eslint-config/node';
import globals from 'globals';

export default [
  ...node,
  {
    // Part of it runs in the page (`browser.execute`).
    files: ['scripts/resumableSyncBrowser.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    rules: {
      // `if (false)` holds calls only the type check reads, and a poll loops
      // until it breaks.
      'no-constant-condition': 'off',
    },
  },
];
