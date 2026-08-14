import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8');
const productCompositionSource = readFileSync(
  join(process.cwd(), 'src/productComposition.ts'),
  'utf8',
);
const packageJson = JSON.parse(
  readFileSync(join(process.cwd(), 'package.json'), 'utf8'),
) as { scripts: Record<string, string> };
const sliceExportWorkflow = readFileSync(
  join(process.cwd(), '../../.github/workflows/slice-export-browser.yml'),
  'utf8',
);

describe('web composition root', () => {
  it('imports the product and installs the web host before rendering', () => {
    expect(source).toContain("from '@repo/product/ProductApp'");
    expect(source).toContain('installClientHost(createWebHost())');
    expect(source.indexOf('installClientHost(createWebHost())')).toBeLessThan(
      source.indexOf('createRoot('),
    );
    expect(source).toContain('composition={webProductComposition}');
  });

  it('owns a typed product composition even before web-only screens exist', () => {
    expect(productCompositionSource).toContain(
      'import type { ProductComposition }',
    );
    expect(productCompositionSource).toContain('satisfies ProductComposition');
    expect(productCompositionSource).toMatch(/screens:\s*\{\s*\}/);
  });

  it('prepares the render-core WASM artifact before web startup commands', () => {
    expect(packageJson.scripts['prepare:wasm']).toBe(
      'pnpm --filter @repo/render-core ensure:wasm',
    );
    expect(packageJson.scripts['prepare:web']).toBe(
      'bash ../../scripts/ensure-links.sh && pnpm prepare:wasm',
    );
    for (const lifecycle of [
      'predev',
      'prebuild',
      'prebuild:e2e',
      'pretest:e2e',
      'pretest:gates',
    ]) {
      expect(packageJson.scripts[lifecycle]).toBe('pnpm prepare:web');
    }
    expect(packageJson.scripts.dev).toBe('vite');
    expect(packageJson.scripts.build).toBe('tsc -b && vite build');
    expect(packageJson.scripts['build:e2e']).toBe(
      'tsc -b && vite build --mode e2e',
    );
  });

  it('runs the Slice browser export gate through the WASM-preparing package lifecycle', () => {
    expect(packageJson.scripts['pretest:slice-export-browser']).toBe(
      'pnpm prepare:web',
    );
    expect(packageJson.scripts['test:slice-export-browser']).toBe(
      'playwright test e2e/slice-region-export.spec.ts --project=chromium',
    );
    expect(sliceExportWorkflow).toMatch(
      /\n\s+run: pnpm --filter web test:slice-export-browser\n/,
    );
    expect(sliceExportWorkflow).not.toMatch(/\n\s+paths:\n/);
  });
});
