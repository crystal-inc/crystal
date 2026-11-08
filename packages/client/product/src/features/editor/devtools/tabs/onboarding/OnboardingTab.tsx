import { useId } from 'react';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { useOptionalNavigation } from '@/navigation/RouterProvider';
import {
  replayOnboarding,
  setAlwaysReplayOnboarding,
  useOnboardingReplay,
} from '@/features/onboarding/dev/onboardingReplay';

/**
 * Run the onboarding again on this account the way a new account meets it after sign-up: from the
 * dashboard into a new, empty first file. Locally only: nothing is written to the server.
 */
export function OnboardingTab() {
  const id = useId();
  const replay = useOnboardingReplay();
  const navigation = useOptionalNavigation();
  const replayAsNewAccount = () => {
    replayOnboarding();
    navigation?.navigate({ screen: 'dashboard' });
  };
  return (
    <div className='flex flex-col gap-3 p-3 text-section-label'>
      <div className='flex items-center justify-between gap-3'>
        <span>{replay.active ? 'Replay running' : 'Onboarding'}</span>
        <button
          type='button'
          onClick={replayAsNewAccount}
          className='rounded border border-border px-2 py-1 hover:bg-surface-hover'
        >
          Replay as new account
        </button>
      </div>
      <div className='flex items-center justify-between gap-3'>
        <label htmlFor={id}>Always show on launch</label>
        <Toggle id={id} checked={replay.always} onChange={setAlwaysReplayOnboarding} />
      </div>
      <p className='text-foreground-muted'>
        Starts where a new account lands after sign-up: the dashboard, then a new empty
        file in Drafts. Answers stay on this device and are not saved.
      </p>
    </div>
  );
}
