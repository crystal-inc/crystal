import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ExecutionContext } from '../../config/executionProfile.ts';

export const E2E_ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const DEFAULT_ARTIFACTS_ROOT = resolve(E2E_ROOT, 'artifacts');

export interface ArtifactTest {
  readonly file: string;
  fullTitle(): string;
}

export interface FailureArtifactIdentity {
  readonly specFile: string;
  readonly fullTitle: string;
}

export function artifactIdentity(context: {
  readonly test: ArtifactTest;
}): FailureArtifactIdentity {
  const absoluteSpecFile = resolve(context.test.file);
  const specFile = relative(E2E_ROOT, absoluteSpecFile);
  if (
    specFile === '..' ||
    specFile.startsWith(`..${sep}`) ||
    isAbsolute(specFile)
  ) {
    throw new Error(`E2E spec file must be inside ${E2E_ROOT}`);
  }
  return Object.freeze({
    specFile: specFile.split(sep).join('/'),
    fullTitle: context.test.fullTitle(),
  });
}

function artifactIdentityComponent(identity: FailureArtifactIdentity): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([identity.specFile, identity.fullTitle]))
    .digest('hex')
    .slice(0, 16);
  const safe = identity.fullTitle
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const slug = (safe || 'unnamed-test').slice(0, 79).replace(/-+$/g, '');
  return `${slug || 'unnamed-test'}-${digest}`;
}

export function failureArtifactDirAtRoot(
  artifactsRoot: string,
  execution: ExecutionContext,
  identity: FailureArtifactIdentity,
  attempt: number,
): string {
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new Error(
      `Failure artifact attempt must be a positive integer; received ${attempt}`,
    );
  }
  return resolve(
    artifactsRoot,
    execution.profile.key,
    execution.runId,
    artifactIdentityComponent(identity),
    `attempt-${attempt}`,
  );
}

export function failureArtifactDir(
  execution: ExecutionContext,
  identity: FailureArtifactIdentity,
  attempt: number,
): string {
  return failureArtifactDirAtRoot(
    DEFAULT_ARTIFACTS_ROOT,
    execution,
    identity,
    attempt,
  );
}
