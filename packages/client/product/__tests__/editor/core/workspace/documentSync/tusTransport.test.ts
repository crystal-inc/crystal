import type { HttpStack } from 'tus-js-client';
import { expect, it, vi } from 'vitest';
import { createTusTransport } from '@/features/editor/core/workspace/documentSync/tusTransport';
vi.mock('tus-js-client', async () =>
  vi.importActual('tus-js-client/lib/browser/index.js'),
);

it.each([
  [1, true],
  [3, true],
  [10, true],
  [1, false],
  [3, false],
] as const)(
  'transfers %i MiB with creation-with-upload %s and current credentials',
  async (size, creationWithUpload) => {
    const bodies: number[] = [];
    const headers: string[] = [];
    const bodyMethods: string[] = [];
    let offset = 0;
    const underlying = { withCredentials: false };
    const stack: HttpStack = {
      getName: () => 'fake',
      createRequest(method, url) {
        const requestHeaders: Record<string, string> = {};
        return {
          getMethod: () => method,
          getURL: () => url,
          setHeader: (name, value) => {
            requestHeaders[name] = value;
          },
          getHeader: (name) => requestHeaders[name] ?? '',
          setProgressHandler: () => undefined,
          getUnderlyingObject: () => underlying,
          abort: async () => undefined,
          async send(body) {
            headers.push(requestHeaders['x-crystal-csrf'] ?? '');
            expect(underlying.withCredentials).toBe(true);
            if (body instanceof Blob && body.size) {
              bodies.push(body.size);
              bodyMethods.push(method);
              offset += body.size;
            }
            return {
              getStatus: () =>
                method === 'HEAD' ? 404 : method === 'POST' ? 201 : 204,
              getHeader: (name) =>
                ({
                  Location: url,
                  'Upload-Offset': String(offset),
                  'Upload-Length': String(size * 1024 * 1024),
                  'Tus-Resumable': '1.0.0',
                })[name] ?? '',
              getBody: () => '',
              getUnderlyingObject: () => null,
            };
          },
        };
      },
    };
    let sessionId = 'session';
    const fetchCapabilities = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            maxBodyBytes: 8 * 1024 * 1024,
            maxDocumentBytes: 128 * 1024 * 1024,
            creationWithUpload,
          }),
        ),
    );
    const transport = createTusTransport({
      baseUrl: 'https://server',
      getAccountId: () => 'a',
      getSessionId: () => sessionId,
      session: {
        getCsrfToken: async () => `csrf-${headers.length}`,
        invalidate: vi.fn(),
      },
      fetch: fetchCapabilities,
      httpStack: stack,
    });
    const record = {
      accountId: 'a',
      operationId: 'op',
      bytes: new Uint8Array(size * 1024 * 1024),
      uploadUrl: 'https://server/rpc/uploads/id',
      uploadId: 'id',
    };
    await Promise.all([transport.upload(record), transport.upload(record)]);
    expect(bodies).toEqual(
      size === 10 ? [8 * 1024 * 1024, 2 * 1024 * 1024] : [size * 1024 * 1024],
    );
    expect(new Set(headers).size).toBe(headers.length);
    expect(bodyMethods).toEqual(
      size === 10
        ? ['PATCH', 'PATCH']
        : [creationWithUpload ? 'POST' : 'PATCH'],
    );
    offset = 0;
    await transport.upload({ ...record, operationId: 'next' });
    expect(fetchCapabilities).toHaveBeenCalledTimes(1);
    sessionId = 'new-session';
    offset = 0;
    await transport.upload({ ...record, operationId: 'new-session-operation' });
    expect(fetchCapabilities).toHaveBeenCalledTimes(2);
  },
);

it('does not retry a 401 or send another account ticket', async () => {
  const invalidate = vi.fn();
  const send = vi.fn(async () => ({
    getStatus: () => 401,
    getHeader: () => '',
    getBody: () => '',
    getUnderlyingObject: () => null,
  }));
  const transport = createTusTransport({
    baseUrl: 'https://server',
    getAccountId: () => 'a',
    getSessionId: () => 's',
    session: { getCsrfToken: async () => 'csrf', invalidate },
    fetch: vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            maxBodyBytes: 8 * 1024 * 1024,
            maxDocumentBytes: 128 * 1024 * 1024,
            creationWithUpload: true,
          }),
        ),
    ),
    httpStack: {
      getName: () => 'fake',
      createRequest: (method, url) => ({
        getMethod: () => method,
        getURL: () => url,
        setHeader: () => undefined,
        getHeader: () => '',
        setProgressHandler: () => undefined,
        getUnderlyingObject: () => ({ withCredentials: false }),
        abort: async () => undefined,
        send,
      }),
    },
  });
  const record = {
    accountId: 'a',
    operationId: 'op',
    bytes: new Uint8Array([1]),
    uploadUrl: 'https://server/rpc/uploads/id',
    uploadId: 'id',
  };
  await expect(transport.upload(record)).rejects.toMatchObject({ status: 401 });
  expect(send).toHaveBeenCalledTimes(1);
  expect(invalidate).toHaveBeenCalledTimes(1);
  await expect(transport.upload({ ...record, accountId: 'b' })).rejects.toThrow(
    'account changed',
  );
  expect(send).toHaveBeenCalledTimes(1);
});

it('uses the server document budget before transferring bytes', async () => {
  const send = vi.fn();
  const transport = createTusTransport({
    baseUrl: 'https://server',
    getAccountId: () => 'a',
    getSessionId: () => 's',
    session: { getCsrfToken: async () => 'csrf', invalidate: vi.fn() },
    fetch: async () =>
      new Response(
        JSON.stringify({
          maxBodyBytes: 8,
          maxDocumentBytes: 1,
          creationWithUpload: true,
        }),
      ),
    httpStack: {
      getName: () => 'fake',
      createRequest: (method, url) => ({
        getMethod: () => method,
        getURL: () => url,
        setHeader: () => undefined,
        getHeader: () => '',
        setProgressHandler: () => undefined,
        getUnderlyingObject: () => ({ withCredentials: false }),
        abort: async () => undefined,
        send,
      }),
    },
  });

  await expect(
    transport.upload({
      accountId: 'a',
      operationId: 'too-large',
      bytes: new Uint8Array([1, 2]),
      uploadUrl: 'https://server/rpc/uploads/id',
      uploadId: 'id',
    }),
  ).rejects.toThrow('too large');
  expect(send).not.toHaveBeenCalled();
});
