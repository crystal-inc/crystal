import { expect, it } from 'vitest';
import {
  matchesMcpSetupClientName,
  MCP_SETUP_CLIENTS,
} from '../../src/mcp-host/clientSetup';

function matchingClients(name: string) {
  return MCP_SETUP_CLIENTS.filter((client) =>
    matchesMcpSetupClientName(client, name),
  );
}

it('keeps every catalog id distinct after normalization', () => {
  for (const client of MCP_SETUP_CLIENTS) {
    expect(matchingClients(client), client).toEqual([client]);
  }
});

it.each([
  ['codex-mcp-client', 'codex'],
  ['cursor-vscode', 'cursor'],
  ['Grok Build', 'cursor'],
  ['Grok Build CLI', 'grok'],
  ['Visual Studio Code', 'vscode'],
  ['gemini-cli-mcp-client', 'gemini'],
  ['windsurf-client', 'windsurf'],
  ['antigravity-client', 'antigravity'],
  ['copilot-cli', 'copilot'],
  ['@cline/core', 'cline'],
  ['qwen-code-mcp-client', 'qwen'],
  ['qwen-code', 'qwen'],
  ['amp-mcp-client', 'amp'],
  ['codewhale-tui', 'codewhale'],
  ['continue-client', 'continue'],
  ['continue-cli-client', 'continue'],
  ['coco-mcp-client', 'cortex'],
  ['factory-cli', 'factory'],
  ['gjc-coding-agent', 'gajae'],
  ['gitlab-language-server', 'gitlab-duo'],
  ['kimi-code', 'kimi'],
  ['mimocode', 'mimo'],
  ['omp-coding-agent', 'omp'],
  ['tabnine-cli-mcp-client', 'tabnine'],
  ['goose-cli', 'goose'],
  ['goose-desktop', 'goose'],
  ['hermes-agent', 'hermes'],
  ['augment-mcp-client', 'auggie'],
  ['hermes-mcp-client', 'auggie'],
  ['junie-client', 'junie'],
  ['mavis-local-runtime-mcp', 'minimax-code'],
  ['compass-cli', 'nova'],
])('recognizes the reported name %s only as %s', (name, client) => {
  expect(matchingClients(name)).toEqual([client]);
});

it.each([
  ['grok-shell-', 'grok'],
  ['qwen-cli-mcp-client-', 'qwen'],
])('matches %s only with a Crystal server name', (prefix, client) => {
  for (const server of ['crystal', 'crystal-dev-3211', 'crystal-dev-wabc123']) {
    expect(matchingClients(prefix + server)).toEqual([client]);
  }
  for (const other of [
    '',
    'example',
    'crystalline',
    'crystal-',
    'crystal/app',
  ]) {
    expect(matchingClients(prefix + other)).toEqual([]);
  }
});

it.each([
  'not-codex',
  'opencode-mcp-client',
  'Visual Studio Code - Insiders',
  'Code - OSS',
  'github-copilot-developer', // Shared by older Copilot CLI and other hosts.
  'mcp-use',
  'pi-mcp-crystal', // Both Pi and Kimchi can use the Pi adapter.
  'proxy-client-handler',
  'claude-ai',
  'mcp',
])('leaves ambiguous or unrelated names like %s separate', (name) => {
  expect(matchingClients(name)).toEqual([]);
});
