import { expect, it } from 'vitest';
import type { BrowserAuthSnapshot } from '@/features/auth/authSession';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import { signedInProductAuth } from '../auth/_testProductRuntime';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it.each([
  'destroy',
  'parent abort',
  'account replacement',
  'session replacement',
])(
  'cancels an acquired late streaming response exactly once after %s',
  async (retirement) => {
    const original = signedInProductAuth().session;
    let snapshot: BrowserAuthSnapshot = original.getSnapshot();
    const parent = new AbortController();
    const entered = deferred<Request>();
    const delivered = deferred<Response>();
    let cancellations = 0;
    const body = new ReadableStream<Uint8Array>({
      cancel() {
        cancellations++;
      },
    });
    const scope = createHostedCatalogScope({
      baseUrl: 'https://api.test',
      session: { ...original, getSnapshot: () => snapshot },
      signal: parent.signal,
      fetch: (request) => {
        entered.resolve(request);
        return delivered.promise;
      },
    });
    try {
      const fetching = scope.fetch('https://api.test/rpc/catalog/events');
      const request = await entered.promise;
      expect(request.headers.get('x-crystal-csrf')).toBe('test-csrf-proof');
      expect(request.credentials).toBe('include');
      // Resolve headers first, then retire before the awaiting owner resumes.
      delivered.resolve(new Response(body));
      if (retirement === 'destroy') scope.destroy();
      else if (retirement === 'parent abort') parent.abort();
      else {
        if (snapshot.status !== 'authenticated')
          throw new Error('Expected authenticated fixture');
        snapshot = {
          ...snapshot,
          principal: {
            ...snapshot.principal,
            ...(retirement === 'account replacement'
              ? { userId: 'replacement-user' }
              : { sessionId: 'replacement-session' }),
          },
        };
      }
      await expect(fetching).rejects.toThrow(
        'The hosted catalog session changed.',
      );
      expect(scope.signal.aborted).toBe(true);
      expect(request.signal.aborted).toBe(true);
      expect(cancellations).toBe(1);
      scope.destroy();
      expect(cancellations).toBe(1);
    } finally {
      scope.destroy();
      await body.cancel();
    }
  },
);

it('preserves the retirement error when cancelling the acquired body rejects', async () => {
  const entered = deferred<Request>();
  const delivered = deferred<Response>();
  let cancellations = 0;
  const body = new ReadableStream<Uint8Array>({
    cancel() {
      cancellations++;
      throw new Error('Synthetic cancellation failure');
    },
  });
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.test',
    session: signedInProductAuth().session,
    fetch: (request) => {
      entered.resolve(request);
      return delivered.promise;
    },
  });
  try {
    const fetching = scope.fetch('https://api.test/rpc/catalog/events');
    await entered.promise;
    scope.destroy();
    delivered.resolve(new Response(body));
    await expect(fetching).rejects.toThrow(
      'The hosted catalog session changed.',
    );
    expect(cancellations).toBe(1);
  } finally {
    scope.destroy();
    await body.cancel().catch(() => {});
  }
});

it('hands an active streaming response to its caller without cancelling it', async () => {
  const entered = deferred<Request>();
  const delivered = deferred<Response>();
  let cancellations = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([42]));
    },
    cancel() {
      cancellations++;
    },
  });
  const response = new Response(body);
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.test',
    session: signedInProductAuth().session,
    fetch: (request) => {
      entered.resolve(request);
      return delivered.promise;
    },
  });
  try {
    const fetching = scope.fetch('https://api.test/rpc/catalog/events');
    const request = await entered.promise;
    delivered.resolve(response);
    expect(await fetching).toBe(response);
    expect(request.signal.aborted).toBe(false);
    expect(cancellations).toBe(0);
    const reader = body.getReader();
    expect((await reader.read()).value).toEqual(new Uint8Array([42]));
    reader.releaseLock();
    scope.destroy();
    expect(cancellations).toBe(0);
    await body.cancel();
    expect(cancellations).toBe(1);
  } finally {
    scope.destroy();
    await body.cancel();
  }
});
