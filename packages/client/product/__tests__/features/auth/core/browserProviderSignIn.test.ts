import { afterEach, expect, it, vi } from 'vitest';
import { openBrowserProviderSignIn } from '@/features/auth/core/browserProviderSignIn';
import { PROVIDER_SIGN_IN_WINDOW_MS } from '@/features/auth/api/passwordAuthApi';
afterEach(() => vi.useRealTimers());
function fixture() {
  vi.useFakeTimers();
  let url = 'https://provider.test/login';
  const close = vi.fn();
  const popup = {
    closed: false,
    close,
    get location() {
      if (url.startsWith('https://provider')) throw new Error('cross-origin');
      return new URL(url);
    },
  };
  const controller = new AbortController();
  const open = vi.fn((_url: string) => popup);
  const run = () =>
    openBrowserProviderSignIn({
      startUrl: 'https://api.test/auth/oidc/google/start',
      returnOrigin: 'https://app.test',
      signal: controller.signal,
      open,
    });
  return {
    controller,
    close,
    popup,
    open,
    run,
    returnTo: (next: string) => {
      url = next;
    },
  };
}
it('opens synchronously and waits for same-origin root without sending target credentials', async () => {
  const f = fixture();
  const result = f.run();
  expect(f.open).toHaveBeenCalledOnce();
  expect(new URL(f.open.mock.calls[0]![0]!).searchParams.get('returnTo')).toBe(
    'https://app.test',
  );
  await vi.advanceTimersByTimeAsync(1000);
  expect(f.close).not.toHaveBeenCalled();
  f.returnTo('https://app.test/other');
  await vi.advanceTimersByTimeAsync(250);
  expect(f.close).not.toHaveBeenCalled();
  f.returnTo('https://app.test/');
  await vi.advanceTimersByTimeAsync(250);
  expect(await result).toBe('returned');
  expect(vi.getTimerCount()).toBe(0);
});
it.each(['canceled', 'closed', 'timeout'] as const)(
  'disposes a %s attempt without a late completion',
  async (reason) => {
    const f = fixture();
    const result = f.run();
    if (reason === 'canceled') f.controller.abort();
    if (reason === 'closed') f.popup.closed = true;
    await vi.advanceTimersByTimeAsync(
      reason === 'timeout' ? PROVIDER_SIGN_IN_WINDOW_MS : 250,
    );
    expect(await result).toBe(reason);
    expect(f.close).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    f.returnTo('https://app.test/');
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toBe(reason);
  },
);
it('reports blocked popup and never opens an already-aborted attempt', async () => {
  const f = fixture();
  f.open.mockReturnValueOnce(null as never);
  expect(await f.run()).toBe('blocked');
  f.controller.abort();
  expect(await f.run()).toBe('canceled');
  expect(f.open).toHaveBeenCalledOnce();
});

it('does not mistake a COOP-severed popup for abandonment while a verified cookie completion can still arrive', async () => {
  const f = fixture();
  let authenticated = false;
  let observed: unknown;
  const verifySession = vi.fn(async () => authenticated);
  const result = openBrowserProviderSignIn(
    Object.assign(
      {
        startUrl: 'https://api.test/auth/oidc/local/start',
        returnOrigin: 'https://app.test',
        signal: f.controller.signal,
        open: f.open,
      },
      { verifySession },
    ),
  );
  void result.then((value) => {
    observed = value;
  });
  f.popup.closed = true;
  await vi.advanceTimersByTimeAsync(250);
  expect(observed).toBeUndefined();
  expect(verifySession).toHaveBeenCalledOnce();
  authenticated = true;
  await vi.advanceTimersByTimeAsync(250);
  expect(await result).toBe('returned');
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['canceled', 'timeout'] as const)(
  'retires a detached popup and in-flight passive probe on %s without late completion',
  async (ending) => {
    const f = fixture();
    let release!: (verified: boolean) => void;
    let probeSignal!: AbortSignal;
    const verifySession = vi.fn((signal: AbortSignal) => {
      probeSignal = signal;
      return new Promise<boolean>((resolve) => {
        release = resolve;
      });
    });
    const result = openBrowserProviderSignIn({
      startUrl: 'https://api.test/auth/oidc/local/start',
      returnOrigin: 'https://app.test',
      signal: f.controller.signal,
      open: f.open,
      verifySession,
    });
    f.popup.closed = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(verifySession).toHaveBeenCalledOnce();
    if (ending === 'canceled') f.controller.abort();
    else await vi.advanceTimersByTimeAsync(PROVIDER_SIGN_IN_WINDOW_MS);
    expect(await result).toBe(ending);
    expect(probeSignal.aborted).toBe(true);
    release(true);
    await vi.advanceTimersByTimeAsync(250);
    expect(await result).toBe(ending);
    expect(vi.getTimerCount()).toBe(0);
  },
);
