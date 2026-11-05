import { afterEach, expect, it, vi } from 'vitest';
import {
  authorizeInSystemBrowser,
  SYSTEM_BROWSER_AUTHORIZATION_WINDOW_MS,
} from '@/features/auth/core/systemBrowserAuthorization';
import { pkceChallenge } from '@/features/auth/pkce';

afterEach(() => vi.useRealTimers());

it('binds the returned code to the verifier generated for this attempt', async () => {
  let challenge = '';
  const open = vi.fn(async () => ({ code: 'one-time-code' }));
  const result = await authorizeInSystemBrowser({
    start: async (value) => {
      challenge = value;
      return 'https://api.example.test/authorize';
    },
    open,
  });
  expect(result?.code).toBe('one-time-code');
  expect(await pkceChallenge(result!.codeVerifier)).toBe(challenge);
  expect(open).toHaveBeenCalledWith(
    'https://api.example.test/authorize',
    expect.any(AbortSignal),
  );
});

it('never opens a browser for an already cancelled attempt', async () => {
  const controller = new AbortController();
  controller.abort();
  const start = vi.fn(),
    open = vi.fn();
  await expect(
    authorizeInSystemBrowser({ start, open, signal: controller.signal }),
  ).resolves.toBeNull();
  expect(start).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it('retires an attempt even when a host ignores cancellation', async () => {
  const controller = new AbortController();
  let returned!: (value: { code: string }) => void;
  const opened = vi.fn(
    () =>
      new Promise<{ code: string }>((resolve) => {
        returned = resolve;
      }),
  );
  const pending = authorizeInSystemBrowser({
    start: async () => 'https://api.example.test/authorize',
    open: opened,
    signal: controller.signal,
  });
  await vi.waitFor(() => expect(opened).toHaveBeenCalledOnce());
  controller.abort();
  await expect(pending).resolves.toBeNull();
  returned({ code: 'late-code' });
});

it('drops an unfinished browser attempt at its deadline', async () => {
  vi.useFakeTimers();
  const opened = vi.fn(() => new Promise<null>(() => {}));
  const pending = authorizeInSystemBrowser({
    start: async () => 'https://api.example.test/authorize',
    open: opened,
  });
  await vi.waitFor(() => expect(opened).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(SYSTEM_BROWSER_AUTHORIZATION_WINDOW_MS);
  await expect(pending).resolves.toBeNull();
});
