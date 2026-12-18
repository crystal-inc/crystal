import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notify } from '@repo/ui-kit/feedback/notify';
import { getClientHost } from '@/platform';
import { invalidateQueriesIncludingInFlight } from '@/shared/api/invalidateQueries';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import { useConnectUserMcp } from '../hooks/useConnectUserMcp';
import { agentQueryKeys } from './queryKeys';

export function useUserMcpServers() {
  const service = useOptionalAgentSessionService();
  const host = getClientHost().localAi;
  const client = useQueryClient(service?.queries.client);
  const serverKey = agentQueryKeys.userMcpServers();
  const invalidateServers = () => {
    void invalidateQueriesIncludingInFlight(client, serverKey);
  };
  const connection = useConnectUserMcp(invalidateServers);
  const { data } = useQuery(
    {
      queryKey: serverKey,
      queryFn: ({ signal }) =>
        host?.userMcpServers?.(signal) ?? { servers: [] },
      enabled: !!host?.userMcpServers,
      refetchOnWindowFocus: true,
    },
    client,
  );
  const preferencesKey = agentQueryKeys.userMcpPreferences();
  const { data: preferences } = useQuery(
    {
      queryKey: preferencesKey,
      queryFn: () => host?.userMcpPreferences?.() ?? { disabledIds: [] },
      enabled: !!host?.userMcpPreferences,
      retry: false,
    },
    client,
  );
  const preference = useMutation(
    {
      onMutate: () => client.cancelQueries({ queryKey: preferencesKey }),
      mutationFn: async (change: { serverId: string; enabled: boolean }) => {
        if (!host?.userMcpPreferences)
          throw new Error('MCP preferences unavailable');
        return host.userMcpPreferences(change);
      },
      onSuccess(next) {
        client.setQueryData(preferencesKey, next);
        invalidateServers();
      },
      onError() {
        invalidateServers();
        notify('Couldn’t update the MCP server.', { severity: 'error' });
      },
    },
    client,
  );
  const refreshStatus = useMutation(
    {
      mutationFn: async (refreshId: string) => {
        if (!host?.userMcpServers) throw new Error('MCP status unavailable');
        await client.cancelQueries({ queryKey: serverKey });
        return host.userMcpServers(undefined, true, refreshId);
      },
      onSuccess(list) {
        client.setQueryData(serverKey, list);
        void invalidateQueriesIncludingInFlight(client, preferencesKey);
      },
      onError: () =>
        notify('Couldn’t refresh MCP server status.', { severity: 'error' }),
    },
    client,
  );

  return {
    servers: data?.servers ?? [],
    canConnect: !!host?.connectUserMcp,
    ...connection,
    preferences,
    preference,
    refreshStatus,
  };
}
