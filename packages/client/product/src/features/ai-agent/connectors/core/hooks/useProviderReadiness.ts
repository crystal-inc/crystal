import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { deviceAdapterOf } from '@/features/ai-agent/domain/deviceOfferingId';

export type ProviderReadiness =
  'ready' | 'setup-needed' | 'checking' | 'unavailable';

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
  const readinessOf = (adapterId: string): ProviderReadiness => {
    if (unavailable) return 'unavailable';
    if (
      data?.models.some(
        (model) =>
          model.executionLocation === 'device' &&
          deviceAdapterOf(model) === adapterId &&
          model.availability === 'available',
      )
    )
      return 'ready';
    if (
      !data ||
      (isFetching &&
        !data.models.some((model) => deviceAdapterOf(model) === adapterId))
    )
      return 'checking';
    return 'setup-needed';
  };
  return { unavailable, readinessOf, refetch };
}
