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
  if (snapshot.status === 'revoked' && status.status === 'synced') return null;
  const viewOnly = snapshot.status === 'view' && !accessPending;
  if (
    (snapshot.status === 'edit' || (snapshot.status === 'view' && !viewOnly)) &&
    !permissionError &&
    status.status === 'synced'
  )
    return null;
  return (
    <aside
      role='status'
      className='fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-md border border-border bg-bg px-4 py-2 text-label text-foreground shadow-sm'
    >
      {status.status !== 'synced' ? (
        <>
          <p>Unsynced changes.</p>
          {status.error ? <p>{status.error}</p> : null}
          <button
            type='button'
            disabled={status.status === 'retrying'}
            className='underline focus-visible:outline focus-visible:outline-2'
            onClick={() => {
              void sync?.retryWorkspace?.(documentId).catch(() => undefined);
            }}
          >
            {status.status === 'retrying'
              ? 'Checking access…'
              : 'Check access and retry sync'}
          </button>
        </>
      ) : null}
      {permissionError ??
        (viewOnly
          ? 'View only. You can select, inspect and navigate this file.'
          : null)}
    </aside>
  );
}
