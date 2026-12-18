import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import { takeRawResponseBody } from '@/shared/api/rawResponseBody';
import type { ContractRouterClient } from '@orpc/contract';
import {
  AGENT_ACCESS_MODE_HEADER,
  type AgentAccessMode,
  type agentContract,
  type localAgentContract,
} from '@repo/api-contracts';
import type { LocalAgentHost } from '@/platform';

/** This URL never reaches a network. */
const LOCAL_AGENT_RPC_URL = 'http://local-agent/rpc';

export type LocalAgentClient = ContractRouterClient<
  { agent: typeof agentContract; localAgent: typeof localAgentContract },
  { accessMode?: AgentAccessMode }
>;

/** The procedure a request to the agent contract calls (`…/rpc/agent/<procedure>`). */
export function localAgentProcedure(request: Request): string {
  return new URL(request.url).pathname.split('/').pop() ?? '';
}

/**
 * The typed `agent` client of the on-device design agent: the same contract the server
 * implements, carried to the helper through the host's `fetch`. `beforeSend` runs before
 * every request, with it (e.g. to wait until the document it names is mirrored).
 */
export function createLocalAgentClient(
  host: Pick<LocalAgentHost, 'fetch'>,
  beforeSend: (request: Request) => Promise<void> = async () => {},
): LocalAgentClient {
  return createORPCClient(
    new RPCLink<{ accessMode?: AgentAccessMode }>({
      url: LOCAL_AGENT_RPC_URL,
      headers: ({ context }) =>
        context.accessMode
          ? { [AGENT_ACCESS_MODE_HEADER]: context.accessMode }
          : {},
      fetch: async (request, _init, options) => {
        await beforeSend(request);
        return takeRawResponseBody(await host.fetch(request), options);
      },
    }),
  );
}
