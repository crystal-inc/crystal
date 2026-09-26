import { useState } from 'react';
import { useCrystalRunAuthoring } from '../composition/useCrystalRunAuthoring';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';
import type {
  DesignRunCommandAvailabilityV2,
  DesignRunCommandIntentV2,
} from '../runtime/designRunSession';
import { DesignRunOwnership } from './DesignRunOwnership';
import { DesignRunTimeline } from './DesignRunTimeline';

const GRANT_BLOCKED: Partial<
  Record<NonNullable<DesignRunCommandAvailabilityV2['reason']>, string>
> = {
  OWNERSHIP_LIMIT_REACHED:
    'The agent can own at most 256 frames. Select fewer frames to hand over.',
};

/**
 * A crystal run writes straight into the document, so in place of candidates
 * and a review it shows the steps it wrote, the frames it may write to, and
 * the way to undo it. The same block serves the run panel and the
 * conversation.
 */
export function DesignRunCrystalAuthoring({
  view,
  grantAllowed,
  disabled,
  dispatch,
  availability,
}: Readonly<{
  view: DesignRunViewStateV2;
  grantAllowed: boolean;
  disabled: boolean;
  dispatch(intent: DesignRunCommandIntentV2): Promise<boolean>;
  availability(
    intent: DesignRunCommandIntentV2,
  ): DesignRunCommandAvailabilityV2;
}>) {
  const authoring = useCrystalRunAuthoring(view);
  const [keptSteps, setKeptSteps] = useState(0);
  const grant = {
    kind: 'GRANT_OWNERSHIP',
    rootIds: authoring.candidateRootIds,
  } as const;
  const binding =
    authoring.candidateRootIds.length === 0 ? null : availability(grant);
  const blockedReason =
    binding !== null && !binding.enabled
      ? (GRANT_BLOCKED[binding.reason] ?? null)
      : null;
  return (
    <>
      <DesignRunOwnership
        ownedRootIds={view.ownedRootIds}
        candidateRootIds={authoring.candidateRootIds}
        onGrant={(rootIds) =>
          void dispatch({ kind: 'GRANT_OWNERSHIP', rootIds })
        }
        disabled={disabled || !grantAllowed || binding?.enabled === false}
        disabledReason={blockedReason}
      />
      <DesignRunTimeline
        steps={view.steps}
        undoAvailable={authoring.undoAvailable}
        onUndoRun={() =>
          void authoring
            .undoRun()
            .then(({ remaining }) => setKeptSteps(remaining))
        }
      />
      {keptSteps > 0 && authoring.undoAvailable ? (
        <p role='status' className='text-label text-foreground-secondary'>
          Kept {keptSteps} of this run’s steps that sit under your later edits.
          Undo your edits first to reach them.
        </p>
      ) : null}
    </>
  );
}
