import { SkipNext } from '@repo/ui-kit/icons';
import { Toolbar } from '@/features/editor/ui/toolbar';
import type { OnboardingSessionValue } from '@/features/onboarding/core/OnboardingSession';
import { MoveToolMenu } from './MoveToolMenu';

/**
 * The tools row while the onboarding runs: Move, and a way out of the questions. The drawing
 * tools and their shortcuts arrive with the editor proper, once the onboarding is done.
 */
export function OnboardingToolBars({
  session,
}: {
  readonly session: OnboardingSessionValue;
}) {
  return (
    <Toolbar.Provider orientation='horizontal'>
      <div role='toolbar' aria-label='Editor tools' className='relative z-50 flex items-center'>
        <Toolbar.Bar className='gap-1'>
          <MoveToolMenu />
          <Toolbar.Separator />
          <button
            type='button'
            disabled={session.saving}
            onClick={session.finish}
            className='flex h-10 items-center gap-1.5 rounded-lg pr-2.5 pl-3 text-[13px] leading-[18px] font-medium text-foreground-secondary outline-none hover:bg-app-row-hover focus-visible:shadow-[0_0_0_2px_var(--primary)] disabled:opacity-50'
          >
            Skip questions
            <SkipNext aria-hidden='true' className='size-4' />
          </button>
        </Toolbar.Bar>
      </div>
    </Toolbar.Provider>
  );
}
