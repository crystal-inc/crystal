import { Button } from '@repo/ui-kit/buttons/Button';
import type { DesignRunStepViewV2 } from '../runtime/designRunReducer';

export interface DesignRunTimelineProps {
  steps: readonly DesignRunStepViewV2[];
  onUndoRun(): void;
  undoAvailable: boolean;
}

/** The steps a crystal run wrote to the document, oldest first. */
export function DesignRunTimeline({
  steps,
  onUndoRun,
  undoAvailable,
}: DesignRunTimelineProps) {
  return (
    <section aria-label='Run timeline' className='space-y-2 text-label'>
      <div className='flex items-center justify-between gap-2'>
        <h3 className='font-medium'>Steps</h3>
        <Button
          type='button'
          variant='ghost'
          disabled={!undoAvailable}
          onClick={onUndoRun}
        >
          Undo run
        </Button>
      </div>
      {steps.length === 0 ? (
        <p className='text-foreground-secondary'>No steps yet.</p>
      ) : (
        <ol aria-label='Run steps' className='space-y-1'>
          {steps.map((step) => (
            <li
              key={step.stepId}
              className='rounded-md bg-app-control px-2 py-1.5'
            >
              <span>{step.label}</span>
              {step.overriddenByUser.length > 0 ? (
                <span className='block text-foreground-secondary'>
                  overridden by you:{' '}
                  {step.overriddenByUser
                    .map(({ nodeId, attr }) => `${nodeId}.${attr}`)
                    .join(', ')}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
