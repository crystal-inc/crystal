import { sha256 } from '@repo/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  CanonicalUpdateHttpError,
  CanonicalUpdateIntegrityError,
  CanonicalUpdateLaggingError,
  CanonicalUpdateTransportError,
  readCanonicalUpdates,
  type CanonicalUpdate,
} from '@/features/editor/core/workspace/documentSync/readCanonicalUpdates';

vi.mock('@repo/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/shared')>();
  return { ...actual, sha256: vi.fn(actual.sha256) };
});

const origin = 'https://crystal.test';
const documentId = 'document-1';
const base = digest('a');

function digest(fill: string): string {
  return `sha256:${fill.repeat(64)}`;
}

function hashBytes(bytes: Uint8Array): string {
  return `sha256:${sha256(bytes)}`;
}

type Row = Readonly<{ serverSeq: number; bytes: Uint8Array }>;

function chain(rows: readonly Row[]) {
  let stateHash = base;
  return rows.map((row) => {
    const updateHash = hashBytes(row.bytes);
    stateHash = `sha256:${sha256(`${stateHash}\0${updateHash}`)}`;
    return {
      serverSeq: row.serverSeq,
      generation: 3,
      updateId: `row-${row.serverSeq}`,
      updateHash,
      stateHash,
      byteLength: row.bytes.byteLength,
      update: Buffer.from(row.bytes).toString('base64') as string | null,
    };
  });
}

function page(
  items: ReturnType<typeof chain>,
  overrides: Readonly<Record<string, unknown>> = {},
) {
  const last = items.at(-1);
  return {
    documentId,
    generation: 3,
    headSeq: last?.serverSeq ?? 0,
    headStateHash: last?.stateHash ?? base,
    items,
    nextSeq: last?.serverSeq ?? 0,
    hasMore: false,
    ...overrides,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function collect(
  input: Partial<Parameters<typeof readCanonicalUpdates>[0]> &
    Pick<Parameters<typeof readCanonicalUpdates>[0], 'fetch'>,
): Promise<CanonicalUpdate[]> {
  const rows: CanonicalUpdate[] = [];
  for await (const row of readCanonicalUpdates({
    endpoint: origin,
    documentId,
    generation: 3,
    afterSeq: 5,
    targetSeq: 7,
    signal: new AbortController().signal,
    ...input,
  })) {
    rows.push(row);
  }
  return rows;
}

describe('readCanonicalUpdates', () => {
  it('reads contiguous pages through the host fetch with no-store, no redirects and the abort signal', async () => {
    const items = chain([
      { serverSeq: 6, bytes: new Uint8Array([1, 2]) },
      { serverSeq: 7, bytes: new Uint8Array([3]) },
    ]);
    const controller = new AbortController();
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) =>
      url.includes('afterSeq=5')
        ? json(page([items[0]!], { headSeq: 7, hasMore: true }))
        : json(page([items[1]!])),
    );
    const rows = await collect({
      fetch: fetcher as unknown as typeof fetch,
      signal: controller.signal,
    });
    expect(rows.map((row) => [row.serverSeq, [...row.update]])).toEqual([
      [6, [1, 2]],
      [7, [3]],
    ]);
    expect(rows[1]).toMatchObject({
      generation: 3,
      updateId: 'row-7',
      stateHash: items[1]!.stateHash,
    });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      `${origin}/rpc/documents/document-1/updates?generation=3&afterSeq=5`,
      `${origin}/rpc/documents/document-1/updates?generation=3&afterSeq=6`,
    ]);
    expect(fetcher).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      }),
    );
  });

  it('fetches a 5 MiB pointer row from the same-origin row URL and verifies it', async () => {
    const bytes = new Uint8Array(5 * 1024 * 1024).fill(7);
    const [item] = chain([{ serverSeq: 6, bytes }]);
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) =>
      url.includes('/updates/6')
        ? new Response(bytes, {
            headers: { 'content-type': 'application/octet-stream' },
          })
        : json(page([{ ...item!, update: null }])),
    );
    const rows = await collect({
      fetch: fetcher as unknown as typeof fetch,
      targetSeq: 6,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.update.byteLength).toBe(bytes.byteLength);
    expect(fetcher.mock.calls[1]![0]).toBe(
      `${origin}/rpc/documents/document-1/updates/6?generation=3`,
    );
    expect(fetcher.mock.calls[1]![1]).toMatchObject({
      cache: 'no-store',
      redirect: 'error',
    });
  });

  it.each([
    ['inline digest', { updateHash: digest('b') }],
    ['inline length', { byteLength: 3 }],
    ['sequence gap', { serverSeq: 7 }],
    ['generation', { generation: 4 }],
  ] as const)('fails closed on a mismatched %s', async (_label, patch) => {
    const [item] = chain([{ serverSeq: 6, bytes: new Uint8Array([1, 2]) }]);
    const fetcher = vi.fn(async () => json(page([{ ...item!, ...patch }])));
    await expect(
      collect({ fetch: fetcher as unknown as typeof fetch, targetSeq: 6 }),
    ).rejects.toBeInstanceOf(CanonicalUpdateIntegrityError);
  });

  it('fails closed on a binary row whose bytes do not match the page digest', async () => {
    const [item] = chain([{ serverSeq: 6, bytes: new Uint8Array([1, 2]) }]);
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) =>
      url.includes('/updates/6')
        ? new Response(new Uint8Array([9, 9]))
        : json(page([{ ...item!, update: null }])),
    );
    await expect(
      collect({ fetch: fetcher as unknown as typeof fetch, targetSeq: 6 }),
    ).rejects.toThrow('DOCUMENT_REPLAY_UPDATE_HASH_MISMATCH');
  });

  it('reports an empty page behind the target as a retryable lagging read', async () => {
    const fetcher = vi.fn(async () =>
      json(page([], { headSeq: 5, nextSeq: 5 })),
    );
    await expect(
      collect({ fetch: fetcher as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(CanonicalUpdateLaggingError);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('rejects an empty page whose head is ahead of the cursor', async () => {
    const fetcher = vi.fn(async () =>
      json(page([], { headSeq: 7, nextSeq: 5 })),
    );
    await expect(
      collect({ fetch: fetcher as unknown as typeof fetch }),
    ).rejects.toThrow('DOCUMENT_REPLAY_NO_PROGRESS');
  });

  it('rejects a page whose head row disagrees with the head state hash before yielding', async () => {
    const [item] = chain([{ serverSeq: 6, bytes: new Uint8Array([1]) }]);
    const fetcher = vi.fn(async () =>
      json(page([item!], { headStateHash: digest('e') })),
    );
    await expect(
      collect({ fetch: fetcher as unknown as typeof fetch, targetSeq: 6 }),
    ).rejects.toThrow('DOCUMENT_REPLAY_HEAD_HASH_MISMATCH');
  });

  it('fails closed on a pointer row whose body length differs from byteLength', async () => {
    const [item] = chain([{ serverSeq: 6, bytes: new Uint8Array([1, 2]) }]);
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) =>
      url.includes('/updates/6')
        ? new Response(new Uint8Array([1, 2, 3]))
        : json(page([{ ...item!, update: null }])),
    );
    await expect(
      collect({ fetch: fetcher as unknown as typeof fetch, targetSeq: 6 }),
    ).rejects.toThrow('DOCUMENT_REPLAY_LENGTH_MISMATCH');
  });

  it('treats an invalid 2xx page body as integrity but a failed body read as transient', async () => {
    const invalid = vi.fn(async () => new Response('{not json'));
    await expect(
      collect({ fetch: invalid as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(CanonicalUpdateIntegrityError);
    const dropped = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError('network dropped'));
            },
          }),
        ),
    );
    const failure = await collect({
      fetch: dropped as unknown as typeof fetch,
    }).catch((cause: unknown) => cause);
    expect(failure).toBeInstanceOf(CanonicalUpdateTransportError);
  });

  it('tags a fetch TypeError as a transport error', async () => {
    const cause = new TypeError('Failed to fetch');
    const fetcher = vi.fn(async () => {
      throw cause;
    });
    const failure = await collect({
      fetch: fetcher as unknown as typeof fetch,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(CanonicalUpdateTransportError);
    expect(failure).toMatchObject({ phase: 'request', cause });
  });

  it.each(['page', 'row'] as const)(
    'tags a %s body stream failure as a transport error',
    async (where) => {
      const [item] = chain([{ serverSeq: 6, bytes: new Uint8Array([1]) }]);
      const broken = () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError('network dropped'));
            },
          }),
        );
      const fetcher = vi.fn(async (url: string) =>
        where === 'page'
          ? broken()
          : url.includes('/updates/6')
            ? broken()
            : json(page([{ ...item!, update: null }])),
      );
      const failure = await collect({
        fetch: fetcher as unknown as typeof fetch,
        targetSeq: 6,
      }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(CanonicalUpdateTransportError);
      expect(failure).toMatchObject({ phase: 'body' });
    },
  );

  it('leaves a RangeError from arrayBuffer untagged', async () => {
    const [item] = chain([{ serverSeq: 6, bytes: new Uint8Array([1]) }]);
    const allocation = new RangeError('Array buffer allocation failed');
    const fetcher = vi.fn(async (url: string) =>
      url.includes('/updates/6')
        ? ({
            ok: true,
            status: 200,
            headers: new Headers(),
            arrayBuffer: async () => {
              throw allocation;
            },
          } as unknown as Response)
        : json(page([{ ...item!, update: null }])),
    );
    const failure = await collect({
      fetch: fetcher as unknown as typeof fetch,
      targetSeq: 6,
    }).catch((error: unknown) => error);
    expect(failure).toBe(allocation);
  });

  it('does not tag errors after the signal is aborted', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async () => {
      controller.abort();
      throw new TypeError('Failed to fetch');
    });
    const failure = await collect({
      fetch: fetcher as unknown as typeof fetch,
      signal: controller.signal,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TypeError);
    expect(failure).not.toBeInstanceOf(CanonicalUpdateTransportError);
  });

  it('leaves a TypeError outside the I/O calls untagged', async () => {
    const fetcher = vi.fn(async () => json(page([])));
    const failure = await collect({
      endpoint: 'not a url',
      fetch: fetcher as unknown as typeof fetch,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TypeError);
    expect(failure).not.toBeInstanceOf(CanonicalUpdateTransportError);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects oversized pages before decoding their rows', async () => {
    const rows = chain(
      Array.from({ length: 65 }, (_, index) => ({
        serverSeq: 6 + index,
        bytes: new Uint8Array([index]),
      })),
    );
    const fetcher = vi.fn(async () => json(page(rows)));
    await expect(
      collect({ fetch: fetcher as unknown as typeof fetch, targetSeq: 70 }),
    ).rejects.toBeInstanceOf(CanonicalUpdateIntegrityError);
  });

  it.each([
    [401, 'UNAUTHENTICATED'],
    [403, 'FORBIDDEN'],
    [409, 'DOCUMENT_HEAD_MOVED'],
    [410, 'DOCUMENT_HISTORY_UNAVAILABLE'],
  ] as const)(
    'reports page status %i as an HTTP error',
    async (status, error) => {
      const fetcher = vi.fn(async () => json({ error }, status));
      const failure = await collect({
        fetch: fetcher as unknown as typeof fetch,
      }).catch((cause: unknown) => cause);
      expect(failure).toBeInstanceOf(CanonicalUpdateHttpError);
      expect(failure).toMatchObject({ status, code: error });
    },
  );

  it('reports an invalid inline row as a rejection of the read', async () => {
    const [item] = chain([{ serverSeq: 6, bytes: new Uint8Array([1]) }]);
    const fetcher = vi.fn(async () =>
      json(page([{ ...item!, update: '!!not base64!!' }])),
    );
    const generator = readCanonicalUpdates({
      endpoint: origin,
      documentId,
      generation: 3,
      afterSeq: 5,
      targetSeq: 6,
      signal: new AbortController().signal,
      fetch: fetcher as unknown as typeof fetch,
    });
    await expect(generator.next()).rejects.toThrow(
      'DOCUMENT_REPLAY_BASE64_INVALID',
    );
  });

  it('hashes rows with WebCrypto, never with the JS digest', async () => {
    const binary = new Uint8Array(4096).fill(5);
    const items = chain([
      { serverSeq: 6, bytes: binary },
      { serverSeq: 7, bytes: new Uint8Array([3, 4]) },
    ]);
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) =>
      url.includes('/updates/6')
        ? new Response(binary)
        : json(page([{ ...items[0]!, update: null }, items[1]!])),
    );
    const digest = vi.spyOn(crypto.subtle, 'digest');
    vi.mocked(sha256).mockClear();
    try {
      const rows = await collect({ fetch: fetcher as unknown as typeof fetch });
      expect(rows).toHaveLength(2);
      expect(digest).toHaveBeenCalledTimes(2);
      expect(
        vi
          .mocked(sha256)
          .mock.calls.filter(([value]) => value instanceof Uint8Array),
      ).toEqual([]);
    } finally {
      digest.mockRestore();
    }
  });

  it('carries Retry-After on an HTTP error', async () => {
    const busy = (headers: Record<string, string>) =>
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'DOCUMENT_REPLAY_BUSY' }), {
            status: 503,
            headers,
          }),
      );
    const delayed = await collect({
      fetch: busy({ 'retry-after': '3' }) as unknown as typeof fetch,
    }).catch((cause: unknown) => cause);
    expect(delayed).toBeInstanceOf(CanonicalUpdateHttpError);
    expect(delayed).toMatchObject({ status: 503, retryAfterMs: 3000 });
    const dated = await collect({
      fetch: busy({
        'retry-after': 'Sun, 06 Nov 1994 08:49:37 GMT',
      }) as unknown as typeof fetch,
      now: () => Date.UTC(1994, 10, 6, 8, 49, 35),
    }).catch((cause: unknown) => cause);
    expect(dated).toMatchObject({ retryAfterMs: 2000 });
    const plain = await collect({
      fetch: busy({}) as unknown as typeof fetch,
    }).catch((cause: unknown) => cause);
    expect(plain).toMatchObject({ status: 503, retryAfterMs: null });
  });

  it('reports a revoked binary row read as an HTTP error', async () => {
    const [item] = chain([{ serverSeq: 6, bytes: new Uint8Array([1]) }]);
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) =>
      url.includes('/updates/6')
        ? json({ error: 'FORBIDDEN' }, 403)
        : json(page([{ ...item!, update: null }])),
    );
    await expect(
      collect({ fetch: fetcher as unknown as typeof fetch, targetSeq: 6 }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('reports a server-side row integrity failure as integrity, but other 5xx as HTTP errors', async () => {
    const [item] = chain([{ serverSeq: 6, bytes: new Uint8Array([1]) }]);
    const fetcher = (rowBody: unknown, status: number) =>
      vi.fn(async (url: string, _init?: RequestInit) =>
        url.includes('/updates/6')
          ? json(rowBody, status)
          : json(page([{ ...item!, update: null }])),
      );
    await expect(
      collect({
        fetch: fetcher(
          { error: 'DOCUMENT_UPDATE_INTEGRITY' },
          500,
        ) as unknown as typeof fetch,
        targetSeq: 6,
      }),
    ).rejects.toBeInstanceOf(CanonicalUpdateIntegrityError);
    const busy = await collect({
      fetch: fetcher(
        { error: 'DOCUMENT_REPLAY_BUSY' },
        503,
      ) as unknown as typeof fetch,
      targetSeq: 6,
    }).catch((cause: unknown) => cause);
    expect(busy).toBeInstanceOf(CanonicalUpdateHttpError);
    expect(busy).toMatchObject({ status: 503, code: 'DOCUMENT_REPLAY_BUSY' });
  });
});
