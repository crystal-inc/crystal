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
    'features/editor/core/workspace/useBootstrapWorkspace.ts',
    'features/editor/ui/editor/components/CanvasRoot.tsx',
  ];

  it.each(gatedFiles)(
    '%s uses Vite build-kind booleans instead of mode names',
    (path) => {
      const source = readProductSource(path);

      expect(source).not.toMatch(/env\.MODE|import\.meta\.env\.MODE/);
      expect(source).toMatch(/import\.meta\.env\.(?:DEV|PROD)/);
    },
  );

  it('does not expose MODE through the validated product environment', () => {
    const source = readProductSource('env.ts');

    expect(source).not.toMatch(/\bMODE\b/);
  });

  it('keeps the development AI graph behind conditional dynamic imports', () => {
    const app = readProductSource('ProductApp.tsx');
    const bootstrap = readProductSource(
      'features/editor/core/workspace/useBootstrapWorkspace.ts',
    );
    const canvas = readProductSource(
      'features/editor/core/workspace/useCanvasEngine.ts',
    );

    expect(app).not.toMatch(/import\s+['"]@repo\/ai\/experiments['"]/);
    expect(app).not.toMatch(
      /from\s+['"]@repo\/ai\/(?:devPanel|experiments|runtime)/,
    );
    expect(app).toMatch(
      /import\.meta\.env\.DEV\s*\?\s*lazy\s*\(\s*\(\)\s*=>\s*import\(/s,
    );

    expect(bootstrap).not.toMatch(/from\s+['"]@repo\/ai(?:\/runtime)?['"]/);
    expect(bootstrap).toMatch(
      /import\.meta\.env\.DEV[\s\S]*import\(['"]@\/dev\/DevAi['"]\)/,
    );

    expect(canvas).not.toContain('useAiPreviewStore');
  });

  it('keeps the blinded evaluator route behind direct development-only gates', () => {
    const app = readProductSource('ProductApp.tsx');

    expect(app).toMatch(
      /import\.meta\.env\.DEV\s*\?\s*lazy\(\s*\(\)\s*=>\s*import\(\s*['"]@\/features\/frontier-evaluator\/FrontierEvaluatorRoute['"]\s*\)/s,
    );
    expect(app).toMatch(
      /import\.meta\.env\.DEV\s*\?\s*['"]\/dev\/frontier-evaluator['"]\s*:\s*null/s,
    );
    expect(app).not.toMatch(/^import\s+.*frontier-evaluator.*from/m);
  });

  it('keeps development AI behavior reachable in development builds', () => {
    const source = readProductSource('dev/DevAi.tsx');

    expect(source).toContain("import '@repo/ai/experiments'");
    expect(source).toContain('AiDevPanel');
    expect(source).toContain('AutocompleteExperiment');
    expect(source).toContain('startDevAi');
    expect(source).toContain('CRYSTAL_DEV_AI_EXPERIMENTS');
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

    expect(app).toContain("import { EditorDevtools }");
    expect(app).toMatch(
      /import\.meta\.env\.DEV\s*\?\s*<EditorDevtools\s*\/>\s*:\s*null/,
    );
    expect(canvas).not.toContain('EditorDevtools');
    expect(devtools).toContain('className="fixed ');
    expect(devtools).not.toContain('className="absolute ');
  });
});
