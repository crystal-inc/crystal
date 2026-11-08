import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AnalyticsAccountPresence } from '@/features/product-analytics/ProductAnalyticsLifetime';
import { AnalyticsOutbox } from '@/features/product-analytics/core/analyticsOutbox';
import {
  createProductAnalytics,
  installProductAnalytics,
} from '@/features/product-analytics/core/productAnalytics';

vi.mock('@/features/analytics-privacy/analyticsPrivacy', () => ({
  privacySettings: { getSnapshot: () => snapshot, subscribe: () => () => {} },
}));
const snapshot = {
  collectionAuthority: {
    accountId: 'a',
    accountGeneration: 1,
    deviceGeneration: 1,
    purposes: { product: true },
  },
};
vi.mock('@/features/onboarding/queries/useOnboardingUsageSurface', () => ({
  useOnboardingUsageSurface: () => ({
    getSurface: () => 'product',
    subscribeSurfaceChanges: () => () => {},
  }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('denies the final interval from the retired A lifetime after B signs in', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const analytics = createProductAnalytics({
    store: new AnalyticsOutbox({ name: crypto.randomUUID() }),
    endpoint: 'test',
    platform: 'macos',
    build: 'test',
    mode: 'local',
    authorizedAccount: () => null,
    send: vi.fn(),
  });
  const uninstall = installProductAnalytics(analytics);
  await analytics.bindAccount('a', 'local');
  await analytics.setConsent({
    accountGeneration: 1,
    deviceGeneration: 1,
    deviceId: crypto.randomUUID(),
    purposes: {
      product: true,
      categories: false,
      replay: false,
      diagnostics: false,
    },
  });
  const view = render(
    <AnalyticsAccountPresence
      accountId='a'
      storage='local'
      onboarding={false}
    />,
  );
  await analytics.snapshot();
  await analytics.bindAccount('b', 'hosted');
  view.unmount();
  expect((await analytics.snapshot()).events).toEqual([]);
  await analytics.bindAccount('a');
  expect((await analytics.snapshot()).events).toEqual([]);
  uninstall();
  await analytics.close();
});
