import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import { BASE_URL, createFakeAuthServer } from '../_fakeAuthServer';
import { createMemorySessionCarrier } from '../_memorySessionCarrier';

const PASSWORD = 'correct horse battery';

function setup(options?: Parameters<typeof createFakeAuthServer>[0]) {
  const server = createFakeAuthServer(options);
  const api = createPasswordAuthApi({ baseUrl: BASE_URL, fetch: server.fetch });
  return { server, api };
}

describe('passwordAuthApi', () => {
  it('signs in and leaves the session cookie in the browser jar', async () => {
    const { server, api } = setup();
    server.addAccount('ada@example.com', PASSWORD);

    await expect(
      api.signIn({ email: 'ada@example.com', password: PASSWORD }),
    ).resolves.toEqual({ ok: true, issued: expect.anything() });

    expect(server.isSignedIn()).toBe(true);
  });

  it('on a bearer host, sends no credentials and hands back the issued token pair', async () => {
    const server = createFakeAuthServer({ origin: 'native' });
    server.addAccount('ada@example.com', PASSWORD);
    const keychain = createMemorySessionCarrier();
    const api = createPasswordAuthApi({
      baseUrl: BASE_URL,
      fetch: server.fetch,
      sessionCarrier: () => keychain.carrier,
    });

    const result = await api.signIn({
      email: 'ada@example.com',
      password: PASSWORD,
    });

    // The fake refuses a credentialed request from a native origin, as the server's CORS does.
    expect(result).toEqual({
      ok: true,
      issued: expect.objectContaining({
        accessToken: expect.stringMatching(/^access-/),
        refreshToken: expect.stringMatching(/^refresh-/),
      }),
    });
    // The API holds no session state: keeping the pair is the session's job, not this one's.
    expect(keychain.stored()).toBeNull();
    await expect(api.listProviders()).resolves.toEqual({
      ok: true,
      providers: [],
    });
  });

  it('answers a refused sign-in with the server code and no session', async () => {
    const { server, api } = setup();
    server.addAccount('ada@example.com', PASSWORD);

    await expect(
      api.signIn({ email: 'ada@example.com', password: 'wrong password!' }),
    ).resolves.toEqual({ ok: false, code: 'AUTH_INVALID_CREDENTIALS' });
    expect(server.isSignedIn()).toBe(false);
  });

  it('registers with an address and a name only, and the server mails a link', async () => {
    const { server, api } = setup();

    await expect(
      api.register({ email: 'ada@example.com', displayName: 'Ada' }),
    ).resolves.toEqual({ ok: true });

    expect(server.registrations).toEqual([
      { email: 'ada@example.com', displayName: 'Ada' },
    ]);
    expect(server.mailbox).toEqual([
      { kind: 'confirm', email: 'ada@example.com', token: expect.any(String) },
    ]);
  });

  it('confirms with the mailed token, sets the password and signs the reader in', async () => {
    const { server, api } = setup();
    await api.register({ email: 'ada@example.com', displayName: 'Ada' });
    const [link] = server.mailbox;

    await expect(
      api.confirm({ token: link!.token, password: PASSWORD }),
    ).resolves.toEqual({ ok: true, issued: expect.anything() });

    expect(server.passwordOf('ada@example.com')).toBe(PASSWORD);
    expect(server.isSignedIn()).toBe(true);
  });

  it('reports a spent confirmation link by its code', async () => {
    const { server, api } = setup();
    await api.register({ email: 'ada@example.com', displayName: 'Ada' });
    const token = server.mailbox[0]!.token;
    await api.confirm({ token, password: PASSWORD });

    await expect(api.confirm({ token, password: PASSWORD })).resolves.toEqual({
      ok: false,
      code: 'AUTH_EMAIL_LINK_INVALID',
    });
  });

  it('resets a forgotten password through the mailed link', async () => {
    const { server, api } = setup();
    server.addAccount('ada@example.com', PASSWORD);

    await expect(api.forgotPassword('ada@example.com')).resolves.toEqual({
      ok: true,
    });
    const token = server.mailbox.find((link) => link.kind === 'reset')!.token;
    await expect(
      api.resetPassword({ token, newPassword: 'a brand new password' }),
    ).resolves.toEqual({ ok: true });

    expect(server.passwordOf('ada@example.com')).toBe('a brand new password');
  });

  it('answers forgot-password and resend the same for an unknown address', async () => {
    const { server, api } = setup();

    await expect(api.forgotPassword('nobody@example.com')).resolves.toEqual({
      ok: true,
    });
    await expect(api.resendVerification('nobody@example.com')).resolves.toEqual(
      { ok: true },
    );
    expect(server.mailbox).toEqual([]);
  });

  it('resends a confirmation link to an account that has not confirmed', async () => {
    const { server, api } = setup();
    await api.register({ email: 'ada@example.com', displayName: 'Ada' });

    await api.resendVerification('ada@example.com');

    expect(server.mailbox.map((link) => link.kind)).toEqual([
      'confirm',
      'confirm',
    ]);
  });

  it('lists exactly the providers the server publishes', async () => {
    const google = {
      provider: 'google',
      displayName: 'Google',
      startUrl: `${BASE_URL}/auth/oidc/google/start`,
    };
    const { api } = setup({ providers: [google] });

    await expect(api.listProviders()).resolves.toEqual({
      ok: true,
      providers: [google],
    });
  });

  it('lists no providers when the server publishes none', async () => {
    const { api } = setup();

    await expect(api.listProviders()).resolves.toEqual({
      ok: true,
      providers: [],
    });
  });

  it('refuses a provider list the server did not shape', async () => {
    const api = createPasswordAuthApi({
      baseUrl: BASE_URL,
      fetch: async () =>
        new Response(JSON.stringify({ providers: [{ provider: 'google' }] })),
    });

    await expect(api.listProviders()).resolves.toEqual({
      ok: false,
      code: 'AUTH_PROVIDERS_INVALID',
    });
  });

  it('turns an unreachable server into a code rather than a throw', async () => {
    const { server, api } = setup();
    server.goOffline();

    await expect(
      api.signIn({ email: 'ada@example.com', password: PASSWORD }),
    ).resolves.toEqual({ ok: false, code: 'AUTH_NETWORK_UNAVAILABLE' });
  });

  it('names the HTTP status when a failure carries no server code', async () => {
    const api = createPasswordAuthApi({
      baseUrl: BASE_URL,
      fetch: async () =>
        new Response('<html>bad gateway</html>', { status: 502 }),
    });

    await expect(api.forgotPassword('ada@example.com')).resolves.toEqual({
      ok: false,
      code: 'AUTH_HTTP_502',
    });
  });
});

describe('provider sign-in through the system browser', () => {
  const START_URL = `${BASE_URL}/auth/oidc/google/start`;

  afterEach(() => {
    vi.useRealTimers();
  });

  function bearerHost() {
    const server = createFakeAuthServer({ origin: 'native' });
    server.addAccount('ada@example.com', PASSWORD);
    const keychain = createMemorySessionCarrier();
    const api = createPasswordAuthApi({
      baseUrl: BASE_URL,
      fetch: server.fetch,
      sessionCarrier: () => keychain.carrier,
    });
    return { server, keychain, api };
  }

  it('is not offered where the session rides on cookies: the provider is a plain link there', () => {
    const { api } = setup();

    expect(api.providerSignIn()).toBeNull();
  });

  it('opens the start URL as a native PKCE start and redeems the returned code with its verifier', async () => {
    const { server, keychain, api } = bearerHost();
    keychain.useBrowser(async (startUrl) => ({
      code: server.completeProviderSignIn(startUrl, 'ada@example.com'),
    }));

    const result = await api.providerSignIn()!(START_URL);

    // The fake server redeems the code only when SHA-256(verifier) matches the opened challenge.
    expect(result).toEqual({
      ok: true,
      issued: expect.objectContaining({
        refreshToken: expect.stringMatching(/^refresh-/),
      }),
    });
    const opened = new URL(keychain.opened[0]!);
    expect(opened.searchParams.get('client')).toBe('native');
    expect(opened.searchParams.get('code_challenge')).toMatch(
      /^[A-Za-z0-9_-]{43}$/,
    );
    expect(server.received.at(-1)).toBe('POST /auth/native/exchange');
  });

  it('resolves a relative start URL against the API, not against the app document', async () => {
    const { server, keychain, api } = bearerHost();
    keychain.useBrowser(async (startUrl) => ({
      code: server.completeProviderSignIn(startUrl, 'ada@example.com'),
    }));

    await expect(
      api.providerSignIn()!('/auth/oidc/google/start'),
    ).resolves.toMatchObject({
      ok: true,
    });
    expect(keychain.opened[0]).toMatch(
      new RegExp(`^${BASE_URL}/auth/oidc/google/start\\?`),
    );
  });

  it('asks the server nothing when the browser brings no code back', async () => {
    const { server, api } = bearerHost();

    await expect(api.providerSignIn()!(START_URL)).resolves.toEqual({
      ok: false,
      code: 'AUTH_PROVIDER_SIGN_IN_ABANDONED',
    });
    expect(server.received).toEqual([]);
  });

  it('gives up after five minutes and tells the host to stop waiting', async () => {
    vi.useFakeTimers();
    const { server, keychain, api } = bearerHost();
    let signal: AbortSignal | undefined;
    let browserOpened!: () => void;
    const opened = new Promise<void>((resolve) => {
      browserOpened = resolve;
    });
    keychain.useBrowser((_startUrl, received) => {
      signal = received;
      browserOpened();
      // The user never comes back from the provider.
      return new Promise(() => undefined);
    });

    const pending = api.providerSignIn()!(START_URL);
    await opened;
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await expect(pending).resolves.toEqual({
      ok: false,
      code: 'AUTH_PROVIDER_SIGN_IN_ABANDONED',
    });
    expect(signal?.aborted).toBe(true);
    expect(server.received).toEqual([]);
  });

  it('reports a code the server will not redeem', async () => {
    const { keychain, api } = bearerHost();
    keychain.useBrowser(async () => ({ code: 'native-code-forged' }));

    await expect(api.providerSignIn()!(START_URL)).resolves.toEqual({
      ok: false,
      code: 'UNAUTHORIZED',
    });
  });
});
