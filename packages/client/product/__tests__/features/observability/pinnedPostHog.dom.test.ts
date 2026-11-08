import { afterEach, expect, it, vi } from 'vitest';
import { createBrowserObservability } from '@/features/observability/createBrowserObservability';
afterEach(() => vi.unstubAllGlobals());
it('keeps consent across account retirement and blocks billable side channels with the installed SDK', async () => {
  const requests: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      requests.push(url);
      if (!url.startsWith('http://localhost:9876/'))
        throw new Error('NON_LOOPBACK_EGRESS');
      return new Response(
        JSON.stringify({
          config: { enable_collect_everything: true },
          hasFeatureFlags: true,
          sessionRecording: {
            endpoint: '/s/',
            consoleLogRecordingEnabled: true,
            networkPayloadCapture: {
              recordHeaders: true,
              recordBody: true,
              capturePerformance: true,
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }),
  );
  const actual = await import('posthog-js/dist/module.full.no-external');
  const instances: InstanceType<typeof actual.PostHog>[] = [];
  class PostHog extends actual.PostHog {
    constructor() {
      super();
      instances.push(this);
    }
  }
  const client = await createBrowserObservability({
    mode: 'remote',
    posthogKey: 'phc_local_fixture',
    posthogHost: 'http://localhost:9876',
    appOrigin: window.location.origin,
    loadPostHog: async () => ({ ...actual, PostHog }),
    reserve: async () => ({ allowed: true, expiresAt: Date.now() + 60000 }),
  });
  client.setPrivacyPolicy({
    replay: true,
    diagnostics: false,
    generation: 'one',
  });
  client.setIdentity('a');
  await client.startReplay();
  client.setIdentity('b');
  await client.startReplay();
  expect(instances).toHaveLength(2);
  expect(instances[1]!.has_opted_out_capturing()).toBe(false);
  const sdk = instances[1]!;
  expect(
    sdk.capture('$identify', { $set: { secret: 'private' } }),
  ).toBeUndefined();
  expect(
    sdk.capture('ordinary_custom_event', { secret: 'private' }),
  ).toBeUndefined();
  expect(sdk.config.session_recording?.captureCanvas?.recordCanvas).toBe(false);
  expect(sdk.config.session_recording?.recordHeaders).toBe(false);
  expect(sdk.config.session_recording?.recordBody).toBe(false);
  expect(sdk.config.enable_recording_console_log).toBe(false);
  expect(sdk.config.advanced_disable_feature_flags).toBe(true);
  expect(sdk.config.session_recording?.compress_events).toBe(false);
  const emitted: unknown[] = [];
  const stop = sdk.on('eventCaptured', (event) => {
    if (event.event === '$snapshot')
      emitted.push(event.properties.$snapshot_data);
  });
  // jsdom does not execute the SDK's remote config script. Feed its real
  // result port, then exercise the installed recorder and its timed buffer.
  sdk.sessionRecording?.onRemoteConfig({
    ok: true,
    config: {
      supportedCompression: [],
      toolbarParams: {},
      toolbarVersion: 'toolbar',
      isAuthenticated: false,
      siteApps: [],
      sessionRecording: { endpoint: '/s/', minimumDurationMilliseconds: 0 },
    },
  });
  await vi.waitFor(() => expect(sdk.sessionRecordingStarted()).toBe(true));
  const button = document.createElement('button');
  document.body.appendChild(button);
  button.click();
  await Promise.resolve();
  sdk.sessionRecording?.flushBeforeIdentityReset();
  expect(emitted.length).toBeGreaterThan(0);
  expect(Array.isArray(emitted[0])).toBe(true);
  expect(JSON.stringify(emitted)).not.toContain('2024-10');
  stop();
  const captured = sdk.capture('$snapshot', {
    $session_id: client.getReplaySessionId(),
    $window_id: crypto.randomUUID(),
    $snapshot_data: [
      {
        type: 4,
        timestamp: Date.now(),
        data: {
          href: 'https://customer.test/private?token=secret',
          width: 20,
          height: 10,
        },
      },
    ],
  });
  expect(captured).toBeDefined();
  expect(JSON.stringify(captured)).not.toContain('secret');
  expect(requests.some((url) => url.includes('/flags'))).toBe(false);
  expect(
    requests.every((url) => url.startsWith('http://localhost:9876/')),
  ).toBe(true);
  await client.dispose();
});

it.each(['queued', 'retry'] as const)(
  'withdrawal aborts the installed SDK %s replay batch before shutdown/unload can transmit it',
  async (kind) => {
    vi.resetModules();
    const sent: string[] = [];
    const aborted: string[] = [];
    const sendBeacon = vi.fn(() => true);
    const original = Object.getOwnPropertyDescriptor(navigator, 'sendBeacon');
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      value: sendBeacon,
    });
    let failIngestion = kind === 'retry';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (!url.startsWith('http://localhost:9876/'))
          throw new Error('NON_LOOPBACK_EGRESS');
        if (options?.signal?.aborted) {
          aborted.push(url);
          throw new DOMException('withdrawn', 'AbortError');
        }
        sent.push(url);
        if (failIngestion && options?.method === 'POST')
          return new Response('', { status: 503 });
        return new Response('{}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );
    const actual = await import('posthog-js/dist/module.full.no-external');
    const instances: InstanceType<typeof actual.PostHog>[] = [];
    class PostHog extends actual.PostHog {
      constructor() {
        super();
        instances.push(this);
      }
    }
    const client = await createBrowserObservability({
      mode: 'remote',
      posthogKey: 'phc_local_fixture',
      posthogHost: 'http://localhost:9876',
      loadPostHog: async () => ({ ...actual, PostHog }),
      reserve: async () => ({ allowed: true, expiresAt: Date.now() + 60000 }),
    });
    try {
      client.setIdentity('subject');
      client.setPrivacyPolicy({
        replay: true,
        diagnostics: false,
        generation: 'one',
      });
      await client.startReplay();
      const sdk = instances[0]!;
      let failedAttempt = false;
      sdk.set_config({
        on_request_error: () => {
          failedAttempt = true;
        },
      });
      const captured = sdk.capture(
        '$snapshot',
        {
          $session_id: client.getReplaySessionId(),
          $window_id: crypto.randomUUID(),
          $snapshot_data: [
            {
              type: 4,
              timestamp: Date.now(),
              data: { href: 'http://localhost/', width: 20, height: 10 },
            },
          ],
        },
        kind === 'retry' ? { send_instantly: true } : undefined,
      );
      expect(captured).toBeDefined();
      if (kind === 'retry')
        await vi.waitFor(() => expect(failedAttempt).toBe(true));
      else expect(sent.filter((url) => url.includes('/e/'))).toEqual([]);
      const before = sent.length;
      failIngestion = false;
      client.setPrivacyPolicy(null);
      await client.dispose();
      await vi.waitFor(() =>
        expect(aborted.some((url) => url.includes('/e/'))).toBe(true),
      );
      expect(sent).toHaveLength(before);
      expect(sendBeacon).not.toHaveBeenCalled();
    } finally {
      await client.dispose();
      if (original) Object.defineProperty(navigator, 'sendBeacon', original);
      else Reflect.deleteProperty(navigator, 'sendBeacon');
    }
  },
);

it.each(['fetch', 'body'] as const)(
  'keeps a fresh request deadline for an installed SDK stalled %s and its retry',
  async (stall) => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    // macOS 13 WKWebView has AbortController but lacks these newer static APIs.
    const originalAny = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
    const originalTimeout = Object.getOwnPropertyDescriptor(
      AbortSignal,
      'timeout',
    );
    Object.defineProperty(AbortSignal, 'any', {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(AbortSignal, 'timeout', {
      configurable: true,
      value: undefined,
    });
    const attempts: { signal: AbortSignal; startedAt: number }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (!url.startsWith('http://localhost:9876/'))
          throw new Error('NON_LOOPBACK_EGRESS');
        if (options?.method !== 'POST')
          return new Response('{}', {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        const signal = options.signal;
        if (!signal) throw new Error('Missing transport signal');
        attempts.push({ signal, startedAt: Date.now() });
        if (signal.aborted) throw new DOMException('aborted', 'AbortError');
        if (stall === 'fetch')
          return new Promise<Response>((_resolve, reject) =>
            signal.addEventListener(
              'abort',
              () => reject(new DOMException('aborted', 'AbortError')),
              { once: true },
            ),
          );
        return new Response(
          new ReadableStream({
            start(controller) {
              signal.addEventListener(
                'abort',
                () =>
                  controller.error(new DOMException('aborted', 'AbortError')),
                { once: true },
              );
            },
          }),
          { status: 200 },
        );
      }),
    );
    const actual = await import('posthog-js/dist/module.full.no-external');
    const instances: InstanceType<typeof actual.PostHog>[] = [];
    class PostHog extends actual.PostHog {
      constructor() {
        super();
        instances.push(this);
      }
    }
    const client = await createBrowserObservability({
      mode: 'remote',
      posthogKey: 'phc_local_fixture',
      posthogHost: 'http://localhost:9876',
      loadPostHog: async () => ({ ...actual, PostHog }),
      reserve: async () => ({ allowed: true, expiresAt: Date.now() + 300000 }),
    });
    try {
      client.setIdentity('subject');
      client.setPrivacyPolicy({
        replay: true,
        diagnostics: false,
        generation: 'one',
      });
      await client.startReplay();
      instances[0]!.capture(
        '$snapshot',
        {
          $session_id: client.getReplaySessionId(),
          $window_id: crypto.randomUUID(),
          $snapshot_data: [
            {
              type: 4,
              timestamp: Date.now(),
              data: { href: 'http://localhost/', width: 20, height: 10 },
            },
          ],
        },
        { send_instantly: true },
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(attempts).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(59999);
      expect(attempts[0]!.signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(attempts[0]!.signal.aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(6000);
      expect(attempts).toHaveLength(2);
      expect(attempts[1]!.signal).not.toBe(attempts[0]!.signal);
      expect(attempts[1]!.signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(
        attempts[1]!.startedAt + 59999 - Date.now(),
      );
      expect(attempts[1]!.signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(attempts[1]!.signal.aborted).toBe(true);
    } finally {
      client.setPrivacyPolicy(null);
      await client.dispose();
      if (originalAny) Object.defineProperty(AbortSignal, 'any', originalAny);
      else Reflect.deleteProperty(AbortSignal, 'any');
      if (originalTimeout)
        Object.defineProperty(AbortSignal, 'timeout', originalTimeout);
      else Reflect.deleteProperty(AbortSignal, 'timeout');
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  },
);
