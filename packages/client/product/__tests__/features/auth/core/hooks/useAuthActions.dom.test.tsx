import { act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderAuthHooks } from './_renderAuthHook';
import { createFakeAuthServer } from '../../_fakeAuthServer';
import { createMemorySessionCarrier } from '../../_memorySessionCarrier';

const PASSWORD = 'correct horse battery';

afterEach(cleanup);

async function signedOutVisitor(server = createFakeAuthServer()) {
  const rendered = renderAuthHooks(server);
  await act(() => rendered.session.bootstrap());
  return rendered;
}

describe('useAuthActions', () => {
  it('signing in brings the session up through the one bootstrap path', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@example.com', PASSWORD);
    const { hook } = await signedOutVisitor(server);

    let result: unknown;
    await act(async () => {
      result = await hook.result.current.actions.signIn({
        email: 'ada@example.com',
        password: PASSWORD,
      });
    });

    expect(result).toEqual({ ok: true });
    expect(hook.result.current.session.status).toBe('authenticated');
  });

  it('a refused sign-in leaves the visitor signed out with a readable error', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@example.com', PASSWORD);
    const { hook } = await signedOutVisitor(server);

    let result: unknown;
    await act(async () => {
      result = await hook.result.current.actions.signIn({
        email: 'nobody@example.com',
        password: PASSWORD,
      });
    });

    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({ kind: 'invalid-credentials' }),
    });
    expect(hook.result.current.session.status).toBe('anonymous');
  });

  it('confirming the mailed link sets the password and signs the reader in', async () => {
    const { hook, server } = await signedOutVisitor();
    await act(() =>
      hook.result.current.actions.register({
        email: 'ada@example.com',
        displayName: 'Ada',
      }),
    );

    await act(() =>
      hook.result.current.actions.confirm({
        token: server.mailbox[0]!.token,
        password: PASSWORD,
      }),
    );

    expect(hook.result.current.session).toMatchObject({
      status: 'authenticated',
      principal: { email: 'ada@example.com' },
    });
  });

  it('a spent link does not sign anyone in', async () => {
    const { hook } = await signedOutVisitor();

    let result: unknown;
    await act(async () => {
      result = await hook.result.current.actions.confirm({
        token: 'spent',
        password: PASSWORD,
      });
    });

    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({ kind: 'link-invalid' }),
    });
    expect(hook.result.current.session.status).toBe('anonymous');
  });

  it('signing out ends the session and forgets every cached per-account answer', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@example.com', PASSWORD);
    const { hook, queryClient } = await signedOutVisitor(server);
    await act(() =>
      hook.result.current.actions.signIn({
        email: 'ada@example.com',
        password: PASSWORD,
      }),
    );
    queryClient.setQueryData(['profile', 'get'], { displayName: 'Ada' });

    await act(() => hook.result.current.actions.signOut());

    expect(hook.result.current.session.status).toBe('anonymous');
    expect(server.isSignedIn()).toBe(false);
    expect(queryClient.getQueryData(['profile', 'get'])).toBeUndefined();
  });

  it('forgets the cached answers even when the server cannot be told', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@example.com', PASSWORD);
    const { hook, queryClient } = await signedOutVisitor(server);
    await act(() =>
      hook.result.current.actions.signIn({
        email: 'ada@example.com',
        password: PASSWORD,
      }),
    );
    queryClient.setQueryData(['profile', 'get'], { displayName: 'Ada' });
    server.goOffline();

    let result: unknown;
    await act(async () => {
      result = await hook.result.current.actions.signOut();
    });

    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({ kind: 'unknown' }),
    });
    expect(hook.result.current.session.status).toBe('anonymous');
    expect(queryClient.getQueryData(['profile', 'get'])).toBeUndefined();
  });

  it('signing in as someone forgets what the previous account had cached', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@example.com', PASSWORD);
    const { hook, queryClient } = await signedOutVisitor(server);
    queryClient.setQueryData(['profile', 'get'], { displayName: 'Previous' });

    await act(() =>
      hook.result.current.actions.signIn({
        email: 'ada@example.com',
        password: PASSWORD,
      }),
    );

    expect(queryClient.getQueryData(['profile', 'get'])).toBeUndefined();
  });

  it('answers register, forgot and resend the same way for an unknown address', async () => {
    const { hook, server } = await signedOutVisitor();
    server.addAccount('taken@example.com', PASSWORD);
    const actions = hook.result.current.actions;

    const answers = await Promise.all([
      actions.register({ email: 'taken@example.com', displayName: 'X' }),
      actions.register({ email: 'fresh@example.com', displayName: 'Y' }),
      actions.forgotPassword('nobody@example.com'),
      actions.forgotPassword('taken@example.com'),
      actions.resendVerification('nobody@example.com'),
    ]);

    expect(answers).toEqual(Array(5).fill({ ok: true }));
  });

  describe('on a host that carries the session as a bearer token', () => {
    /** Every value the webview itself persisted, as one string a token could hide in. */
    async function everythingTheWebviewPersisted(): Promise<string> {
      const dump: unknown[] = [];
      for (const storage of [localStorage, sessionStorage]) {
        for (let index = 0; index < storage.length; index += 1) {
          const key = storage.key(index)!;
          dump.push(key, storage.getItem(key));
        }
      }
      for (const { name } of await indexedDB.databases()) {
        if (!name) continue;
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(name);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        for (const storeName of Array.from(db.objectStoreNames)) {
          const records = await new Promise<unknown[]>((resolve, reject) => {
            const request = db
              .transaction(storeName, 'readonly')
              .objectStore(storeName)
              .getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          dump.push(name, storeName, records);
        }
        db.close();
      }
      return JSON.stringify(dump);
    }

    async function bearerVisitor() {
      const server = createFakeAuthServer({ origin: 'native' });
      server.addAccount('ada@example.com', PASSWORD);
      const keychain = createMemorySessionCarrier();
      const rendered = renderAuthHooks(server, server.fetch, keychain.carrier);
      await act(() => rendered.session.bootstrap());
      return { ...rendered, keychain };
    }

    it('signing in keeps the refresh token in the host and neither token in webview storage', async () => {
      const { hook, session, keychain } = await bearerVisitor();

      let result: unknown;
      await act(async () => {
        result = await hook.result.current.actions.signIn({
          email: 'ada@example.com',
          password: PASSWORD,
        });
      });

      expect(result).toEqual({ ok: true });
      expect(hook.result.current.session.status).toBe('authenticated');
      const accessToken = session.requireRequestAuthorization().credential;
      const refreshToken = keychain.stored();
      expect(refreshToken).not.toBeNull();
      const persisted = await everythingTheWebviewPersisted();
      expect(persisted).not.toContain(accessToken);
      expect(persisted).not.toContain(refreshToken);
    });

    it('confirming the mailed link signs the reader in with a kept token', async () => {
      const { hook, server, keychain } = await bearerVisitor();
      await act(() =>
        hook.result.current.actions.register({
          email: 'grace@example.com',
          displayName: 'Grace',
        }),
      );

      await act(() =>
        hook.result.current.actions.confirm({
          token: server.mailbox[0]!.token,
          password: PASSWORD,
        }),
      );

      expect(hook.result.current.session).toMatchObject({
        status: 'authenticated',
        principal: { email: 'grace@example.com' },
      });
      expect(keychain.stored()).not.toBeNull();
    });

    it('signing out ends the server session and forgets the kept token', async () => {
      const { hook, server, keychain } = await bearerVisitor();
      await act(() =>
        hook.result.current.actions.signIn({
          email: 'ada@example.com',
          password: PASSWORD,
        }),
      );

      await act(() => hook.result.current.actions.signOut());

      expect(hook.result.current.session.status).toBe('anonymous');
      expect(server.liveSessionCount()).toBe(0);
      expect(keychain.stored()).toBeNull();
    });
  });

  it('resets a forgotten password with the mailed token', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@example.com', PASSWORD);
    const { hook } = await signedOutVisitor(server);
    await act(() =>
      hook.result.current.actions.forgotPassword('ada@example.com'),
    );

    let result: unknown;
    await act(async () => {
      result = await hook.result.current.actions.resetPassword({
        token: server.mailbox[0]!.token,
        newPassword: 'a brand new password',
      });
    });

    expect(result).toEqual({ ok: true });
    expect(server.passwordOf('ada@example.com')).toBe('a brand new password');
  });
});
