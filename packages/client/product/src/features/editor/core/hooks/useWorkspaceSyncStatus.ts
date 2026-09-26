import { useSyncExternalStore } from 'react';
import {
  useOptionalWorkspaceConnection,
  useOptionalWorkspaceHeadStore,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import type {
  WorkspaceHeadSnapshotV1,
  WorkspaceSyncFailureV1,
} from '@/features/editor/core/workspace/workspaceHead';

/** A non-healthy sync state worth showing; `null` when there is nothing to say. */
export type WorkspaceSyncStatus =
  | Readonly<{ kind: 'delayed' | 'reconnecting' | 'revoked' }>
  | Readonly<{ kind: 'offline'; retry: (() => void) | null }>
  | Readonly<{
      kind: 'failed';
      reason: WorkspaceSyncFailureV1 | null;
      retry: (() => void) | null;
    }>;

const subscribeNothing = () => () => undefined;
const noHead = () => null;

function syncStatusOf(
  head: WorkspaceHeadSnapshotV1,
  retry: (() => void) | null,
): WorkspaceSyncStatus | null {
  const connectivity = head.connectivity;
  switch (connectivity) {
    case 'connecting':
    case 'online':
      return null;
    case 'degraded':
      return { kind: 'delayed' };
    case 'reconnecting':
    case 'revoked':
      return { kind: connectivity };
    case 'offline':
      return { kind: 'offline', retry };
    case 'failed':
      return {
        kind: 'failed',
        reason: head.syncFailure === 'session-ended' ? null : head.syncFailure,
        retry,
      };
    default: {
      const unreachable: never = connectivity;
      return unreachable;
    }
  }
}

/** The open document's sync health; `null` without a realtime document. */
export function useWorkspaceSyncStatus(): WorkspaceSyncStatus | null {
  const store = useOptionalWorkspaceHeadStore();
  const connection = useOptionalWorkspaceConnection();
  const head = useSyncExternalStore(
    store?.subscribe ?? subscribeNothing,
    store?.getSnapshot ?? noHead,
    store?.getSnapshot ?? noHead,
  );
  return head === null ? null : syncStatusOf(head, connection?.retry ?? null);
}
