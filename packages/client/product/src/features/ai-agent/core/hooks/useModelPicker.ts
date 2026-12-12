import type {
  AgentAvailabilityDiagnostic,
  AgentId,
  AgentModelSummary,
} from '@repo/api-contracts';
import { ACP_AGENT_ID_PREFIX, parseAgentId } from '@repo/api-contracts';
import { useAgentCatalog } from '@/features/agent/queries/useAgentCatalog';
import { useOpenSettings } from '@/features/settings/useOpenSettings';
import { useReconnectAgent } from '../../connectors/core/hooks/useReconnectAgent';
import { modelPickerView } from '../../domain/modelPicker';

/**
 * What the model picker shows and does about it: the derived view, and the one fix per
 * provider. `diagnostics` is accepted for callers that still pass it; the view does not use it.
 */
export function useModelPicker({
  models,
  allowedModelIds,
  value,
}: Readonly<{
  models: readonly AgentModelSummary[];
  diagnostics?: readonly AgentAvailabilityDiagnostic[];
  allowedModelIds?: readonly string[];
  value: string;
}>) {
  const catalog = useAgentCatalog();
  const { reconnect, recheck } = useReconnectAgent();
  const openAgentSettings = useOpenSettings('agents');
  const view = modelPickerView({
    models,
    catalog: catalog.data,
    ...(allowedModelIds ? { allowedModelIds } : {}),
    selectedModelId: value,
  });
  return {
    view,
    /** D2 (owner-open): a sign-in that needs an API key goes to Settings → Agents. */
    reconnect: async (agentId: AgentId) => {
      if ((await reconnect(agentId)) === 'needs-api-key') openAgentSettings();
    },
    /** A terminal-only agent may have been signed in since: check each again. */
    onOpen: () => {
      for (const provider of view.providers) {
        if (
          provider.state.kind !== 'signed-out' ||
          provider.state.fix.kind !== 'terminal'
        )
          continue;
        const parsed = parseAgentId(provider.agentId);
        if (parsed?.kind === 'acp')
          void recheck(`${ACP_AGENT_ID_PREFIX}${parsed.registryId}`);
      }
    },
    setUp: openAgentSettings,
  };
}
