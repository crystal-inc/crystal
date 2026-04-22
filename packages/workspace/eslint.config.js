import { config } from '@repo/eslint-config/base';

export default [
  ...config,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
    },
  },
];
