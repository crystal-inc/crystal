import { useSyncExternalStore } from 'react';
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
  return (
    <aside
      role='status'
      className='fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-md border border-border bg-bg px-4 py-2 text-label text-foreground shadow-sm'
    >
      {syncError ? <p>{syncError}</p> : null}
      {showRetry ? (
        <button
          type='button'
          disabled={retrying}
          className='underline focus-visible:outline focus-visible:outline-2'
          onClick={() => {
            void sync?.retryWorkspace?.(documentId).catch(() => undefined);
          }}
        >
          {retrying ? 'Checking access…' : 'Check access and retry sync'}
        </button>
      ) : null}
      {permissionMessage}
    </aside>
  );
}
