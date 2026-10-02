import { config } from '@repo/eslint-config/react-internal';

export default [
  { ignores: ['src-tauri/target/**', 'src-tauri/resources/local-ai/**'] },
  ...config,
  {
    // These release entrypoints run directly in CI, outside Turbo's task cache.
    files: [
      'scripts/build/distributeMacos.ts',
      'scripts/build/publishRelease.ts',
    ],
    rules: { 'turbo/no-undeclared-env-vars': 'off' },
  },
];
