import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('legacy AI architecture boundary', () => {
  it('contains no reachable ACP, MCP editor bridge, or render-agent host', () => {
    expect(read('../../src/platform/ClientHost.ts')).not.toContain('AgentProcessHost');
    expect(read('../../../../../apps/native/src/host/createNativeHost.ts')).not.toContain(
      'agentProcess',
    );
    expect(read('../../../../../apps/native/src-tauri/src/lib.rs')).not.toContain('acp_agent');
    expect(read('../../package.json')).not.toContain('@repo/ai-mcp');
  });
});
