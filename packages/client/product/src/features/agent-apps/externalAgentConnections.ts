import {
  matchesMcpSetupClientName,
  type McpClientStatus,
  type ObservedMcpClient,
} from '@repo/api-contracts/mcp-host/client-setup';

export function externalAgentConnections(
  inspected: readonly McpClientStatus[],
  observed: readonly ObservedMcpClient[],
) {
  const installed = inspected.filter(({ installed }) => installed);
  const connections = installed.filter(({ status }) => status !== 'absent');
  const available = installed.filter(({ status }) => status === 'absent');
  const unmanaged = observed.filter(
    ({ name }) =>
      !connections.some(
        ({ client, status }) =>
          (status === 'configured' || status === 'outdated') &&
          matchesMcpSetupClientName(client, name),
      ),
  );
  return { connections, available, unmanaged };
}
