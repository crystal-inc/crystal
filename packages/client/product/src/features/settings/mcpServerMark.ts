import type { UserMcpServer } from '@repo/api-contracts';

export type McpServerMarkId =
  | 'computer'
  | 'figma'
  | 'github'
  | 'linear'
  | 'node'
  | 'notion'
  | 'openai'
  | 'pencil'
  | 'plug'
  | 'wonder';

const REMOTE_MARKS: ReadonlyMap<string, McpServerMarkId> = new Map([
  ['mcp.figma.com', 'figma'],
  ['api.githubcopilot.com', 'github'],
  ['mcp.linear.app', 'linear'],
  ['mcp.notion.com', 'notion'],
  ['developers.openai.com', 'openai'],
  ['mcp.wonder.so', 'wonder'],
]);

const COMMAND_MARKS: ReadonlyMap<string, McpServerMarkId> = new Map([
  ['computer-use', 'computer'],
  ['github', 'github'],
  ['node_repl', 'node'],
  ['pencil', 'pencil'],
]);

export function mcpServerMarkId({
  name,
  transport,
  host,
}: Pick<UserMcpServer, 'name' | 'transport' | 'host'>): McpServerMarkId {
  return (
    (transport === 'remote'
      ? REMOTE_MARKS.get(host?.toLowerCase() ?? '')
      : COMMAND_MARKS.get(name.toLowerCase())) ?? 'plug'
  );
}
