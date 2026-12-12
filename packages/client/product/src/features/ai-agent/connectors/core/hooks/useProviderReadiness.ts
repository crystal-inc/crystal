import {
  agentIdOfDeviceAdapter,
  type AgentCatalogEntry,
  type AgentId,
} from '@repo/api-contracts';
import { useAgentCatalog } from '@/features/agent/queries/useAgentCatalog';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import {
  deviceAgentSignIn,
  isAcpAgentId,
} from '@/features/ai-agent/domain/deviceAgents';
import { deviceAdapterOf } from '@/features/ai-agent/domain/deviceOfferingId';

export type ProviderReadiness =
  'ready' | 'signed-out' | 'setup-needed' | 'checking' | 'unavailable';

/**
 * What Settings shows for an ACP agent, from its catalog entry alone: not installed, never signed
 * in and a failed check need setting up; one signed in before and not now is signed out.
 */
export function acpAgentReadiness(
  entry: AgentCatalogEntry | undefined,
): Exclude<ProviderReadiness, 'unavailable'> {
  if (!entry?.installed) return 'setup-needed';
  switch (entry.signIn) {
    case 'signed-in':
      return 'ready';
    case 'checking':
      return 'checking';
    case 'not-signed-in':
      return entry.everSignedIn === true ? 'signed-out' : 'setup-needed';
    default:
      return 'setup-needed';
  }
}

/**
 * Whether each device agent can run: the one answer Settings and onboarding show, read from the
 * device's model catalog (a provider is ready once one of its models is available) and, for an
 * agent that was signed in before and is not now, the device's agent catalog.
 */
export function useProviderReadiness() {
  const { data, error, refetch, isFetching } = useAgentModels();
  const catalog = useAgentCatalog();
  const unavailable =
    !!error ||
    !!data?.diagnostics.some(
      (diagnostic) => diagnostic.code === 'agent.device-disconnected',
    );
  const readinessOf = (agentId: AgentId): ProviderReadiness => {
    if (unavailable) return 'unavailable';
    if (isAcpAgentId(agentId))
      return catalog.data
        ? acpAgentReadiness(
            catalog.data.agents.find((entry) => entry.id === agentId),
          )
        : 'checking';
    const agentModels =
      data?.models.filter((model) => {
        if (model.executionLocation !== 'device') return false;
        const adapterId = deviceAdapterOf(model);
        return !!adapterId && agentIdOfDeviceAdapter(adapterId) === agentId;
      }) ?? [];
    const signIn = deviceAgentSignIn(
      agentModels,
      catalog.data?.agents.find((entry) => entry.id === agentId),
    );
    if (signIn === 'signed-in') return 'ready';
    if (signIn === 'signed-out') return 'signed-out';
    // Whether the agent was signed in before is the catalog's to say: until it has, "signed out"
    // and "never signed in" look alike, and the row must not show Setup needed and then change.
    if (signIn === 'never-signed-in' && catalog.isLoading) return 'checking';
    if (!data || (isFetching && agentModels.length === 0)) return 'checking';
    return 'setup-needed';
  };
  return { unavailable, readinessOf, refetch };
}
