import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Services } from '@wdio/types';

export const FONT_FIXTURE_PORT = 4174;
export const FONT_FIXTURE_BASE_URL = `http://127.0.0.1:${FONT_FIXTURE_PORT}`;
export const LOBSTER_FONT_SHA256 =
  '04588a8ae4f462d861a9f697ff1aa732d7d10799b8db0369f22666f7a6b5fc74';
export const SECONDARY_FONT_SHA256 =
  '746431e950fd28d29b0189d708d4a5852a8458edb3184387eadcee9e5e34676c';

export interface FontFixtureRequestCounts {
  readonly metadataRequests: number;
  readonly fontRequests: number;
}

const DEFAULT_FIXTURE_PATH = fileURLToPath(
  new URL('../../fixtures/fonts/lobster-latin-400-normal.ttf', import.meta.url),
);
const DEFAULT_SECONDARY_FIXTURE_PATH = fileURLToPath(
  new URL(
    '../../../../packages/render-core/src/text/text_fonts/Inter-Regular.ttf',
    import.meta.url,
  ),
);

interface FontFixtureServerOptions {
  readonly port: number;
  readonly fixturePath: string;
  readonly expectedSha256: string;
  readonly secondaryFixturePath?: string;
  readonly expectedSecondarySha256?: string;
  readonly fontResponseDelayMs?: number;
  readonly secondaryResponseDelayMs?: number;
}

export interface FontFixtureServer {
  start(): Promise<{ readonly baseUrl: string }>;
  stop(): Promise<void>;
}

export async function resetFontFixtureRequests(): Promise<void> {
  const response = await fetch(`${FONT_FIXTURE_BASE_URL}/reset`, {
    method: 'POST',
  });
  if (!response.ok)
    throw new Error(`Font fixture reset failed: ${response.status}`);
}

export async function readFontFixtureRequestCounts(): Promise<FontFixtureRequestCounts> {
  const response = await fetch(`${FONT_FIXTURE_BASE_URL}/status`);
  if (!response.ok)
    throw new Error(`Font fixture status failed: ${response.status}`);
  const value: unknown = await response.json();
  if (
    !value ||
    typeof value !== 'object' ||
    typeof (value as Record<string, unknown>).metadataRequests !== 'number' ||
    typeof (value as Record<string, unknown>).fontRequests !== 'number'
  ) {
    throw new Error('Font fixture status is malformed');
  }
  return value as FontFixtureRequestCounts;
}

function digest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function createFontFixtureServer(
  options: FontFixtureServerOptions,
): FontFixtureServer {
  let server: Server | null = null;
  let metadataRequests = 0;
  let fontRequests = 0;

  return {
    async start() {
      if (server) throw new Error('Font fixture server is already running');
      const bytes = await readFile(options.fixturePath);
      const actualDigest = digest(bytes);
      if (actualDigest !== options.expectedSha256) {
        throw new Error(
          `Font fixture digest mismatch: expected ${options.expectedSha256}, received ${actualDigest}`,
        );
      }
      const secondaryBytes = options.secondaryFixturePath
        ? await readFile(options.secondaryFixturePath)
        : null;
      if (secondaryBytes) {
        const expected = options.expectedSecondarySha256;
        const actual = digest(secondaryBytes);
        if (!expected || actual !== expected) {
          throw new Error(
            `Secondary font fixture digest mismatch: expected ${String(expected)}, received ${actual}`,
          );
        }
      }

      const nextServer = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Cache-Control', 'no-store');
        if (
          request.method === 'GET' &&
          request.url === '/fonts/lobster/latin-400-normal.ttf'
        ) {
          const send = () => {
            fontRequests += 1;
            response.statusCode = 200;
            response.setHeader('Content-Type', 'font/ttf');
            response.end(bytes);
          };
          const delay = options.fontResponseDelayMs ?? 0;
          if (delay > 0) setTimeout(send, delay);
          else send();
          return;
        }
        if (
          secondaryBytes &&
          request.method === 'GET' &&
          request.url === '/fonts/lobster/cyrillic-400-normal.ttf'
        ) {
          const send = () => {
            fontRequests += 1;
            response.statusCode = 200;
            response.setHeader('Content-Type', 'font/ttf');
            response.end(secondaryBytes);
          };
          const delay = options.secondaryResponseDelayMs ?? 0;
          if (delay > 0) setTimeout(send, delay);
          else send();
          return;
        }
        if (request.method === 'GET' && request.url === '/v1/fonts/lobster') {
          metadataRequests += 1;
          response.statusCode = 200;
          response.setHeader('Content-Type', 'application/json');
          response.end(
            JSON.stringify({
              subsets: secondaryBytes ? ['latin', 'cyrillic'] : ['latin'],
              unicodeRange: secondaryBytes
                ? { latin: 'U+0000-00FF', cyrillic: 'U+0400-04FF' }
                : { latin: 'U+0000-00FF' },
            }),
          );
          return;
        }
        if (request.method === 'GET' && request.url === '/status') {
          response.statusCode = 200;
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify({ metadataRequests, fontRequests }));
          return;
        }
        if (request.method === 'POST' && request.url === '/reset') {
          metadataRequests = 0;
          fontRequests = 0;
          response.statusCode = 204;
          response.end();
          return;
        }
        response.statusCode = 404;
        response.end();
      });

      await new Promise<void>((resolveStart, reject) => {
        nextServer.once('error', reject);
        nextServer.listen(options.port, '127.0.0.1', () => {
          nextServer.off('error', reject);
          resolveStart();
        });
      });
      server = nextServer;
      const address = nextServer.address() as AddressInfo;
      return { baseUrl: `http://127.0.0.1:${address.port}` };
    },
    async stop() {
      const active = server;
      server = null;
      if (!active) return;
      await new Promise<void>((resolveStop, reject) => {
        active.close((error) => (error ? reject(error) : resolveStop()));
      });
    },
  };
}

export class FontFixtureService implements Services.ServiceInstance {
  private readonly server = createFontFixtureServer({
    port: FONT_FIXTURE_PORT,
    fixturePath: resolve(DEFAULT_FIXTURE_PATH),
    expectedSha256: LOBSTER_FONT_SHA256,
    secondaryFixturePath: resolve(DEFAULT_SECONDARY_FIXTURE_PATH),
    expectedSecondarySha256: SECONDARY_FONT_SHA256,
    // Ensure the selected family lands after at least one fallback frame. The
    // E2E then proves that late registration invalidates stale shaping and
    // repaint caches instead of passing only because localhost won the race.
    fontResponseDelayMs: 200,
    // Complete the secondary face last. Under the old one-alias model this
    // deterministically replaced Lobster with Inter; the E2E waits for both
    // completed responses before reading pixels, so it cannot pass in-between.
    secondaryResponseDelayMs: 500,
  });

  async before(): Promise<void> {
    await this.server.start();
  }

  async after(): Promise<void> {
    await this.server.stop();
  }
}
