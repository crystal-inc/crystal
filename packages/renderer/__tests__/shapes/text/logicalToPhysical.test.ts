import { describe, it, expect } from 'vitest';
import {
  logicalToPhysical,
  physicalToLogical,
} from '../../../src/shapes/text/logicalToPhysical';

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

describe('physicalToLogical', () => {
  it('identity for horizontal-tb + ltr', () => {
    const result = physicalToLogical({
      x: 10,
      y: 20,
      writingMode: 'horizontal-tb',
      containerInlineSize: 200,
    });
    expect(result).toEqual({ inlineStart: 10, blockStart: 20 });
  });

  it('uses default ltr direction when omitted', () => {
    const result = physicalToLogical({
      x: 5,
      y: 15,
      writingMode: 'horizontal-tb',
      containerInlineSize: 100,
    });
    expect(result.inlineStart).toBe(5);
  });

  it('round-trips with logicalToPhysical', () => {
    const physical = logicalToPhysical({
      inlineStart: 30,
      blockStart: 40,
      inlineSize: 100,
      blockSize: 16,
      writingMode: 'horizontal-tb',
      containerInlineSize: 200,
    });
    const logical = physicalToLogical({
      x: physical.x,
      y: physical.y,
      writingMode: 'horizontal-tb',
      containerInlineSize: 200,
    });
    expect(logical.inlineStart).toBe(30);
    expect(logical.blockStart).toBe(40);
  });

  it('throws for future writing modes', () => {
    expect(() =>
      physicalToLogical({
        // @ts-expect-error — testing future mode rejection
        writingMode: 'vertical-rl',
        x: 0,
        y: 0,
        containerInlineSize: 100,
      }),
    ).toThrow();
  });
});
