import { expect, it, vi } from 'vitest';
import { createBrowserObservability } from '@/features/observability/createBrowserObservability';

const sdk = vi.hoisted(() => ({
  posthog: {
    init: vi.fn(),
    identify: vi.fn(),
    reset: vi.fn(),
    get_session_id: vi.fn(() => 'session'),
    onSessionId: vi.fn(() => () => {}),
    startSessionRecording: vi.fn(),
    stopSessionRecording: vi.fn(),
    opt_out_capturing: vi.fn(),
    shutdown: vi.fn(async () => {}),
  },
}));
vi.mock('posthog-js/dist/module.full.no-external', () => ({
  PostHog: class {
    constructor() {
      return sdk.posthog;
    }
  },
}));

it('dry run never loads a supplier SDK even if a key has been supplied', async () => {
  const loadPostHog = vi.fn();
  const loadSentry = vi.fn();
  const client = await createBrowserObservability({
    mode: 'local',
    posthogKey: 'test',
    sentryDsn: 'https://test.invalid',
    loadPostHog,
    loadSentry,
  });
  client.setPrivacyPolicy({
    replay: true,
    diagnostics: false,
    generation: 'one',
  });
  client.setIdentity('a');
  client.captureKnownError(new Error('test'));
  await client.startReplay();
  expect(loadPostHog).not.toHaveBeenCalled();
  expect(loadSentry).not.toHaveBeenCalled();
  expect(client.getReplaySessionId()).toBeNull();
  client.dispose();
});

it('bootstraps each verified account without billable identify/profile events', async () => {
  sdk.posthog.init.mockClear();
  sdk.posthog.identify.mockClear();
  sdk.posthog.shutdown.mockClear();
  const client = await createBrowserObservability({
    mode: 'remote',
    posthogKey: 'key',
    posthogHost: 'https://example.test',
    reserve: async () => ({ allowed: true, expiresAt: Date.now() + 5000 }),
  });
  client.setPrivacyPolicy({
    replay: true,
    diagnostics: false,
    generation: 'one',
  });
  client.setIdentity('a');
  await client.startReplay();
  client.setPrivacyPolicy({
    replay: true,
    diagnostics: false,
    generation: 'one',
  });
  client.setIdentity('a');
  client.setIdentity('b');
  await client.startReplay();
  expect(sdk.posthog.identify).not.toHaveBeenCalled();
  expect(
    sdk.posthog.init.mock.calls.map((call) => call[1].bootstrap.distinctID),
  ).toEqual(['a', 'b']);
  expect(sdk.posthog.shutdown).toHaveBeenCalledTimes(1);
  await client.dispose();
});

it('does not transmit identify events and keeps a valid replay grant across repeated starts', async () => {
  sdk.posthog.init.mockClear();
  sdk.posthog.identify.mockClear();
  sdk.posthog.startSessionRecording.mockClear();
  const reserve = vi.fn(async () => ({
    allowed: true,
    expiresAt: Date.now() + 5000,
  }));
  const client = await createBrowserObservability({
    mode: 'remote',
    posthogKey: 'key',
    posthogHost: 'https://example.test',
    reserve,
  });
  client.setPrivacyPolicy({
    replay: true,
    diagnostics: false,
    generation: 'one',
  });
  client.setIdentity('a');
  await client.startReplay();
  await client.startReplay();
  expect(sdk.posthog.identify).not.toHaveBeenCalled();
  expect(sdk.posthog.startSessionRecording).toHaveBeenCalledTimes(1);
  expect(reserve).toHaveBeenCalledTimes(1);
  await client.dispose();
});

it('denies replay before importing or initializing the supplier SDK', async () => {
  const loadPostHog = vi.fn();
  const client = await createBrowserObservability({
    mode: 'remote',
    posthogKey: 'key',
    posthogHost: 'https://example.test',
    loadPostHog,
    reserve: async () => ({ allowed: false, expiresAt: 0 }),
  });
  client.setPrivacyPolicy({
    replay: true,
    diagnostics: false,
    generation: 'one',
  });
  client.setIdentity('a');
  await client.startReplay();
  expect(loadPostHog).not.toHaveBeenCalled();
  await client.dispose();
});
it('starts the new account after a retired account reservation finishes before SDK load', async () => {
  sdk.posthog.init.mockClear();
  sdk.posthog.startSessionRecording.mockClear();
  let release: (grant: {
    allowed: boolean;
    expiresAt: number;
  }) => void = () => {};
  const reserve = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    )
    .mockImplementation(async () => ({
      allowed: true,
      expiresAt: Date.now() + 60000,
    }));
  const client = await createBrowserObservability({
    mode: 'remote',
    posthogKey: 'key',
    posthogHost: 'https://example.test',
    reserve,
  });
  client.setPrivacyPolicy({
    replay: true,
    diagnostics: false,
    generation: 'one',
  });
  client.setIdentity('a');
  const previous = client.startReplay();
  client.setIdentity('b');
  const next = client.startReplay();
  release({ allowed: true, expiresAt: Date.now() + 60000 });
  await previous;
  await next;
  expect(
    sdk.posthog.init.mock.calls.map((call) => call[1].bootstrap.distinctID),
  ).toEqual(['b']);
  expect(sdk.posthog.startSessionRecording).toHaveBeenCalledTimes(1);
  await client.dispose();
});

it('default-off replay never reserves or imports even with account identity', async () => {
  const reserve = vi.fn();
  const loadPostHog = vi.fn();
  const client = await createBrowserObservability({
    mode: 'remote',
    posthogKey: 'key',
    posthogHost: 'https://example.test',
    reserve,
    loadPostHog,
  });
  client.setIdentity('subject');
  await client.startReplay();
  expect(reserve).not.toHaveBeenCalled();
  expect(loadPostHog).not.toHaveBeenCalled();
  await client.dispose();
});
it('withdrawal invalidates a held reserve before importing a replay SDK', async () => {
  let release!: (grant: { allowed: boolean; expiresAt: number }) => void;
  const loadPostHog = vi.fn();
  const reserve = vi.fn(
    () =>
      new Promise<{ allowed: boolean; expiresAt: number }>((r) => {
        release = r;
      }),
  );
  const client = await createBrowserObservability({
    mode: 'remote',
    posthogKey: 'key',
    posthogHost: 'https://example.test',
    reserve,
    loadPostHog,
  });
  client.setIdentity('subject');
  client.setPrivacyPolicy({
    replay: true,
    diagnostics: false,
    generation: 'one',
  });
  const pending = client.startReplay();
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  client.setPrivacyPolicy(null);
  release({ allowed: true, expiresAt: Date.now() + 5000 });
  await pending;
  expect(loadPostHog).not.toHaveBeenCalled();
  await client.dispose();
});

it('withdrawal during a held SDK import prevents initialization and recording', async () => {
  sdk.posthog.init.mockClear();
  sdk.posthog.startSessionRecording.mockClear();
  let release!: () => void;
  const module = await import('posthog-js/dist/module.full.no-external');
  const loadPostHog = vi.fn(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return module;
  });
  const client = await createBrowserObservability({
    mode: 'remote',
    posthogKey: 'key',
    posthogHost: 'https://example.test',
    reserve: async () => ({ allowed: true, expiresAt: Date.now() + 5000 }),
    loadPostHog,
  });
  client.setIdentity('subject');
  client.setPrivacyPolicy({
    replay: true,
    diagnostics: false,
    generation: 'one',
  });
  const starting = client.startReplay();
  await vi.waitFor(() => expect(loadPostHog).toHaveBeenCalledTimes(1));
  client.setPrivacyPolicy(null);
  release();
  await starting;
  expect(sdk.posthog.init).not.toHaveBeenCalled();
  expect(sdk.posthog.startSessionRecording).not.toHaveBeenCalled();
  await client.dispose();
});

it('withdrawal aborts the configured replay transport before SDK shutdown', async () => {
  sdk.posthog.init.mockClear();
  const client = await createBrowserObservability({
    mode: 'remote',
    posthogKey: 'key',
    posthogHost: 'https://example.test',
    reserve: async () => ({ allowed: true, expiresAt: Date.now() + 5000 }),
  });
  client.setIdentity('subject');
  client.setPrivacyPolicy({
    replay: true,
    diagnostics: false,
    generation: 'one',
  });
  await client.startReplay();
  const signal = sdk.posthog.init.mock.calls.at(-1)![1].fetch_options.signal;
  let abortedDuringShutdown = false;
  sdk.posthog.shutdown.mockImplementationOnce(async () => {
    abortedDuringShutdown = signal.aborted;
  });
  client.setPrivacyPolicy(null);
  expect(abortedDuringShutdown).toBe(true);
  await client.dispose();
});
