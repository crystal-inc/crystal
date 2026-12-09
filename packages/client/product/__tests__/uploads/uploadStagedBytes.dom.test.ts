import { createServer } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadStagedBytes } from '@/features/uploads/uploadStagedBytes';
import {
  bearerAuthorization,
  cookieAuthorization,
} from '../features/auth/_requestAuthorization';

// The DOM runner resolves Tus's CommonJS Node main. The package's browser
// table pairs that main with this compiled browser module, including XHR.
vi.mock('tus-js-client', async () => {
  const { createRequire } = await import('node:module');
  return createRequire(import.meta.url)(
    'tus-js-client/lib.es5/browser/index.js',
  );
});

const sockets: Array<ReturnType<typeof createServer>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    sockets
      .splice(0)
      .map(
        (server) =>
          new Promise<void>((resolve) => server.close(() => resolve())),
      ),
  );
});

describe('browser Tus staged transport', () => {
  it.each([
    [
      'cookie',
      cookieAuthorization('test-csrf'),
      'x-crystal-csrf',
      'test-csrf',
      true,
    ],
    [
      'bearer',
      bearerAuthorization('token'),
      'authorization',
      'Bearer token',
      false,
    ],
  ] as const)(
    'creates a missing upload, splits it into bounded requests and presents the %s credential',
    async (_carrier, authorization, header, value, credentialed) => {
      const bytes = new TextEncoder().encode('hello world');
      const chunks: Uint8Array[] = [];
      const methods: string[] = [];
      let offset = 0;
      const server = createServer(async (request, response) => {
        const origin = request.headers.origin ?? 'null';
        response.setHeader('Access-Control-Allow-Origin', origin);
        response.setHeader('Access-Control-Allow-Credentials', 'true');
        response.setHeader(
          'Access-Control-Allow-Methods',
          'OPTIONS, HEAD, POST, PATCH',
        );
        response.setHeader(
          'Access-Control-Allow-Headers',
          'Tus-Resumable, Upload-Length, Upload-Offset, Content-Type, X-Crystal-Csrf, Authorization',
        );
        response.setHeader(
          'Access-Control-Expose-Headers',
          'Location, Upload-Offset, Upload-Length, Tus-Resumable',
        );
        if (request.method === 'OPTIONS') {
          response.writeHead(204).end();
          return;
        }
        expect(request.headers[header]).toBe(value);
        methods.push(request.method ?? '');
        if (request.method === 'HEAD') {
          response
            .writeHead(offset ? 200 : 404, {
              'Upload-Offset': String(offset),
              'Upload-Length': String(bytes.byteLength),
              'Tus-Resumable': '1.0.0',
            })
            .end();
          return;
        }
        const body: Uint8Array[] = [];
        for await (const chunk of request) body.push(new Uint8Array(chunk));
        const data = Buffer.concat(body);
        expect(data.byteLength).toBeLessThanOrEqual(5);
        chunks.push(data);
        offset += data.byteLength;
        if (request.method === 'POST') {
          response
            .writeHead(201, {
              Location:
                '/rpc/uploads/staged-00000000-0000-4000-8000-000000000000',
              'Upload-Offset': String(offset),
              'Tus-Resumable': '1.0.0',
            })
            .end();
        } else {
          response
            .writeHead(204, {
              'Upload-Offset': String(offset),
              'Tus-Resumable': '1.0.0',
            })
            .end();
        }
      });
      sockets.push(server);
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      );
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('Missing test port');
      const send = XMLHttpRequest.prototype.send;
      const withCredentials: boolean[] = [];
      vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(function (
        this: XMLHttpRequest,
        body,
      ) {
        withCredentials.push(this.withCredentials);
        return send.call(this, body);
      });
      await uploadStagedBytes({
        url: `http://127.0.0.1:${address.port}/rpc/uploads/staged-00000000-0000-4000-8000-000000000000`,
        bytes,
        maxBodyBytes: 5,
        creationWithUpload: true,
        getAuthorization: async () => authorization,
      });
      expect(methods).toEqual(['HEAD', 'POST', 'PATCH', 'PATCH', 'PATCH']);
      expect(Buffer.concat(chunks)).toEqual(Buffer.from(bytes));
      expect(withCredentials).toEqual(Array(5).fill(credentialed));
    },
  );
});
