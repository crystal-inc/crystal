import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthRequests,
  RefreshTemporarilyUnavailableError,
} from '@/features/auth/authRequests';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const freshResponse = () => Response.json({ session: 'current' });
afterEach(() => vi.restoreAllMocks());

describe('owned authentication requests', () => {
  it('cancels stalled headers even when fetch ignores abort and rejects their late response', async () => {
    const stalled = deferred<Response>();
    const observed: { signal?: AbortSignal } = {};
    const owner = createAuthRequests((_url, init) => {
      if (_url === '/stalled') {
        observed.signal = init?.signal ?? undefined;
        return stalled.promise;
      }
      return Promise.resolve(freshResponse());
    });
    const fulfilled = vi.fn();
    const rejected = vi.fn();
    void owner.fetch('/stalled', {}).then(fulfilled, rejected);
    owner.cancel();
    const current = await owner.fetch('/current', {});
    await expect(owner.json(current)).resolves.toEqual({ session: 'current' });
    expect(observed.signal?.aborted).toBe(true);
    expect(rejected).toHaveBeenCalledExactlyOnceWith(
      expect.any(RefreshTemporarilyUnavailableError),
    );
    expect(fulfilled).not.toHaveBeenCalled();
    const late = freshResponse();
    stalled.resolve(late);
    await owner.fetch('/checkpoint', {});
    await expect(owner.json(late)).rejects.toThrow(
      'AUTH_REFRESH_TEMPORARILY_UNAVAILABLE',
    );
    expect(fulfilled).not.toHaveBeenCalled();
    owner.cancel();
  });

  it('cancels a stalled body after headers and keeps late body completion out of future operations', async () => {
    const stalled = deferred<unknown>();
    const response = freshResponse();
    const body = vi.spyOn(response, 'json').mockReturnValue(stalled.promise);
    const observed: { signal?: AbortSignal } = {};
    const owner = createAuthRequests((url, init) => {
      if (url === '/stalled') observed.signal = init?.signal ?? undefined;
      return Promise.resolve(url === '/stalled' ? response : freshResponse());
    });
    const fetched = await owner.fetch('/stalled', {});
    const fulfilled = vi.fn();
    const rejected = vi.fn();
    void owner.json(fetched).then(fulfilled, rejected);
    expect(body).toHaveBeenCalledOnce();
    owner.cancel();
    await expect(
      owner.json(await owner.fetch('/current', {})),
    ).resolves.toEqual({ session: 'current' });
    expect(observed.signal?.aborted).toBe(true);
    expect(rejected).toHaveBeenCalledExactlyOnceWith(
      expect.any(RefreshTemporarilyUnavailableError),
    );
    stalled.resolve({ session: 'retired' });
    await expect(owner.json(await owner.fetch('/future', {}))).resolves.toEqual(
      { session: 'current' },
    );
    expect(fulfilled).not.toHaveBeenCalled();
  });

  it('cancels ownership between headers and body without starting the retired body', async () => {
    const response = freshResponse();
    const body = vi.spyOn(response, 'json');
    const owner = createAuthRequests(async () => response);
    await owner.fetch('/session', {});
    owner.cancel();
    await expect(owner.json(response)).rejects.toThrow(
      'AUTH_REFRESH_TEMPORARILY_UNAVAILABLE',
    );
    expect(body).not.toHaveBeenCalled();
  });

  it.each([408, 429, 500, 503, 599])(
    'classifies HTTP %s as temporarily unavailable and releases its ownership',
    async (status) => {
      const observed: { signal?: AbortSignal } = {};
      const owner = createAuthRequests(async (_url, init) => {
        observed.signal = init?.signal ?? undefined;
        return new Response(null, { status });
      });
      await expect(owner.fetch('/session', {})).rejects.toEqual(
        new RefreshTemporarilyUnavailableError(),
      );
      owner.cancel();
      expect(observed.signal?.aborted).toBe(false);
    },
  );

  it.each([204, 301, 400, 401, 403, 404, 409, 422])(
    'preserves HTTP %s for its caller and releases ownership at headers',
    async (status) => {
      const observed: { signal?: AbortSignal } = {};
      const response = new Response(null, { status });
      const owner = createAuthRequests(async (_url, init) => {
        observed.signal = init?.signal ?? undefined;
        return response;
      });
      await expect(owner.fetch('/session', {})).resolves.toBe(response);
      owner.cancel();
      expect(observed.signal?.aborted).toBe(false);
    },
  );

  it.each(['sync', 'async'] as const)(
    'normalizes %s network failure without exposing transport details',
    async (kind) => {
      const owner = createAuthRequests(() => {
        if (kind === 'sync') throw new Error('private transport detail');
        return Promise.reject(new Error('private transport detail'));
      });
      await expect(owner.fetch('/session', {})).rejects.toEqual(
        new RefreshTemporarilyUnavailableError(),
      );
      owner.cancel();
    },
  );

  it.each([
    new SyntaxError('secret response'),
    new TypeError('private transport detail'),
  ])(
    'classifies malformed JSON separately from interrupted body transport and releases ownership',
    async (error) => {
      const response = freshResponse();
      vi.spyOn(response, 'json').mockRejectedValue(error);
      const observed: { signal?: AbortSignal } = {};
      const owner = createAuthRequests(async (_url, init) => {
        observed.signal = init?.signal ?? undefined;
        return response;
      });
      await owner.fetch('/session', {});
      await expect(owner.json(response)).rejects.toEqual(
        error instanceof SyntaxError
          ? new Error('AUTH_SESSION_PAYLOAD_INVALID')
          : new RefreshTemporarilyUnavailableError(),
      );
      owner.cancel();
      expect(observed.signal?.aborted).toBe(false);
    },
  );

  it('releases the controller and every abort listener after a successful body read', async () => {
    const response = freshResponse();
    const add = vi.spyOn(AbortSignal.prototype, 'addEventListener');
    const remove = vi.spyOn(AbortSignal.prototype, 'removeEventListener');
    const observed: { signal?: AbortSignal } = {};
    const owner = createAuthRequests(async (_url, init) => {
      observed.signal = init?.signal ?? undefined;
      return response;
    });
    await owner.fetch('/session', {
      method: 'GET',
      credentials: 'include',
      headers: { 'x-proof': 'proof' },
    });
    await expect(owner.json(response)).resolves.toEqual({ session: 'current' });
    for (const [name, callback] of add.mock.calls) {
      expect(remove).toHaveBeenCalledWith(name, callback);
    }
    owner.cancel();
    expect(observed.signal?.aborted).toBe(false);
    expect(observed.signal?.onabort).toBeNull();
  });
});
