/**
 * Round-trip + structure invariants for `logicalToPhysical` /
 * `physicalToLogical`. For `horizontal-tb + ltr` (the only mode shipped) the
 * map is the identity — these properties keep that promise explicit so a
 * future RTL/vertical implementation can't quietly break it.
 */
import { describe } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import {
  logicalToPhysical,
  physicalToLogical,
} from '../../../../src/shapes/text/logicalToPhysical';

const arbCoord = fc.float({
  min: Math.fround(-1000),
  max: Math.fround(1000),
  noNaN: true,
  noDefaultInfinity: true,
});

const arbPositive = fc.float({
  min: Math.fround(0),
  max: Math.fround(1000),
  noNaN: true,
  noDefaultInfinity: true,
});

describe('logicalToPhysical / physicalToLogical — round-trip invariants', () => {
  it.prop([arbCoord, arbCoord])(
    'physicalToLogical → logicalToPhysical recovers the same x/y',
    (x, y) => {
      const logical = physicalToLogical({
        x,
        y,
        writingMode: 'horizontal-tb',
        containerInlineSize: 200,
      });
      const physical = logicalToPhysical({
        ...logical,
        inlineSize: 1,
        blockSize: 1,
        writingMode: 'horizontal-tb',
        containerInlineSize: 200,
      });
      return Math.abs(physical.x - x) < 1e-6 && Math.abs(physical.y - y) < 1e-6;
    },
  );

  it.prop([arbPositive, arbPositive, arbPositive, arbPositive])(
    'logicalToPhysical → physicalToLogical recovers the same inlineStart/blockStart',
    (inlineStart, blockStart, inlineSize, blockSize) => {
      const physical = logicalToPhysical({
        inlineStart,
        blockStart,
        inlineSize,
        blockSize,
        writingMode: 'horizontal-tb',
        containerInlineSize: 200,
      });
      const logical = physicalToLogical({
        x: physical.x,
        y: physical.y,
        writingMode: 'horizontal-tb',
        containerInlineSize: 200,
      });
      return (
        Math.abs(logical.inlineStart - inlineStart) < 1e-6 &&
        Math.abs(logical.blockStart - blockStart) < 1e-6
      );
    },
  );

  it.prop([arbPositive, arbPositive, arbPositive, arbPositive])(
    'logicalToPhysical preserves size — width === inlineSize, height === blockSize',
    (inlineStart, blockStart, inlineSize, blockSize) => {
      const physical = logicalToPhysical({
        inlineStart,
        blockStart,
        inlineSize,
        blockSize,
        writingMode: 'horizontal-tb',
        containerInlineSize: 200,
      });
      return physical.width === inlineSize && physical.height === blockSize;
    },
  );

  it.prop([arbCoord, arbCoord])(
    'physicalToLogical never throws for horizontal-tb + ltr',
    (x, y) => {
      try {
        physicalToLogical({
          x,
          y,
          writingMode: 'horizontal-tb',
          containerInlineSize: 200,
        });
        return true;
      } catch {
        return false;
      }
    },
  );
});
