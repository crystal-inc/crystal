import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { createLocalDocumentConnection } from '@/features/editor/core/workspace/connectLocalDocument';

const snapshot = {
  workspaceId: 'local-document',
  revision: '1',
  update: new Uint8Array([1, 2, 3]),
};
const cookie = (proof: string) => ({
  credential: proof,
  credentials: 'include' as const,
  headers: { 'x-crystal-csrf': proof },
});
/** A stub with the cookie carrier's recovery rule (see `reauthorize` on the session). */
function withCookieRecovery<
  T extends {
    getRequestAuthorization(): Promise<ReturnType<typeof cookie>>;
    invalidate(): void;
  },
>(stub: T) {
  return {
    ...stub,
    async reauthorize(rejected: { credential: string }) {
      const current = await stub.getRequestAuthorization().catch(() => null);
      if (current !== null && current.credential !== rejected.credential) {
        return current;
      }
      stub.invalidate();
      return null;
    },
  };
}
const session = () => {
  // Stateful like the real session: once invalidated, it has no authorization to give.
  let live = true;
  return withCookieRecovery({
    getRequestAuthorization: async () => {
      if (!live) throw new Error('signed out');
      return cookie('test-csrf');
    },
    invalidate: vi.fn(() => {
      live = false;
    }),
  });
};
describe('authenticated local document connection', () => {
  it('retries after credential rotation without revoking the replacement session', async () => {
    let proof = 'old';
    const invalidate = vi.fn();
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      if (new Headers(init?.headers).get('x-crystal-csrf') === 'old') {
        proof = 'new';
        return new Response(null, { status: 401 });
      }
      return Response.json({ connected: true });
    });
    await createLocalDocumentConnection({
      baseUrl: 'http://localhost:5172',
      session: withCookieRecovery({
        getRequestAuthorization: async () => cookie(proof),
        invalidate,
      }),
      fetch,
    })(snapshot);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('preserves arbitrary snapshot bytes and sends credentials plus CSRF', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ maxLength: 100_000 }),
        async (update) => {
          const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
            expect(init?.credentials).toBe('include');
            expect(init?.headers).toEqual({
              'content-type': 'application/json',
              'x-crystal-csrf': 'test-csrf',
            });
            const body = JSON.parse(String(init?.body));
            expect(
              new Uint8Array(Buffer.from(body.snapshot, 'base64')),
            ).toEqual(update);
            expect(body.documentId).toBe(snapshot.workspaceId);
            return Response.json({ connected: true });
          });
          await createLocalDocumentConnection({
            baseUrl: 'http://localhost:5172',
            session: session(),
            fetch,
          })({ ...snapshot, update });
        },
      ),
      { numRuns: 30 },
    );
  });
  it.each([401, 403])(
    'invalidates authentication for session/CSRF failures (%s)',
    async (status) => {
      const auth = session();
      const fetch = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json(
          { error: status === 403 ? 'AUTH_REQUEST_FORBIDDEN' : 'UNAUTHORIZED' },
          { status },
        ),
      );
      await expect(
        createLocalDocumentConnection({
          baseUrl: 'http://localhost:5172',
          session: auth,
          fetch,
        })(snapshot),
      ).rejects.toThrow('Sign in');
      expect(auth.invalidate).toHaveBeenCalledOnce();
    },
  );
  it('distinguishes document permission from authentication and network failures', async () => {
    const auth = session();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { error: 'LOCAL_DOCUMENT_ACCESS_DENIED' },
          { status: 403 },
        ),
      )
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const connect = createLocalDocumentConnection({
      baseUrl: 'http://localhost:5172',
      session: auth,
      fetch,
    });
    await expect(connect(snapshot)).rejects.toThrow('edit access');
    await expect(connect(snapshot)).rejects.toThrow('local server is running');
    expect(auth.invalidate).not.toHaveBeenCalled();
  });
});
