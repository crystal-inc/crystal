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

  it('retires the unused AI and MCP workspaces and their submodule', () => {
    expect(read('../../../../../.gitmodules')).not.toMatch(
      /(?:glaze|crystal)-ai/,
    );
    expect(exists('../../../../../.private/glaze-ai')).toBe(false);
    expect(exists('../../../../../.private/crystal-ai/packages')).toBe(false);
    expect(exists('../../../../../packages/ai')).toBe(false);
    expect(exists('../../../../../packages/ai-mcp')).toBe(false);
    expect(read('../../../../../scripts/links.manifest.sh')).not.toMatch(
      /(?:glaze|crystal)-ai|packages\/ai/,
    );
    expect(read('../../package.json')).not.toContain('@repo/ai');
    expect(read('../../../../../apps/native/package.json')).not.toContain(
      '@repo/ai',
    );
    expect(read('../../../../../apps/web/package.json')).not.toContain(
      '@repo/ai',
    );
  });

  it('removes retired AI automation and contributor instructions', () => {
    expect(exists('../../../../../.github/workflows/notify-ai.yml')).toBe(
      false,
    );
    expect(
      exists('../../../../../.github/workflows/bump-ai-submodule.yml'),
    ).toBe(false);
    expect(
      read('../../../../../.github/workflows/contract-drift.yml'),
    ).not.toContain('crystal-ai');

    for (const path of [
      '../../../../../README.md',
      '../../../../../.oneagent/instructions.md',
      '../../../../../.oneagent/rules/packages-workspace-architecture.md',
      '../../../../../packages/workspace/README.md',
      '../../../../../packages/renderer/src/core/PresenceProvider.ts',
    ]) {
      expect(read(path), path).not.toMatch(
        /@repo\/ai(?:-mcp)?|AI preview bridge|apps\/web preview consumer/,
      );
    }
  });

  it('does not restore legacy AI runtime dependencies', () => {
    expect(read('../../package.json')).not.toContain('@repo/ai-mcp');
    expect(read('../../../../../apps/native/package.json')).not.toContain(
      '@repo/ai',
    );
    expect(read('../../../../../apps/web/package.json')).not.toContain(
      '@repo/ai',
    );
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
