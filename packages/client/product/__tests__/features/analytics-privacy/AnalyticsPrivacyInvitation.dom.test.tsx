import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AnalyticsPrivacyInvitation } from '@/features/analytics-privacy/AnalyticsPrivacyInvitation';
import {
  createAnalyticsPrivacy,
  installAnalyticsPrivacy,
  type PrivacyApi,
} from '@/features/analytics-privacy/analyticsPrivacy';
import { AnalyticsOutbox } from '@/features/product-analytics/core/analyticsOutbox';
import { createProductAnalytics } from '@/features/product-analytics/core/productAnalytics';
import type { AnalyticsPrivacyPolicy } from '@repo/api-contracts';
const fixture = vi.hoisted(() => ({ mode: 'remote' }));
vi.mock('@/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/env')>();
  return {
    env: {
      ...actual.env,
      get VITE_ANALYTICS_MODE() {
        return fixture.mode;
      },
    },
  };
});
afterEach(() => {
  fixture.mode = 'remote';
  localStorage.clear();
});
async function setup(
  options: {
    endpoint?: string;
    database?: string;
    offline?: boolean;
    historyOffline?: boolean;
  } = {},
) {
  const endpoint = options.endpoint ?? crypto.randomUUID();
  const database = options.database ?? crypto.randomUUID();
  const store = new AnalyticsOutbox({ name: database });
  const collector = createProductAnalytics({
    store,
    endpoint,
    mode: 'local',
    platform: 'web',
    build: 'test',
    authorizedAccount: () => 'a',
    send: vi.fn(),
  });
  const policy = (
    accountId: string,
    deviceId: string,
    purposes = {
      product: false,
      categories: false,
      replay: false,
      diagnostics: false,
    },
    generation = 0,
  ): AnalyticsPrivacyPolicy => ({
    accountId,
    deviceId,
    subjectId: '563b3e06-5997-414b-8e06-a6c26a623acd',
    accountGeneration: generation,
    deviceGeneration: generation,
    revision: generation,
    purposes,
    rawMemory: false,
  });
  const get = vi.fn(async (account: string, device: string) => {
    if (options.offline) throw new Error('offline');
    return policy(account, device);
  });
  const update = vi.fn(
    async (
      account: string,
      request: Parameters<PrivacyApi['privacyUpdate']>[0],
    ) =>
      policy(
        account,
        request.deviceId,
        request.purposes,
        request.expectedRevision + 1,
      ),
  );
  const privacy = createAnalyticsPrivacy({
    endpoint,
    store,
    collector,
    storage: localStorage,
    changed: () => {},
    api: (account) => ({
      privacyGet: ({ deviceId }) => get(account, deviceId),
      privacyUpdate: (request) => update(account, request),
      privacyErase: async () => ({
        requestId: crypto.randomUUID(),
        status: 'pending',
      }),
      privacyErasureStatus: async () => {
        if (options.historyOffline) throw new Error('history offline');
        return { requests: [] };
      },
    }),
  });
  const uninstall = installAnalyticsPrivacy(privacy);
  await collector.bindAccount('a');
  privacy.bind('a');
  await vi.waitFor(() => expect(privacy.getSnapshot().busy).toBe(false));
  return {
    privacy,
    collector,
    update,
    endpoint,
    database,
    async close() {
      privacy.close();
      uninstall();
      await collector.close();
    },
  };
}
function app(accountId = 'a') {
  return (
    <>
      <AnalyticsPrivacyInvitation accountId={accountId} />
      <input aria-label='Canvas name' defaultValue='Work' />
    </>
  );
}
it('defaults every choice off and continues without sharing while keeping the app mounted', async () => {
  const h = await setup();
  const view = render(app());
  try {
    const canvas = screen.getByRole('textbox', { name: 'Canvas name' });
    await userEvent.type(canvas, ' continues');
    await userEvent.click(screen.getByText('Choose optional sharing'));
    for (const control of screen.getAllByRole('checkbox'))
      expect(control).toHaveProperty('checked', false);
    expect(h.update).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Continue without sharing' }),
    );
    expect(h.update).not.toHaveBeenCalled();
    await h.collector.capture({ type: 'app.ready' });
    expect((await h.collector.snapshot()).events).toEqual([]);
    expect(
      screen.queryByRole('region', { name: 'Optional sharing invitation' }),
    ).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Canvas name' })).toBe(canvas);
  } finally {
    view.unmount();
    await h.close();
  }
});
it('saves only explicitly selected choices after Continue', async () => {
  const h = await setup();
  const view = render(app());
  try {
    await userEvent.click(screen.getByText('Choose optional sharing'));
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Product analytics' }),
    );
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Agent activity categories' }),
    );
    expect(h.update).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Save sharing choices' }),
    );
    await waitFor(() =>
      expect(h.update).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({
          purposes: {
            product: true,
            categories: true,
            replay: false,
            diagnostics: false,
          },
          rawMemory: false,
        }),
      ),
    );
    expect(
      screen.queryByRole('region', { name: 'Optional sharing invitation' }),
    ).toBeNull();
  } finally {
    view.unmount();
    await h.close();
  }
});
it('never obstructs the app when privacy authority is offline or unknown', async () => {
  const h = await setup({ offline: true });
  const view = render(app());
  try {
    expect(
      screen.queryByRole('region', { name: 'Optional sharing invitation' }),
    ).toBeNull();
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Canvas name' }),
      ' offline',
    );
    expect(screen.getByRole('textbox', { name: 'Canvas name' })).toHaveProperty(
      'value',
      'Work offline',
    );
  } finally {
    view.unmount();
    await h.close();
  }
});
it('persists dismissal despite a failed update and never transfers an A decision to B', async () => {
  const h = await setup();
  h.update.mockRejectedValueOnce(new Error('offline'));
  const view = render(app());
  await userEvent.click(screen.getByText('Choose optional sharing'));
  await userEvent.click(
    screen.getByRole('checkbox', { name: 'Product analytics' }),
  );
  await userEvent.click(
    screen.getByRole('button', { name: 'Save sharing choices' }),
  );
  await waitFor(() => expect(h.update).toHaveBeenCalled());
  view.unmount();
  await h.close();
  const next = await setup({ endpoint: h.endpoint, database: h.database });
  const reopened = render(app());
  try {
    expect(
      screen.queryByRole('region', { name: 'Optional sharing invitation' }),
    ).toBeNull();
    await next.collector.bindAccount('b');
    next.privacy.bind('b');
    reopened.rerender(app('b'));
    await waitFor(() =>
      expect(
        screen.getByRole('region', { name: 'Optional sharing invitation' }),
      ).toBeTruthy(),
    );
    await userEvent.click(screen.getByText('Choose optional sharing'));
    for (const control of screen.getAllByRole('checkbox'))
      expect(control).toHaveProperty('checked', false);
  } finally {
    reopened.unmount();
    await next.close();
  }
});
it('does not invite collection in local builds', async () => {
  fixture.mode = 'local';
  const h = await setup();
  const view = render(app());
  try {
    expect(
      screen.queryByRole('region', { name: 'Optional sharing invitation' }),
    ).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Canvas name' })).toBeTruthy();
  } finally {
    view.unmount();
    await h.close();
  }
});

it('still offers a ready invitation when only history status is unavailable', async () => {
  const h = await setup({ historyOffline: true });
  const view = render(app());
  try {
    expect(
      screen.getByRole('region', { name: 'Optional sharing invitation' }),
    ).toBeTruthy();
    expect(h.privacy.getSnapshot().error).toBeNull();
    await waitFor(() =>
      expect(h.privacy.getSnapshot().erasureError).toContain(
        'Removal status is unavailable',
      ),
    );
    expect(screen.getByRole('textbox', { name: 'Canvas name' })).toBeTruthy();
  } finally {
    view.unmount();
    await h.close();
  }
});
