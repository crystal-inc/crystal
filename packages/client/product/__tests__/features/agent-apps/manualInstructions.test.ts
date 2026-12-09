import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  MANUAL_CLIENTS,
  manualInstruction,
  shellQuote,
} from '@/features/agent-apps/manualInstructions';

const entry = { name: 'crystal', url: 'http://127.0.0.1:23589/mcp' };

/** The words a POSIX shell reads from a command line. */
function words(line: string): string[] {
  return execFileSync('/bin/sh', ['-c', `printf '%s\\0' ${line}`], {
    encoding: 'utf8',
  })
    .split('\0')
    .slice(0, -1);
}

describe('manual MCP instructions', () => {
  it('give each CLI one line with the address and nothing else', () => {
    expect(manualInstruction('claude-code', entry)).toEqual({
      kind: 'command',
      text: 'claude mcp add --scope user --transport http crystal http://127.0.0.1:23589/mcp',
    });
    expect(manualInstruction('codex', entry)).toEqual({
      kind: 'command',
      text: 'codex mcp add crystal --url http://127.0.0.1:23589/mcp',
    });
    expect(manualInstruction('gemini', entry)).toEqual({
      kind: 'command',
      text: 'gemini mcp add --transport http crystal http://127.0.0.1:23589/mcp',
    });
    for (const text of MANUAL_CLIENTS.flatMap((client) => {
      const instruction = manualInstruction(client, entry);
      return instruction.kind === 'command' ? [instruction.text] : [];
    }))
      expect(text).not.toMatch(/\/Applications|node/);
    // Claude Code alone names a scope: by default it adds a server to one folder only.
    expect(
      MANUAL_CLIENTS.filter((client) => {
        const instruction = manualInstruction(client, entry);
        return (
          instruction.kind === 'command' && instruction.text.includes('--scope')
        );
      }),
    ).toEqual(['claude-code']);
  });

  it('hands Cursor and VS Code a definition their CLI reads back exactly', () => {
    for (const [client, binary, definition] of [
      ['cursor', 'cursor', { name: 'crystal', url: entry.url }],
      ['vscode', 'code', { name: 'crystal', type: 'http', url: entry.url }],
    ] as const) {
      const instruction = manualInstruction(client, entry);
      expect(instruction.kind).toBe('command');
      const [flag, json] = words(instruction.text.replace(`${binary} `, ''));
      expect(flag).toBe('--add-mcp');
      expect(JSON.parse(json!)).toEqual(definition);
    }
  });

  it('gives Antigravity its settings entry and any other app the common config entry', () => {
    const antigravity = manualInstruction('antigravity', entry);
    expect(antigravity).toMatchObject({
      kind: 'file',
      path: '~/.gemini/config/mcp_config.json',
    });
    expect(antigravity.kind === 'file' && JSON.parse(antigravity.text)).toEqual(
      {
        mcpServers: { crystal: { serverUrl: entry.url } },
      },
    );
    const other = manualInstruction('other', entry);
    expect(other).toMatchObject({ kind: 'config' });
    expect(JSON.parse(other.text)).toEqual({
      mcpServers: { crystal: { type: 'http', url: entry.url } },
    });
  });

  it('quotes anything a shell would read differently', () => {
    for (const value of ['plain', "it's", '{"a": "b c"}'])
      expect(words(shellQuote(value))).toEqual([value]);
  });
});
