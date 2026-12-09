import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  executionArtifactRoot,
  type ExecutionContext,
} from './executionProfile.ts';

export const e2eRoot = fileURLToPath(new URL('..', import.meta.url));
export const repoRoot = resolve(e2eRoot, '..', '..');

export function artifactPath(
  execution: ExecutionContext,
  ...segments: string[]
): string {
  return resolve(executionArtifactRoot(e2eRoot, execution), ...segments);
}
