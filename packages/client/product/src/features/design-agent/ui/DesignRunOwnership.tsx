import { useId } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useSceneNode } from '@/features/editor/core/stores/scene';

export interface DesignRunOwnershipProps {
  ownedRootIds: readonly string[];
  /** Top-level roots under the current selection the run does not own yet. */
  candidateRootIds: readonly string[];
  onGrant(rootIds: readonly string[]): void;
  disabled: boolean;
  /** Why handing over the selection is refused, when the person can change it. */
  disabledReason?: string | null;
}

/** A root frame's name, or its id once it is no longer in the scene. */
function RootName({ rootId }: Readonly<{ rootId: string }>) {
  return <>{useSceneNode(rootId)?.name ?? rootId}</>;
}

/** The frames a crystal run may write to, and the way to hand it another. */
export function DesignRunOwnership({
  ownedRootIds,
  candidateRootIds,
  onGrant,
  disabled,
  disabledReason = null,
}: DesignRunOwnershipProps) {
  const headingId = useId();
  const reasonId = useId();
  return (
    <section aria-label='Run ownership' className='space-y-2 text-label'>
      <h3 id={headingId} className='font-medium'>
        Owned frames
      </h3>
      {ownedRootIds.length === 0 ? (
        <p className='text-foreground-secondary'>
          The agent owns no frames yet.
        </p>
      ) : (
        <ul aria-labelledby={headingId} className='space-y-1'>
          {ownedRootIds.map((rootId) => (
            <li key={rootId}>
              <RootName rootId={rootId} />
            </li>
          ))}
        </ul>
      )}
      <Button
        type='button'
        disabled={disabled || candidateRootIds.length === 0}
        aria-describedby={disabledReason ? reasonId : undefined}
        onClick={() => onGrant(candidateRootIds)}
      >
        Give the agent this frame
      </Button>
      {disabledReason ? (
        <p id={reasonId} className='text-foreground-secondary'>
          {disabledReason}
        </p>
      ) : null}
    </section>
  );
}
