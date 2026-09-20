import type { ReactNode } from 'react';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';

/** Quiet, monochrome progress within the conversation's reading column. */
export function DesignRunProgress({
  message,
  awaitingDraft,
  progress,
  fresh,
  actions,
}: Readonly<{
  message: string;
  awaitingDraft: boolean;
  progress: DesignRunViewStateV2['activity']['progress'];
  fresh: boolean;
  actions?: ReactNode;
}>) {
  return (
    <div className='flex w-full min-w-0 flex-col gap-3'>
      <div className='flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-1'>
        <span className='text-label leading-5 text-app-label-muted'>
          Canvas design
        </span>
        <div className='flex min-w-0 flex-wrap items-center gap-1'>
          {actions}
        </div>
      </div>
      <div className='flex flex-col gap-1'>
        <p role='status' className='text-title leading-6 text-foreground'>
          {message}
        </p>
        {awaitingDraft ? (
          <p className='text-label leading-5 text-app-label-muted'>
            Waiting for the first canvas draft
          </p>
        ) : null}
      </div>
      {progress ? (
        <div
          className='flex min-w-0 flex-col gap-2 text-label leading-5'
          aria-label='Design work progress'
        >
          {!fresh ? (
            <p className='text-app-label-muted'>
              Last reported progress · awaiting an update
            </p>
          ) : progress.waitingReason ? (
            <p className='text-app-label-muted'>{progress.waitingReason}</p>
          ) : null}
          {progress.totalWorkUnits !== null ? (
            <p className='tabular-nums text-app-label-muted'>
              {progress.completedWorkUnits} of {progress.totalWorkUnits} tasks{' '}
              completed
            </p>
          ) : null}
          <ul className='m-0 flex list-none flex-col p-0'>
            {progress.workUnits.map((unit) => (
              <li
                key={unit.workUnitId}
                className='flex min-h-7 min-w-0 items-baseline justify-between gap-3 py-1'
              >
                <span
                  className='min-w-0 truncate text-foreground'
                  title={unit.label}
                >
                  {unit.label}
                </span>
                <span className='shrink-0 text-app-label-muted'>
                  {unit.status === 'COMPLETED'
                    ? 'Done'
                    : unit.status === 'FAILED'
                      ? 'Failed'
                      : unit.status === 'SKIPPED'
                        ? 'Not started'
                        : !fresh
                          ? 'Awaiting update'
                          : unit.status === 'QUEUED'
                            ? 'Queued'
                            : unit.status === 'WAITING'
                              ? 'Waiting'
                              : 'Working'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
