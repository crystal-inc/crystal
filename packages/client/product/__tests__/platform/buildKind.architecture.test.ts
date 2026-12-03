import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readProductSource = (path: string): string =>
  readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8');

describe('product build-kind gates', () => {
  const gatedFiles = [
    'ProductApp.tsx',
    'shared/api/ApiProvider.tsx',
    'features/text-editor/selectionDecoration.ts',
    'features/plugin-host/core/bridge.ts',
  ];

  it.each(gatedFiles)(
    '%s uses Vite build-kind booleans instead of mode names',
    (path) => {
      const source = readProductSource(path);

      expect(source).not.toMatch(/env\.MODE|import\.meta\.env\.MODE/);
      expect(source).toMatch(/import\.meta\.env\.(?:DEV|PROD)/);
    },
  );

  it('keeps canvas-only E2E bridges behind the direct E2E build flag', () => {
    const canvas = readProductSource(
      'features/editor/ui/editor/components/CanvasRoot.tsx',
    );

    expect(canvas).not.toMatch(/env\.MODE|import\.meta\.env\.MODE/);
    expect(canvas).toContain("import.meta.env.VITE_E2E === 'true'");
  });

  it('does not expose MODE through the validated product environment', () => {
    const source = readProductSource('env.ts');

    expect(source).not.toMatch(/\bMODE\b/);
  });

  it('loads the optional profiler feed only when the URL requests it', () => {
    const app = readProductSource('ProductApp.tsx');

    expect(app).not.toMatch(
      /^import .*\/(?:metricsStream|profilerFeed)['"];?$/m,
    );
    expect(app).toMatch(
      /URLSearchParams\(window\.location\.search\)[\s\S]*has\(['"]stream['"]\)[\s\S]*import\(\s*['"]@\/features\/editor\/devtools\/tabs\/performance\/profilerFeed['"]\s*\)/,
    );
  });

  it('owns one development-only profiler shell at the product runtime', () => {
    const app = readProductSource('ProductApp.tsx');
    const canvas = readProductSource(
      'features/editor/ui/editor/components/CanvasRoot.tsx',
    );
    const devtools = readProductSource(
      'features/editor/devtools/EditorDevtools.tsx',
    );

    expect(app).toContain('import { EditorDevtools }');
    // The shell takes the runtime's catalog service as a prop (b8cc22817).
    expect(app.match(/<EditorDevtools\b/g)).toHaveLength(1);
    expect(app).toMatch(
      /import\.meta\.env\.DEV\s*\?\s*\(\s*<ProductAccessProvider\b[^>]*>[\s\S]*?<AgentSessionProvider\b[^>]*>\s*<EditorDevtools\b[^<]*?\/>\s*<\/AgentSessionProvider>\s*<\/ProductAccessProvider>\s*\)\s*:\s*null/,
    );
    expect(canvas).not.toContain('EditorDevtools');
    expect(devtools).toContain('className="fixed ');
    expect(devtools).not.toContain('className="absolute ');
  });

  it('keeps the editor chat dispatch free of ACP dependencies', () => {
    expect(
      readProductSource('features/editor/ui/agent-chat/AgentChat.tsx'),
    ).not.toContain('AcpPermissionModal');
    expect(
      readProductSource(
        'features/editor/templates/primary/WorkSpaceContext.ts',
      ),
    ).not.toContain('useAcpChat');
  });

  it('does not select the agent chat or canvas workflow by build kind', () => {
    const layout = readProductSource(
      'features/editor/templates/primary/Layout.tsx',
    );
    const chat = readProductSource(
      'features/editor/ui/agent-chat/AgentChat.tsx',
    );

    expect(layout).not.toMatch(/import\.meta\.env\.(?:DEV|PROD)/);
    expect(chat).not.toMatch(/import\.meta\.env\.(?:DEV|PROD)/);
  });
});
