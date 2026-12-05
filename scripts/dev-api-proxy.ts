import type { EventEmitter } from 'node:events';
import type { ClientRequest, IncomingMessage, ServerResponse } from 'node:http';

/** Serve API routes on the dev frontend's origin, including mailed links and asset downloads. */
export function devApiProxy(apiOrigin: string, publicOrigin: string) {
  const authority = new URL(publicOrigin).host;
  const httpProxy = (configure?: (proxy: EventEmitter) => void) => ({
    target: apiOrigin,
    configure(proxy: EventEmitter) {
      proxy.on(
        'proxyRes',
        (
          upstream: IncomingMessage,
          _request: IncomingMessage,
          downstream: ServerResponse,
        ) => {
          // A restarted API must end the client stream too, so its owner can reconnect.
          upstream.once('close', () => {
            if (!upstream.complete) downstream.destroy();
          });
        },
      );
      configure?.(proxy);
    },
  });
  const authenticationProxy = () =>
    httpProxy((proxy) => {
      proxy.on(
        'proxyReq',
        (proxyRequest: ClientRequest, request: IncomingMessage) => {
          // Same-origin GET fetches omit Origin. Do not trust missing or cross-site metadata.
          if (
            request.headers.host === authority &&
            !request.headers.origin &&
            request.headers['sec-fetch-site'] === 'same-origin'
          )
            proxyRequest.setHeader('Origin', publicOrigin);
        },
      );
      proxy.on(
        'proxyRes',
        (response: IncomingMessage, request: IncomingMessage) => {
          // Older macOS WebKit rejects Secure cookies on HTTP localhost.
          const cookies = response.headers['set-cookie'];
          if (request.headers.host === authority && cookies) {
            response.headers['set-cookie'] = cookies.map((cookie) =>
              cookie.replace(/;\s*Secure(?=;|$)/gi, ''),
            );
          }
        },
      );
    });
  return {
    '/auth': authenticationProxy(),
    '/integrations/github': authenticationProxy(),
    '/rpc': httpProxy(),
    '/mcp': httpProxy(),
    '/agent-turn-tools': httpProxy(),
    '/design-assets': httpProxy(),
    '/realtime': { target: apiOrigin, ws: true },
  };
}
