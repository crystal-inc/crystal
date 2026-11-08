import { afterEach, expect, it, vi } from 'vitest';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { env } from '@/env';
import {
  startApplicationAnalytics,
  attachAnalyticsSession,
  attachOfflineAnalyticsAccount,
} from '@/features/product-analytics/startApplicationAnalytics';
import { privacySettings } from '@/features/analytics-privacy/analyticsPrivacy';
import { reportReactError } from '@/features/observability/createBrowserObservability';
import { createDiagnosticDelivery } from '@/features/observability/diagnosticDelivery';
const fixture = vi.hoisted(() => ({
  database: 'auth-recovery-' + Math.random(),
  ready: false,
  privacyGets: 0,
  subject: 'a98785f7-1313-4541-bf3e-006de40c496c',
}));
vi.mock('@/shared/api/client', () => ({
  createAccountApiClient: () => ({
    productAnalytics: {
      privacyGet: async ({ deviceId }: { deviceId: string }) => {
        fixture.privacyGets++;
        return {
          accountId: 'a',
          deviceId,
          subjectId: fixture.subject,
          accountGeneration: 1,
          deviceGeneration: 1,
          revision: 1,
          purposes: {
            product: false,
            categories: false,
            replay: false,
            diagnostics: true,
          },
          rawMemory: false,
        };
      },
      privacyErasureStatus: async () => ({ requests: [] }),
    },
  }),
}));
vi.mock(
  '@/features/observability/createBrowserObservability',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/features/observability/createBrowserObservability')
      >();
    return {
      ...actual,
      createBrowserObservability: async (
        config: Parameters<typeof actual.createBrowserObservability>[0],
      ) => {
        const client = await actual.createBrowserObservability({
          ...config,
          mode: 'remote',
          sentryDsn: 'http://public@localhost:9876/1',
          diagnosticDatabaseName: fixture.database,
          reserve: async () => ({
            allowed: true,
            expiresAt: Date.now() + 60000,
          }),
        });
        fixture.ready = true;
        return client;
      },
    };
  },
);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it.each([false, true])(
  'restores only protected local diagnostics after cold HTTP503, preserving expired=%s queued reports',
  async (expired) => {
    fixture.database = 'auth-cold-' + crypto.randomUUID();
    fixture.ready = false;
    const databaseName = crypto.randomUUID();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetch = vi.fn(async () => new Response('', { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const session = createBrowserAuthSession({
      baseUrl: 'https://auth.test',
      fetch: async () =>
        Response.json({
          principal: {
            userId: 'a',
            sessionId: 's',
            email: 'user@example.test',
            roles: ['user'],
          },
          csrfToken: 'csrf',
          expiresAt: Date.now() + 60000,
          refreshAfter: Date.now() + 30000,
          providers: [],
        }),
    });
    await session.bootstrap();
    localStorage.setItem(
      `crystal:analytics-privacy:${JSON.stringify([env.VITE_API_URL, 'a'])}`,
      JSON.stringify({
        epoch: crypto.randomUUID(),
        choices: {
          product: false,
          categories: false,
          replay: false,
          diagnostics: true,
          rawMemory: false,
        },
      }),
    );
    let stop = startApplicationAnalytics({
      platform: 'web',
      build: 'test',
      databaseName,
    });
    attachAnalyticsSession(session);
    const inspector = createDiagnosticDelivery({
      dsn: 'http://public@localhost:9876/1',
      databaseName: fixture.database,
      reserve: async () => ({ allowed: false, expiresAt: 0 }),
    });
    try {
      await vi.waitFor(() =>
        expect(privacySettings.getSnapshot().policy?.purposes.diagnostics).toBe(
          true,
        ),
      );
      await vi.waitFor(() => expect(fixture.ready).toBe(true), {
        timeout: 10000,
      });
      reportReactError(new TypeError('approved before restart'));
      await (await import('@sentry/react')).flush(5000);
      await vi.waitFor(async () => expect(await inspector.pending()).toBe(1));
      await stop();
      if (expired)
        vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 7 * 86400000 + 1);
      fixture.ready = false;
      const unavailable = createBrowserAuthSession({
        baseUrl: 'https://auth.test',
        fetch: async () => new Response('', { status: 503 }),
      });
      await unavailable.bootstrap();
      stop = startApplicationAnalytics({
        platform: 'web',
        build: 'test',
        databaseName,
      });
      attachAnalyticsSession(unavailable);
      expect(privacySettings.getSnapshot().accountId).toBeNull();
      const detach = attachOfflineAnalyticsAccount('a');
      await vi.waitFor(() =>
        expect(privacySettings.getSnapshot().collectionStatus).toBe(
          expired ? 'expired' : 'cached',
        ),
      );
      await vi.waitFor(() => expect(fixture.ready).toBe(true), {
        timeout: 10000,
      });
      expect(await inspector.pending()).toBe(1);
      expect(privacySettings.getSnapshot().policy).toBeNull();
      const reads = fixture.privacyGets;
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('online'));
      expect(fixture.privacyGets).toBe(reads);
      reportReactError(new RangeError('new local-only diagnostic'));
      await (await import('@sentry/react')).flush(5000);
      await vi.waitFor(async () =>
        expect(await inspector.pending()).toBe(expired ? 1 : 2),
      );
      expect(fetch).not.toHaveBeenCalled();
      detach?.();
    } finally {
      await stop();
      await inspector.close();
    }
  },
);
it('preserves offline diagnostics through indeterminate and HTTP503 sessions and resumes the same account', async () => {
  fixture.database = 'auth-recovery-' + crypto.randomUUID();
  fixture.ready = false;
  let online = false;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  const sent: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
      sent.push(String(options?.body));
      return new Response('', { status: 200 });
    }),
  );
  const sessionFetch = async () =>
    Response.json({
      principal: {
        userId: 'a',
        sessionId: 's',
        email: 'user@example.test',
        roles: ['user'],
      },
      csrfToken: 'csrf',
      expiresAt: Date.now() + 60000,
      refreshAfter: Date.now() + 30000,
      providers: [],
    });
  const first = createBrowserAuthSession({
    baseUrl: 'https://auth.test',
    fetch: sessionFetch,
  });
  await first.bootstrap();
  localStorage.setItem(
    `crystal:analytics-privacy:${JSON.stringify([env.VITE_API_URL, 'a'])}`,
    JSON.stringify({
      epoch: 'approved',
      choices: {
        product: false,
        categories: false,
        replay: false,
        diagnostics: true,
        rawMemory: false,
      },
    }),
  );
  const stop = startApplicationAnalytics({
    platform: 'web',
    build: 'test',
    databaseName: crypto.randomUUID(),
  });
  attachAnalyticsSession(first);
  const inspector = createDiagnosticDelivery({
    dsn: 'http://public@localhost:9876/1',
    databaseName: fixture.database,
    reserve: async () => ({ allowed: false, expiresAt: 0 }),
  });
  try {
    await vi.waitFor(() =>
      expect(privacySettings.getSnapshot()).toMatchObject({
        policy: { purposes: { diagnostics: true } },
      }),
    );
    await vi.waitFor(() => expect(fixture.ready).toBe(true), {
      timeout: 10000,
    });
    reportReactError(new TypeError('sensitive content'));
    await (await import('@sentry/react')).flush(5000);
    await vi.waitFor(async () => expect(await inspector.pending()).toBe(1));
    const replacement = createBrowserAuthSession({
      baseUrl: 'https://auth.test',
      fetch: sessionFetch,
    });
    attachAnalyticsSession(replacement);
    await vi.waitFor(() =>
      expect(privacySettings.getSnapshot().collectionStatus).toBe('cached'),
    );
    expect(await inspector.pending()).toBe(1);
    const unavailable = createBrowserAuthSession({
      baseUrl: 'https://auth.test',
      fetch: async () => new Response('', { status: 503 }),
    });
    await unavailable.bootstrap();
    attachAnalyticsSession(unavailable);
    await vi.waitFor(() =>
      expect(privacySettings.getSnapshot().collectionStatus).toBe('cached'),
    );
    const reads = fixture.privacyGets;
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('online'));
    expect(fixture.privacyGets).toBe(reads);
    expect(privacySettings.getSnapshot().policy).toBeNull();
    reportReactError(new RangeError('warm cached diagnostic'));
    await (await import('@sentry/react')).flush(5000);
    await vi.waitFor(async () => expect(await inspector.pending()).toBe(2));
    attachAnalyticsSession(replacement);
    await replacement.bootstrap();
    await vi.waitFor(() =>
      expect(privacySettings.getSnapshot().policy?.purposes.diagnostics).toBe(
        true,
      ),
    );
    online = true;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toContain(fixture.subject);
    expect(sent[0]).not.toContain('sensitive content');
  } finally {
    await stop();
    await inspector.close();
  }
});
