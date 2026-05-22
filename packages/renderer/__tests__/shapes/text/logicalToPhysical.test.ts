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

describe('logicalToPhysical / physicalToLogical — edge cases', () => {
  it('logicalToPhysical preserves zero-size rects', () => {
    const result = logicalToPhysical({
      inlineStart: 10,
      blockStart: 20,
      inlineSize: 0,
      blockSize: 0,
      writingMode: 'horizontal-tb',
      containerInlineSize: 200,
    });
    expect(result).toEqual({ x: 10, y: 20, width: 0, height: 0 });
  });

  it('logicalToPhysical handles negative offsets (caret outside content)', () => {
    const result = logicalToPhysical({
      inlineStart: -10,
      blockStart: -20,
      inlineSize: 5,
      blockSize: 5,
      writingMode: 'horizontal-tb',
      containerInlineSize: 200,
    });
    expect(result.x).toBe(-10);
    expect(result.y).toBe(-20);
  });

  it('physicalToLogical handles negative input coords', () => {
    const result = physicalToLogical({
      x: -50,
      y: -25,
      writingMode: 'horizontal-tb',
      containerInlineSize: 200,
    });
    expect(result.inlineStart).toBe(-50);
    expect(result.blockStart).toBe(-25);
  });

  it('logicalToPhysical does not depend on containerInlineSize for horizontal-tb', () => {
    // Identity map — containerInlineSize is only used for future RTL flips.
    const a = logicalToPhysical({
      inlineStart: 10,
      blockStart: 0,
      inlineSize: 1,
      blockSize: 1,
      writingMode: 'horizontal-tb',
      containerInlineSize: 100,
    });
    const b = logicalToPhysical({
      inlineStart: 10,
      blockStart: 0,
      inlineSize: 1,
      blockSize: 1,
      writingMode: 'horizontal-tb',
      containerInlineSize: 1_000_000,
    });
    expect(a).toEqual(b);
  });

  it('round-trips with size preservation: logical → physical → logical', () => {
    const physical = logicalToPhysical({
      inlineStart: 7.5,
      blockStart: 12.25,
      inlineSize: 33.3,
      blockSize: 19.7,
      writingMode: 'horizontal-tb',
      containerInlineSize: 200,
    });
    const logical = physicalToLogical({
      x: physical.x,
      y: physical.y,
      writingMode: 'horizontal-tb',
      containerInlineSize: 200,
    });
    expect(logical.inlineStart).toBe(7.5);
    expect(logical.blockStart).toBe(12.25);
    expect(physical.width).toBe(33.3);
    expect(physical.height).toBe(19.7);
  });
});
