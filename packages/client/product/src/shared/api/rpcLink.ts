import { RPCLink } from '@orpc/client/fetch';
import { env } from '@/env';
import {
  browserAuthSession,
  type RequestAuthorization,
  type RpcSessionAuthority,
} from '@/features/auth/authSession';
import { rpcRequestHeaders } from './rpcRequestHeaders';

export class RpcAuthenticationUnavailableError extends Error {
  constructor() {
    super('Authenticated browser session is not ready');
    this.name = 'RpcAuthenticationUnavailableError';
  }
}

type RpcFetch = (
  request: Request,
  init?: Readonly<{ redirect?: RequestRedirect }>,
) => Promise<Response>;

/**
 * The transport for an AUTHENTICATED host: every call carries the session's current request
 * authorization — the CSRF proof with the browser's cookies, or a bearer token with none,
 * whichever carrier the host chose — and a 401 invalidates the session. A call made before the
 * session is ready fails closed rather than going out unauthenticated.
 */
export function createAuthenticatedRpcLink(
  input: Readonly<{
    url: string;
    session: RpcSessionAuthority;
    fetch?: RpcFetch;
  }>,
) {
  const fetchRequest = input.fetch ?? globalThis.fetch;
  const currentCredential = () =>
    input.session
      .getRequestAuthorization()
      .then((authorization) => authorization.credential)
      .catch(() => null);
  return new RPCLink({
    url: input.url,
    headers: (_options, path) => rpcRequestHeaders(path),
    fetch: async (request, init) => {
      let authorization: RequestAuthorization;
      try {
        authorization = await input.session.getRequestAuthorization();
      } catch {
        throw new RpcAuthenticationUnavailableError();
      }
      const send = (current: RequestAuthorization): Promise<Response> => {
        const headers = new Headers(request.headers);
        for (const [name, value] of Object.entries(current.headers)) {
          headers.set(name, value);
        }
        return fetchRequest(
          new Request(request.clone(), {
            credentials: current.credentials,
            headers,
          }),
          init,
        );
      };
      let response = await send(authorization);
      if (response.status === 401) {
        const current = await input.session
          .getRequestAuthorization()
          .catch(() => null);
        if (current !== null && current.credential !== authorization.credential) {
          // A request already in flight can be rejected after credential rotation.
          // Retry only an unauthenticated request, once, with the new credential.
          authorization = current;
          response = await send(current);
        }
        if (response.status === 401) {
          const latest = await currentCredential();
          if (latest === null || latest === authorization.credential)
            input.session.invalidate();
        }
      }
      return response;
    },
  });
}

/**
 * The single oRPC transport link to the backend's RPC endpoint
 * (`${VITE_API_URL}/rpc`). Every feature builds its own typed client on top via
 * `createORPCClient(rpcLink)`, typed off its own (sub-)contract. The base URL +
 * transport live here once; each feature owns only its own procedures + error map.
 *
 * Always authenticated: the whole product sits behind the session, so there is no caller for a
 * link that sends requests without it.
 */
export const rpcLink = createAuthenticatedRpcLink({
  url: `${env.VITE_API_URL}/rpc`,
  session: browserAuthSession,
});
