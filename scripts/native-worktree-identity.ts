import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

export interface NativeWorktreeIdentity {
  readonly normalizedRoot: string;
  readonly workspaceDigest: string;
}

interface NativeWorktreeIdentityDeps {
  readonly realpath?: (path: string) => string;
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
  };
}
