import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import type { PlatformTarget } from '../../packages/tooling/platform-resolution/src/index';

export const nativePlatformTarget: PlatformTarget = { host: 'tauri' };

// Match the HarfBuzz build used by web capture. The package does not export its WASM file.
export const harfbuzzjsDist = dirname(
  createRequire(
    resolve(__dirname, '../../packages/web-capture/package.json'),
  ).resolve('harfbuzzjs'),
);
