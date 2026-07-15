import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import type { IncomingHttpHeaders } from 'node:http';
import type { NetworkTransport, NetworkTransportResponse } from './broker';

export async function resolveNetworkHost(hostname: string): Promise<readonly string[]> {
  const answers = await lookup(hostname, { all: true, order: 'verbatim' });
  return Object.freeze(answers.map(({ address }) => address));
}

export function createNodeNetworkTransport(): NetworkTransport {
  const transport: NetworkTransport = {
    request(input): Promise<NetworkTransportResponse> {
      return new Promise((resolve, reject) => {
        const pinnedLookup: LookupFunction = (_hostname, _options, callback) => {
          callback(null, input.address, isIP(input.address));
        };
        const request = httpsRequest({
          protocol: 'https:',
          hostname: input.url.hostname,
          port: input.url.port || 443,
          path: `${input.url.pathname}${input.url.search}`,
          method: input.method,
          headers: input.headers,
          lookup: pinnedLookup,
          servername: input.url.hostname,
          agent: false,
          signal: input.signal,
        }, (response) => {
          const chunks: Uint8Array[] = [];
          let bytes = 0;
          response.on('data', (chunk: Buffer) => {
            bytes += chunk.byteLength;
            if (bytes > input.maxResponseBytes) {
              response.destroy(new Error('plugin network response exceeded its byte limit'));
              return;
            }
            chunks.push(chunk);
          });
          response.on('end', () => resolve({
            status: response.statusCode ?? 502,
            headers: normalizeHeaders(response.headers),
            body: new Uint8Array(Buffer.concat(chunks)),
          }));
          response.on('error', reject);
        });
        request.setTimeout(input.timeoutMs, () => request.destroy(new Error('plugin network request timed out')));
        request.on('error', reject);
        if (input.body) request.write(input.body);
        request.end();
      });
    },
  };
  return Object.freeze(transport);
}

function normalizeHeaders(headers: IncomingHttpHeaders): Readonly<Record<string, string | undefined>> {
  const output: Record<string, string | undefined> = Object.create(null) as Record<string, string | undefined>;
  for (const [name, value] of Object.entries(headers)) {
    output[name] = Array.isArray(value) ? value.join(', ') : value;
  }
  return Object.freeze(output);
}
