import { SkipNext } from '@repo/ui-kit/icons';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { answerShareUsage } from '@/features/onboarding/core/answerShareUsage';
import type { OnboardingSessionValue } from '@/features/onboarding/core/OnboardingSession';
import { isQuestionStep } from '@/features/onboarding/core/onboardingFlow';
import { MoveToolMenu } from './MoveToolMenu';

/**
 * The tools row while the onboarding runs: Move, and a way past the questions, then the agent
 * steps, then the usage-data step (sharing nothing). The drawing tools and their shortcuts
 * arrive with the editor proper, once the onboarding is done.
 */
export function OnboardingToolBars({
  session,
}: {
  readonly session: OnboardingSessionValue;
}) {
  const skip = isQuestionStep(session.current)
    ? { label: 'Skip questions', run: session.skipQuestions }
    : session.current === 'share_usage'
      ? { label: 'Skip', run: () => answerShareUsage(session, false) }
      : { label: 'Skip agents', run: session.skipAgents };
  return (
    <Toolbar.Provider orientation='horizontal'>
      <div
        role='toolbar'
        aria-label='Editor tools'
        className='relative z-50 flex items-center'
      >
        <Toolbar.Bar className='gap-1'>
          <MoveToolMenu />
          <Toolbar.Separator />
          <button
            type='button'
            disabled={session.saving}
            onClick={skip.run}
            className='flex h-10 items-center gap-1.5 rounded-lg pr-2.5 pl-3 text-[13px] leading-[18px] font-medium text-foreground-secondary outline-none hover:bg-app-row-hover focus-visible:shadow-[0_0_0_2px_var(--primary)] disabled:opacity-50'
          >
            {skip.label}
            <SkipNext aria-hidden='true' className='size-4' />
          </button>
        </Toolbar.Bar>
      </div>
    </Toolbar.Provider>
  );
}
