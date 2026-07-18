import { describe, expect, it } from 'vitest';
import webViteConfig from '../../vite.config';

describe('web Vite runtime dependency boundary', () => {
  it('deduplicates React singletons across linked workspace packages', () => {
    expect(webViteConfig).not.toBeTypeOf('function');
    if (typeof webViteConfig === 'function') {
      throw new Error('Expected a static Vite configuration');
    }

    expect(webViteConfig.resolve?.dedupe).toEqual(
      expect.arrayContaining(['react', 'react-dom']),
    );
  });
});
