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
  ];

  it.each(gatedFiles)('%s uses Vite build-kind booleans instead of mode names', (path) => {
    const source = readProductSource(path);

    expect(source).not.toMatch(/env\.MODE|import\.meta\.env\.MODE/);
    expect(source).toMatch(/import\.meta\.env\.(?:DEV|PROD)/);
  });

  it('does not expose MODE through the validated product environment', () => {
    const source = readProductSource('env.ts');

    expect(source).not.toMatch(/\bMODE\b/);
  });
});
