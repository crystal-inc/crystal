import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../../../', import.meta.url));
const read = (path: string): string =>
  readFileSync(new URL(path, import.meta.url), 'utf8');
const exists = (path: string): boolean =>
  existsSync(new URL(path, import.meta.url));
const readLink = (path: string): string =>
  readlinkSync(new URL(path, import.meta.url));
const trackedEntry = (path: string): string =>
  execFileSync('git', ['ls-files', '--stage', '--', path], {
    cwd: root,
    encoding: 'utf8',
  }).trim();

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

  it('keeps the crystal-ai workspace wiring without restoring product integration', () => {
    expect(read('../../../../../.gitmodules')).not.toContain('glaze-ai');
    expect(read('../../../../../.gitmodules')).toContain(
      '[submodule ".private/crystal-ai"]',
    );
    expect(read('../../../../../.gitmodules')).toContain(
      'url = git@github.com:crystal-inc/crystal-ai.git',
    );
    expect(exists('../../../../../.private/glaze-ai')).toBe(false);
    expect(trackedEntry('.private/crystal-ai')).toMatch(/^160000 /);
    expect(trackedEntry('packages/ai')).toMatch(/^120000 /);
    expect(trackedEntry('packages/ai-mcp')).toMatch(/^120000 /);
    expect(readLink('../../../../../packages/ai')).toBe(
      '../.private/crystal-ai/packages/ai',
    );
    expect(readLink('../../../../../packages/ai-mcp')).toBe(
      '../.private/crystal-ai/packages/ai-mcp',
    );
    expect(read('../../../../../scripts/links.manifest.sh')).not.toContain(
      'glaze-ai',
    );
    expect(read('../../../../../scripts/links.manifest.sh')).toContain(
      '"packages/ai|../.private/crystal-ai/packages/ai"',
    );
    expect(read('../../../../../scripts/links.manifest.sh')).toContain(
      '"packages/ai-mcp|../.private/crystal-ai/packages/ai-mcp"',
    );
    expect(read('../../package.json')).not.toContain('@repo/ai');
    expect(read('../../../../../apps/native/package.json')).not.toContain(
      '@repo/ai',
    );
    expect(read('../../../../../apps/web/package.json')).not.toContain(
      '@repo/ai',
    );
  });

  it('keeps reciprocal submodule automation without legacy contributor instructions', () => {
    expect(exists('../../../../../.github/workflows/notify-ai.yml')).toBe(true);
    expect(read('../../../../../.github/workflows/notify-ai.yml')).toContain(
      'event-type: crystal-updated',
    );
    expect(
      exists('../../../../../.github/workflows/bump-ai-submodule.yml'),
    ).toBe(true);
    expect(
      read('../../../../../.github/workflows/bump-ai-submodule.yml'),
    ).toContain('types: [crystal-ai-updated]');

    for (const path of [
      '../../../../../README.md',
      '../../../../../.oneagent/instructions.md',
    ]) {
      const documentation = read(path);
      expect(documentation, path).toContain('packages/ai');
      expect(documentation, path).toContain(
        '.github/workflows/bump-ai-submodule.yml',
      );
      expect(documentation, path).toContain(
        '.github/workflows/bump-server-submodule.yml',
      );
      expect(documentation, path).not.toMatch(
        /AI preview bridge|apps\/web preview consumer/,
      );
    }

    for (const path of [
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
