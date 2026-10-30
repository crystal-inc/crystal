import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { ContractRouterClient } from '@orpc/contract';
import type { agentContract } from '@repo/api-contracts';
import type { LocalAgentHost } from '@/platform';

/** The helper mounts the unchanged agent router as `{ agent }`; this URL never reaches a network. */
const LOCAL_AGENT_RPC_URL = 'http://local-agent/rpc';

export type LocalAgentClient = ContractRouterClient<{
  agent: typeof agentContract;
}>;

/**
 * The typed `agent` client of the on-device design agent: the same contract the server
 * implements, carried to the helper through the host's `fetch`. `beforeSend` runs before
 * every request (the principal binding the helper requires).
 */
export function createLocalAgentClient(
  host: Pick<LocalAgentHost, 'fetch'>,
  beforeSend: () => Promise<void> = async () => {},
): LocalAgentClient {
  return createORPCClient(
    new RPCLink({
      url: LOCAL_AGENT_RPC_URL,
      fetch: async (request) => {
        await beforeSend();
        return host.fetch(request);
      },
    }),
  );
}
