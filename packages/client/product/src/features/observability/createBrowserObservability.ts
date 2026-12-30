import type { ClientHost } from '@/platform/ClientHost';
import { trackProduct } from '@/features/product-analytics/core/productAnalytics';
import {
  REPLAY_MASK_TEXT_SELECTOR,
  replayAttributeValue,
} from './replayMasking';
import {
  createDiagnosticDelivery,
  type DiagnosticCollectionIdentity,
} from './diagnosticDelivery';
import {
  describeDiagnosticOrigin,
  type DiagnosticOrigin,
  type ErrorCode,
  type ThrownDetail,
} from './diagnosticOrigin';
import { redactDiagnostic } from './redactDiagnostic';
import { sanitizeReplayProperties } from './replayPrivacy';
import { describeWebContentLoss } from './webContentLoss';

type PostHogModule = typeof import('posthog-js/dist/module.full.no-external');
type SentryModule = typeof import('@sentry/react');
// posthog-js 1.447.3 request.js defaults replay transport attempts to 60 seconds.
const REPLAY_REQUEST_TIMEOUT_MS = 60000;
/** Each actual fetch owns its deadline; the SDK also reuses these options for retries.
 * Remove the lifetime listener when this request times out or its instance retires. */
function replayRequestSignal(lifetime: AbortSignal): AbortSignal {
  if (lifetime.aborted) return lifetime;
  const request = new AbortController();
  const finish = (reason: unknown) => {
    clearTimeout(timer);
    lifetime.removeEventListener('abort', withdraw);
    request.abort(reason);
  };
  const withdraw = () => finish(lifetime.reason);
  const timer = setTimeout(
    () =>
      finish(
        new DOMException(
          'Replay request timed out after 60000ms',
          'AbortError',
        ),
      ),
    REPLAY_REQUEST_TIMEOUT_MS,
  );
  lifetime.addEventListener('abort', withdraw, { once: true });
  return request.signal;
}

export interface ObservabilityConfig {
  mode: 'local' | 'remote';
  replayAllowed?: () => boolean;
  diagnosticCollectionAllowed?: () => boolean | Promise<boolean>;
  diagnosticDeliveryAllowed?: () => boolean;
  posthogKey?: string;
  posthogHost?: string;
  sentryDsn?: string;
  release?: string;
  /** The environment Sentry files errors and PostHog files replays under. */
  environment?: string;
  appOrigin?: string;
  diagnosticDatabaseName?: string;
  /** The desktop command that rejected with this value, if one did. */
  rejectedCommand?: (error: unknown) => string | undefined;
  /** Shared backend admission; no optional supplier delivery without a verified account. */
  reserve?: (
    kind: 'error' | 'replay',
    id: string,
  ) => Promise<{ allowed: boolean; expiresAt: number }>;
  loadPostHog?: () => Promise<PostHogModule>;
  loadSentry?: () => Promise<SentryModule>;
}

export async function createBrowserObservability(config: ObservabilityConfig) {
  let posthog: InstanceType<PostHogModule['PostHog']> | undefined;
  let posthogOwner: string | undefined;
  let posthogTransport: AbortController | undefined;
  let loading: Promise<void> | undefined;
  let sentry: SentryModule | undefined;
  let delivery: ReturnType<typeof createDiagnosticDelivery> | undefined;
  let disposed = false;
  let identity: string | null = null;
  let diagnosticCollection: DiagnosticCollectionIdentity | null = null;
  let diagnosticCollectionEpoch = 0;
  let epoch = 0;
  let wantsReplay = false;
  let privacy: {
    replay: boolean;
    diagnostics: boolean;
    generation: string;
  } | null = null;
  const replayAllowed = () =>
    privacy?.replay === true && config.replayAllowed?.() !== false;
  let stopSession: (() => void) | undefined;
  let replayTimer: ReturnType<typeof setTimeout> | undefined;
  let permit:
    | { sessionId: string; expiresAt: number; epoch: number; bytes: number }
    | undefined;
  let reserving: Promise<void> | undefined;
  let recording:
    | {
        sessionId: string;
        admissionId: string;
        bytes: number;
        exhausted: boolean;
      }
    | undefined;
  const retiring = new Set<Promise<void>>(); // Canonical SDK teardown operations, drained by dispose.
  const remote = config.mode === 'remote' && !!config.reserve;
  const stopReplay = () => {
    clearTimeout(replayTimer);
    replayTimer = undefined;
    permit = undefined;
    posthog?.stopSessionRecording();
  };
  const retirePostHog = () => {
    // before_send runs before SDK batching. Revoke the transport before teardown
    // can unload already accepted batches or retry requests. Beacons are disabled.
    posthogTransport?.abort();
    posthogTransport = undefined;
    stopReplay();
    stopSession?.();
    stopSession = undefined;
    const old = posthog;
    posthog = undefined;
    posthogOwner = undefined;
    recording = undefined;
    if (old) {
      const closing = old.shutdown().catch(() => {});
      retiring.add(closing);
      void closing.finally(() => retiring.delete(closing));
    }
  };

  const enqueueDiagnostic = async (
    event: object,
    source: DiagnosticCollectionIdentity,
  ) => {
    await delivery?.capture(
      redactDiagnostic(
        { ...event, user: { id: source.subjectId } },
        config.release,
        config.appOrigin ?? globalThis.location?.origin ?? 'tauri://localhost',
        config.environment,
      ),
      source,
    );
    void delivery?.flush();
  };

  let host: ClientHost['nativeDiagnostics'];
  // Before the first receipt the new page doesn't yet know who owns the
  // incident. Never consume it during that initial, unauthenticated interval.
  const syncWebContent = async () => {
    if (!delivery || !host?.syncWebContentDiagnostic || disposed) return;
    const source = diagnosticCollection;
    const stamp = diagnosticCollectionEpoch;
    const incident = await host.syncWebContentDiagnostic(
      source
        ? { generation: source.generation, expiresAt: source.expiresAt }
        : null,
    );
    if (!incident || !source || disposed || stamp !== diagnosticCollectionEpoch)
      return;
    const type =
      incident.reason === 'memory-limit'
        ? 'WebContentMemoryLimitExceeded'
        : 'WebContentProcessTerminated';
    await enqueueDiagnostic(
      {
        event_id: incident.eventId,
        timestamp: incident.timestamp / 1000,
        tags: describeWebContentLoss(incident),
        exception: { values: [{ type }] },
      },
      source,
    );
  };

  // Sentry parses exceptions, while our durable transport exclusively owns network delivery.
  // No default session/breadcrumb integrations or SDK client-report requests can bypass admission.
  if (remote && config.sentryDsn && config.reserve) {
    delivery = createDiagnosticDelivery({
      dsn: config.sentryDsn,
      databaseName: config.diagnosticDatabaseName,
      reserve: config.reserve,
      collectionAllowed: config.diagnosticCollectionAllowed,
      deliveryAllowed: () =>
        privacy?.diagnostics === true &&
        config.diagnosticDeliveryAllowed?.() !== false,
    });
    sentry = await (config.loadSentry ?? (() => import('@sentry/react')))();
    sentry.init({
      dsn: config.sentryDsn,
      release: config.release,
      environment: config.environment,
      defaultIntegrations: false,
      integrations: [sentry.dedupeIntegration()],
      sendClientReports: false,
      tracesSampleRate: 0,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0,
      beforeSend: async (event, hint) => {
        // The hint was stamped before SDK exception parsing. Never borrow the current
        // SDK user or receipt when a delayed exception eventually reaches this hook.
        const stamp = hint.data?.crystalDiagnosticSource as
          | {
              identity: DiagnosticCollectionIdentity;
              epoch: number;
              origin: DiagnosticOrigin;
            }
          | undefined;
        const source = stamp?.identity;
        if (
          !disposed &&
          stamp &&
          source &&
          stamp.epoch === diagnosticCollectionEpoch
        ) {
          await enqueueDiagnostic({ ...event, tags: stamp.origin }, source);
        }
        // The durable sanitized outbox owns delivery; SDK RAM acceptance is no ACK.
        return null;
      },
      transport: () => ({
        send: async () => ({ statusCode: 200 }),
        flush: async () => {
          await delivery?.settle();
          return true;
        },
      }),
    });
  }
  async function ensurePostHog() {
    if (
      !remote ||
      !replayAllowed() ||
      !identity ||
      !config.posthogKey ||
      !config.posthogHost ||
      disposed
    )
      return;
    if (posthog && posthogOwner === identity) return;
    if (loading) {
      await loading;
      if (!posthog && !disposed) return ensurePostHog();
      return;
    }
    const owner = identity;
    const generation = epoch;
    loading = (async () => {
      const module = await (
        config.loadPostHog ??
        (() => import('posthog-js/dist/module.full.no-external'))
      )();
      if (disposed || generation !== epoch || identity !== owner) return;
      const client = new module.PostHog();
      posthog = client;
      posthogOwner = owner;
      const transport = new AbortController();
      posthogTransport = transport;
      // The pinned SDK forwards fetch_options into every fetch, including queue unload.
      const fetchOptions: RequestInit & { cache: RequestCache } = {
        cache: 'no-store',
        // The pinned SDK reads this getter when building each actual Fetch request,
        // after encoding, including retries. A fixed signal here would replace its
        // timeout controller without retaining the request's deadline.
        get signal() {
          return replayRequestSignal(transport.signal);
        },
        keepalive: false,
      };
      client.init(config.posthogKey!, {
        api_host: config.posthogHost!,
        api_transport: 'fetch',
        disable_beacon: true,
        fetch_options: fetchOptions,
        persistence: 'memory',
        bootstrap: { distinctID: owner, isIdentifiedID: true },
        person_profiles: 'never',
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        capture_dead_clicks: false,
        rageclick: false,
        capture_exceptions: false,
        disable_session_recording: true,
        advanced_disable_feature_flags: true,
        advanced_disable_feature_flags_on_first_load: true,
        capture_performance: false,
        disable_surveys: true,
        capture_heatmaps: false,
        enable_recording_console_log: false,
        session_recording: {
          captureCanvas: { recordCanvas: false },
          // Inspect raw recorder data before transport compression.
          compress_events: false,
          // The interface shows as itself; the user's own text, field values and
          // text-bearing attributes stay masked (see replayMasking).
          maskAllInputs: true,
          maskTextSelector: REPLAY_MASK_TEXT_SELECTOR,
          maskAllElementAttributes: false,
          maskAttributeFn: (name: string, value: string) =>
            replayAttributeValue(name, value),
          recordHeaders: false,
          recordBody: false,
        },
        // This client owns replay only. Product/AI/identity events use the bounded server exporter.
        before_send: (event) => {
          const grant = permit;
          if (
            disposed ||
            !replayAllowed() ||
            generation !== epoch ||
            identity !== owner ||
            event.event !== '$snapshot' ||
            !grant ||
            grant.epoch !== epoch ||
            grant.expiresAt <= Date.now() ||
            event.properties?.$session_id !== grant.sessionId
          )
            return null;
          const properties = sanitizeReplayProperties(
            event.properties ?? {},
            config.appOrigin ??
              globalThis.location?.origin ??
              'tauri://localhost',
          );
          // The SDK requires the public project token after before_send. Restore only
          // this configured ingestion credential, never arbitrary captured properties.
          properties.token = config.posthogKey;
          if (config.environment) properties.environment = config.environment;
          if (!(properties.$snapshot_data as unknown[]).length) return null;
          const safeEvent = { ...event, properties };
          const bytes = new TextEncoder().encode(
            JSON.stringify(safeEvent),
          ).byteLength;
          if (
            !recording ||
            recording.sessionId !== grant.sessionId ||
            recording.exhausted
          )
            return null;
          if (recording.bytes + bytes > 10 * 1024 * 1024) {
            recording.exhausted = true;
            stopReplay();
            wantsReplay = false;
            return null;
          }
          recording.bytes += bytes;
          return safeEvent;
        },
      });
      stopSession = client.onSessionId(() => {
        if (permit && permit.sessionId === client.get_session_id()) return;
        stopReplay();
        if (wantsReplay) void startReplay();
      });
    })().finally(() => {
      loading = undefined;
    });
    await loading;
  }
  async function startReplay(): Promise<void> {
    wantsReplay = true;
    if (!replayAllowed() || !remote || !identity || disposed || !config.reserve)
      return;
    const generation = epoch;
    const currentSession = posthog?.get_session_id();
    if (
      currentSession &&
      permit?.sessionId === currentSession &&
      permit.epoch === generation &&
      permit.expiresAt > Date.now()
    )
      return;
    if (
      currentSession &&
      recording?.sessionId === currentSession &&
      recording.exhausted
    )
      return;
    if (reserving)
      return reserving.then(() => {
        if (
          generation === epoch &&
          wantsReplay &&
          (!permit ||
            permit.epoch !== generation ||
            permit.sessionId !== posthog?.get_session_id())
        )
          return startReplay();
      });
    const admissionId =
      currentSession && recording?.sessionId === currentSession
        ? recording.admissionId
        : crypto.randomUUID();
    reserving = (async () => {
      // Charge a prospective recording before loading the SDK or making its configuration requests.
      const grant = await config.reserve!('replay', admissionId).catch(() => ({
        allowed: false,
        expiresAt: 0,
      }));
      if (
        disposed ||
        !replayAllowed() ||
        generation !== epoch ||
        !identity ||
        !wantsReplay ||
        !grant.allowed ||
        grant.expiresAt <= Date.now()
      )
        return;
      await ensurePostHog();
      const client = posthog;
      if (
        !client ||
        disposed ||
        !replayAllowed() ||
        generation !== epoch ||
        !identity ||
        !wantsReplay ||
        grant.expiresAt <= Date.now()
      )
        return;
      const sessionId = client.get_session_id();
      if (currentSession && currentSession !== sessionId) return;
      if (recording?.sessionId !== sessionId)
        recording = { sessionId, admissionId, bytes: 0, exhausted: false };
      permit = {
        sessionId,
        expiresAt: grant.expiresAt,
        epoch: generation,
        bytes: 0,
      };
      client.startSessionRecording();
      replayTimer = setTimeout(
        () => {
          stopReplay();
          if (wantsReplay && !disposed) void startReplay();
        },
        Math.min(1800000, grant.expiresAt - Date.now()),
      );
    })().finally(() => {
      reserving = undefined;
      if (
        generation === epoch &&
        wantsReplay &&
        posthog &&
        currentSession &&
        posthog.get_session_id() !== currentSession
      )
        void startReplay();
    });
    return reserving;
  }
  return {
    pausePrivacy() {
      epoch++;
      privacy = null;
      wantsReplay = false;
      retirePostHog();
      delivery?.pause();
    },
    setNativeDiagnostics(next: ClientHost['nativeDiagnostics']) {
      host = next;
      if (diagnosticCollection) void syncWebContent().catch(() => {});
    },
    setDiagnosticCollectionIdentity(next: DiagnosticCollectionIdentity | null) {
      const changed =
        !next ||
        next.subjectId !== diagnosticCollection?.subjectId ||
        next.generation !== diagnosticCollection.generation;
      const updated =
        changed || next.expiresAt !== diagnosticCollection?.expiresAt;
      if (changed) diagnosticCollectionEpoch++;
      diagnosticCollection = next ? { ...next } : null;
      delivery?.setCollectionIdentity(diagnosticCollection);
      if (updated) void syncWebContent().catch(() => {});
    },
    setPrivacyPolicy(
      next: {
        replay: boolean;
        diagnostics: boolean;
        generation: string;
      } | null,
    ) {
      if (JSON.stringify(next) === JSON.stringify(privacy)) return;
      // Invalidate before SDK shutdown, whose queued flush also runs before_send.
      epoch++;
      privacy = next;
      wantsReplay = false;
      retirePostHog();
      delivery?.resume();
      delivery?.setGeneration(next?.diagnostics ? next.generation : null);
      if (next?.replay) void startReplay();
    },
    setIdentity(userId: string | null) {
      if (identity === userId) {
        delivery?.setIdentity(userId);
        void delivery?.flush();
        return;
      }
      epoch++;
      retirePostHog();
      identity = userId;
      wantsReplay = false;
      sentry?.setUser(userId ? { id: userId } : null);
      delivery?.setIdentity(userId);
      void delivery?.flush();
    },
    pause() {
      epoch++;
      wantsReplay = false;
      retirePostHog();
      delivery?.setIdentity(null);
    },
    captureKnownError(
      error: unknown,
      code: ErrorCode = 'react',
      detail?: ThrownDetail,
    ) {
      trackProduct({ type: 'error', code });
      if (!disposed) {
        try {
          const source = diagnosticCollection
            ? { ...diagnosticCollection }
            : null;
          if (source && source.expiresAt > Date.now())
            sentry?.captureException(error, {
              data: {
                crystalDiagnosticSource: {
                  identity: source,
                  epoch: diagnosticCollectionEpoch,
                  origin: describeDiagnosticOrigin(
                    error,
                    code,
                    detail,
                    config.rejectedCommand?.(error),
                  ),
                },
              },
            });
        } catch {
          /* Reporter errors must not escape into editing. */
        }
      }
    },
    flushDiagnostics: () => delivery?.flush() ?? Promise.resolve(),
    getReplaySessionId: () => posthog?.get_session_id() ?? null,
    startReplay,
    async dispose() {
      if (disposed) return;
      disposed = true;
      epoch++;
      wantsReplay = false;
      retirePostHog();
      await Promise.allSettled([...retiring]);
      await sentry?.close(1000);
      await delivery?.close();
    },
  };
}

let active: Awaited<ReturnType<typeof createBrowserObservability>> | null =
  null;
export function installBrowserObservability(
  client: NonNullable<typeof active>,
) {
  active = client;
  return async () => {
    if (active === client) active = null;
    await client.dispose();
  };
}
export function reportReactError(error: unknown) {
  if (active) active.captureKnownError(error);
  else trackProduct({ type: 'error', code: 'react' });
}
