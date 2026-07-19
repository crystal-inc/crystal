import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  join(process.cwd(), 'src/main.tsx'),
  'utf8',
);

describe('native composition root', () => {
  it('imports the product and installs the native host before rendering', () => {
    expect(source).toContain("from '@repo/product/ProductApp'");
    expect(source).toContain('installClientHost(createNativeHost({ os: nativeOs }))');
    expect(
      source.indexOf('installClientHost(createNativeHost({ os: nativeOs }))'),
    ).toBeLessThan(source.indexOf('createRoot('));
  });
});
