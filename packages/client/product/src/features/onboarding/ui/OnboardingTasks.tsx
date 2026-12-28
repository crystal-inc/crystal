import { Check } from '@repo/ui-kit/icons';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  PANEL_CARD_CLASS,
  PANEL_CARD_ROW_CLASS,
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  RIGHT_PANEL_MODULE_RADIUS,
} from '@/shared/app-shell';
import { CardSectionHeading } from '@/features/editor/templates/primary/CardSectionHeading';
import { useOnboardingSession } from '../core/OnboardingSession';
import {
  onboardingStepIcon,
  onboardingStepLabel,
} from '../core/onboardingFlow';

/**
 * The onboarding as a checklist, drawn as the Layers card that takes its place in the editor: the
 * same card, width and rows. A step leads with its glyph, as a layer does with its type, and says
 * it is done at the row's far edge, where a layer keeps its state.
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
      style={{ width: PROPERTIES_PANEL_DEFAULT_WIDTH }}
    >
      <CardSectionHeading id='onboarding-tasks-heading'>
        Tasks
      </CardSectionHeading>
      <ol className='flex flex-col gap-1 px-2'>
        {session.steps.map((step, index) => {
          const Icon = onboardingStepIcon(step);
          const current = index === currentIndex;
          const done =
            !current && (index < currentIndex || index < session.reached);
          const reachable = index <= session.reached && !current;
          return (
            <li key={step}>
              <button
                type='button'
                aria-pressed={current}
                aria-current={current ? 'step' : undefined}
                aria-description={done ? 'Done' : undefined}
                disabled={!reachable || session.saving}
                onClick={() => session.goTo(step)}
                className={cn(
                  PANEL_CARD_ROW_CLASS,
                  'gap-2 pl-2 outline-none enabled:cursor-pointer enabled:hover:bg-app-control-hover focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:ring-inset',
                  current && 'bg-[var(--panel-well-bg)]',
                  !current && !reachable && 'text-app-label-muted',
                )}
              >
                <Icon
                  aria-hidden='true'
                  size={16}
                  className='shrink-0 text-app-label-muted'
                />
                <span className='min-w-0 flex-1 truncate'>
                  {onboardingStepLabel(step)}
                </span>
                {done ? (
                  <Check
                    aria-hidden='true'
                    size={14}
                    className='mx-px shrink-0 text-app-label-muted'
                  />
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </FloatingContainer>
  );
}
