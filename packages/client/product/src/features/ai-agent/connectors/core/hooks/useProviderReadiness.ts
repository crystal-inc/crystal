import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import type { DeviceAgentAdapterId } from '@repo/api-contracts';

export type ProviderReadiness =
  | 'ready'
  | 'setup-needed'
  | 'checking'
  | 'unavailable';

/**
 * Whether each device agent can run: the one answer Settings and onboarding show, read from the
 * device's model catalog (a provider is ready once one of its models is available).
 */
export function useProviderReadiness() {
  const { data, error, refetch, isFetching } = useAgentModels();
  const unavailable =
    !!error ||
    !!data?.diagnostics.some(
      (diagnostic) => diagnostic.code === 'agent.device-disconnected',
    );
  const readinessOf = (adapterId: DeviceAgentAdapterId): ProviderReadiness => {
    if (unavailable) return 'unavailable';
    const prefix = `device:${adapterId}:`;
    if (
      data?.models.some(
        (model) =>
          model.executionLocation === 'device' &&
          model.id.startsWith(prefix) &&
          model.availability === 'available',
      )
    )
      return 'ready';
    if (
      !data ||
      (isFetching && !data.models.some((model) => model.id.startsWith(prefix)))
    )
      return 'checking';
    return 'setup-needed';
  };
  return { unavailable, readinessOf, refetch };
}
