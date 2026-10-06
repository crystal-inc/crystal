import { describe, expect, it, vi } from 'vitest';
import { createAccountApiClient } from '@/shared/api/client';
import {
  createBrowserAuthSession,
  type BrowserAuthSession,
} from '@/features/auth/authSession';

function fixture() {
  let owner = 'a';
  let token = 'token-a';
  const authorization = () => ({
    credential: token,
    credentials: 'omit' as const,
    headers: { authorization: `Bearer ${token}` },
  });
  const session: BrowserAuthSession = {
    ...createBrowserAuthSession({ baseUrl: 'https://api.crystal.test' }),
    getSnapshot: () => ({
      status: 'authenticated',
      principal: {
        userId: owner,
        sessionId: 'session',
        email: 'test@example.test',
        roles: ['user'],
      },
      expiresAt: Date.now() + 60000,
      refreshAfter: Date.now() + 50000,
      providers: [],
    }),
    getRequestAuthorization: async () => authorization(),
    reauthorize: async () => authorization(),
  };
  return {
    session,
    changeAccount: () => {
      owner = 'b';
      token = 'token-b';
    },
    rotate: () => {
      token = 'token-a-new';
    },
  };
}

describe('account-owned RPC requests', () => {
  it('refuses to replay an A payload with a B credential after a rejected response', async () => {
    const f = fixture();
    const send = vi.fn(async () => {
      f.changeAccount();
      return new Response(null, { status: 401 });
    });
    const client = createAccountApiClient({
      session: f.session,
      userId: 'a',
      fetch: send,
      url: 'https://api.crystal.test/rpc',
    });
    await expect(client.onboarding.get()).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('allows token rotation for the same account', async () => {
    const f = fixture();
    let first = true;
    const send = vi.fn(async (request: Request) => {
      if (first) {
        first = false;
        f.rotate();
        return new Response(null, { status: 401 });
      }
      throw new Error(`captured ${request.headers.get('authorization')}`);
    });
    const client = createAccountApiClient({
      session: f.session,
      userId: 'a',
      fetch: send,
      url: 'https://api.crystal.test/rpc',
    });
    await expect(client.onboarding.get()).rejects.toThrow(
      'captured Bearer token-a-new',
    );
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('checks ownership after asynchronous authorization, before the first send', async () => {
    const f = fixture();
    const send = vi.fn();
    const client = createAccountApiClient({
      session: {
        ...f.session,
        getRequestAuthorization: async () => {
          f.changeAccount();
          return f.session.getRequestAuthorization();
        },
      },
      userId: 'a',
      fetch: send,
      url: 'https://api.crystal.test/rpc',
    });
    await expect(client.onboarding.get()).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});
