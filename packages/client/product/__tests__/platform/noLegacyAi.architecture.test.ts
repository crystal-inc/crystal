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

  it('has no legacy AI workspace or product integration', () => {
    expect(read('../../../../../.gitmodules')).not.toContain('glaze-ai');
    expect(read('../../../../../.gitmodules')).not.toContain('crystal-ai');
    expect(exists('../../../../../.private/glaze-ai')).toBe(false);
    expect(exists('../../../../../.private/crystal-ai')).toBe(false);
    expect(exists('../../../../../packages/ai')).toBe(false);
    expect(exists('../../../../../packages/ai-mcp')).toBe(false);
    expect(read('../../../../../scripts/links.manifest.sh')).not.toContain(
      'glaze-ai',
    );
    expect(read('../../../../../scripts/links.manifest.sh')).not.toContain(
      'crystal-ai',
    );
    expect(read('../../package.json')).not.toContain('@repo/ai');
    expect(read('../../../../../apps/native/package.json')).not.toContain(
      '@repo/ai',
    );
    expect(read('../../../../../apps/web/package.json')).not.toContain(
      '@repo/ai',
    );
  });

  it('has no active legacy AI automation or contributor instruction', () => {
    expect(exists('../../../../../.github/workflows/notify-ai.yml')).toBe(
      false,
    );
    expect(
      exists('../../../../../.github/workflows/bump-ai-submodule.yml'),
    ).toBe(false);

    for (const path of [
      '../../../../../README.md',
      '../../../../../.github/workflows/contract-drift.yml',
      '../../../../../.github/workflows/bump-server-submodule.yml',
      '../../../../../.github/workflows/notify-server.yml',
      '../../../../../.oneagent/instructions.md',
      '../../../../../.oneagent/rules/packages-workspace-architecture.md',
      '../../../../../packages/workspace/README.md',
      '../../../../../packages/renderer/src/core/PresenceProvider.ts',
    ]) {
      expect(read(path), path).not.toMatch(
        /(?:glaze|crystal)-ai|@repo\/ai(?:-mcp)?|AI preview bridge|apps\/web preview consumer/,
      );
    }
  });

  it('has no legacy AI or dev-panel marker in active root configuration', () => {
    for (const path of [
      '../../../../../package.json',
      '../../../../../turbo.json',
      '../../../../../pnpm-workspace.yaml',
    ]) {
      expect(read(path), path).not.toMatch(
        /(?:glaze|crystal)-ai|@repo\/ai(?:-mcp)?|VITE_AI_DEV_PANEL|CRYSTAL_DEV_AI_EXPERIMENTS/,
      );
    }
  });
});
