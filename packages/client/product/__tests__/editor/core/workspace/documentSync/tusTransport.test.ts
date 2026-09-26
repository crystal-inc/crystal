import type { HttpStack } from 'tus-js-client';
import { expect, it, vi } from 'vitest';
import { createTusTransport } from '@/features/editor/core/workspace/documentSync/tusTransport';
import {
  bearerAuthorization,
  cookieAuthorization,
  stubRequestSession,
} from '../../../../features/auth/_requestAuthorization';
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
        ...stubRequestSession(),
        // A credential that rotates between requests: each one must carry the current proof.
        getRequestAuthorization: async () =>
          cookieAuthorization(`csrf-${headers.length}`),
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

it('hands a 401 to the session once and never sends another account ticket', async () => {
  const session = stubRequestSession();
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
    session,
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
  expect(session.reauthorize).toHaveBeenCalledTimes(1);
  expect(session.invalidate).toHaveBeenCalledTimes(1);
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
    session: stubRequestSession(),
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

it('resumes a native upload with a refreshed bearer token instead of signing out', async () => {
  const session = stubRequestSession(
    bearerAuthorization('expired'),
    bearerAuthorization('fresh'),
  );
  const sent: Array<{ method: string; authorization: string | undefined }> = [];
  const underlying = { withCredentials: true };
  const transport = createTusTransport({
    baseUrl: 'https://server',
    getAccountId: () => 'a',
    getSessionId: () => 's',
    session,
    fetch: async (request) => {
      expect(request.credentials).toBe('omit');
      expect(request.headers.get('authorization')).toBe('Bearer expired');
      return Response.json({
        maxBodyBytes: 8 * 1024 * 1024,
        maxDocumentBytes: 128 * 1024 * 1024,
        creationWithUpload: true,
      });
    },
    httpStack: {
      getName: () => 'fake',
      createRequest(method, url) {
        const headers: Record<string, string> = {};
        return {
          getMethod: () => method,
          getURL: () => url,
          setHeader: (name, value) => {
            headers[name] = value;
          },
          getHeader: (name) => headers[name] ?? '',
          setProgressHandler: () => undefined,
          getUnderlyingObject: () => underlying,
          abort: async () => undefined,
          async send() {
            sent.push({ method, authorization: headers.authorization });
            expect(underlying.withCredentials).toBe(false);
            expect(headers['x-crystal-csrf']).toBeUndefined();
            const status =
              headers.authorization === 'Bearer expired'
                ? 401
                : method === 'HEAD'
                  ? 404
                  : 201;
            return {
              getStatus: () => status,
              getHeader: (name) =>
                ({
                  Location: url,
                  'Upload-Offset': '1',
                  'Tus-Resumable': '1.0.0',
                })[name] ?? '',
              getBody: () => '',
              getUnderlyingObject: () => null,
            };
          },
        };
      },
    },
  });
  await transport.upload({
    accountId: 'a',
    operationId: 'op',
    bytes: new Uint8Array([1]),
    uploadUrl: 'https://server/rpc/uploads/id',
    uploadId: 'id',
  });
  expect(sent[0]).toEqual({ method: 'HEAD', authorization: 'Bearer expired' });
  expect(sent.slice(1).every((r) => r.authorization === 'Bearer fresh')).toBe(
    true,
  );
  expect(session.reauthorize).toHaveBeenCalledOnce();
  expect(session.invalidate).not.toHaveBeenCalled();
});
