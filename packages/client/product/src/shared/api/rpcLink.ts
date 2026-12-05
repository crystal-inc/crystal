import { RPCLink } from '@orpc/client/fetch';
import { env } from '@/env';
import {
  browserAuthSession,
  type RpcSessionAuthority,
} from '@/features/auth/authSession';
import {
  createAuthorizedFetch,
  type SendRequest,
} from '@/features/auth/authorizedFetch';
import { takeRawResponseBody } from './rawResponseBody';

/**
 * The transport for an AUTHENTICATED host: every call goes through the session's authorized
 * fetch, so it carries whichever credential the host's carrier holds and recovers from a 401
 * exactly as every other authenticated request does.
 */
export function createAuthenticatedRpcLink(
  input: Readonly<{
    url: string;
    session: RpcSessionAuthority;
    fetch?: SendRequest;
    beforeSend?: () => void;
  }>,
) {
  const authorizedFetch = createAuthorizedFetch(input.session, {
    fetch: input.fetch,
    beforeSend: input.beforeSend,
  });
  return new RPCLink({
    url: input.url,
    fetch: async (request, init: RequestInit, options) =>
      takeRawResponseBody(
        await authorizedFetch(request, {
          ...init,
          signal: options.signal ?? init?.signal,
        }),
        options,
      ),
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
