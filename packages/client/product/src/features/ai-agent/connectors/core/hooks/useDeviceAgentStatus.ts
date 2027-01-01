import { type AgentCatalogEntry, type AgentId } from '@repo/api-contracts';
import { useAgentCatalog } from '@/features/agent/queries/useAgentCatalog';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import {
  deviceAgentSignIn,
  isAcpAgentId,
} from '@/features/ai-agent/domain/deviceAgents';
import { deviceAgentOf } from '@/features/ai-agent/domain/deviceOfferingId';

type ProviderReadiness =
  'ready' | 'signed-out' | 'setup-needed' | 'checking' | 'unavailable';

type DeviceAgentMetadata = Omit<
  AgentCatalogEntry,
  'installed' | 'signIn' | 'unavailableMessage'
>;

export interface DeviceAgentStatus {
  readonly entry: DeviceAgentMetadata | undefined;
  readonly installed: boolean;
  readonly readiness: ProviderReadiness;
  /** The catalog has an ACP agent's sign-in state only once Crystal has prepared the agent. */
  readonly signInKnown: boolean;
  readonly unavailableMessage: string | undefined;
}

/**
 * What Settings shows for an ACP agent, from its catalog entry alone: not installed, never signed
 * in and a failed check need setting up; one signed in before and not now is signed out.
 */
function acpAgentReadiness(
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
 * The installation and connection state for any device agent. A runnable model also
 * confirms an installation when an older helper omits it from the agent catalog.
 */
export function useDeviceAgentStatus() {
  const { data, error, isFetching } = useAgentModels({
    includeDisabled: true,
  });
  const catalog = useAgentCatalog();
  const unavailable =
    !!error ||
    !!data?.diagnostics.some(
      (diagnostic) => diagnostic.code === 'agent.device-disconnected',
    );
  const readinessOf = (
    agentId: AgentId,
    entry: AgentCatalogEntry | undefined,
  ): ProviderReadiness => {
    if (isAcpAgentId(agentId)) {
      if (!catalog.data) return catalog.isError ? 'unavailable' : 'checking';
      return acpAgentReadiness(entry);
    }
    if (unavailable) return 'unavailable';
    const agentModels =
      data?.models.filter((model) => deviceAgentOf(model) === agentId) ?? [];
    const signIn = deviceAgentSignIn(agentModels, entry);
    if (signIn === 'signed-in') return 'ready';
    if (signIn === 'signed-out') return 'signed-out';
    // Whether the agent was signed in before is the catalog's to say: until it has, "signed out"
    // and "never signed in" look alike, and the row must not show Setup needed and then change.
    if (signIn === 'never-signed-in' && catalog.isLoading) return 'checking';
    if (!data || (isFetching && agentModels.length === 0)) return 'checking';
    return 'setup-needed';
  };
  const statusOf = (agentId: AgentId): DeviceAgentStatus => {
    const entry = catalog.data?.agents.find((agent) => agent.id === agentId);
    const readiness = readinessOf(agentId, entry);
    return {
      entry,
      readiness,
      installed: !!entry?.installed || readiness === 'ready',
      signInKnown: entry?.signIn !== undefined,
      unavailableMessage:
        isAcpAgentId(agentId) && entry?.signIn === 'failed'
          ? entry.unavailableMessage
          : undefined,
    };
  };
  const agents: readonly DeviceAgentMetadata[] = catalog.data?.agents ?? [];
  return {
    agents,
    catalogError: catalog.isError,
    catalogFetching: catalog.isFetching,
    unavailable,
    statusOf,
  };
}
