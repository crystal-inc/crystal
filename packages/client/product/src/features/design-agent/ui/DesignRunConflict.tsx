import { useState } from 'react';
import type {
  DesignRunCommandAvailabilityV2,
  DesignRunCommandIntentV2,
} from '../runtime/designRunSession';
import type {
  DesignRunConflictResolutionV2,
  DesignRunConflictReviewV2,
} from './types';
import { designRunCommandUnavailableReason } from './designRunCommandReasons';

export interface DesignRunConflictProps {
  conflict: DesignRunConflictReviewV2 | undefined;
  commandAllowed: boolean;
  disabled: boolean;
  dispatch(intent: DesignRunCommandIntentV2): Promise<boolean>;
  availability(
    intent: DesignRunCommandIntentV2,
  ): DesignRunCommandAvailabilityV2;
}

const RESOLUTION_LABELS = {
  USE_REBASED_CANDIDATE: 'Use server-rebased candidate',
  KEEP_CANONICAL: 'Keep canonical changes',
  ABANDON_RUN: 'Abandon design run',
} satisfies Record<DesignRunConflictResolutionV2, string>;

export function DesignRunConflict({
  conflict,
  commandAllowed,
  disabled,
  dispatch,
  availability,
}: DesignRunConflictProps) {
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  if (conflict === undefined) {
    return (
      <section
        aria-label='Conflict review'
        className='rounded-md border border-app-line px-3 py-2 text-label'
      >
        <h3 className='font-medium'>Conflict review</h3>
        <p className='text-foreground-secondary'>
          UNKNOWN · Not provided by server
        </p>
      </section>
    );
  }

  const intentFor = (
    resolution: DesignRunConflictResolutionV2,
  ): DesignRunCommandIntentV2 | null => {
    if (resolution !== 'USE_REBASED_CANDIDATE') {
      return { kind: 'RESOLVE_CONFLICT', resolution };
    }
    if (
      conflict.rebasedCandidateId === undefined ||
      conflict.rebasedCandidateHash === undefined
    ) {
      return null;
    }
    return {
      kind: 'RESOLVE_CONFLICT',
      resolution,
      rebasedCandidateId: conflict.rebasedCandidateId,
      rebasedCandidateHash: conflict.rebasedCandidateHash,
    };
  };

  return (
    <section
      aria-label='Conflict review'
      className='space-y-2 rounded-md border border-app-line px-3 py-2 text-label'
    >
      <h3 className='font-medium'>Conflict review</h3>
      <p>
        Classification:{' '}
        <strong className='font-medium'>{conflict.classification}</strong>
      </p>
      <dl className='grid grid-cols-[auto_1fr] gap-x-2'>
        <dt>Live</dt>
        <dd>{conflict.liveEntityIds.join(', ') || 'None'}</dd>
        <dt>Candidate</dt>
        <dd>{conflict.candidateEntityIds.join(', ') || 'None'}</dd>
        <dt>Overlap</dt>
        <dd>{conflict.overlappingEntityIds.join(', ') || 'None'}</dd>
      </dl>
      <div>
        <h4 className='font-medium'>Preserved changes</h4>
        {conflict.preservedChangeSummaries.length === 0 ? (
          <p>None reported.</p>
        ) : (
          <ul>
            {conflict.preservedChangeSummaries.map((summary) => (
              <li key={summary}>{summary}</li>
            ))}
          </ul>
        )}
      </div>
      {commandAllowed ? (
        <div className='flex flex-wrap gap-2'>
          {conflict.allowedResolutions.map((resolution) => {
            const intent = intentFor(resolution);
            const binding = intent === null ? null : availability(intent);
            return (
              <button
                key={resolution}
                type='button'
                disabled={
                  disabled || intent === null || binding?.enabled === false
                }
                title={
                  binding === null
                    ? undefined
                    : designRunCommandUnavailableReason(binding)
                }
                aria-label={RESOLUTION_LABELS[resolution]}
                onClick={() => {
                  if (intent === null) return;
                  if (resolution === 'ABANDON_RUN') {
                    setConfirmAbandon(true);
                    return;
                  }
                  void dispatch(intent);
                }}
                className='rounded border border-app-line px-2 py-1 focus-visible:outline-2 focus-visible:outline-foreground disabled:opacity-50'
              >
                {RESOLUTION_LABELS[resolution]}
              </button>
            );
          })}
        </div>
      ) : null}
      {confirmAbandon ? (
        <div
          role='alertdialog'
          aria-label='Confirm abandoning design run'
          className='space-y-2 rounded border border-danger px-2 py-2'
        >
          <p>
            Abandoning closes this run without overwriting canonical changes.
          </p>
          <button
            type='button'
            onClick={() => {
              setConfirmAbandon(false);
              void dispatch({
                kind: 'RESOLVE_CONFLICT',
                resolution: 'ABANDON_RUN',
              });
            }}
          >
            Confirm abandon design run
          </button>
          <button type='button' onClick={() => setConfirmAbandon(false)}>
            Keep reviewing
          </button>
        </div>
      ) : null}
    </section>
  );
}
