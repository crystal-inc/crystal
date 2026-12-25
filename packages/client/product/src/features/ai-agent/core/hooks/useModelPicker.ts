import type {
  AgentAvailabilityDiagnostic,
  AgentId,
  AgentModelSummary,
} from '@repo/api-contracts';
import { useOpenSettings } from '@/features/settings/useOpenSettings';
import {
  useReconnectAgent,
  type ReconnectOutcome,
} from '../../connectors/core/hooks/useReconnectAgent';
import type { AgentModelCatalogStatus } from '../../domain/aiNotices';
import { hasApiKeyMethod, isAcpAgentId } from '../../domain/deviceAgents';
import { useModelPickerView } from './useModelPickerView';

/**
 * What the model picker shows and does about it: the derived view, and the one fix per
 * provider. `diagnostics` only explain an empty "on this device" section.
 */
export function useModelPicker({
  models,
  diagnostics,
  allowedModelIds,
  value,
  status,
}: Readonly<{
  models: readonly AgentModelSummary[];
  diagnostics?: readonly AgentAvailabilityDiagnostic[];
  allowedModelIds?: readonly string[];
  value: string;
  status: AgentModelCatalogStatus;
}>) {
  const { reconnect, recheck, pendingAgentId, entryOf } = useReconnectAgent();
  const openAgentSettings = useOpenSettings('agents');
  const view = useModelPickerView({
    models,
    diagnostics,
    allowedModelIds,
    value,
    status,
  });
  return {
    view,
    /** The agent whose reconnect is running. */
    pendingAgentId,
    /** D2 (owner-open): a sign-in that needs an API key goes to Settings → Agents. */
    reconnect: async (agentId: AgentId): Promise<ReconnectOutcome> => {
      const outcome = await reconnect(agentId);
      if (outcome === 'needs-api-key') openAgentSettings();
      // The re-check found it still signed out and a key is all a button can do: same hand-off.
      if (outcome === 'not-signed-in' && hasApiKeyMethod(entryOf(agentId))) {
        openAgentSettings();
        return 'needs-api-key';
      }
      return outcome;
    },
    /** A terminal-only agent may have been signed in since: check each again. */
    onOpen: () => {
      for (const provider of view.providers) {
        if (
          provider.state.kind !== 'signed-out' ||
          provider.state.fix.kind !== 'terminal'
        )
          continue;
        if (isAcpAgentId(provider.agentId)) void recheck(provider.agentId);
      }
    },
    setUp: openAgentSettings,
  };
}
