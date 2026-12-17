import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod/v4';
import { mcpToolDescriptor } from '@repo/api-contracts/mcp-host/tool-descriptor';
import {
  buildMcpToolResult,
  type McpExecutionPort,
} from '@repo/api-contracts/mcp-host/relay';
import {
  parseToolInput,
  withEditorMcpTools,
  type EditorMcpTool,
} from '@/features/mcp-host/application/editorMcpTools';
import { callContext } from './_editorToolFixtures';

const Input = z.strictObject({ value: z.number() });
function tool(
  name: string,
  overrides: Partial<EditorMcpTool> = {},
): EditorMcpTool {
  return {
    descriptor: mcpToolDescriptor(name, `${name} tool`, Input, true),
    execute: async (input) =>
      buildMcpToolResult({ echoed: parseToolInput(Input, input).value }),
    ...overrides,
  };
}
function documentPort(): McpExecutionPort & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async execute(name) {
      calls.push(name);
      return name === '__describe'
        ? {
            content: [],
            structuredContent: { tools: [{ name: 'read' }], instructions: 'x' },
          }
        : { content: [{ type: 'text', text: 'document' }] };
    },
    releaseConnection: vi.fn(),
  };
}

describe('withEditorMcpTools', () => {
  it('appends present tools to the catalog and leaves the rest to the document port', async () => {
    const base = documentPort();
    const port = withEditorMcpTools(base, [
      tool('alpha'),
      undefined,
      tool('beta'),
    ]);
    const described = await port.execute('__describe', {}, callContext());
    expect(
      (described.structuredContent!.tools as { name: string }[]).map(
        (t) => t.name,
      ),
    ).toEqual(['read', 'alpha', 'beta']);
    expect(described.structuredContent!.instructions).toBe('x');

    expect(
      await port.execute('alpha', { value: 3 }, callContext()),
    ).toMatchObject({
      structuredContent: { echoed: 3 },
    });
    await port.execute('read', {}, callContext());
    expect(base.calls).toEqual(['__describe', 'read']);
  });

  it('turns a refused input and a thrown error into actionable error results', async () => {
    const port = withEditorMcpTools(documentPort(), [
      tool('alpha'),
      tool('broken', {
        fallbackError: 'broken-failed: try again',
        execute: async () => {
          throw 'not an Error';
        },
      }),
    ]);
    const refused = await port.execute('alpha', { value: 'x' }, callContext());
    expect(refused.isError).toBe(true);
    expect(refused.content[0]).toMatchObject({
      type: 'text',
      text: expect.stringMatching(/^invalid-input: .*value/s),
    });
    expect(await port.execute('broken', {}, callContext())).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'broken-failed: try again' }],
    });
  });

  it('tells every tool and the document port when a connection ends', async () => {
    const base = documentPort();
    const released = vi.fn();
    const port = withEditorMcpTools(base, [
      tool('alpha', {
        releaseConnection: () => {
          throw new Error('bookkeeping failed');
        },
      }),
      tool('beta', { releaseConnection: released }),
    ]);
    await port.releaseConnection!('connection-a');
    expect(released).toHaveBeenCalledWith('connection-a');
    expect(base.releaseConnection).toHaveBeenCalledWith('connection-a');
  });

  it('is the document port itself when no tool is present', () => {
    const base = documentPort();
    expect(withEditorMcpTools(base, [undefined])).toBe(base);
  });
});
