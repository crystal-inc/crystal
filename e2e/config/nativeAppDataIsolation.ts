import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PRIVATE_APP_DATA_ROOT = resolve(tmpdir(), 'crystal-e2e-app-data');

export interface NativeAppDataIsolation {
  readonly appDataPath: string;
  readonly workspaceDigest: string;
}

interface NativeAppDataIsolationDeps {
  readonly realpath?: (path: string) => string;
}

function worktreeSlug(workspaceRoot: string): string {
  const slug = basename(resolve(workspaceRoot))
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug === '' ? 'worktree' : slug;
}

export function assertNativeAppDataIsolation(
  isolation: Readonly<NativeAppDataIsolation>,
): void {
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
  const [appDataSlug, appDataDigest, ...extraSegments] =
    fromPrivateRoot.split(/[\\/]/u);
  if (
    appDataSlug === undefined ||
    appDataSlug === '' ||
    !/^[a-z0-9-]+$/u.test(appDataSlug) ||
    appDataDigest !== isolation.workspaceDigest ||
    extraSegments.length !== 0
  ) {
    throw new Error(
      'Native E2E application data must use the same worktree identity',
    );
  }
}

export function nativeAppDataIsolation(
  workspaceRoot: string,
  deps: Readonly<NativeAppDataIsolationDeps> = {},
): NativeAppDataIsolation {
  const normalizedRoot = (deps.realpath ?? realpathSync.native)(
    resolve(workspaceRoot),
  );
  const workspaceDigest = createHash('sha256')
    .update(normalizedRoot)
    .digest('hex')
    .slice(0, 12);
  const isolation = {
    appDataPath: join(
      PRIVATE_APP_DATA_ROOT,
      worktreeSlug(normalizedRoot),
      workspaceDigest,
    ),
    workspaceDigest,
  } satisfies NativeAppDataIsolation;
  assertNativeAppDataIsolation(isolation);
  return isolation;
}

const currentRepoRoot = resolve(
  fileURLToPath(new URL('../..', import.meta.url)),
);

export const NATIVE_E2E_APP_DATA = nativeAppDataIsolation(currentRepoRoot);
