import type { DesignRunSessionStateV2 } from '../runtime/designRunSession';
import { projectDesignRunSurface } from './designRunSurface';
import type { DesignRunCanonicalSyncStatusV2 } from './types';

export interface DesignRunStatusProps {
  state: DesignRunSessionStateV2;
  canonicalSyncStatus: DesignRunCanonicalSyncStatusV2;
  connectingLocally: boolean;
  readyForReview?: boolean;
}

export function DesignRunStatus({
  state,
  canonicalSyncStatus,
  connectingLocally,
  readyForReview = false,
}: DesignRunStatusProps) {
  if (state.phase === 'FAILED' || state.connectionStatus === 'FATAL')
    return (
      <div
        role='alert'
        aria-label='Design run recovery'
        className='space-y-1 text-label'
      >
        <p className='font-medium'>The connection needs attention</p>
        <p className='text-foreground-secondary'>
          {state.failure ?? 'Reconnect to check the latest result.'}
        </p>
        {state.viewState?.activeCheckpoint ? (
          <p>Your last preview is still available.</p>
        ) : null}
      </div>
    );
  if (state.viewState === null) {
    const connecting = connectingLocally || state.phase === 'CONNECTING';
    if (!connecting && state.phase !== 'LOCATING') return null;
    return (
      <div
        role='status'
        aria-label='Design run activity'
        className='space-y-1 text-label'
      >
        <p className='font-medium'>
          {connecting ? 'Connecting to AI…' : 'Checking for your latest run…'}
        </p>
        <p className='text-foreground-secondary'>
          {connecting
            ? 'Your request is being prepared.'
            : 'Restoring this document’s design session.'}
        </p>
      </div>
    );
  }
  const surface = projectDesignRunSurface(state.viewState, canonicalSyncStatus);
  return (
    <div
      role='status'
      aria-label='Design run activity'
      className='space-y-2 text-label'
    >
      <p className='font-medium'>
        {surface.terminal ??
          (readyForReview ? 'Ready for review' : surface.stage)}
      </p>
      <p className='text-foreground-secondary'>
        {surface.canonicalTruth
          .replace('canonical', 'saved')
          .replace(
            'Draft checkpoint — not saved',
            'Preview only. Your document has not changed.',
          )
          .replace(
            'Draft work — not saved',
            'Preparing a draft. Your document has not changed.',
          )}
      </p>
      {state.connectionStatus === 'CONNECTION_DEGRADED' ||
      state.connectionStatus === 'RECONCILING' ? (
        <p className='text-foreground-secondary'>
          Reconnecting to get the latest progress…
        </p>
      ) : null}
      {surface.rollback ? <p>{surface.rollback}</p> : null}
    </div>
  );
}
