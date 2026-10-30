import { createORPCClient, ORPCError } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { apiContract } from '@repo/api-contracts';
import { env } from '@/env';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { SendRequest } from '@/features/auth/authorizedFetch';
import { createAuthenticatedRpcLink, rpcLink } from './rpcLink';

/**
 * The ONE typed oRPC client for the whole backend. Derived from the FULL `apiContract`, so calls are
 * namespaced by feature — `apiClient.capture.renderWebLayers(...)`, future `apiClient.ai.*`,
 * `apiClient.documents.*` — and land on the matching `/rpc/<feature>/<proc>` route the server mounts
 * (server `main/router.ts`). Zero codegen: the type is inferred from the contract, so a contract
 * change surfaces at compile time across every caller.
 */
export type ApiClient = ContractRouterClient<typeof apiContract>;

export const apiClient: ApiClient = createORPCClient(rpcLink);

/** An account-owned request must never recover using a different account's credential. */
export function createAccountApiClient({
  session,
  userId,
  url = `${env.VITE_API_URL}/rpc`,
  fetch,
  beforeSend,
}: {
  session: BrowserAuthSession;
  userId: string;
  url?: string;
  fetch?: SendRequest;
  beforeSend?: () => void;
}): ApiClient {
  return createORPCClient(
    createAuthenticatedRpcLink({
      url,
      session,
      fetch,
      beforeSend: () => {
        beforeSend?.();
        const current = session.getSnapshot();
        if (
          current.status !== 'authenticated' ||
          current.principal.userId !== userId
        ) {
          throw new ORPCError('UNAUTHORIZED');
        }
      },
    }),
  );
}
