import { expect, it, vi } from 'vitest';
import { createDocumentProbe } from '@/features/editor/core/workspace/connectLocalDocument';

function fixture() {
  const session = {
    getCsrfToken: vi.fn(async () => 'proof'),
    invalidate: vi.fn(),
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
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
      fetch,
      getAccountId,
    }),
  };
}

it('probes identity with credentials and no snapshot body', async () => {
  const f = fixture();
  const signal = new AbortController().signal;
  await expect(f.probe('document/id', signal)).resolves.toEqual({
    status: 'existing',
    generation: 1,
  });
  expect(f.fetch).toHaveBeenCalledWith(
    new URL('https://server/rpc/documents/document%2Fid/probe'),
    {
      credentials: 'include',
      signal,
      headers: { 'x-crystal-csrf': 'proof' },
    },
  );
});

it('retries a rotated credential without revoking the replacement session', async () => {
  const f = fixture();
  f.fetch.mockImplementationOnce(async () => {
    f.session.getCsrfToken.mockResolvedValue('new-proof');
    return new Response(null, { status: 401 });
  });
  await f.probe('document', new AbortController().signal);
  expect(f.fetch).toHaveBeenCalledTimes(2);
  expect(f.session.invalidate).not.toHaveBeenCalled();
});

it.each([401, 403])('invalidates revoked credentials (%s)', async (status) => {
  const f = fixture();
  f.fetch.mockResolvedValue(
    Response.json({ error: 'AUTH_REQUEST_FORBIDDEN' }, { status }),
  );
  await expect(
    f.probe('document', new AbortController().signal),
  ).rejects.toMatchObject({ status });
  expect(f.session.invalidate).toHaveBeenCalledOnce();
});

it('does not revoke the session for document access denial', async () => {
  const f = fixture();
  f.fetch.mockResolvedValue(
    Response.json({ error: 'LOCAL_DOCUMENT_ACCESS_DENIED' }, { status: 403 }),
  );
  await expect(
    f.probe('document', new AbortController().signal),
  ).rejects.toMatchObject({ status: 403 });
  expect(f.session.invalidate).not.toHaveBeenCalled();
});

it('fences an account switch while waiting for credentials', async () => {
  const f = fixture();
  f.session.getCsrfToken.mockImplementation(async () => {
    f.getAccountId.mockReturnValue('account-b');
    return 'proof-b';
  });
  await expect(
    f.probe('document', new AbortController().signal),
  ).rejects.toThrow('account changed');
  expect(f.fetch).not.toHaveBeenCalled();
});
