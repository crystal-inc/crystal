import { useId } from 'react';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { useOptionalNavigation } from '@/navigation/RouterProvider';
import {
  replayOnboarding,
  setAlwaysReplayOnboarding,
  useOnboardingReplay,
} from '@/features/onboarding/dev/onboardingReplay';
import { replayDeviceSetup } from '@/features/onboarding/device/useDeviceSetup';
import { getClientHost } from '@/platform/clientHostRegistry';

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
        <Toggle
          id={id}
          checked={replay.always}
          onChange={setAlwaysReplayOnboarding}
        />
      </div>
      <p className='text-foreground-muted'>
        A first user’s whole flow: the questions, then this device’s setup
        (Connect agents, Connect MCP; macOS app only). Starts where a new
        account lands after sign-up: the dashboard, then a new empty file in
        Drafts. Answers stay on this device and are not saved.
      </p>
      <div className='flex items-center justify-between gap-3'>
        <span>Device setup</span>
        <button
          type='button'
          disabled={!getClientHost().mcp?.clientSetup}
          onClick={replayDeviceSetup}
          className='rounded border border-border px-2 py-1 hover:bg-surface-hover disabled:opacity-50'
        >
          Show setup
        </button>
      </div>
      <p className='text-foreground-muted'>
        The device’s setup on its own, as a signed-in user meets it on a new
        Mac: Connect agents, then Connect MCP. A choice you make in it is
        recorded and acted on (an automatic one edits the apps’ settings);
        leaving it records nothing.
      </p>
    </div>
  );
}
