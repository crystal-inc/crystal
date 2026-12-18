import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  matchesMcpSetupClientName,
  type McpSetupClient,
  type McpSetupState,
  type ObservedMcpClient,
} from '@repo/api-contracts/mcp-host/client-setup';
import type { McpClientSetupHost } from '@/platform';
import { agentAppsQuery } from '../agentApps';

export const DEVICE_SETUP_QUERY_KEY = ['device-agent-setup'] as const;
const OBSERVED_CLIENTS_QUERY_KEY = [
  ...DEVICE_SETUP_QUERY_KEY,
  'observed-clients',
] as const;

export function useDeviceAgentSetup(setup: McpClientSetupHost | null) {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: DEVICE_SETUP_QUERY_KEY,
    queryFn: () => setup!.state(),
    enabled: setup !== null,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });

  function markSettled(): void {
    queryClient.setQueryData<McpSetupState>(
      DEVICE_SETUP_QUERY_KEY,
      (current) =>
        current
          ? { ...current, choice: current.choice ?? { mode: 'later' } }
          : current,
    );
    // Exactly the device's record: the agent apps found on it are not read again.
    void queryClient.invalidateQueries({
      queryKey: DEVICE_SETUP_QUERY_KEY,
      exact: true,
    });
  }

  return { data, markSettled };
}

export function useAgentApps(
  setup: McpClientSetupHost | null,
  options: {
    readonly enabled?: boolean;
    readonly refetchOnMount?: 'always';
    readonly refetchOnWindowFocus?: 'always';
  },
) {
  return useQuery({ ...agentAppsQuery(setup), ...options });
}

export function useObservedAgentApps(setup: McpClientSetupHost) {
  return useQuery({
    queryKey: OBSERVED_CLIENTS_QUERY_KEY,
    queryFn: () => setup.observedClients?.() ?? [],
    enabled: !!setup.observedClients,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchInterval: (query) =>
      query.state.status === 'error' ? false : 5_000,
  });
}

/** Refresh both the recorded device choice and its discovered apps. */
export function useRefreshDeviceAgentSetup() {
  const queryClient = useQueryClient();
  return async (disconnected?: McpSetupClient) => {
    const filters = { queryKey: DEVICE_SETUP_QUERY_KEY };
    await queryClient.cancelQueries(filters);
    if (disconnected) {
      queryClient.setQueryData<readonly ObservedMcpClient[]>(
        OBSERVED_CLIENTS_QUERY_KEY,
        (previous) =>
          previous?.filter(
            ({ name }) => !matchesMcpSetupClientName(disconnected, name),
          ),
      );
    }
    await queryClient.invalidateQueries(filters);
  };
}
