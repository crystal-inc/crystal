import { withRequestDeadline } from '@/shared/sync/requestDeadline';
import {
  createAnalyticsPrivacy,
  installAnalyticsPrivacy,
  isTransientPrivacyFailure,
} from '@/features/analytics-privacy/analyticsPrivacy';
import { createNativeDiagnosticSync } from '@/features/observability/nativeDiagnosticSync';
import { watchPageState } from '@/features/observability/pageState';
import type { ClientHost } from '@/platform/ClientHost';
import { analyticsEnvironment, env } from '@/env';
import type {
  BrowserAuthSession,
  BrowserAuthSnapshot,
} from '@/features/auth/authSession';
import { createAccountApiClient } from '@/shared/api/client';
import { subscribeResumeSignals } from '@/shared/sync/resumeSignals';
import {
  createBrowserObservability,
  installBrowserObservability,
} from '@/features/observability/createBrowserObservability';
import {
  windowErrorDetail,
  type ThrownDetail,
} from '@/features/observability/diagnosticOrigin';
import { receiverPlatform } from './core/receiverPlatform';
import { AnalyticsOutbox } from './core/analyticsOutbox';
import {
  createProductAnalytics,
  installProductAnalytics,
  trackProduct,
} from './core/productAnalytics';
import type { ProductAnalyticsEvent } from '@repo/api-contracts';

type RuntimeInfo = Pick<ProductAnalyticsEvent, 'platform' | 'build'> & {
  nativeDiagnostics?: ClientHost['nativeDiagnostics'];
};
let active: {
  attach(session: BrowserAuthSession): () => void;
  info(info: RuntimeInfo): void;
  local(accountId: string): () => void;
} | null = null;

/** Host-owned startup: collection and error capture precede the first React render. */
export function startApplicationAnalytics(
  config: RuntimeInfo & {
    databaseName?: string;
    rejectedCommand?: (error: unknown) => string | undefined;
  },
) {
  let session: BrowserAuthSession | null = null;
  let lastVerifiedSnapshot: BrowserAuthSnapshot | null = null;
  let attachment: object | null = null;
  let offlineAttachment: { accountId: string; token: object } | null = null;
  const lifetime = new AbortController();
  let disposed = false;
  let browser:
    Awaited<ReturnType<typeof createBrowserObservability>> | undefined;
  let stopBrowser: (() => Promise<void>) | undefined;
  let stopAuth: (() => void) | undefined;
  let diagnosticsHost: ClientHost['nativeDiagnostics'];
  let stopPageState: (() => void) | undefined;
  let nativeDiagnostics:
    ReturnType<typeof createNativeDiagnosticSync> | undefined;
  const store = new AnalyticsOutbox({ name: config.databaseName });
  const forReceiver = (platform: ProductAnalyticsEvent['platform']) =>
    receiverPlatform(platform, env.VITE_ANALYTICS_DESKTOP_PLATFORMS === 'true');
  const analytics = createProductAnalytics({
    store,
    permitted: () => privacy?.permits() ?? false,
    deliveryPermitted: () => !!privacy.current(),
    endpoint: env.VITE_API_URL,
    platform: forReceiver(config.platform),
    build: config.build,
    mode: env.VITE_ANALYTICS_MODE,
    replaySessionId: () => browser?.getReplaySessionId() ?? null,
    authorizedAccount: () => {
      const current = session?.getSnapshot();
      return current?.status === 'authenticated'
        ? current.principal.userId
        : null;
    },
    send: (userId, events, signal) => {
      if (!session)
        return Promise.reject(new Error('ANALYTICS_NOT_AUTHENTICATED'));
      return createAccountApiClient({
        session,
        userId,
      }).productAnalytics.record(
        {
          events: events.map((event) => ({
            ...event,
            platform: forReceiver(event.platform),
          })),
        },
        { signal },
      );
    },
  });
  const uninstall = installProductAnalytics(analytics);
  const updateBrowser = (_policy?: unknown, purge = true) => {
    const policy = privacy?.current();
    const diagnostic = privacy?.diagnosticCollection();
    if (diagnostic)
      browser?.setDiagnosticCollectionIdentity({
        subjectId: diagnostic.subjectId,
        generation: JSON.stringify([
          diagnostic.accountGeneration,
          diagnostic.deviceGeneration,
          diagnostic.deviceId,
          diagnostic.subjectId,
        ]),
        expiresAt: diagnostic.expiresAt,
      });
    else if (purge) browser?.setDiagnosticCollectionIdentity(null);
    if (policy) browser?.setIdentity(policy.subjectId);
    if (!policy && !purge) browser?.pausePrivacy();
    else
      browser?.setPrivacyPolicy(
        policy
          ? {
              replay: policy.purposes.replay,
              diagnostics: policy.purposes.diagnostics,
              generation: JSON.stringify([
                policy.accountGeneration,
                policy.deviceGeneration,
                policy.deviceId,
                policy.subjectId,
              ]),
            }
          : null,
      );
    if (!policy && purge) browser?.setIdentity(null);
    if (policy?.purposes.replay) void browser?.startReplay();
    if (policy?.purposes.diagnostics) void browser?.flushDiagnostics();
    void nativeDiagnostics?.sync();
  };
  const privacy = createAnalyticsPrivacy({
    endpoint: env.VITE_API_URL,
    store,
    collector: analytics,
    storage: localStorage,
    api: (userId) => {
      if (!session) throw new Error('PRIVACY_NOT_AUTHENTICATED');
      return createAccountApiClient({ session, userId }).productAnalytics;
    },
    changed: updateBrowser,
  });
  const stopPrivacy = installAnalyticsPrivacy(privacy);
  const storageChanged = (event: StorageEvent) =>
    privacy?.storageChanged(event.key);
  window.addEventListener('storage', storageChanged);
  const reconcile = () => {
    const snapshot = session?.getSnapshot();
    if (snapshot?.status === 'authenticated') {
      const freshSession = snapshot !== lastVerifiedSnapshot;
      lastVerifiedSnapshot = snapshot;
      void analytics
        .bindAccount(snapshot.principal.userId)
        .then(() => {
          if (session?.getSnapshot() === snapshot) {
            if (
              privacy.getSnapshot().accountId === snapshot.principal.userId &&
              freshSession &&
              !privacy.getSnapshot().busy
            )
              void privacy.refresh();
            else privacy.bind(snapshot.principal.userId);
          }
        })
        .catch(() => {});
      updateBrowser(undefined, false);
      void browser?.flushDiagnostics();
    } else if (snapshot?.status === 'unauthenticated') {
      lastVerifiedSnapshot = null;
      offlineAttachment = null;
      void analytics.bindAccount(null).catch(() => {});
      privacy?.bind(null);
      browser?.setIdentity(null);
    } else if (
      snapshot?.status === 'failed' &&
      !isTransientPrivacyFailure(snapshot.error)
    ) {
      void privacy.refuseNetwork();
    } else {
      lastVerifiedSnapshot = null;
      privacy.suspendNetwork();
      if (
        offlineAttachment &&
        privacy.getSnapshot().accountId !== offlineAttachment.accountId
      )
        void privacy.bindOffline(offlineAttachment.accountId);
      browser?.pausePrivacy();
    }
    void analytics.flush();
    void nativeDiagnostics?.sync();
  };
  const owner = {
    local(accountId: string) {
      const snapshot = session?.getSnapshot();
      if (
        snapshot?.status === 'unauthenticated' ||
        (snapshot?.status === 'authenticated' &&
          snapshot.principal.userId !== accountId) ||
        (snapshot?.status === 'failed' &&
          !isTransientPrivacyFailure(snapshot.error))
      )
        return () => {};
      const token = {};
      offlineAttachment = { accountId, token };
      void privacy.bindOffline(accountId).catch(() => {});
      return () => {
        if (offlineAttachment?.token === token) offlineAttachment = null;
      };
    },
    info: (info: RuntimeInfo) => {
      analytics.setRuntimeInfo({
        ...info,
        platform: forReceiver(info.platform),
      });
      if (info.nativeDiagnostics && !nativeDiagnostics) {
        diagnosticsHost = info.nativeDiagnostics;
        browser?.setNativeDiagnostics(diagnosticsHost);
        stopPageState = watchPageState(diagnosticsHost);
        nativeDiagnostics = createNativeDiagnosticSync({
          host: info.nativeDiagnostics,
          session: () => session,
          mode: env.VITE_ANALYTICS_MODE,
          policy: () => {
            const policy = privacy?.current();
            const snapshot = session?.getSnapshot();
            return policy &&
              snapshot?.status === 'authenticated' &&
              policy.accountId === snapshot.principal.userId
              ? {
                  accountId: policy.accountId,
                  allowed: policy.rawMemory,
                  generation: JSON.stringify([
                    policy.accountGeneration,
                    policy.deviceGeneration,
                    policy.deviceId,
                  ]),
                  consent: {
                    accountGeneration: policy.accountGeneration,
                    deviceGeneration: policy.deviceGeneration,
                    deviceId: policy.deviceId,
                  },
                }
              : null;
          },
        });
        void nativeDiagnostics.sync();
      }
    },
    attach(next: BrowserAuthSession) {
      stopAuth?.();
      const token = {};
      attachment = token;
      session = next;
      stopAuth = next.subscribe(reconcile);
      reconcile();
      return () => {
        if (attachment === token) {
          stopAuth?.();
          stopAuth = undefined;
          privacy.suspendNetwork();
          session = null;
          attachment = null;
          browser?.setIdentity(null);

          void nativeDiagnostics?.sync();
        }
      };
    },
  };
  active = owner;
  const stopSignals = subscribeResumeSignals(
    () => {
      reconcile();
      const current = session?.getSnapshot();
      if (
        current?.status === 'authenticated' &&
        current.principal.userId === privacy.getSnapshot().accountId
      )
        void privacy.refresh();
    },
    {
      window,
      document,
      signals: ['online', 'visible', 'pageshow'],
    },
  );
  const report = (
    error: unknown,
    code: 'unhandled-js' | 'unhandled-promise',
    detail?: ThrownDetail,
  ) => {
    if (browser) browser.captureKnownError(error, code, detail);
    else trackProduct({ type: 'error', code }, { actor: 'system' });
  };
  const error = (event: ErrorEvent) =>
    report(event.error, 'unhandled-js', windowErrorDetail(event));
  const rejection = (event: PromiseRejectionEvent) =>
    report(event.reason, 'unhandled-promise');
  window.addEventListener('error', error);
  window.addEventListener('unhandledrejection', rejection);
  trackProduct({ type: 'app.started' }, { actor: 'system' });
  void createBrowserObservability({
    mode: env.VITE_ANALYTICS_MODE,
    release: config.build,
    environment: analyticsEnvironment,
    rejectedCommand: config.rejectedCommand,
    replayAllowed: () => privacy?.current()?.purposes.replay ?? false,
    diagnosticCollectionAllowed: () =>
      privacy.allowsLocalCollection('diagnostics'),
    diagnosticDeliveryAllowed: () => {
      const policy = privacy.current();
      const current = session?.getSnapshot();
      return (
        !!policy?.purposes.diagnostics &&
        current?.status === 'authenticated' &&
        current.principal.userId === policy.accountId
      );
    },
    posthogKey: env.VITE_POSTHOG_KEY,
    posthogHost: env.VITE_POSTHOG_HOST,
    sentryDsn: env.VITE_SENTRY_DSN,
    reserve: async (kind, identity) => {
      const current = session?.getSnapshot();
      if (!session || current?.status !== 'authenticated')
        return { allowed: false, expiresAt: 0 };
      const policy = privacy?.current();
      if (
        !policy ||
        policy.accountId !== current.principal.userId ||
        !(kind === 'replay'
          ? policy.purposes.replay
          : policy.purposes.diagnostics)
      )
        return { allowed: false, expiresAt: 0 };
      const generation = JSON.stringify(policy);
      const result = await withRequestDeadline(lifetime.signal, (signal) =>
        createAccountApiClient({
          session: session!,
          userId: current.principal.userId,
        }).productAnalytics.reserve(
          {
            kind,
            identity,
            consent: {
              accountGeneration: policy.accountGeneration,
              deviceGeneration: policy.deviceGeneration,
              deviceId: policy.deviceId,
            },
          },
          { signal },
        ),
      );
      if (JSON.stringify(privacy?.current()) !== generation)
        return { allowed: false, expiresAt: 0 };
      return {
        allowed: result.allowed,
        expiresAt: Date.parse(result.expiresAt),
      };
    },
  })
    .then((client) => {
      if (disposed) {
        client.dispose();
        return;
      }
      browser = client;
      if (diagnosticsHost) browser.setNativeDiagnostics(diagnosticsHost);
      updateBrowser(undefined, false);
      stopBrowser = installBrowserObservability(client);
      reconcile();
    })
    .catch(() => {});
  return async () => {
    disposed = true;
    lifetime.abort();
    privacy?.close();
    stopPrivacy();
    window.removeEventListener('storage', storageChanged);
    stopAuth?.();
    stopSignals();
    stopPageState?.();
    await nativeDiagnostics?.close();
    await stopBrowser?.();
    uninstall();
    if (active === owner) active = null;
    window.removeEventListener('error', error);
    window.removeEventListener('unhandledrejection', rejection);
    await analytics.close();
  };
}
export function attachAnalyticsSession(session: BrowserAuthSession) {
  return active?.attach(session);
}
export function configureAnalyticsRuntime(info: RuntimeInfo) {
  active?.info(info);
}

/** Called only for the protected remembered local-library context; this is never a network identity. */
export function attachOfflineAnalyticsAccount(accountId: string) {
  return active?.local(accountId);
}
