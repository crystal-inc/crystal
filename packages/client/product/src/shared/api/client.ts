import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { apiContract } from '@repo/api-contracts';
import { rpcLink } from './rpcLink';

/**
 * The ONE typed oRPC client for the whole backend. Derived from the FULL `apiContract`, so calls are
 * namespaced by feature — `apiClient.capture.renderWebLayers(...)`, future `apiClient.ai.*`,
 * `apiClient.documents.*` — and land on the matching `/rpc/<feature>/<proc>` route the server mounts
 * (server `main/router.ts`). Zero codegen: the type is inferred from the contract, so a contract
 * change surfaces at compile time across every caller.
 */
export type ApiClient = ContractRouterClient<typeof apiContract>;

export const apiClient: ApiClient = createORPCClient(rpcLink);
