import {
  useWorkspaceSyncStatus,
  type WorkspaceSyncStatus,
} from '@/features/editor/core/hooks';
import { TOP_BAR_TEXT_BUTTON_CLASS_NAME } from './topBarStyles';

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
 * Top-bar sync health. The live region is always mounted and filled only
 * while the document is not syncing normally, so each change is announced.
 * Offline and stopped states offer a retry; every other state recovers itself.
 */
export function TopBarSyncStatus() {
  const status = useWorkspaceSyncStatus();
  const detail =
    status?.kind === 'failed' && status.reason === 'document-integrity'
      ? INTEGRITY_STOP
      : KEPT_LOCALLY;
  const retry =
    status?.kind === 'offline' || status?.kind === 'failed'
      ? status.retry
      : null;
  return (
    <div className='pointer-events-auto flex h-full shrink-0 items-center gap-1'>
      <p
        role='status'
        title={status ? detail : undefined}
        className='whitespace-nowrap text-label font-medium text-foreground-muted'
      >
        {status ? (
          <>
            {labelOf(status)}
            <span className='sr-only'>. {detail}</span>
          </>
        ) : null}
      </p>
      {retry ? (
        <button
          type='button'
          aria-label='Retry sync'
          onClick={retry}
          className={TOP_BAR_TEXT_BUTTON_CLASS_NAME}
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}
