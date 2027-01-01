import { expect, it, vi } from 'vitest';
import { createBrowserObservability } from '@/features/observability/createBrowserObservability';

it('persists a redacted exception from the installed SDK and only delivers for its original account after admission', async () => {
  const requests: { url: string; body: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith('http://localhost:9876/'))
        throw new Error('NON_LOOPBACK_EGRESS');
      requests.push({ url, body: String(options?.body) });
      return new Response('', { status: 200 });
    }),
  );
  const sentry = await import('@sentry/react');
  let admitted = false;
  const reserve = vi.fn(async () => ({
    allowed: admitted,
    expiresAt: Date.now() + 5000,
  }));
  const client = await createBrowserObservability({
    mode: 'remote',
    sentryDsn: 'http://public@localhost:9876/1',
    appOrigin: 'http://app.test',
    release: 'fixture-release',
    diagnosticDatabaseName: crypto.randomUUID(),
    reserve,
  });
  try {
    client.setPrivacyPolicy({
      replay: false,
      diagnostics: true,
      generation: 'one',
    });
    client.setIdentity('a');
    client.setDiagnosticCollectionIdentity({
      subjectId: 'a',
      generation: 'one',
      expiresAt: Date.now() + 60000,
    });
    const error = new TypeError('CUSTOMER_SECRET');
    error.stack =
      'TypeError: CUSTOMER_SECRET\n    at privateFunction (http://app.test/assets/main.js:10:5)\n    at local (/Users/customer/private.ts:1:2)';
    client.captureKnownError(error);
    await sentry.flush(5000);
    await client.flushDiagnostics();
    expect(requests).toEqual([]);
    client.setDiagnosticCollectionIdentity(null);
    client.setIdentity('b');
    admitted = true;
    await client.flushDiagnostics();
    expect(requests).toEqual([]);
    client.setIdentity('a');
    await client.flushDiagnostics();
    expect(requests).toEqual([]);
    client.setPrivacyPolicy({
      replay: false,
      diagnostics: true,
      generation: 'two',
    });
    client.setDiagnosticCollectionIdentity({
      subjectId: 'a',
      generation: 'two',
      expiresAt: Date.now() + 60000,
    });
    const freshError = new TypeError('NEW_CUSTOMER_SECRET');
    freshError.stack = error.stack;
    client.captureKnownError(freshError);
    await sentry.flush(5000);
    await client.flushDiagnostics();
    expect(requests).toHaveLength(1);
    const body = requests[0]!.body;
    expect(body).not.toContain('CUSTOMER_SECRET');
    expect(body).not.toContain('/Users/customer');
    expect(body).not.toContain('privateFunction');
    const lines = body.trim().split('\n');
    expect(JSON.parse(lines[1]!)).toMatchObject({ type: 'event' });
    expect(JSON.parse(lines[2]!)).toMatchObject({
      release: 'fixture-release',
      user: { id: 'a' },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: '[redacted]',
            stacktrace: {
              frames: [
                { filename: 'app:///assets/main.js', lineno: 10, colno: 5 },
              ],
            },
          },
        ],
      },
    });
  } finally {
    await client.dispose();
    vi.unstubAllGlobals();
  }
});

it('collects new sanitized errors while offline without fresh admission and delivers the original receipt after restart', async () => {
  const send = vi.fn(
    async (_url: RequestInfo | URL, _options?: RequestInit) =>
      new Response('', { status: 200 }),
  );
  vi.stubGlobal('fetch', send);
  const sentry = await import('@sentry/react');
  const databaseName = crypto.randomUUID();
  let live = false;
  const reserve = vi.fn(async () => ({
    allowed: true,
    expiresAt: Date.now() + 60000,
  }));
  const config = {
    mode: 'remote' as const,
    sentryDsn: 'http://public@localhost:9876/1',
    diagnosticDatabaseName: databaseName,
    reserve,
    diagnosticCollectionAllowed: async () => true,
    diagnosticDeliveryAllowed: () => live,
  };
  const receipt = {
    subjectId: 'original-subject',
    generation: 'original-generation',
    expiresAt: Date.now() + 60000,
  };
  const first = await createBrowserObservability(config);
  let second:
    Awaited<ReturnType<typeof createBrowserObservability>> | undefined;
  try {
    first.setDiagnosticCollectionIdentity(receipt);
    first.pausePrivacy();
    first.captureKnownError(new Error('OFFLINE_CUSTOMER_SECRET'));
    await sentry.flush(5000);
    await first.flushDiagnostics();
    expect(reserve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    await first.dispose();
    second = await createBrowserObservability(config);
    second.setDiagnosticCollectionIdentity(receipt);
    second.setIdentity('original-subject');
    second.setPrivacyPolicy({
      replay: false,
      diagnostics: true,
      generation: 'original-generation',
    });
    live = true;
    await second.flushDiagnostics();
    expect(send).toHaveBeenCalledTimes(1);
    const body = String(send.mock.calls[0]?.[1]?.body);
    expect(body).toContain('original-subject');
    expect(body).not.toContain('OFFLINE_CUSTOMER_SECRET');
  } finally {
    await first.dispose();
    await second?.dispose();
    vi.unstubAllGlobals();
  }
});

it('never transfers an installed SDK exception delayed across withdrawal even if the same receipt is restored', async () => {
  const send = vi.fn(
    async (_url: RequestInfo | URL, _options?: RequestInit) =>
      new Response('', { status: 200 }),
  );
  vi.stubGlobal('fetch', send);
  const sentry = await import('@sentry/react');
  const client = await createBrowserObservability({
    mode: 'remote',
    sentryDsn: 'http://public@localhost:9876/1',
    diagnosticDatabaseName: crypto.randomUUID(),
    diagnosticCollectionAllowed: async () => true,
    diagnosticDeliveryAllowed: () => true,
    reserve: async () => ({ allowed: true, expiresAt: Date.now() + 60000 }),
  });
  let release!: () => void;
  try {
    client.setDiagnosticCollectionIdentity({
      subjectId: 'a',
      generation: 'one',
      expiresAt: Date.now() + 60000,
    });
    sentry.withScope((scope) => {
      scope.addEventProcessor(async (event) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return event;
      });
      client.captureKnownError(new Error('DELAYED_CUSTOMER_SECRET'));
    });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    client.setDiagnosticCollectionIdentity(null);
    client.setDiagnosticCollectionIdentity({
      subjectId: 'a',
      generation: 'one',
      expiresAt: Date.now() + 60000,
    });
    client.setIdentity('a');
    client.setPrivacyPolicy({
      replay: false,
      diagnostics: true,
      generation: 'one',
    });
    release();
    await sentry.flush(5000);
    await client.flushDiagnostics();
    expect(send).not.toHaveBeenCalled();
  } finally {
    await client.dispose();
    vi.unstubAllGlobals();
  }
});

it('delivers only the incident collected under the current diagnostic receipt', async () => {
  const send = vi.fn(
    async (_url: RequestInfo | URL, _options?: RequestInit) =>
      new Response('', { status: 200 }),
  );
  vi.stubGlobal('fetch', send);
  const client = await createBrowserObservability({
    mode: 'remote',
    sentryDsn: 'http://public@localhost:9876/1',
    diagnosticDatabaseName: crypto.randomUUID(),
    reserve: async () => ({ allowed: true, expiresAt: Date.now() + 60000 }),
  });
  const receipt = {
    subjectId: 'a',
    generation: 'one',
    expiresAt: Date.now() + 60000,
  };
  const incident = {
    eventId: 'a'.repeat(32),
    timestamp: Date.now(),
    reason: 'crash',
    platform: 'macos',
    // A code nobody listed must not reach Sentry, whoever wrote it.
    windowState: 'CUSTOMER_SECRET',
    memoryPressure: 'warning',
    recovery: 'reload',
    appAgeMs: 4_000_000,
    pageAgeMs: 120_000,
    pageMemoryMb: 2_500,
    losses: 1,
    recoveredAfterMs: 3_000,
    largeMemory: true,
    outOfSightMs: 500_000,
    pageState: {
      ageMs: 20_000,
      fileOpen: true,
      fileLayers: 12_345,
      filesOpened: 3,
      closedFilesInMemory: 1,
      agentWorking: true,
      textCoreMb: 77,
      checkpointRunning: true,
      // A field nobody listed must not reach Sentry either.
      fileName: 'CUSTOMER_SECRET',
    },
  };
  let resolveDelayed!: (value: typeof incident) => void;
  const delayed = new Promise<typeof incident>((resolve) => {
    resolveDelayed = resolve;
  });
  const sync = vi
    .fn()
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(incident);
  try {
    client.setIdentity('a');
    client.setPrivacyPolicy({
      diagnostics: true,
      replay: false,
      generation: 'one',
    });
    client.setDiagnosticCollectionIdentity(receipt);
    client.setNativeDiagnostics({
      syncWebContentDiagnostic: sync,
      setIdentity: vi.fn(),
      setPrivacyPolicy: vi.fn(),
      pending: vi.fn(),
      upload: vi.fn(),
    });
    client.setDiagnosticCollectionIdentity(null);
    client.setDiagnosticCollectionIdentity(receipt);
    resolveDelayed({ ...incident, eventId: 'b'.repeat(32) });
    expect(sync.mock.calls.map(([value]) => value)).toEqual([
      { generation: 'one', expiresAt: receipt.expiresAt },
      null,
      { generation: 'one', expiresAt: receipt.expiresAt },
    ]);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await client.flushDiagnostics();
    expect(send).toHaveBeenCalledTimes(1);
    const body = String(send.mock.calls[0]?.[1]?.body);
    expect(body).not.toContain('CUSTOMER_SECRET');
    const event = JSON.parse(body.trim().split('\n')[2]!);
    // Every tag there is, so a new one has to be looked at here.
    expect(event.tags).toEqual({
      termination_reason: 'crash',
      shell_platform: 'macos',
      memory_pressure: 'warning',
      recovery: 'reload',
      app_age: 'over-1h',
      page_age: 'under-10m',
      page_memory: 'under-3gb',
      losses: '1',
      recovered_after: 'under-10s',
      computer_memory: 'over-16gb',
      out_of_sight: 'under-10m',
      page_state_age: 'under-1m',
      file: 'open',
      file_layers: 'under-25k',
      files_opened: '2-to-3',
      closed_files_in_memory: '1',
      agent: 'working',
      text_core_memory: 'under-256mb',
      journal_checkpoint: 'running',
    });
    expect(body).not.toContain('12345');
    expect(event).toMatchObject({
      event_id: incident.eventId,
      timestamp: incident.timestamp / 1000,
      exception: {
        values: [
          { type: 'WebContentProcessTerminated', value: 'reason: crash' },
        ],
      },
    });
  } finally {
    await client.dispose();
    vi.unstubAllGlobals();
  }
});

it('tells apart reported values that carry no stack of their own, by fixed codes only', async () => {
  const send = vi.fn(
    async (_url: RequestInfo | URL, _options?: RequestInit) =>
      new Response('', { status: 200 }),
  );
  vi.stubGlobal('fetch', send);
  const sentry = await import('@sentry/react');
  const client = await createBrowserObservability({
    mode: 'remote',
    sentryDsn: 'http://public@localhost:9876/1',
    appOrigin: 'http://app.test',
    diagnosticDatabaseName: crypto.randomUUID(),
    reserve: async () => ({ allowed: true, expiresAt: Date.now() + 60000 }),
    rejectedCommand: (error) =>
      error === 'CUSTOMER_SECRET from a command'
        ? 'local_ai_status'
        : error === 'CUSTOMER_SECRET from elsewhere'
          ? 'CUSTOMER_SECRET_command'
          : undefined,
  });
  try {
    client.setPrivacyPolicy({
      replay: false,
      diagnostics: true,
      generation: 'one',
    });
    client.setIdentity('a');
    client.setDiagnosticCollectionIdentity({
      subjectId: 'a',
      generation: 'one',
      expiresAt: Date.now() + 60000,
    });
    const thrown = new TypeError('CUSTOMER_SECRET');
    thrown.stack =
      'TypeError: CUSTOMER_SECRET\n    at run (http://app.test/assets/main.js:10:5)';
    client.captureKnownError(undefined, 'unhandled-js', 'resize-observer-loop');
    client.captureKnownError(
      'CUSTOMER_SECRET from a command',
      'unhandled-promise',
    );
    client.captureKnownError(
      'CUSTOMER_SECRET from elsewhere',
      'unhandled-promise',
    );
    client.captureKnownError({ code: 'CUSTOMER_SECRET' }, 'unhandled-promise');
    client.captureKnownError(
      { code: 'CUSTOMER_SECRET', outcome: 'unknown' },
      'unhandled-promise',
    );
    client.captureKnownError({ code: 'CUSTOMER_SECRET' }, 'react');
    client.captureKnownError(thrown, 'unhandled-js');
    await sentry.flush(5000);
    await client.flushDiagnostics();
    const events = send.mock.calls.map((call) =>
      JSON.parse(String(call[1]?.body).trim().split('\n')[2]!),
    );
    expect(JSON.stringify(events)).not.toContain('CUSTOMER_SECRET');
    const origins = events.map(({ tags, fingerprint }) => ({
      tags,
      fingerprint,
    }));
    const page_age = expect.stringMatching(/^(under|over)-/);
    const withoutStack = (
      error_code: string,
      thrown_value: string,
      thrown_detail?: string,
    ) => ({
      tags: {
        error_code,
        thrown_value,
        ...(thrown_detail ? { thrown_detail } : {}),
        page_age,
      },
      fingerprint: [
        '{{ default }}',
        error_code,
        thrown_value,
        ...(thrown_detail ? [thrown_detail] : []),
      ],
    });
    expect(origins).toHaveLength(7);
    expect(origins).toEqual(
      expect.arrayContaining([
        withoutStack('unhandled-js', 'empty', 'resize-observer-loop'),
        withoutStack('unhandled-promise', 'object', 'library-command'),
        // A command outside the fixed list is not named.
        withoutStack('unhandled-promise', 'string'),
        {
          tags: {
            error_code: 'unhandled-promise',
            thrown_value: 'string',
            native_command: 'local_ai_status',
            page_age,
          },
          fingerprint: [
            '{{ default }}',
            'unhandled-promise',
            'string',
            'local_ai_status',
          ],
        },
        withoutStack('unhandled-promise', 'object'),
        withoutStack('react', 'object'),
        // A real stack already groups by where it was thrown.
        {
          tags: { error_code: 'unhandled-js', thrown_value: 'error', page_age },
          fingerprint: undefined,
        },
      ]),
    );
  } finally {
    await client.dispose();
    vi.unstubAllGlobals();
  }
});
