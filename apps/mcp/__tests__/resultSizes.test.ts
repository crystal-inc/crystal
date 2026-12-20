import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createMcpServer,
  type DesignMcpRuntime,
} from '../src/registerServer.js';
import { MAX_RESULT_SIZE_CHARS } from '../src/resultSizes.js';

const signal = new AbortController().signal;

/** A relay over tools named like the editor's. */
async function connect(clientName: string) {
  const runtime: DesignMcpRuntime = {
    async describe() {
      return {
        tools: ['read', 'grep', 'edit'].map((name) => ({
          name,
          inputSchema: { type: 'object' as const },
        })),
        instructions: '',
      };
    },
    async call() {
      return { content: [{ type: 'text' as const, text: '{}' }] };
    },
  };
  const server = await createMcpServer(runtime, clientName, signal);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: clientName, version: '1' });
  await client.connect(clientTransport);
  return { client, close: () => client.close() };
}

describe('result sizes', () => {
  it('declares a large result size on the tools that return document pages', async () => {
    const { client, close } = await connect('codex');
    try {
      const { tools } = await client.listTools();
      const size = (name: string) =>
        tools.find((tool) => tool.name === name)?._meta?.[
          'anthropic/maxResultSizeChars'
        ];
      expect(size('read')).toBe(MAX_RESULT_SIZE_CHARS);
      expect(size('grep')).toBe(MAX_RESULT_SIZE_CHARS);
      expect(size('edit')).toBeUndefined();
    } finally {
      await close();
    }
  });
});
