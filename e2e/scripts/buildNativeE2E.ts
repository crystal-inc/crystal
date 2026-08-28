import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import {
  assertPackagedNativeBundle,
  nativeE2EInfoPlist,
  NATIVE_APP_BUNDLE_ID,
  NATIVE_E2E_APP_BUNDLE_PATH,
} from '../config/nativeAppBundle.ts';
import {
  assertNativeAppDataIsolation,
  NATIVE_E2E_APP_DATA,
} from '../config/nativeAppDataIsolation.ts';
import {
  packagedAppPath,
  MACOS_TARGET,
} from '../harness/core/runtime/target.ts';
import { repoRoot } from '../config/paths.ts';

const nativeRoot = resolve(repoRoot, 'apps/native');
const tauriRoot = resolve(nativeRoot, 'src-tauri');
const e2eOverlay = JSON.parse(
  readFileSync(resolve(tauriRoot, 'tauri.e2e.conf.json'), 'utf8'),
) as Record<string, unknown>;

function run(command: string, args: readonly string[], cwd: string): void {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
  });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with status ${String(result.status)}`);
  }
}

assertNativeAppDataIsolation(NATIVE_E2E_APP_DATA);
const appBundlePath = packagedAppPath(MACOS_TARGET, { mode: 'debug' });
const pluginHostBundlePath = resolve(
  NATIVE_E2E_APP_BUNDLE_PATH,
  'Contents',
  'XPCServices',
  'CrystalPluginHost.xpc',
);
const pluginHostEntitlements = resolve(
  repoRoot,
  'packages',
  'plugins',
  'plugin-runtime-native',
  'macos',
  'plugin-host.entitlements',
);
const generatedRoot = resolve(tauriRoot, 'target', 'e2e');
const e2eInfoPlist = resolve(generatedRoot, 'Info.plist');
mkdirSync(generatedRoot, { recursive: true });
writeFileSync(e2eInfoPlist, nativeE2EInfoPlist(NATIVE_E2E_APP_DATA));
const nativeE2EConfig = {
  ...e2eOverlay,
  bundle: {
    ...(e2eOverlay.bundle as Record<string, unknown> | undefined),
    macOS: {
      ...((e2eOverlay.bundle as { macOS?: Record<string, unknown> } | undefined)
        ?.macOS ?? {}),
      infoPlist: e2eInfoPlist,
    },
  },
};
run('pnpm', ['build:e2e'], nativeRoot);
rmSync(appBundlePath, { force: true, recursive: true });
run(
  'cargo',
  [
    'tauri',
    'build',
    '--debug',
    '--no-sign',
    '--features',
    'e2e-runtime',
    '--config',
    JSON.stringify(nativeE2EConfig),
  ],
  tauriRoot,
);
rmSync(NATIVE_E2E_APP_BUNDLE_PATH, { force: true, recursive: true });
mkdirSync(resolve(NATIVE_E2E_APP_BUNDLE_PATH, '..'), { recursive: true });
cpSync(appBundlePath, NATIVE_E2E_APP_BUNDLE_PATH, { recursive: true });
run('xattr', ['-c', '-r', NATIVE_E2E_APP_BUNDLE_PATH], tauriRoot);
run(
  'codesign',
  [
    '--force',
    '--sign',
    '-',
    '--entitlements',
    pluginHostEntitlements,
    pluginHostBundlePath,
  ],
  tauriRoot,
);
run(
  'codesign',
  ['--force', '--sign', '-', NATIVE_E2E_APP_BUNDLE_PATH],
  tauriRoot,
);
run(
  'codesign',
  [
    '--verify',
    '--strict',
    '--test-requirement',
    '=entitlement["com.apple.security.app-sandbox"] exists',
    pluginHostBundlePath,
  ],
  tauriRoot,
);
run(
  'codesign',
  ['--verify', '--deep', '--strict', NATIVE_E2E_APP_BUNDLE_PATH],
  tauriRoot,
);
assertPackagedNativeBundle(
  NATIVE_E2E_APP_BUNDLE_PATH,
  NATIVE_APP_BUNDLE_ID,
  NATIVE_E2E_APP_DATA,
);
