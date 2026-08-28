import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';

export interface NativeWorktreeIdentity {
  readonly normalizedRoot: string;
  readonly workspaceDigest: string;
  readonly workspaceSlug: string;
}

interface NativeWorktreeIdentityDeps {
  readonly realpath?: (path: string) => string;
}

function worktreeSlug(normalizedRoot: string): string {
  const slug = basename(normalizedRoot)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 40);
  return slug === '' ? 'worktree' : slug;
}

export function nativeWorktreeIdentity(
  workspaceRoot: string,
  deps: Readonly<NativeWorktreeIdentityDeps> = {},
): NativeWorktreeIdentity {
  const normalizedRoot = (deps.realpath ?? realpathSync.native)(
    resolve(workspaceRoot),
  );
  return {
    normalizedRoot,
    workspaceDigest: createHash('sha256')
      .update(normalizedRoot)
      .digest('hex')
      .slice(0, 12),
    workspaceSlug: worktreeSlug(normalizedRoot),
  };
}
