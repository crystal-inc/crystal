import { ActivityDot } from '@/shared/components/ActivityDot';
import type { ReactNode } from 'react';
import { Check, ChevronDown, X } from '@repo/ui-kit/icons';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';

type Progress = DesignRunViewStateV2['activity']['progress'];
type WorkUnit = NonNullable<Progress>['workUnits'][number];

function statusLabel(unit: WorkUnit, fresh: boolean, ended: boolean) {
  if (unit.status === 'COMPLETED') return 'Done';
  if (unit.status === 'FAILED') return 'Failed';
  if (unit.status === 'SKIPPED') return 'Not started';
  if (ended) return unit.status === 'QUEUED' ? 'Not started' : 'Stopped';
  if (!fresh) return 'Awaiting update';
  if (unit.status === 'QUEUED') return 'Queued';
  return unit.status === 'WAITING' ? 'Waiting' : 'Working';
}

function WorkRow({
  unit,
  fresh,
  ended,
}: Readonly<{ unit: WorkUnit; fresh: boolean; ended: boolean }>) {
  const label = statusLabel(unit, fresh, ended);
  return (
    <li
      className='flex min-h-8 min-w-0 items-start gap-2 py-1.5'
      data-design-progress-unit={unit.workUnitId}
    >
      <span
        className='mt-1 flex size-4 shrink-0 items-center justify-center'
        aria-hidden='true'
      >
        {label === 'Done' ? (
          <Check size={13} />
        ) : label === 'Failed' || label === 'Stopped' ? (
          <X size={13} />
        ) : label === 'Working' ? (
          <ActivityDot active />
        ) : (
          <ActivityDot />
        )}
      </span>
      <span className='min-w-0 flex-1 break-words' title={unit.label}>
        {unit.label}
      </span>
      <span className='shrink-0 rounded-md bg-[var(--panel-input-bg)] px-2 text-caption leading-5'>
        {label}
      </span>
    </li>
  );
}

/** One compact hierarchy for shared structure and the independently authored sections. */
export function DesignRunProgress({
  message,
  awaitingDraft,
  progress,
  fresh,
  actions,
  embedded = false,
  ended = false,
}: Readonly<{
  message: string;
  awaitingDraft: boolean;
  progress: Progress;
  fresh: boolean;
  actions?: ReactNode;
  embedded?: boolean;
  ended?: boolean;
}>) {
  const units = progress?.workUnits ?? [];
  const hasDetails =
    units.length > 0 ||
    (progress?.totalWorkUnits ?? 0) > 0 ||
    (!ended && Boolean(progress?.waitingReason?.trim()));
  const structure = units.find((unit) => unit.workUnitId === 'shell');
  const reviews = units.filter((unit) => unit.workUnitId === 'composition-review');
  const authors = structure
    ? units.filter((unit) => unit !== structure && !reviews.includes(unit))
    : [];
  const activeAuthors =
    fresh && !ended
      ? authors.filter((unit) => unit.status === 'RUNNING').length
      : 0;
  const hasWorkingUnit = units.some((unit) => unit.status === 'RUNNING');
  const status = (
    <div className='relative flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2'>
      <span
        aria-hidden='true'
        className='mt-1 flex size-4 shrink-0 items-center justify-center'
      >
        <ActivityDot active={fresh && !ended && !hasWorkingUnit} />
      </span>
      <div className='min-w-0 flex-1'>
        <p role='status'>{message}</p>
        {awaitingDraft ? (
          <p className='mt-1'>Waiting for the first canvas draft</p>
        ) : null}
      </div>
      {actions ? (
        <div className='ml-auto flex max-w-full flex-wrap items-center gap-1 pl-7'>
          {actions}
        </div>
      ) : null}
    </div>
  );
  return (
    <div
      data-connect-status={!ended && hasDetails ? '' : undefined}
      className='activity-timeline-branch flex w-full min-w-0 flex-col gap-3 text-title font-normal leading-6 text-app-label-muted'
    >
      {!ended || !hasDetails ? status : null}
      {progress && hasDetails ? (
        <details
          key={ended ? 'ended' : 'active'}
          open={!ended}
          className='group min-w-0'
        >
          <summary className='flex cursor-pointer list-none items-center gap-3 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-foreground [&::-webkit-details-marker]:hidden'>
            <span
              aria-hidden='true'
              className='flex size-4 shrink-0 items-center justify-center'
            >
              <ActivityDot active={fresh && !ended && hasWorkingUnit} />
            </span>
            <span className='min-w-0'>
              {embedded ? 'Design progress' : 'Canvas design'}
            </span>
            {progress && progress.totalWorkUnits !== null ? (
              <span className='shrink-0 rounded-md bg-[var(--panel-input-bg)] px-2 tabular-nums'>
                {progress.completedWorkUnits}/{progress.totalWorkUnits}
              </span>
            ) : null}
            <span className='flex size-5 shrink-0 items-center justify-center rounded-md bg-[var(--panel-input-bg)]'>
              <ChevronDown
                aria-hidden='true'
                size={12}
                className='transition-transform group-open:rotate-180 motion-reduce:transition-none'
              />
            </span>
          </summary>
          {ended && hasDetails ? <div className='mt-3'>{status}</div> : null}
          {progress && hasDetails ? (
            <div
              className='ml-2 mt-3 flex min-w-0 flex-col gap-3 pb-1 pl-[21px]'
              aria-label='Design work progress'
            >
              {!fresh && !ended ? (
                <p>Last reported progress · awaiting an update</p>
              ) : !ended && progress.waitingReason ? (
                <p>{progress.waitingReason}</p>
              ) : null}
              {structure && authors.length > 0 ? (
                <>
                  <div>
                    <p>Shared structure</p>
                    <ul
                      className='m-0 list-none p-0'
                      aria-label='Shared structure'
                    >
                      <WorkRow unit={structure} fresh={fresh} ended={ended} />
                    </ul>
                  </div>
                  <div>
                    <div className='flex flex-wrap items-baseline justify-between gap-x-2'>
                      <span>
                        {activeAuthors > 0
                          ? `${activeAuthors} section author${activeAuthors === 1 ? '' : 's'} working`
                          : 'Section authors'}
                      </span>
                      <span className='tabular-nums'>
                        {
                          authors.filter((unit) => unit.status === 'COMPLETED')
                            .length
                        }{' '}
                        of {authors.length} done
                      </span>
                    </div>
                    <ul
                      className='m-0 flex list-none flex-col p-0'
                      aria-label='Section authors'
                    >
                      {authors.map((unit) => (
                        <WorkRow
                          key={unit.workUnitId}
                          unit={unit}
                          fresh={fresh}
                          ended={ended}
                        />
                      ))}
                    </ul>
                  </div>
                  {reviews.length > 0 ? (
                    <ul className='m-0 list-none p-0' aria-label='Final review'>
                      {reviews.map((unit) => (
                        <WorkRow key={unit.workUnitId} unit={unit} fresh={fresh} ended={ended} />
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : (
                <>
                  {progress && progress.totalWorkUnits !== null ? (
                    <p className='tabular-nums'>
                      {progress.completedWorkUnits} of {progress.totalWorkUnits}{' '}
                      tasks completed
                    </p>
                  ) : null}
                  <ul
                    className='m-0 flex list-none flex-col p-0'
                    aria-label='Design tasks'
                  >
                    {units.map((unit) => (
                      <WorkRow
                        key={unit.workUnitId}
                        unit={unit}
                        fresh={fresh}
                        ended={ended}
                      />
                    ))}
                  </ul>
                </>
              )}
            </div>
          ) : null}
        </details>
      ) : null}
    </div>
  );
}
