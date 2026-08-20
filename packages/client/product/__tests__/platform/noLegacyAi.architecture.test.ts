import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string =>
  readFileSync(new URL(path, import.meta.url), 'utf8');
const exists = (path: string): boolean =>
  existsSync(new URL(path, import.meta.url));

describe('legacy AI architecture boundary', () => {
  it('contains no reachable ACP, MCP editor bridge, or render-agent host', () => {
    expect(read('../../src/platform/ClientHost.ts')).not.toContain(
      'AgentProcessHost',
    );
    expect(
      read('../../../../../apps/native/src/host/createNativeHost.ts'),
    ).not.toContain('agentProcess');
    expect(
      read('../../../../../apps/native/src-tauri/src/lib.rs'),
    ).not.toContain('acp_agent');
    expect(read('../../package.json')).not.toContain('@repo/ai-mcp');
  });

  it('has no glaze-ai workspace or product integration', () => {
    expect(read('../../../../../.gitmodules')).not.toContain('glaze-ai');
    expect(exists('../../../../../.private/glaze-ai')).toBe(false);
    expect(exists('../../../../../packages/ai')).toBe(false);
    expect(exists('../../../../../packages/ai-mcp')).toBe(false);
    expect(read('../../../../../scripts/links.manifest.sh')).not.toContain(
      'glaze-ai',
    );
    expect(read('../../package.json')).not.toContain('@repo/ai');
    expect(read('../../../../../apps/native/package.json')).not.toContain(
      '@repo/ai',
    );
    expect(read('../../../../../apps/web/package.json')).not.toContain(
      '@repo/ai',
    );
  });
});
