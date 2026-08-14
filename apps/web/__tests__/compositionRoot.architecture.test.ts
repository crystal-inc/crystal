import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8');
const productCompositionSource = readFileSync(
  join(process.cwd(), 'src/productComposition.ts'),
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
});
