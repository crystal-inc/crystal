import { describe, expect, it } from 'vitest';
import { createColorStop } from '../src';

describe('createColorStop', () => {

  it('retains an explicit imported identity', () => {
    expect(createColorStop({
      id: 'imported-stop',
      position: 0,
      color: { r: 0, g: 0, b: 0, a: 1 },
    }).id).toBe('imported-stop');
  });
});
