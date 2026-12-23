import { DragProvider } from '@repo/ui-kit/list/drag';
import type { OnboardingSessionValue } from '@/features/onboarding/core/OnboardingSession';
import { onboardingStepLabel } from '@/features/onboarding/core/onboardingFlow';
import { TAB_SLOT_CLASS_NAME } from '@/shared/app-shell/tabs/styles';
import { PageTab } from '@/shared/app-shell/tabs/PageTab';
import '@/shared/app-shell/tabs/pageTabs.css';

/**
 * While the onboarding runs, the titlebar's tabs are its steps: the current step is the open tab,
 * and a step already reached opens again on click. Drawn with the page tab itself, so it is the
 * editor's own strip rather than a lookalike.
 */
export function OnboardingStepTabs({
  session,
}: {
  readonly session: OnboardingSessionValue;
}) {
  return (
    <div className='editor-tab-strip pointer-events-auto h-full w-full min-w-0'>
      <div
        role='tablist'
        aria-label='Onboarding steps'
        className='editor-tab-lane w-full'
      >
        <div className='editor-tab-viewport'>
          {/* The page strip's own row: it lays the cards out side by side. */}
          <div className='editor-tab-row'>
            <DragProvider>
              {session.steps.map((step, index) => {
                const active = step === session.current;
                return (
                  <span key={step} className={`${TAB_SLOT_CLASS_NAME} h-full`}>
                    <PageTab
                      id={`onboarding:${step}`}
                      name={onboardingStepLabel(step)}
                      active={active}
                      onActivate={() => {
                        if (index <= session.reached) session.goTo(step);
                      }}
                    />
                  </span>
                );
              })}
            </DragProvider>
          </div>
        </div>
      </div>
    </div>
  );
}
