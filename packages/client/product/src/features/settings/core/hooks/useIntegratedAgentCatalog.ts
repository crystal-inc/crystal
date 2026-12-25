import {
  acpConnectorDefinition,
  PROVIDER_CONNECTORS,
  type AcpConnectorDefinition,
  type ProviderConnectorDefinition,
} from '@/features/ai-agent/connectors/catalog/definitions';
import {
  useDeviceAgentStatus,
  type DeviceAgentStatus,
} from '@/features/ai-agent/connectors/core/hooks/useDeviceAgentStatus';
import { useDeviceAgentPreferences } from '@/features/ai-agent/core/stores/deviceAgentPreferences';
import { isAcpCatalogEntry } from '@/features/ai-agent/domain/deviceAgents';
import { orderAgentList } from '../../agentListOrder';

export type AgentListRow =
  | {
      acp: false;
      definition: ProviderConnectorDefinition;
      status: DeviceAgentStatus;
    }
  | {
      acp: true;
      definition: AcpConnectorDefinition;
      status: DeviceAgentStatus;
    };

export type AgentListVisibility = 'known' | 'installed';

export function useIntegratedAgentCatalog(
  visibility: AgentListVisibility,
  supportsAcp: boolean,
) {
  const { agents, catalogError, catalogFetching, unavailable, statusOf } =
    useDeviceAgentStatus();
  const disabledAgents = useDeviceAgentPreferences(
    (state) => state.disabledAgents,
  );
  const setDisabled = useDeviceAgentPreferences((state) => state.setDisabled);
  const acpEntries = supportsAcp ? agents.filter(isAcpCatalogEntry) : [];
  // Built-in integrations, popular ACP agents, then the other catalog entries alphabetically.
  const rows: readonly AgentListRow[] = [
    ...PROVIDER_CONNECTORS.map((definition) => ({
      definition,
      status: statusOf(definition.provider),
      acp: false as const,
    })),
    ...[
      ...acpEntries.filter((entry) => entry.tier === 'popular'),
      ...acpEntries
        .filter((entry) => entry.tier !== 'popular')
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    ].map((entry) => ({
      definition: acpConnectorDefinition(entry),
      status: statusOf(entry.id),
      acp: true as const,
    })),
  ];
  const ordered = orderAgentList(rows, (row) => {
    const agent = row.definition.provider;
    const { entry, installed, readiness } = row.status;
    if (visibility === 'installed' || installed) return installed;
    return (
      disabledAgents.includes(agent) ||
      (!row.acp &&
        (!entry || !!entry.everSignedIn || readiness === 'signed-out'))
    );
  });
  return {
    rows,
    ordered,
    unavailable,
    catalogError,
    catalogFetching,
    disabledAgents,
    setDisabled,
  };
}
