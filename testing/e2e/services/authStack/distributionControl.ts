import { createServer, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
export const DISTRIBUTION_ORIGIN_ENV = 'CRYSTAL_E2E_DISTRIBUTION_ORIGIN';
export const DISTRIBUTION_KEY_ENV = 'CRYSTAL_E2E_DISTRIBUTION_KEY';
export interface RequestClass {
  readonly id: number;
  readonly method: string;
  readonly path: string;
}
export interface DistributionControl {
  readonly origin: string;
  readonly key: string;
  record(line: string): void;
  close(): Promise<void>;
}
export async function startDistributionControl(ports: {
  provision(edition: 'local' | 'full'): Promise<unknown>;
  setNetwork?(available: boolean): void;
  setEdition(input: {
    userId: string;
    edition: 'local' | 'full';
    revision: string;
  }): Promise<unknown>;
}): Promise<DistributionControl> {
  const key = randomBytes(32).toString('hex'),
    records: RequestClass[] = [];
  let cursor = 0;
  const reply = (response: ServerResponse, status: number, value: unknown) => {
    response.writeHead(status, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    });
    response.end(JSON.stringify(value));
  };
  const server = createServer(async (request, response) => {
    const expected = Buffer.from(`Bearer ${key}`),
      provided = Buffer.from(request.headers.authorization ?? '');
    if (
      expected.length !== provided.length ||
      !timingSafeEqual(expected, provided)
    ) {
      reply(response, 403, { error: 'Run capability required' });
      return;
    }
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (request.method === 'GET' && url.pathname === '/requests') {
        const after = Number(url.searchParams.get('after') ?? '0');
        if (!Number.isSafeInteger(after) || after < 0)
          throw Error('Invalid recording cursor');
        reply(response, 200, {
          cursor,
          truncated: records.length > 0 && after < records[0]!.id - 1,
          requests: records.filter((entry) => entry.id > after),
        });
        return;
      }
      let body = '';
      for await (const chunk of request) {
        body += String(chunk);
        if (body.length > 16 * 1024) throw Error('Oversized test request');
      }
      const input: unknown = JSON.parse(body);
      if (
        request.method === 'POST' &&
        url.pathname === '/network' &&
        typeof input === 'object' &&
        input !== null &&
        'available' in input &&
        typeof input.available === 'boolean'
      ) {
        if (!ports.setNetwork) throw Error('Network control unavailable');
        ports.setNetwork(input.available);
        reply(response, 200, { available: input.available });
        return;
      }
      if (
        typeof input !== 'object' ||
        input === null ||
        !('edition' in input) ||
        (input.edition !== 'local' && input.edition !== 'full')
      )
        throw Error('Invalid edition');
      if (request.method === 'POST' && url.pathname === '/provision') {
        reply(response, 200, await ports.provision(input.edition));
        return;
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/access' &&
        'userId' in input &&
        typeof input.userId === 'string' &&
        'revision' in input &&
        typeof input.revision === 'string'
      ) {
        reply(
          response,
          200,
          await ports.setEdition({
            userId: input.userId,
            edition: input.edition,
            revision: input.revision,
          }),
        );
        return;
      }
      reply(response, 404, { error: 'Unknown test operation' });
    } catch {
      reply(response, 400, { error: 'Test operation failed' });
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw Error('Missing control listener');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    key,
    record(line) {
      if (!line.startsWith('server stdout: ')) return;
      try {
        const value: unknown = JSON.parse(line.slice('server stdout: '.length));
        if (
          typeof value !== 'object' ||
          value === null ||
          !('req' in value) ||
          typeof value.req !== 'object' ||
          value.req === null ||
          !('url' in value.req) ||
          typeof value.req.url !== 'string' ||
          !('method' in value.req) ||
          typeof value.req.method !== 'string'
        )
          return;
        const path = new URL(value.req.url, 'http://localhost').pathname;
        records.push({ id: ++cursor, method: value.req.method, path });
        if (records.length > 10000) records.shift();
      } catch {
        /* Non-request server diagnostics have no recording authority. */
      }
    },
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}
