import type { RequestAuthorization, RpcSessionAuthority } from './authSession';
import { resolveHostProductFetch } from './sessionCarrier';

export type AuthorizedFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

/** Sends one already-authorized request; the network, or a guard in front of it. */
export type SendRequest = (request: Request) => Promise<Response>;

export class RequestAuthenticationUnavailableError extends Error {
  constructor() {
    super('Authenticated browser session is not ready');
    this.name = 'RequestAuthenticationUnavailableError';
  }
}

/**
 * The one recovery rule for anything that presents the session's credential. `attempt` runs with
 * the current authorization; an outcome `rejected` as unauthenticated is handed to the session,
 * which either names the authorization to retry with ONCE or ends itself, and a retry refused
 * with a credential the session still holds ends it. Fails closed, before `attempt`, while the
 * session is not ready.
 */
export async function withSessionAuthorization<T>(
  session: RpcSessionAuthority,
  attempt: (authorization: RequestAuthorization) => Promise<T>,
  rejected: (outcome: T) => boolean,
): Promise<T> {
  let authorization: RequestAuthorization;
  try {
    authorization = await session.getRequestAuthorization();
  } catch {
    throw new RequestAuthenticationUnavailableError();
  }
  const first = await attempt(authorization);
  if (!rejected(first)) return first;
  const next = await session.reauthorize(authorization);
  if (next === null) return first;
  const retried = await attempt(next);
  if (rejected(retried)) {
    const current = await session
      .getRequestAuthorization()
      .then((latest) => latest.credential)
      .catch(() => null);
    if (current === next.credential) session.invalidate();
  }
  return retried;
}

/**
 * `fetch` for an authenticated host: every request carries the session's current authorization
 * (the CSRF proof with the browser's cookies, or a bearer token with none) overriding the
 * caller's `credentials`, and a 401 recovers through `withSessionAuthorization`.
 */
export function createAuthorizedFetch(
  session: RpcSessionAuthority,
  options: Readonly<{
    fetch?: SendRequest;
    /** Runs after authorizing and before every send; throwing refuses to send. */
    beforeSend?: () => void;
  }> = {},
): AuthorizedFetch {
  const fetchRequest: SendRequest = (request) => {
    options.beforeSend?.();
    return (options.fetch ?? resolveHostProductFetch() ?? globalThis.fetch)(
      request,
    );
  };
  return async (input, init) => {
    const request = new Request(input, init);
    return withSessionAuthorization(
      session,
      (authorization) => {
        const headers = new Headers(request.headers);
        for (const [name, value] of Object.entries(authorization.headers))
          headers.set(name, value);
        return fetchRequest(
          new Request(request.clone(), {
            credentials: authorization.credentials,
            headers,
            // Keep the transport attached to the caller across body clones.
            signal: init?.signal ?? request.signal,
          }),
        );
      },
      (response) => response.status === 401,
    );
  };
}
