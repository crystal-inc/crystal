import { expect, it, vi } from 'vitest';
import type { RequestAuthorization } from '@/features/auth/authSession';
import {
  bearerAuthorization,
  cookieAuthorization,
  stubRequestSession,
} from '../../../features/auth/_requestAuthorization';
import { createDocumentProbe } from '@/features/editor/core/workspace/connectLocalDocument';

function fixture(initial: RequestAuthorization = cookieAuthorization('proof')) {
  const session = stubRequestSession(initial);
  const fetch = vi.fn(async (_request: Request) =>
    Response.json({ status: 'existing', generation: 1 }),
  );
  const getAccountId = vi.fn(() => 'account-a');
  return {
    session,
    fetch,
    getAccountId,
    probe: createDocumentProbe({
      baseUrl: 'https://server',
      session,
      getAccountId,
      fetch,
    }),
  };
}

it('probes identity with the cookie credential and no snapshot body', async () => {
  const f = fixture();
  await expect(
    f.probe('document/id', new AbortController().signal),
  ).resolves.toEqual({ status: 'existing', generation: 1 });
  const sent = f.fetch.mock.calls[0]![0];
  expect(sent.url).toBe('https://server/rpc/documents/document%2Fid/probe');
  expect(sent.method).toBe('GET');
  expect(sent.credentials).toBe('include');
  expect(sent.headers.get('x-crystal-csrf')).toBe('proof');
  expect(sent.body).toBeNull();
});

it('probes a native bearer session with an Authorization header and no cookie', async () => {
  const f = fixture(bearerAuthorization('access-1'));
  await f.probe('document', new AbortController().signal);
  const sent = f.fetch.mock.calls[0]![0];
  expect(sent.credentials).toBe('omit');
  expect(sent.headers.get('authorization')).toBe('Bearer access-1');
  expect(sent.headers.has('x-crystal-csrf')).toBe(false);
});

it('retries a rotated credential without revoking the replacement session', async () => {
  const f = fixture();
  f.fetch.mockImplementationOnce(async () => {
    f.session.rotate(cookieAuthorization('new-proof'));
    return new Response(null, { status: 401 });
  });
  await f.probe('document', new AbortController().signal);
  expect(f.fetch).toHaveBeenCalledTimes(2);
  expect(f.fetch.mock.calls[1]![0].headers.get('x-crystal-csrf')).toBe(
    'new-proof',
  );
  expect(f.session.invalidate).not.toHaveBeenCalled();
});

it('hands a rejected current credential to the session', async () => {
  const f = fixture();
  f.fetch.mockResolvedValue(new Response(null, { status: 401 }));
  await expect(
    f.probe('document', new AbortController().signal),
  ).rejects.toMatchObject({ status: 401 });
  expect(f.session.reauthorize).toHaveBeenCalledOnce();
  expect(f.session.invalidate).toHaveBeenCalledOnce();
});

it.each([['LOCAL_DOCUMENT_ACCESS_DENIED'], ['AUTH_REQUEST_FORBIDDEN']])(
  'reports a 403 (%s) without ending the session',
  async (error) => {
    const f = fixture();
    f.fetch.mockResolvedValue(Response.json({ error }, { status: 403 }));
    await expect(
      f.probe('document', new AbortController().signal),
    ).rejects.toMatchObject({ status: 403 });
    expect(f.session.invalidate).not.toHaveBeenCalled();
  },
);

it('fences an account switch while waiting for credentials', async () => {
  const f = fixture();
  f.session.getRequestAuthorization.mockImplementation(async () => {
    f.getAccountId.mockReturnValue('account-b');
    return cookieAuthorization('proof-b');
  });
  await expect(
    f.probe('document', new AbortController().signal),
  ).rejects.toThrow('account changed');
  expect(f.fetch).not.toHaveBeenCalled();
});
