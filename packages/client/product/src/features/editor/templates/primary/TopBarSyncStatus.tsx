import {
  useWorkspaceSyncStatus,
  type WorkspaceSyncStatus,
} from '@/features/editor/core/hooks';
import { Tooltip } from '@repo/ui-kit/overlays';
import { TOP_BAR_TEXT_BUTTON_CLASS_NAME } from './topBarStyles';

const KEPT_LOCALLY = 'Your edits are kept on this device until sync resumes.';
const INTEGRITY_STOP =
  "This document can't sync right now because its saved data failed a safety check. Your local changes are kept.";
const UPDATE_REJECTED =
  "The server rejected your recent changes, so this file isn't syncing. They're kept on this device.";
const PROTOCOL_RETIRED =
  'This version of Crystal can no longer sync. Reload or update the app to keep syncing. Your local changes are kept.';

function detailOf(status: WorkspaceSyncStatus): string {
  if (status.kind !== 'failed') return KEPT_LOCALLY;
  switch (status.reason) {
    case 'document-integrity':
      return INTEGRITY_STOP;
    case 'protocol-retired':
      return PROTOCOL_RETIRED;
    case 'update-rejected':
      return UPDATE_REJECTED;
    case null:
      return KEPT_LOCALLY;
  }
}

function failedLabelOf(
  reason: Extract<WorkspaceSyncStatus, { kind: 'failed' }>['reason'],
): string {
  switch (reason) {
    case 'document-integrity':
      return 'Sync blocked';
    case 'protocol-retired':
      return 'Update required';
    case 'update-rejected':
      return 'Changes not saved';
    case null:
      return 'Sync stopped';
  }
}

function labelOf(status: WorkspaceSyncStatus): string {
  switch (status.kind) {
    case 'delayed':
      return 'Sync delayed';
    case 'offline':
      return 'Offline';
    case 'failed':
      return failedLabelOf(status.reason);
    case 'revoked':
      return 'Access removed';
  }
}

/**
 * Top-bar sync health. The live region is always mounted and filled only
 * for sync problems worth surfacing, so each change is announced.
 * Offline and stopped states offer a retry, except a retired protocol, which
 * needs an app update; every other state recovers itself.
 */
export function TopBarSyncStatus() {
  const status = useWorkspaceSyncStatus();
  const detail = status ? detailOf(status) : KEPT_LOCALLY;
  // A retired protocol fails the same way on every retry; only an update helps.
  const retry =
    status?.kind === 'offline' ||
    (status?.kind === 'failed' && status.reason !== 'protocol-retired')
      ? status.retry
      : null;
  return (
    <div className='pointer-events-auto flex h-full shrink-0 items-center gap-1'>
      <Tooltip text={status ? detail : ''}>
        <p
          role='status'
          className='whitespace-nowrap text-label font-medium text-foreground-muted'
        >
          {status ? (
            <>
              {labelOf(status)}
              <span className='sr-only'>. {detail}</span>
            </>
          ) : null}
        </p>
      </Tooltip>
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
