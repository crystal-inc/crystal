import { statSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  assertNativeE2EArtifact,
  resolveNativeE2EArtifact,
  type NativeE2EArtifactValidationDeps,
} from '../../../apps/native/scripts/build/native.ts';

import { repoRoot } from './paths.ts';

export const NATIVE_E2E_ARTIFACT = resolveNativeE2EArtifact(repoRoot);
export const NATIVE_E2E_PROFILE = NATIVE_E2E_ARTIFACT.profile;
export const NATIVE_E2E_APP_BUNDLE_PATH = NATIVE_E2E_ARTIFACT.appBundlePath;
export const NATIVE_E2E_APP_EXECUTABLE_PATH = resolve(
  NATIVE_E2E_APP_BUNDLE_PATH,
  'Contents',
  'MacOS',
  'Crystal',
);
const nativeTargetRoot = resolve(
  repoRoot,
  'apps',
  'native',
  'src-tauri',
  'target',
);
const localBundleExecutable = (buildKind: 'debug' | 'release'): string =>
  resolve(
    nativeTargetRoot,
    buildKind,
    'bundle',
    'macos',
    'Crystal.app',
    'Contents',
    'MacOS',
    'Crystal',
  );

/**
 * Exact same-worktree binaries that can carry the generated E2E bundle ID.
 * A running dev artifact otherwise makes Appium Mac2's bundle lookup ambiguous.
 */
export const NATIVE_E2E_OWNED_EXECUTABLE_PATHS = [
  NATIVE_E2E_APP_EXECUTABLE_PATH,
  localBundleExecutable('debug'),
  localBundleExecutable('release'),
] as const;

interface NativeArtifactStat {
  readonly isFile: () => boolean;
  readonly isDirectory: () => boolean;
}

export interface NativeE2EArtifactValidationOptions extends NativeE2EArtifactValidationDeps {
  readonly stat?: (path: string) => NativeArtifactStat;
}

export function assertPackagedNativeBundle({
  readFile,
  stat = statSync,
}: Readonly<NativeE2EArtifactValidationOptions> = {}): string {
  let artifactStat: NativeArtifactStat;
  try {
    artifactStat = stat(NATIVE_E2E_APP_BUNDLE_PATH);
  } catch {
    throw new Error(
      `Native E2E bundle was not found at ${NATIVE_E2E_APP_BUNDLE_PATH}. Build it first with \`pnpm e2e:build:macos\`.`,
    );
  }
  if (!artifactStat.isDirectory()) {
    throw new Error(
      `Native E2E bundle at ${NATIVE_E2E_APP_BUNDLE_PATH} must be a directory bundle. Rebuild it with \`pnpm e2e:build:macos\`.`,
    );
  }
  assertNativeE2EArtifact(NATIVE_E2E_ARTIFACT, { readFile });
  return NATIVE_E2E_APP_BUNDLE_PATH;
}
