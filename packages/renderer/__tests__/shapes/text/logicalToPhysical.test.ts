import { describe, it, expect } from 'vitest';
import { logicalToPhysical } from '../../../src/shapes/text/logicalToPhysical';

describe('logicalToPhysical', () => {
  it('identity for horizontal-tb + ltr', () => {
    const result = logicalToPhysical({
      inlineStart: 10,
      blockStart: 20,
      inlineSize: 100,
      blockSize: 16,
      writingMode: 'horizontal-tb',
      containerInlineSize: 200,
    });
    expect(result).toEqual({ x: 10, y: 20, width: 100, height: 16 });
  });

  it('uses default ltr direction when omitted', () => {
    const result = logicalToPhysical({
      inlineStart: 0,
      blockStart: 0,
      inlineSize: 50,
      blockSize: 10,
      writingMode: 'horizontal-tb',
      containerInlineSize: 100,
    });
    expect(result.x).toBe(0);
  });

  it('throws for future writing modes', () => {
    expect(() =>
      logicalToPhysical({
        // @ts-expect-error — testing future mode rejection
        writingMode: 'vertical-rl',
        inlineStart: 0,
        blockStart: 0,
        inlineSize: 10,
        blockSize: 10,
        containerInlineSize: 100,
      }),
    ).toThrow();
  });
});
