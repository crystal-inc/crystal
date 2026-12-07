import { describe, it, expect } from 'vitest';
import {
  logicalToPhysical,
  physicalToLogical,
} from '../../../src/shapes/text/logicalToPhysical';

describe('horizontal text coordinates', () => {
  it('keeps negative coordinates and a zero-size rectangle unchanged', () => {
    expect(
      logicalToPhysical({
        inlineStart: -10,
        blockStart: -20,
        inlineSize: 0,
        blockSize: 0,
        writingMode: 'horizontal-tb',
        containerInlineSize: 200,
      }),
    ).toEqual({ x: -10, y: -20, width: 0, height: 0 });
    expect(
      physicalToLogical({
        x: -50,
        y: -25,
        writingMode: 'horizontal-tb',
        containerInlineSize: 200,
      }),
    ).toEqual({ inlineStart: -50, blockStart: -25 });
  });

  it('uses exact default coordinates under different container sizes', () => {
    const rect = {
      inlineStart: 7.5,
      blockStart: 12.25,
      inlineSize: 33.3,
      blockSize: 19.7,
      writingMode: 'horizontal-tb',
    } as const;
    for (const containerInlineSize of [100, 1_000_000]) {
      const physical = logicalToPhysical({ ...rect, containerInlineSize });
      expect(physical).toEqual({ x: 7.5, y: 12.25, width: 33.3, height: 19.7 });
      expect(
        physicalToLogical({
          x: physical.x,
          y: physical.y,
          writingMode: 'horizontal-tb',
          containerInlineSize,
        }),
      ).toEqual({ inlineStart: 7.5, blockStart: 12.25 });
    }
  });

  it('rejects vertical output coordinates', () => {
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
  it('rejects vertical input coordinates', () => {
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
