import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
} from '@repo/api-contracts';
import { useAgentCatalog } from '@/features/agent/queries/useAgentCatalog';
import type { AgentModelCatalogStatus } from '../../domain/aiNotices';
import { modelPickerView } from '../../domain/modelPicker';
import {
  isDisabledDeviceModel,
  useDeviceAgentPreferences,
} from '../stores/deviceAgentPreferences';

/**
 * What the model picker shows for these models and this selection. The picker, and every
 * composer that disables send while the model needs action, read the same view.
 */
export function useModelPickerView({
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
  const catalog = useAgentCatalog();
  const disabledAgents = useDeviceAgentPreferences(
    (state) => state.disabledAgents,
  );
  return modelPickerView({
    models: disabledAgents.length
      ? models.filter((model) => !isDisabledDeviceModel(model, disabledAgents))
      : models,
    catalog:
      catalog.data && disabledAgents.length
        ? {
            ...catalog.data,
            agents: catalog.data.agents.filter(
              ({ id }) => !disabledAgents.includes(id),
            ),
          }
        : catalog.data,
    ...(allowedModelIds ? { allowedModelIds } : {}),
    selectedModelId: value,
    status,
    // As Settings' readiness: until the catalog answers, signed out looks like never signed in.
    catalogPending: catalog.isLoading,
    ...(diagnostics ? { diagnostics } : {}),
  });
}
