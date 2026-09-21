import { describe, expect, it } from 'vitest';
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
    await expect(api.listProviders()).resolves.toEqual({ ok: true, providers: [] });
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
      fetch: async () => new Response('<html>bad gateway</html>', { status: 502 }),
    });

    await expect(api.forgotPassword('ada@example.com')).resolves.toEqual({
      ok: false,
      code: 'AUTH_HTTP_502',
    });
  });
});
