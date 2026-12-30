import { describe, expect, it } from 'vitest';
import { previewCommandOf } from '@/features/code-link/application/previewCommand';

const project = (pkg: object, extra: Record<string, string> = {}) =>
  new Map([['package.json', JSON.stringify(pkg)], ...Object.entries(extra)]);

describe('previewCommandOf', () => {
  it('runs the script a developer would: dev, else start', () => {
    expect(
      previewCommandOf(
        project({ scripts: { dev: 'vite', start: 'node server' } }),
      ),
    ).toBe('npm run dev');
    expect(
      previewCommandOf(project({ scripts: { start: 'next start' } })),
    ).toBe('npm run start');
  });

  it('uses the package manager the project declares', () => {
    expect(
      previewCommandOf(
        project({ packageManager: 'pnpm@9.15.9', scripts: { dev: 'vite' } }),
      ),
    ).toBe('pnpm run dev');
    expect(
      previewCommandOf(
        project({ packageManager: 'yarn@4.1.0', scripts: { dev: 'vite' } }),
      ),
    ).toBe('yarn run dev');
    expect(
      previewCommandOf(
        project({ scripts: { dev: 'vite' } }, { 'bun.lock': '{}' }),
      ),
    ).toBe('bun run dev');
  });

  it('says nothing when the project does not say how it runs', () => {
    expect(previewCommandOf(new Map())).toBeNull();
    expect(
      previewCommandOf(project({ scripts: { build: 'vite build' } })),
    ).toBeNull();
    expect(
      previewCommandOf(new Map([['package.json', '{ not json']])),
    ).toBeNull();
  });
});
