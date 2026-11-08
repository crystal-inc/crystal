import { useSyncExternalStore } from 'react';
import { privacySettings } from '@/features/analytics-privacy/analyticsPrivacy';
import { useMountEffect } from '@repo/shared/react';
import { useOnboardingUsageSurface } from '@/features/onboarding/queries/useOnboardingUsageSurface';
import { AccountUsageReporter } from '@/features/app-usage/AccountUsageReporter';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import {
  attachAnalyticsSession,
  attachOfflineAnalyticsAccount,
} from './startApplicationAnalytics';
import {
  bindAnalyticsAccount,
  bindAccountProductTracker,
} from './core/productAnalytics';

/** The host owns collection; React only attaches its existing authenticated session. */
export function ProductAnalyticsLifetime({
  session,
}: {
  session: BrowserAuthSession;
}) {
  useMountEffect(() => attachAnalyticsSession(session));
  return null;
}

function ConsentedAccountPresence({
  accountId,
  storage,
  onboarding,
}: {
  accountId: string;
  storage: 'local' | 'hosted';
  onboarding: boolean;
}) {
  const surface = useOnboardingUsageSurface(accountId);
  const track = bindAccountProductTracker(accountId, { storage });
  useMountEffect(() => {
    bindAnalyticsAccount(accountId, storage);
    track({
      type: 'app.ready',
      durationMs: Math.min(86_400_000, Math.round(performance.now())),
    });
  });
  return (
    <AccountUsageReporter
      getSurface={onboarding ? surface.getSurface : () => 'product'}
      subscribeSurfaceChanges={surface.subscribeSurfaceChanges}
      isCurrentAccount={() => true}
      emit={(usage) => {
        track({ type: 'presence', usage });
        return true;
      }}
    />
  );
}

export function AnalyticsAccountPresence(
  props: Parameters<typeof ConsentedAccountPresence>[0],
) {
  const privacy = useSyncExternalStore(
    privacySettings.subscribe,
    privacySettings.getSnapshot,
    privacySettings.getSnapshot,
  );
  const policy = privacy.collectionAuthority;
  if (!policy?.purposes.product || policy.accountId !== props.accountId)
    return null;
  return (
    <ConsentedAccountPresence
      key={JSON.stringify([
        policy.accountId,
        policy.accountGeneration,
        policy.deviceGeneration,
      ])}
      {...props}
    />
  );
}

export function OfflineAnalyticsCollectionLifetime({
  accountId,
}: {
  accountId: string;
}) {
  useMountEffect(() => attachOfflineAnalyticsAccount(accountId));
  return null;
}
