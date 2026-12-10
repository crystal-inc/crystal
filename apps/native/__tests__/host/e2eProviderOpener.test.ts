import { describe, expect, it, vi } from 'vitest';
import {
  createE2EProviderOpener,
  E2E_PROVIDER_ACTIVATION_KEY,
  E2E_PROVIDER_CAPTURE_KEY,
} from '../../src/host/e2eProviderOpener';
import { createProviderSignIn } from '../../src/host/providerSignIn';
const origin = 'http://localhost:3021';
const start = `${origin}/auth/oidc/local/start?client=native&code_challenge=${'a'.repeat(43)}&scheme=crystal-auth`;
const activation = {
  runId: 'local-run-123',
  nonce: '1234567890abcdef-1234567890abcdef',
  apiOrigin: origin,
};
function fixture() {
  const records = new Map<string, string>();
  const listeners = new Set<(urls: string[]) => void>();
  const storage = {
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => {
      records.set(key, value);
    },
    removeItem: (key: string) => {
      records.delete(key);
    },
  };
  const openUrl = vi.fn(async () => {});
  const ports = createE2EProviderOpener({
    apiOrigin: origin,
    storage,
    ports: {
      openUrl,
      onOpenUrl: async (handler) => {
        listeners.add(handler);
        return () => {
          listeners.delete(handler);
        };
      },
    },
  });
  return {
    ports,
    storage,
    openUrl,
    listeners,
    activate: () =>
      storage.setItem(E2E_PROVIDER_ACTIVATION_KEY, JSON.stringify(activation)),
  };
}
describe('isolated E2E native provider opener', () => {
  it('preserves the real default opener without an explicit owned opt-in', async () => {
    const f = fixture();
    await f.ports.openUrl(start);
    expect(f.openUrl).toHaveBeenCalledWith(start);
    expect(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)).toBeNull();
  });
  it('captures the actual start only after native listening and clears it after real callback', async () => {
    const f = fixture();
    f.activate();
    const pending = createProviderSignIn(f.ports)(
      start,
      new AbortController().signal,
    );
    await vi.waitFor(() =>
      expect(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)).not.toBeNull(),
    );
    expect(f.listeners.size).toBe(1);
    expect(f.openUrl).not.toHaveBeenCalled();
    expect(
      JSON.parse(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)!),
    ).toMatchObject({
      url: start,
      nonce: activation.nonce,
      runId: activation.runId,
    });
    for (const listener of f.listeners)
      listener(['crystal-auth://callback?code=actual-one-use']);
    await expect(pending).resolves.toEqual({ code: 'actual-one-use' });
    expect(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)).toBeNull();
    expect(f.listeners.size).toBe(0);
  });
  it.each([
    '{',
    JSON.stringify({ ...activation, apiOrigin: 'https://foreign.test' }),
    JSON.stringify({ ...activation, nonce: 'short' }),
    JSON.stringify({ ...activation, extra: true }),
  ])('fails closed for a present invalid activation', async (value) => {
    const f = fixture();
    f.storage.setItem(E2E_PROVIDER_ACTIVATION_KEY, value);
    await expect(f.ports.openUrl(start)).rejects.toThrow();
    expect(f.openUrl).not.toHaveBeenCalled();
  });
  it.each([
    start.replace('localhost', 'foreign.test'),
    start.replace('/local/', '/google/'),
    `${start}&returnTo=/editor/private`,
    start.replace('client=native', 'client=web'),
    start.replace('a'.repeat(43), 'bad'),
    start.replace('&scheme=crystal-auth', ''),
    start.replace('scheme=crystal-auth', 'scheme=other-app'),
  ])('refuses invalid start URLs without any external launch', async (url) => {
    const f = fixture();
    f.activate();
    const stop = await f.ports.onOpenUrl(() => {});
    await expect(f.ports.openUrl(url)).rejects.toThrow();
    expect(f.openUrl).not.toHaveBeenCalled();
    stop();
  });
  it('refuses capture without a live native listener and duplicate capture', async () => {
    const f = fixture();
    f.activate();
    await expect(f.ports.openUrl(start)).rejects.toThrow();
    const stop = await f.ports.onOpenUrl(() => {});
    await f.ports.openUrl(start);
    await expect(f.ports.openUrl(start)).rejects.toThrow();
    stop();
    expect(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)).toBeNull();
  });
  it('older cleanup cannot clear a newer owned captured attempt', async () => {
    const f = fixture();
    f.activate();
    const old = await f.ports.onOpenUrl(() => {});
    await f.ports.openUrl(start);
    const fresh = await f.ports.onOpenUrl(() => {});
    await f.ports.openUrl(start);
    const captured = f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY);
    old();
    expect(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)).toBe(captured);
    fresh();
    expect(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)).toBeNull();
  });
  it('superseding a real sign-in cannot erase the new capture or redeem the old callback', async () => {
    const f = fixture();
    f.activate();
    const signIn = createProviderSignIn(f.ports);
    const older = signIn(start, new AbortController().signal);
    await vi.waitFor(() =>
      expect(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)).not.toBeNull(),
    );
    const oldCapture = f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY);
    const controller = new AbortController();
    const newer = signIn(start, controller.signal);
    await expect(older).resolves.toBeNull();
    await vi.waitFor(() =>
      expect(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)).not.toBe(oldCapture),
    );
    expect(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)).not.toBeNull();
    expect(f.listeners.size).toBe(1);
    controller.abort();
    await expect(newer).resolves.toBeNull();
    expect(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)).toBeNull();
    expect(f.openUrl).not.toHaveBeenCalled();
  });
  it('cancel retires capture and listener without an external launch', async () => {
    const f = fixture();
    f.activate();
    const controller = new AbortController();
    const pending = createProviderSignIn(f.ports)(start, controller.signal);
    await vi.waitFor(() =>
      expect(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)).not.toBeNull(),
    );
    controller.abort();
    await expect(pending).resolves.toBeNull();
    expect(f.storage.getItem(E2E_PROVIDER_CAPTURE_KEY)).toBeNull();
    expect(f.listeners.size).toBe(0);
    expect(f.openUrl).not.toHaveBeenCalled();
  });
});
