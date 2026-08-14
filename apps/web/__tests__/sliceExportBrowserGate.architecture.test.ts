import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const compositionRootTest = readFileSync(
  join(process.cwd(), '__tests__/compositionRoot.architecture.test.ts'),
  'utf8',
);
const packageJson = JSON.parse(
  readFileSync(join(process.cwd(), 'package.json'), 'utf8'),
) as { scripts: Record<string, string> };
const sliceExportWorkflow = readFileSync(
  join(process.cwd(), '../../.github/workflows/slice-export-browser.yml'),
  'utf8',
);

describe('Slice browser export gate', () => {
  it('keeps its lifecycle and workflow contract out of composition-root ownership', () => {
    expect(compositionRootTest).not.toContain('sliceExportWorkflow');
    expect(compositionRootTest).not.toContain('pretest:slice-export-browser');
  });

  it('prepares render-core WASM before browser startup and Playwright commands', () => {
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

  it('runs the stored-zlib regression through the WASM-preparing lifecycle', () => {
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
