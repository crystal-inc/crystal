import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const NORMAL_CRYSTAL_BUNDLE_ID = 'com.crystal.design';
const PRIVATE_APP_DATA_ROOT = resolve(tmpdir(), 'crystal-e2e-app-data');

export interface NativeAppIsolation {
  readonly bundleId: string;
  readonly appDataPath: string;
  readonly workspaceDigest: string;
}

function worktreeSlug(workspaceRoot: string): string {
  const slug = basename(resolve(workspaceRoot))
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug === '' ? 'worktree' : slug;
}

export function assertNativeAppIsolation(
  isolation: Readonly<NativeAppIsolation>,
): void {
  if (isolation.bundleId === NORMAL_CRYSTAL_BUNDLE_ID) {
    throw new Error(
      'Native E2E must never use the normal Crystal bundle identity',
    );
  }
  const bundleMatch =
    /^com\.crystal\.e2e\.([a-z0-9-]+)\.([a-f0-9]{12})$/.exec(
      isolation.bundleId,
    );
  if (bundleMatch === null) {
    throw new Error('Native E2E bundle identity is not worktree-private');
  }
  if (!/^[a-f0-9]{12}$/.test(isolation.workspaceDigest)) {
    throw new Error('Native E2E workspace digest is invalid');
  }

  const appDataPath = resolve(isolation.appDataPath);
  const fromPrivateRoot = relative(PRIVATE_APP_DATA_ROOT, appDataPath);
  if (
    !isAbsolute(isolation.appDataPath) ||
    fromPrivateRoot === '' ||
    fromPrivateRoot.startsWith('..') ||
    isAbsolute(fromPrivateRoot)
  ) {
    throw new Error(
      'Native E2E application data must live under the temporary Crystal E2E root',
    );
  }
  const [, bundleSlug, bundleDigest] = bundleMatch;
  if (
    bundleDigest !== isolation.workspaceDigest ||
    fromPrivateRoot !== join(bundleSlug!, bundleDigest!)
  ) {
    throw new Error(
      'Native E2E bundle and application data must use the same worktree identity',
    );
  }
}

export function nativeAppIsolation(workspaceRoot: string): NativeAppIsolation {
  const normalizedRoot = resolve(workspaceRoot);
  const workspaceDigest = createHash('sha256')
    .update(normalizedRoot)
    .digest('hex')
    .slice(0, 12);
  const slug = worktreeSlug(normalizedRoot);
  const isolation = {
    bundleId: `com.crystal.e2e.${slug}.${workspaceDigest}`,
    appDataPath: join(PRIVATE_APP_DATA_ROOT, slug, workspaceDigest),
    workspaceDigest,
  } satisfies NativeAppIsolation;
  assertNativeAppIsolation(isolation);
  return isolation;
}

interface PackagedBundleIsolationDeps {
  readonly readFile?: (path: string) => string;
}

export function assertPackagedNativeBundleIsolation(
  appBundlePath: string,
  isolation: Readonly<NativeAppIsolation>,
  deps: Readonly<PackagedBundleIsolationDeps> = {},
): void {
  assertNativeAppIsolation(isolation);
  const infoPlistPath = join(appBundlePath, 'Contents', 'Info.plist');
  let plist: string;
  try {
    plist = (deps.readFile ?? ((path) => readFileSync(path, 'utf8')))(
      infoPlistPath,
    );
  } catch {
    throw new Error(
      `Native E2E bundle identity cannot be verified; rebuild with pnpm e2e:build:macos (${infoPlistPath})`,
    );
  }
  const bundleIdentifier =
    /<key>\s*CFBundleIdentifier\s*<\/key>\s*<string>\s*([^<]+?)\s*<\/string>/u.exec(
      plist,
    )?.[1];
  if (bundleIdentifier !== isolation.bundleId) {
    throw new Error(
      `Native E2E bundle is stale or belongs to another worktree; rebuild with pnpm e2e:build:macos (${infoPlistPath})`,
    );
  }
}

const currentRepoRoot = resolve(
  fileURLToPath(new URL('../..', import.meta.url)),
);

export const NATIVE_E2E_ISOLATION = nativeAppIsolation(currentRepoRoot);

export function nativeE2ETauriConfig(
  baseConfig: Readonly<Record<string, unknown>>,
  isolation: Readonly<NativeAppIsolation>,
): Readonly<Record<string, unknown>> {
  assertNativeAppIsolation(isolation);
  return { ...baseConfig, identifier: isolation.bundleId };
}
