import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { AnalyticsPrivacySettings } from '@/features/settings/AnalyticsPrivacySettings';
import {
  createAnalyticsPrivacy,
  installAnalyticsPrivacy,
} from '@/features/analytics-privacy/analyticsPrivacy';
import { AnalyticsOutbox } from '@/features/product-analytics/core/analyticsOutbox';
import { createProductAnalytics } from '@/features/product-analytics/core/productAnalytics';
import type { AnalyticsPrivacyPolicy } from '@repo/api-contracts';

it('exposes independent accessible choices and reports an accepted removal as pending', async () => {
  const store = new AnalyticsOutbox({ name: crypto.randomUUID() });
  const collector = createProductAnalytics({
    store,
    mode: 'local',
    endpoint: 'https://ui.test',
    platform: 'web',
    build: 'test',
    authorizedAccount: () => 'a',
    send: vi.fn(),
  });
  const subjectId = crypto.randomUUID();
  const policy = (
    deviceId: string,
    purposes = {
      product: false,
      replay: false,
      diagnostics: false,
    },
    revision = 0,
  ): AnalyticsPrivacyPolicy => ({
    deviceId,
    subjectId,
    accountId: 'a',
    accountGeneration: revision,
    deviceGeneration: revision,
    revision,
    purposes,
    rawMemory: false,
  });
  const update = vi.fn(
    async (request: {
      deviceId: string;
      purposes: AnalyticsPrivacyPolicy['purposes'];
      expectedRevision: number;
    }) =>
      policy(request.deviceId, request.purposes, request.expectedRevision + 1),
  );
  const privacy = createAnalyticsPrivacy({
    endpoint: 'https://ui.test',
    store,
    collector,
    storage: localStorage,
    changed: () => {},
    api: () => ({
      privacyGet: async ({ deviceId }) => policy(deviceId),
      privacyUpdate: update,
      privacyErase: async () => ({
        requestId: crypto.randomUUID(),
        status: 'pending',
      }),
      privacyErasureStatus: async () => ({ requests: [] }),
    }),
  });
  const uninstall = installAnalyticsPrivacy(privacy);
  const view = render(<AnalyticsPrivacySettings />);
  const share = () => screen.getByRole('switch', { name: 'Share usage data' });
  expect(share()).toHaveProperty('disabled', true);
  await collector.bindAccount('a');
  privacy.bind('a');
  await waitFor(() => expect(share()).toHaveProperty('disabled', false));
  expect(share().getAttribute('aria-checked')).toBe('false');
  await userEvent.click(share());
  // One switch shares everything that improves Crystal, never native crash memory.
  await waitFor(() =>
    expect(update.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        purposes: {
          product: true,
          replay: true,
          diagnostics: true,
        },
        rawMemory: false,
      }),
    ),
  );
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Delete data' })).toHaveProperty(
      'disabled',
      false,
    ),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Delete data' }));
  await waitFor(() =>
    expect(
      screen.getByText('Deletion requested. It can take a few days to finish.'),
    ).toBeTruthy(),
  );
  expect(share().getAttribute('aria-checked')).toBe('false');
  view.unmount();
  privacy.close();
  uninstall();
  await collector.close();
});
