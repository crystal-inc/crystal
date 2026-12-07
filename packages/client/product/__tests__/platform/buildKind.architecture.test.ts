import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readProductSource = (path: string): string =>
  readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8');

function expectBuildKindBooleans(source: string, path: string): void {
  expect.soft(source, path).not.toMatch(/env\.MODE|import\.meta\.env\.MODE/);
  expect.soft(source, path).toMatch(/import\.meta\.env\.(?:DEV|PROD)/);
}

describe('product build-kind gates', () => {
  it('gates ProductApp and CanvasRoot features at their actual build and runtime boundaries', () => {
    const app = readProductSource('ProductApp.tsx');
    const canvas = readProductSource(
      'features/editor/ui/editor/components/CanvasRoot.tsx',
    );
    const devtools = readProductSource(
      'features/editor/devtools/EditorDevtools.tsx',
    );

    expectBuildKindBooleans(app, 'ProductApp.tsx');
    expect
      .soft(canvas, 'CanvasRoot build mode')
      .not.toMatch(/env\.MODE|import\.meta\.env\.MODE/);
    expect
      .soft(canvas, 'Canvas-only E2E guard')
      .toContain("import.meta.env.VITE_E2E === 'true'");
    expect
      .soft(app, 'Profiler feed must not be loaded eagerly')
      .not.toMatch(/^import .*\/(?:metricsStream|profilerFeed)['"];?$/m);
    expect
      .soft(app, 'Profiler feed URL opt-in')
      .toMatch(
        /URLSearchParams\(window\.location\.search\)[\s\S]*has\(['"]stream['"]\)[\s\S]*import\(\s*['"]@\/features\/editor\/devtools\/tabs\/performance\/profilerFeed['"]\s*\)/,
      );
    expect
      .soft(app, 'ProductApp owns EditorDevtools')
      .toContain('import { EditorDevtools }');
    expect
      .soft(
        app.match(/<EditorDevtools\b/g) ?? [],
        'Product profiler shell count',
      )
      .toHaveLength(1);
    expect
      .soft(app, 'Dev-only runtime provider ancestry')
      .toMatch(
        /import\.meta\.env\.DEV\s*\?\s*\(\s*<ProductAccessProvider\b[^>]*>[\s\S]*?<AgentSessionProvider\b[^>]*>\s*<EditorDevtools(?:\s[^<>]*)?\/>\s*<\/AgentSessionProvider>\s*<\/ProductAccessProvider>\s*\)\s*:\s*null/,
      );
    expect
      .soft(canvas, 'CanvasRoot has no profiler shell')
      .not.toContain('EditorDevtools');
    expect
      .soft(devtools, 'Profiler shell stays fixed')
      .toContain('className="fixed ');
    expect
      .soft(devtools, 'Profiler shell is not positioned in the canvas')
      .not.toContain('className="absolute ');
  });

  it('uses Vite booleans in shared build gates without exposing MODE', () => {
    for (const path of [
      'shared/api/ApiProvider.tsx',
      'features/text-editor/selectionDecoration.ts',
      'features/plugin-host/core/bridge.ts',
    ]) {
      expectBuildKindBooleans(readProductSource(path), path);
    }
    expect(readProductSource('env.ts')).not.toMatch(/\bMODE\b/);
  });

  it('keeps editor chat independent of build kind and ACP dispatch', () => {
    const chat = readProductSource(
      'features/editor/ui/agent-chat/AgentChat.tsx',
    );
    const layout = readProductSource(
      'features/editor/templates/primary/Layout.tsx',
    );
    const workspace = readProductSource(
      'features/editor/templates/primary/WorkSpaceContext.ts',
    );

    expect
      .soft(chat, 'AgentChat ACP permission modal')
      .not.toContain('AcpPermissionModal');
    expect
      .soft(workspace, 'Workspace ACP dispatch')
      .not.toContain('useAcpChat');
    expect
      .soft(layout, 'Canvas workflow build kind')
      .not.toMatch(/import\.meta\.env\.(?:DEV|PROD)/);
    expect
      .soft(chat, 'AgentChat build kind')
      .not.toMatch(/import\.meta\.env\.(?:DEV|PROD)/);
  });
});
