import { describe, expect, it } from 'vitest';
import nativeViteConfig from '../../vite.config';

describe('native Vite runtime dependency boundary', () => {
  it('deduplicates React singletons across linked workspace packages', () => {
    expect(nativeViteConfig).not.toBeTypeOf('function');
    if (typeof nativeViteConfig === 'function') {
      throw new Error('Expected a static Vite configuration');
    }

    expect(nativeViteConfig.resolve?.dedupe).toEqual(
      expect.arrayContaining(['react', 'react-dom']),
    );
  });
});
