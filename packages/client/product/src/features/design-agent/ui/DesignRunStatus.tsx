import type { DesignRunSessionStateV2 } from '../designRunSession';
import { projectDesignRunSurface } from './designRunSurface';
import type { DesignRunCanonicalSyncStatusV2 } from './types';

export interface DesignRunStatusProps {
  state: DesignRunSessionStateV2;
  canonicalSyncStatus: DesignRunCanonicalSyncStatusV2;
  connectingLocally: boolean;
}

export function DesignRunStatus({
  state,
  canonicalSyncStatus,
  connectingLocally,
}: DesignRunStatusProps) {
  if (connectingLocally && state.viewState === null) {
    return (
      <div
        role='status'
        aria-label='Design run activity'
        className='rounded-md border border-app-line bg-app-control px-3 py-2 text-label'
      >
        <div className='font-medium text-foreground'>
          Connecting · Understanding request
        </div>
        <div className='text-foreground-secondary'>
          Awaiting the authenticated server run acceptance.
        </div>
      </div>
    );
  }

  if (state.viewState === null) {
    return (
      <div
        role='status'
        aria-label='Design run activity'
        className='rounded-md border border-app-line bg-app-control px-3 py-2 text-label text-foreground-secondary'
      >
        No active design run.
      </div>
    );
  }

  const surface = projectDesignRunSurface(state.viewState, canonicalSyncStatus);

  return (
    <div
      role='status'
      aria-label='Design run activity'
      className='space-y-1 rounded-md border border-app-line bg-app-control px-3 py-2 text-label'
    >
      <div className='flex items-center justify-between gap-2'>
        <strong className='font-medium text-foreground'>{surface.stage}</strong>
        <span className='text-foreground-secondary'>
          {state.connectionStatus ?? 'Connection unknown'}
        </span>
      </div>
      <div className='text-foreground-secondary'>{surface.activity}</div>
      <div className='text-foreground-secondary'>{surface.canonicalTruth}</div>
      <div className='text-foreground-secondary'>{surface.checkpoint}</div>
      <div className='text-foreground'>Next: {surface.primaryAction}</div>
      {surface.terminal === null ? null : (
        <div className='font-medium text-foreground'>{surface.terminal}</div>
      )}
      {surface.rollback === null ? null : (
        <div className='font-medium text-foreground'>{surface.rollback}</div>
      )}
    </div>
  );
}
