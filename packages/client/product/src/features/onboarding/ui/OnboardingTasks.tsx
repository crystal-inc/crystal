import { Check } from '@repo/ui-kit/icons';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  AppShell,
  PANEL_CARD_CLASS,
  RIGHT_PANEL_MODULE_RADIUS,
} from '@/shared/app-shell';
import { CardSectionHeading } from '@/features/editor/templates/primary/CardSectionHeading';
import { useOnboardingSession } from '../core/OnboardingSession';
import { onboardingStepLabel } from '../core/onboardingFlow';

const TASKS_CARD_WIDTH = 240;

/**
 * The onboarding as a checklist, in the editor's own Tasks card: the same card, header and
 * rows, with each step's state where a task shows its chat glyph.
 */
export function OnboardingTasks() {
  const session = useOnboardingSession();
  if (!session) return null;
  const currentIndex = session.steps.indexOf(session.current);
  return (
    <FloatingContainer
      as='section'
      tone='panel'
      aria-labelledby='onboarding-tasks-heading'
      radius={RIGHT_PANEL_MODULE_RADIUS}
      className={cn(PANEL_CARD_CLASS, 'pointer-events-auto')}
      style={{ width: TASKS_CARD_WIDTH }}
    >
      <CardSectionHeading id='onboarding-tasks-heading'>
        Tasks
      </CardSectionHeading>
      <ol className='flex flex-col gap-0.5 px-2'>
        {session.steps.map((step, index) => {
          const current = index === currentIndex;
          const done = index < currentIndex || index < session.reached;
          const reachable = index <= session.reached && !current;
          return (
            <li key={step}>
              <AppShell.Menu.Button
                emphasis='content'
                className='rounded-[8px] text-[13px] leading-5 text-[var(--editor-list-text)] aria-[pressed=true]:bg-[var(--editor-list-control)]'
                pressed={current}
                aria-current={current ? 'step' : undefined}
                aria-description={done && !current ? 'Done' : undefined}
                disabled={!reachable || session.saving}
                onClick={() => session.goTo(step)}
              >
                <span className='flex min-w-0 flex-1 items-center gap-1.5'>
                  <StepMark
                    state={current ? 'current' : done ? 'done' : 'todo'}
                  />
                  <span className='truncate'>{onboardingStepLabel(step)}</span>
                </span>
              </AppShell.Menu.Button>
            </li>
          );
        })}
      </ol>
    </FloatingContainer>
  );
}

/** A step's state in the 12px slot a task row gives its leading glyph. */
function StepMark({ state }: { readonly state: 'current' | 'done' | 'todo' }) {
  if (state === 'done')
    return (
      <Check
        aria-hidden='true'
        size={12}
        className='shrink-0 text-foreground-muted'
      />
    );
  return (
    <span
      aria-hidden='true'
      className='flex size-3 shrink-0 items-center justify-center'
    >
      <span
        className={cn(
          'size-1.5 rounded-full',
          state === 'current'
            ? 'bg-foreground'
            : 'ring-1 ring-foreground-muted',
        )}
      />
    </span>
  );
}
