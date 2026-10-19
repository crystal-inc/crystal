import { config } from '@repo/eslint-config/react-internal';

export default [
  {
    ignores: [
      'src-tauri/target/**',
      'src-tauri/resources/local-ai/**',
      // Build output of `pnpm --filter @repo/web-capture build:bundle`.
      'src-tauri/src/browser/webCapture.js',
    ],
  },
  ...config,
  {
    // These release entrypoints run directly in CI, outside Turbo's task cache.
    files: [
      'scripts/release/distributeMacos.ts',
      'scripts/ci/publishRelease.ts',
    ],
    rules: { 'turbo/no-undeclared-env-vars': 'off' },
  },
];
