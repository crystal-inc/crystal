import {
  assertCanonicalNativeBundleIdentifier,
  canonicalNativeBundleIdentifier,
} from './native-bundle-identifier.ts';
import {
  nativeWorktreeIdentity,
  type NativeWorktreeIdentity,
} from './native-worktree-identity.ts';

export interface NativeDevProfile {
  readonly workspaceDigest: string;
  readonly identifier: string;
  readonly configOverlay: {
    readonly identifier: string;
  };
}

interface NativeDevProfileDeps {
  readonly realpath?: (path: string) => string;
}

interface NativeDevProfileFromConfigDeps extends NativeDevProfileDeps {
  readonly readFile?: (path: string) => string;
}

export function nativeDevProfile(
  workspaceRoot: string,
  canonicalIdentifier: string,
  deps: Readonly<NativeDevProfileDeps> = {},
): NativeDevProfile {
  assertCanonicalNativeBundleIdentifier(canonicalIdentifier);
  const identity: NativeWorktreeIdentity = nativeWorktreeIdentity(
    workspaceRoot,
    deps,
  );
  const identifier = `${canonicalIdentifier}.dev.w${identity.workspaceDigest}`;
  return {
    workspaceDigest: identity.workspaceDigest,
    identifier,
    configOverlay: { identifier },
  };
}

export function nativeDevProfileFromConfig(
  workspaceRoot: string,
  deps: Readonly<NativeDevProfileFromConfigDeps> = {},
): NativeDevProfile {
  return nativeDevProfile(
    workspaceRoot,
    canonicalNativeBundleIdentifier(workspaceRoot, deps),
    deps,
  );
}
