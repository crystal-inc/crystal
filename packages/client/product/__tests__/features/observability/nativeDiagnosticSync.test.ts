import { expect, it, vi } from 'vitest';
import type { BrowserAuthSnapshot } from '@/features/auth/authSession';
import { createNativeDiagnosticSync } from '@/features/observability/nativeDiagnosticSync';
function signedIn(id: string): BrowserAuthSnapshot {
  return {
    status: 'authenticated',
    principal: {
      userId: id,
      sessionId: id,
      email: 'dev@example.test',
      roles: ['user'],
    },
    expiresAt: Date.now() + 60000,
    refreshAfter: Date.now() + 30000,
    providers: [],
  };
}
it('verifies once per credential and uploads only after the native identity is established', async () => {
  let snapshot = signedIn('a');
  let credential = 'a';
  const setIdentity = vi.fn(async (_value: string | null) => {});
  const upload = vi.fn(async (_eventId: string, _authorization: string) => {});
  let entries = [
    { eventId: 'report-a', size: 100, owner: 'a', release: 'test' },
  ];
  const host = {
    setIdentity,
    setPrivacyPolicy: async () => {},
    pending: async () => {
      const result = entries;
      entries = [];
      return result;
    },
    upload,
  };
  const session = {
    getSnapshot: () => snapshot,
    getRequestAuthorization: async () => ({
      credential,
      credentials: 'omit' as const,
      headers: { Authorization: 'Bearer ' + credential },
    }),
  };
  const sync = createNativeDiagnosticSync({
    host,
    session: () => session,
    mode: 'remote',
    policy: () => ({
      accountId:
        snapshot.status === 'authenticated' ? snapshot.principal.userId : '',
      allowed: true,
      generation: 'one',
      consent: {
        accountGeneration: 1,
        deviceGeneration: 1,
        deviceId: crypto.randomUUID(),
      },
    }),
    online: () => true,
  });
  await sync.sync();
  await sync.sync();
  expect(
    setIdentity.mock.calls.filter(([value]) => value === 'Bearer a'),
  ).toHaveLength(1);
  expect(upload).toHaveBeenCalledWith('report-a', 'Bearer a');
  snapshot = signedIn('b');
  credential = 'b';
  entries = [{ eventId: 'report-b', size: 100, owner: 'b', release: 'test' }];
  await sync.sync();
  expect(upload).toHaveBeenLastCalledWith('report-b', 'Bearer b');
  await sync.close();
});
it('does not send an old account after its delayed verification returns', async () => {
  let snapshot = signedIn('a');
  let credential = 'a';
  let release: () => void = () => {};
  const setIdentity = vi.fn(async (value: string | null) => {
    if (value === 'Bearer a')
      await new Promise<void>((resolve) => {
        release = resolve;
      });
  });
  const upload = vi.fn(async (_eventId: string, _authorization: string) => {});
  const session = {
    getSnapshot: () => snapshot,
    getRequestAuthorization: async () => ({
      credential,
      credentials: 'omit' as const,
      headers: { Authorization: 'Bearer ' + credential },
    }),
  };
  const sync = createNativeDiagnosticSync({
    host: {
      setIdentity,
      setPrivacyPolicy: async () => {},
      pending: async () => [
        { eventId: 'report', size: 1, owner: 'b', release: 'test' },
      ],
      upload,
    },
    session: () => session,
    mode: 'remote',
    policy: () => ({
      accountId:
        snapshot.status === 'authenticated' ? snapshot.principal.userId : '',
      allowed: true,
      generation: 'one',
      consent: {
        accountGeneration: 1,
        deviceGeneration: 1,
        deviceId: crypto.randomUUID(),
      },
    }),
    online: () => true,
  });
  const first = sync.sync();
  await vi.waitFor(() => expect(setIdentity).toHaveBeenCalledWith('Bearer a'));
  snapshot = signedIn('b');
  credential = 'b';
  const next = sync.sync();
  release();
  await first;
  await next;
  expect(upload.mock.calls.every(([, value]) => value === 'Bearer b')).toBe(
    true,
  );
  await sync.close();
});
it('clears native identity when the authenticated authority is detached', async () => {
  const setIdentity = vi.fn(async (_value: string | null) => {});
  const authority = {
    getSnapshot: () => signedIn('a'),
    getRequestAuthorization: async () => ({
      credential: 'a',
      credentials: 'omit' as const,
      headers: { Authorization: 'Bearer a' },
    }),
  };
  let session: typeof authority | null = authority;
  const sync = createNativeDiagnosticSync({
    host: {
      setIdentity,
      setPrivacyPolicy: async () => {},
      pending: async () => [],
      upload: async () => {},
    },
    session: () => session,
    mode: 'remote',
    policy: () => ({
      accountId: 'a',
      allowed: true,
      generation: 'one',
      consent: {
        accountGeneration: 1,
        deviceGeneration: 1,
        deviceId: crypto.randomUUID(),
      },
    }),
    online: () => true,
  });
  await sync.sync();
  session = null;
  await sync.sync();
  expect(setIdentity).toHaveBeenLastCalledWith(null);
  await sync.close();
});

it('continues after a rejected report and excludes anonymous startup reports', async () => {
  const upload = vi.fn(async (eventId: string, _authorization: string) => {
    if (eventId === 'invalid') throw new Error('NATIVE_CRASH_OVERSIZED');
  });
  const sync = createNativeDiagnosticSync({
    host: {
      setIdentity: async () => {},
      setPrivacyPolicy: async () => {},
      pending: async () => [
        { eventId: 'invalid', size: 100, owner: 'a', release: 'test' },
        { eventId: 'foreign', size: 100, owner: 'b', release: 'test' },
        { eventId: 'startup', size: 100, owner: null, release: 'test' },
        { eventId: 'valid', size: 100, owner: 'a', release: 'test' },
      ],
      upload,
    },
    session: () => ({
      getSnapshot: () => signedIn('a'),
      getRequestAuthorization: async () => ({
        credential: 'a',
        credentials: 'omit',
        headers: { Authorization: 'Bearer a' },
      }),
    }),
    mode: 'remote',
    policy: () => ({
      accountId: 'a',
      allowed: true,
      generation: 'one',
      consent: {
        accountGeneration: 1,
        deviceGeneration: 1,
        deviceId: crypto.randomUUID(),
      },
    }),
    online: () => true,
  });
  try {
    await sync.sync();
    expect(upload.mock.calls.map(([id]) => id)).toEqual(['invalid', 'valid']);
  } finally {
    await sync.close();
  }
});

it('does not select pending raw reports without separate privacy authority', async () => {
  const pending = vi.fn(async () => []);
  const setPrivacyPolicy = vi.fn(async () => {});
  const sync = createNativeDiagnosticSync({
    host: {
      setPrivacyPolicy,
      setIdentity: async () => {},
      pending,
      upload: async () => {},
    },
    session: () => ({
      getSnapshot: () => signedIn('a'),
      getRequestAuthorization: vi.fn(),
    }),
    mode: 'remote',
    online: () => true,
  });
  await sync.sync();
  expect(setPrivacyPolicy).toHaveBeenCalledWith({ allowed: false });
  expect(pending).not.toHaveBeenCalled();
  await sync.close();
});

it('never enables B raw capture with A policy while the new account grant is still held', async () => {
  let snapshot = signedIn('a');
  let owner = 'a';
  const setPrivacyPolicy = vi.fn(
    async (_policy: { allowed: boolean; accountId?: string }) => {},
  );
  const pending = vi.fn(async () => []);
  const session = {
    getSnapshot: () => snapshot,
    getRequestAuthorization: async () => ({
      credential:
        snapshot.status === 'authenticated'
          ? snapshot.principal.userId
          : 'none',
      credentials: 'omit' as const,
      headers: {
        Authorization:
          'Bearer ' +
          (snapshot.status === 'authenticated'
            ? snapshot.principal.userId
            : 'none'),
      },
    }),
  };
  const sync = createNativeDiagnosticSync({
    host: {
      setPrivacyPolicy,
      setIdentity: async () => {},
      pending,
      upload: async () => {},
    },
    session: () => session,
    mode: 'remote',
    online: () => true,
    policy: () => ({
      accountId: owner,
      allowed: true,
      generation: 'original',
      consent: {
        accountGeneration: 1,
        deviceGeneration: 1,
        deviceId: '89b84b48-cd79-4c1d-a6c6-3d08db3e851a',
      },
    }),
  });
  try {
    await sync.sync();
    setPrivacyPolicy.mockClear();
    pending.mockClear();
    snapshot = signedIn('b');
    await sync.sync();
    expect(setPrivacyPolicy.mock.calls.some(([policy]) => policy.allowed)).toBe(
      false,
    );
    expect(pending).not.toHaveBeenCalled();
    owner = 'b';
    await sync.sync();
    expect(setPrivacyPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ allowed: true, accountId: 'b' }),
    );
  } finally {
    await sync.close();
  }
});
