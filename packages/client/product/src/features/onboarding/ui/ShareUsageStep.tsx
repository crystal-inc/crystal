import { CrystalMark } from '@/shared/components/CrystalMark';
import {
  privacySettings,
  sharingChoices,
} from '@/features/analytics-privacy/analyticsPrivacy';
import type { OnboardingSessionValue } from '../core/OnboardingSession';
import {
  OnboardingPrimaryButton,
  OnboardingSecondaryButton,
} from './OnboardingActions';

/**
 * A new account's last step: share usage data or not. Both answers are one click and equally
 * plain; the choice goes through the same consent update as Settings, then the flow finishes.
 */
export function ShareUsageStep({
  session,
}: {
  readonly session: OnboardingSessionValue;
}) {
  const answer = (share: boolean) => {
    void privacySettings.update(sharingChoices(share));
    session.next();
  };
  return (
    <>
      <header className='flex w-full flex-col items-center gap-7 text-center'>
        <CrystalMark
          solid
          aria-hidden='true'
          className='size-24 text-[var(--onboarding-text)]'
        />
        <div className='flex w-full flex-col items-center gap-2.5'>
          <h1 className='font-display text-[34px] leading-10 font-semibold tracking-[-0.02em] text-[var(--onboarding-text)]'>
            Build Crystal with us
          </h1>
          <p className='text-[14px] leading-5 text-[var(--onboarding-text-tertiary)]'>
            Share usage data, session recordings and crash reports, and help
            decide what comes next.
          </p>
          <p className='text-[14px] leading-5 text-[var(--onboarding-text-tertiary)]'>
            We’d love your feedback too:{' '}
            <span className='font-medium text-[var(--onboarding-text)] select-text'>
              support@crystal.design
            </span>
          </p>
        </div>
      </header>
      <div className='flex w-full flex-col gap-6'>
        <div className='grid w-full grid-cols-2 gap-2'>
          <OnboardingSecondaryButton
            disabled={session.saving}
            onClick={() => answer(false)}
          >
            Not now
          </OnboardingSecondaryButton>
          <OnboardingPrimaryButton
            disabled={session.saving}
            onClick={() => answer(true)}
          >
            {session.saving ? 'Saving…' : 'I’m in'}
          </OnboardingPrimaryButton>
        </div>
        <p className='text-center text-[12px] leading-4 text-[var(--onboarding-text-tertiary)]'>
          You can change this anytime in Settings.
        </p>
      </div>
    </>
  );
}
