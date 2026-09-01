import { RPCLink } from '@orpc/client/fetch';
import { env } from '@/env';
import {
  browserAuthSession,
  type RpcSessionAuthority,
} from '@/features/auth/authSession';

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

export function createAuthenticatedRpcLink(input: Readonly<{
  url: string;
  session: RpcSessionAuthority;
  fetch?: RpcFetch;
}>) {
  const fetchRequest = input.fetch ?? globalThis.fetch;
  return new RPCLink({
    url: input.url,
    headers: () => {
      let csrfToken: string;
      try {
        csrfToken = input.session.requireCsrfToken();
      } catch (error) {
        throw error instanceof RpcAuthenticationUnavailableError
          ? error
          : new RpcAuthenticationUnavailableError();
      }
      return { 'x-crystal-csrf': csrfToken };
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
 * (`${VITE_API_URL}/rpc`). Every feature's typed client — `capture` today, and
 * future `ai` / `documents` clients — is created off THIS one link via
 * `createORPCClient(rpcLink)`, typed off its own (sub-)contract. The base URL +
 * transport live here once; each feature owns only its own procedures + error map.
 */
export const rpcLink = createAuthenticatedRpcLink({
  url: `${env.VITE_API_URL}/rpc`,
  session: browserAuthSession,
});
