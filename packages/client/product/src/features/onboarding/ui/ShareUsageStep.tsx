import { answerShareUsage } from '../core/answerShareUsage';
import type { OnboardingSessionValue } from '../core/OnboardingSession';
import {
  OnboardingPrimaryButton,
  OnboardingQuietAction,
} from './OnboardingActions';
import { StartScreenHeader } from '@/shared/components/StartScreenHeader';

/** A new account's last step: share usage data or not, each answer one click. */
export function ShareUsageStep({
  session,
}: {
  readonly session: OnboardingSessionValue;
}) {
  return (
    <>
      <StartScreenHeader
        title='Build Crystal with us'
        description='Thanks for using Crystal. Can we collect usage data and crash reports to keep improving it? You can change this anytime in Settings.'
      />
      <div className='flex w-full flex-col gap-6'>
        <OnboardingPrimaryButton
          disabled={session.saving}
          onClick={() => answerShareUsage(session, true)}
        >
          {session.saving ? 'Saving…' : 'Yes, let’s start'}
        </OnboardingPrimaryButton>
        <OnboardingQuietAction
          prompt='Don’t want to?'
          action='Not now'
          disabled={session.saving}
          onClick={() => answerShareUsage(session, false)}
        />
      </div>
    </>
  );
}
