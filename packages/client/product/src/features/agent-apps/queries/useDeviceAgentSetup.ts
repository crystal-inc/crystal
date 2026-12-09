import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { McpSetupState } from '@repo/api-contracts/mcp-host/client-setup';
import type { McpClientSetupHost } from '@/platform';
import { agentAppsQuery } from '../agentApps';

export const DEVICE_SETUP_QUERY_KEY = ['device-agent-setup'] as const;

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

/** Refresh both the recorded device choice and its discovered apps. */
export function useRefreshDeviceAgentSetup() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: DEVICE_SETUP_QUERY_KEY });
}
