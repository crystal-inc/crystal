import { RPCLink } from '@orpc/client/fetch';
import { env } from '@/env';
import {
  browserAuthSession,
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
 * The transport for an AUTHENTICATED host: every call carries the session's
 * CSRF token and the browser's credentials, and a 401 invalidates the session.
 * A call made before the session is ready fails closed rather than going out
 * unauthenticated.
 */
export function createAuthenticatedRpcLink(input: Readonly<{
  url: string;
  session: RpcSessionAuthority;
  fetch?: RpcFetch;
}>) {
  const fetchRequest = input.fetch ?? globalThis.fetch;
  return new RPCLink({
    url: input.url,
    headers: (_options, path) => {
      let csrfToken: string;
      try {
        csrfToken = input.session.requireCsrfToken();
      } catch (error) {
        throw error instanceof RpcAuthenticationUnavailableError
          ? error
          : new RpcAuthenticationUnavailableError();
      }
      return { ...rpcRequestHeaders(path), 'x-crystal-csrf': csrfToken };
    },
    fetch: async (request, init) => {
      const authenticatedRequest = new Request(request, {
        credentials: 'include',
      });
      const response = await fetchRequest(authenticatedRequest, init);
      if (response.status === 401) input.session.invalidate();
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
 * Authenticated when the host names an identity provider (the same switch the
 * local composition uses to join the authenticated stack); the plain link
 * otherwise, so a local deployment's calls are not held to a session it has no
 * way to establish.
 */
export const rpcLink = env.VITE_AUTH_SIGN_IN_URL
  ? createAuthenticatedRpcLink({
      url: `${env.VITE_API_URL}/rpc`,
      session: browserAuthSession,
    })
  : new RPCLink({
      url: `${env.VITE_API_URL}/rpc`,
      headers: (_options, path) => rpcRequestHeaders(path),
    });
