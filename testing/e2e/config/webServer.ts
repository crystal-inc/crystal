import { createReadStream } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const DEFAULT_WEB_E2E_PORT = 4173;

export interface WebE2EServer {
  readonly port: number;
  readonly baseUrl: string;
}

export function resolveWebE2EServer(
  env: Readonly<Record<string, string | undefined>> = process.env,
): WebE2EServer {
  const rawPort = env.CRYSTAL_E2E_WEB_PORT;
  const port = rawPort === undefined ? DEFAULT_WEB_E2E_PORT : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(
      `CRYSTAL_E2E_WEB_PORT must be an integer between 1 and 65535; received ${JSON.stringify(rawPort)}`,
    );
  }
  // localhost, not 127.0.0.1: the server's origin policy (origin-policy.ts, exactOrigins)
  // admits `http:` only for hostname `localhost`, so 127.0.0.1 would be rejected as the
  // login request's origin once this page starts signing in against a real server.
  return { port, baseUrl: `http://localhost:${port}` };
}

/**
 * Whether a request is a page navigation the single-page app answers itself. The product
 * routes by the address (`/auth/confirm?token=…`, `/profile`, `/editor/…`) and the server
 * MAILS such addresses, so a static server that 404s everything but `/` cannot open the link a
 * real user clicks. Anything that names a file (it has an extension) or does not ask for HTML
 * is left to the static handler, so a missing asset still fails as a 404 instead of silently
 * receiving the app shell.
 */
export function isHistoryNavigation(
  request: Readonly<{ method?: string; url?: string; accept?: string }>,
): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  if (!(request.accept ?? '').includes('text/html')) return false;
  const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
  const lastSegment = pathname.slice(pathname.lastIndexOf('/') + 1);
  return !lastSegment.includes('.');
}

/**
 * Connect-style middleware, run after the static handler found no file: answers an app
 * address with the built `index.html`, the way the production host does, and passes anything
 * else on to the 404.
 */
export function historyNavigationFallback(indexHtmlPath: string) {
  return (
    request: IncomingMessage,
    response: ServerResponse,
    next: () => void,
  ): void => {
    if (
      !isHistoryNavigation({
        method: request.method,
        url: request.url,
        accept: request.headers.accept,
      })
    ) {
      next();
      return;
    }
    response.statusCode = 200;
    response.setHeader('content-type', 'text/html; charset=utf-8');
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    createReadStream(indexHtmlPath).pipe(response);
  };
}
