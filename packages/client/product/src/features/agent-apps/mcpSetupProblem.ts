import type {
  McpClientConfiguration,
  McpClientStatus,
} from '@repo/api-contracts/mcp-host/client-setup';

export function mcpSetupProblem(
  status?: McpClientStatus['status'] | McpClientConfiguration['status'],
  operation: 'inspect' | 'add' = 'inspect',
): string | undefined {
  switch (status) {
    case 'conflict':
      return 'Crystal could not identify which server entry to manage.';
    case 'failed':
      return operation === 'inspect'
        ? 'Couldn’t read this app’s MCP settings.'
        : 'Couldn’t add Crystal. Please try again.';
    case 'not-installed':
      return 'This app is no longer installed.';
    case 'outdated':
      return 'This app’s connection needs to be updated.';
  }
}
