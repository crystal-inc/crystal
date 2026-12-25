import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { UnavailableScreen } from '@/shared/app-shell/layouts/UnavailableScreen';
import type { ApiClient } from '@/shared/api/client';
import { getClientHost } from '@/platform/clientHostRegistry';
import { useState, type ReactNode } from 'react';
import {
  EMPTY_ONBOARDING_ANSWERS,
  type CompleteOnboarding,
  type OnboardingState,
} from '@repo/api-contracts';
import { OnboardingSessionProvider } from './core/OnboardingSession';
import type { PendingOnboarding } from './core/onboardingDraftStore';
import {
  endOnboardingReplay,
  useOnboardingReplay,
} from './dev/onboardingReplay';
import { useAccountOnboarding } from './queries/useAccountOnboarding';
import { useDeviceSetup } from './device/useDeviceSetup';
import { requestStarterCanvas } from '@/features/tour/starter/starterCanvasRequest';
import { PrepareStarterCanvas } from '@/features/tour/starter/StarterCanvas';

/**
 * Loads the account's onboarding once, then lets the product open. A pending onboarding is not a
 * screen in front of the product any more: it is published to the editor, which runs it on the
 * canvas of the user's first file.
 */
export function OnboardingBoundary({
  userId,
  children,
  api,
  isCurrentAccount,
  blocking = true,
}: {
  userId: string;
  children: ReactNode;
  api?: Pick<ApiClient, 'onboarding'>;
  isCurrentAccount?: () => boolean;
  /** False: open the product at once and run the onboarding only once the server says so. */
  blocking?: boolean;
}) {
  const onboarding = useAccountOnboarding(userId, api, isCurrentAccount);
  const replay = useOnboardingReplay();
  // The device's own setup (agents, Crystal in agent apps) runs once per device: as the last steps
  // of an account's onboarding, or on its own after sign-in when the account has none.
  const device = useDeviceSetup();
  // The product opens on a fresh server answer, never on a cached one, and then stays open: a
  // later read (or a failed one) must never unmount the editor the user is working in.
  const [opened, setOpened] = useState(false);
  if (!opened && onboarding.isFetchedAfterMount && onboarding.isSuccess)
    setOpened(true);
  if ((!opened || !onboarding.data) && blocking) {
    if (onboarding.isError && onboarding.isFetchedAfterMount)
      return (
        <UnavailableScreen
          title='We couldn’t load your account. Please try again.'
          onRetry={() => void onboarding.refetch()}
        />
      );
    return (
      <main className='auth-screen flex min-h-dvh items-center justify-center bg-app-shell px-6 text-app-ink'>
        <InlineNotice appearance='plain' severity='info'>
          {onboarding.fetchStatus === 'paused'
            ? 'Waiting for a connection…'
            : 'Getting Crystal ready…'}
        </InlineNotice>
      </main>
    );
  }
  const localAi = getClientHost().localAi;
  const data = opened ? onboarding.data : undefined;
  const serverPending: PendingOnboarding | null =
    data?.status === 'pending' ? data : null;
  // Development replay: the same flow on a finished account, kept entirely on this device.
  const replaying = replay.active && !serverPending;
  return (
    <OnboardingSessionProvider
      pending={replaying ? replayState(replay.generation) : serverPending}
      connectAvailable={Boolean(
        localAi?.connectProvider && localAi.prepareProvider,
      )}
      device={device}
      onComplete={(command) =>
        // A finished questionnaire opens the welcome canvas; a device's setup alone does not.
        // Requested before the product opens, so its first frame is already on the way there.
        (replaying ? finishReplay : onboarding.complete)(command, () =>
          requestStarterCanvas(userId),
        )
      }
      draftStore={replaying ? undefined : onboarding.draftStore}
    >
      {serverPending || replaying ? <PrepareStarterCanvas /> : null}
      {children}
    </OnboardingSessionProvider>
  );
}

/** A fresh questionnaire for a replay; each replay is its own revision, so it starts over. */
function replayState(generation: number): PendingOnboarding {
  return {
    status: 'pending',
    version: 1,
    revision: 1_000_000 + generation,
    currentStep: 'role',
    answers: { ...EMPTY_ONBOARDING_ANSWERS },
  };
}

async function finishReplay(
  command: CompleteOnboarding,
  beforeOpen: () => void,
): Promise<OnboardingState> {
  beforeOpen();
  endOnboardingReplay();
  return {
    status: 'completed',
    version: command.version,
    revision: 0,
    answers: command.answers,
    completedAt: new Date().toISOString(),
  };
}
