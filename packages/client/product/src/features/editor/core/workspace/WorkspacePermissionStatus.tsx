import { useSyncExternalStore } from 'react';
import { LastingToast } from '@repo/ui-kit/feedback/LastingToast';
import { useDocumentSync } from './documentSync/DocumentSyncProvider';
import type { DocumentSyncStatus } from './documentSync/documentSyncRuntime';
import type { WorkspaceEditAuthority } from './workspaceEditAuthority';
import { useWorkspacePermissionStatus } from './useWorkspacePermissionStatus';
const SYNCED: DocumentSyncStatus = { status: 'synced', error: null };
export function WorkspacePermissionStatus({
  authority,
  permissionError,
  accessPending = false,
  documentId,
}: {
  readonly authority: WorkspaceEditAuthority;
  readonly permissionError: string | null;
  /** Access is still being read: editing is paused, but not because the file is view-only. */
  readonly accessPending?: boolean;
  readonly documentId: string;
}) {
  const snapshot = useWorkspacePermissionStatus(authority);
  const sync = useDocumentSync();
  const status = useSyncExternalStore(
    (listener) => sync?.subscribeStatus?.(listener) ?? (() => undefined),
    () => sync?.getStatus?.(documentId) ?? SYNCED,
  );
  // TODO: Give sync failures a dedicated status that distinguishes local
  // persistence failures from remote failures that require user action.
  const syncError = status.status === 'unsynced' ? status.error : null;
  const retrying = status.status === 'retrying';
  const accessRevoked = snapshot.status === 'revoked';
  const showRetry =
    sync?.retryWorkspace &&
    (syncError !== null ||
      retrying ||
      (accessRevoked && status.status === 'unsynced'));
  const permissionMessage =
    accessRevoked
      ? null
      : permissionError ??
        (snapshot.status === 'view' && !accessPending
          ? 'View only. You can select, inspect and navigate this file.'
          : null);
  if (!syncError && !showRetry && !permissionMessage) return null;
  const message = [syncError, permissionMessage]
    .filter((part): part is string => part !== null)
    .join(' ');
  const retry = showRetry
    ? {
        text: retrying ? 'Checking access…' : 'Check access and retry sync',
        variant: 'link' as const,
        action: () => {
          if (!retrying)
            sync?.retryWorkspace?.(documentId).catch(() => undefined);
          return false;
        },
      }
    : undefined;
  return (
    <LastingToast
      key={`${message}|${retry?.text ?? ''}`}
      id={`workspace-status:${documentId}`}
      message={message || 'Sync stopped.'}
      options={{
        placement: 'canvas',
        severity: syncError ? 'error' : 'info',
        busy: retrying,
        ...(retry ? { button: retry } : {}),
      }}
    />
  );
}
