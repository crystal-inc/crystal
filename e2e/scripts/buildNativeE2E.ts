import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import {
  assertNativeAppIsolation,
  NATIVE_E2E_ISOLATION,
  nativeE2ETauriConfig,
} from '../config/nativeAppIsolation.ts';
import { repoRoot } from '../config/paths.ts';

const nativeRoot = resolve(repoRoot, 'apps/native');
const tauriRoot = resolve(nativeRoot, 'src-tauri');
const e2eOverlay = JSON.parse(
  readFileSync(resolve(tauriRoot, 'tauri.e2e.conf.json'), 'utf8'),
) as Record<string, unknown>;

function run(command: string, args: readonly string[], cwd: string): void {
  const result = spawnSync(command, args, {
    cwd,
    env: {
      ...process.env,
      CRYSTAL_E2E_BUNDLE_ID: NATIVE_E2E_ISOLATION.bundleId,
    },
    stdio: 'inherit',
  });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with status ${String(result.status)}`);
  }
}

assertNativeAppIsolation(NATIVE_E2E_ISOLATION);
run('pnpm', ['build:e2e'], nativeRoot);
run(
  'cargo',
  [
    'tauri',
    'build',
    '--debug',
    '--features',
    'e2e-runtime',
    '--config',
    JSON.stringify(nativeE2ETauriConfig(e2eOverlay, NATIVE_E2E_ISOLATION)),
  ],
  tauriRoot,
);
