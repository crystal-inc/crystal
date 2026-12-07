import type { RealtimeAuthor } from '@repo/api-contracts';
import { AGENT_WRITE_ORIGIN } from '@repo/workspace';

const remoteOrigin = { kind: 'workspace-realtime-remote' } as const;

/** Stable, untracked origins for verified server writes. The scene uses the kind for attribution. */
export function canonicalWorkspaceOrigin(author?: RealtimeAuthor) {
  return author?.kind === 'agent' ? AGENT_WRITE_ORIGIN : remoteOrigin;
}

export function isCanonicalWorkspaceOrigin(origin: unknown): boolean {
  return origin === remoteOrigin || origin === AGENT_WRITE_ORIGIN;
}
