import type { McpServerEntry } from '@repo/api-contracts/mcp-host/client-setup';

/**
 * The most used apps, by name, then `other`: any app that takes an MCP server by address. The
 * automatic setup covers every supported app; by hand, the common entry fits the rest. Claude's
 * desktop app is not among them, since its settings take only a local command.
 */
export const MANUAL_CLIENTS = [
  'claude-code',
  'codex',
  'cursor',
  'vscode',
  'gemini',
  'antigravity',
  'copilot',
  'other',
] as const;
export type ManualClient = (typeof MANUAL_CLIENTS)[number];

/**
 * How to add Crystal to one app by hand, the way local tools are usually added: one line with the
 * app's own CLI, the entry for its settings file, or — for any other app — the common MCP config
 * entry. Nothing else: no flags beyond what the line needs. Claude Code's line names the user
 * scope, since by default it adds a server to the current folder's project only.
 */
export type ManualInstruction =
  | { readonly kind: 'command'; readonly text: string }
  | { readonly kind: 'file'; readonly path: string; readonly text: string }
  | { readonly kind: 'config'; readonly text: string };

/** POSIX shell quoting: plain words stay as they are, anything else is single-quoted. */
export function shellQuote(value: string): string {
  if (/^[\w@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** The entry an app with no command for it takes in its settings file. */
const settingsEntry = (path: string, entry: object): ManualInstruction => ({
  kind: 'file',
  path,
  text: JSON.stringify(entry, null, 2),
});

export function manualInstruction(
  client: ManualClient,
  { name, url }: Pick<McpServerEntry, 'name' | 'url'>,
): ManualInstruction {
  switch (client) {
    case 'claude-code':
      return {
        kind: 'command',
        text: `claude mcp add --scope user --transport http ${name} ${url}`,
      };
    case 'codex':
      return { kind: 'command', text: `codex mcp add ${name} --url ${url}` };
    case 'cursor':
      return {
        kind: 'command',
        text: `cursor --add-mcp ${shellQuote(JSON.stringify({ name, url }))}`,
      };
    case 'vscode':
      return {
        kind: 'command',
        text: `code --add-mcp ${shellQuote(JSON.stringify({ name, type: 'http', url }))}`,
      };
    case 'gemini':
      return {
        kind: 'command',
        text: `gemini mcp add --transport http ${name} ${url}`,
      };
    case 'antigravity':
      return settingsEntry('~/.gemini/config/mcp_config.json', {
        mcpServers: { [name]: { serverUrl: url } },
      });
    case 'copilot':
      return {
        kind: 'command',
        text: `copilot mcp add --transport http ${name} ${url}`,
      };
    case 'other':
      // The shape most apps read; the caller notes that an app may want another.
      return {
        kind: 'config',
        text: JSON.stringify(
          { mcpServers: { [name]: { type: 'http', url } } },
          null,
          2,
        ),
      };
  }
}
