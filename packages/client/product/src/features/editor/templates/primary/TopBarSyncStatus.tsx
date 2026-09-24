import {
  useWorkspaceSyncStatus,
  type WorkspaceSyncStatus,
} from '@/features/editor/core/hooks';

const KEPT_LOCALLY = 'Your edits are kept on this device until sync resumes.';
const INTEGRITY_STOP =
  "This document can't sync right now because its saved data failed a safety check. Your local changes are kept.";

function labelOf(status: WorkspaceSyncStatus): string {
  switch (status.kind) {
    case 'delayed':
      return 'Sync delayed';
    case 'reconnecting':
      return 'Reconnecting…';
    case 'offline':
      return 'Offline';
    case 'failed':
      return status.reason === 'document-integrity'
        ? 'Sync blocked'
        : 'Sync stopped';
    case 'revoked':
      return 'Access removed';
  }
}

/**
 * Top-bar sync health, shown only while the document is not syncing normally.
 * Offline and stopped states offer a retry; every other state recovers itself.
 */
export function TopBarSyncStatus() {
  const status = useWorkspaceSyncStatus();
  if (status === null) return null;
  const detail =
    status.kind === 'failed' && status.reason === 'document-integrity'
      ? INTEGRITY_STOP
      : KEPT_LOCALLY;
  const retry =
    status.kind === 'offline' || status.kind === 'failed' ? status.retry : null;
  return (
    <div className='pointer-events-auto flex h-full shrink-0 items-center gap-1'>
      <p
        role='status'
        title={detail}
        className='whitespace-nowrap text-label font-medium text-foreground-muted'
      >
        {labelOf(status)}
        <span className='sr-only'>. {detail}</span>
      </p>
      {retry ? (
        <button
          type='button'
          aria-label='Retry sync'
          onClick={retry}
          className='flex h-[30px] shrink-0 items-center rounded-[9px] px-2 text-label font-medium text-foreground-secondary transition-[color,background-color,transform] hover:bg-app-control-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100'
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}
