import { describe, expect, it, vi } from 'vitest';

import {
  CANDIDATE_RENDER_LIMITS,
  isCandidateDimensionWithinLimits,
  isCandidateOutputBytesWithinLimits,
  isCandidatePixelCountWithinLimits,
  isCandidateRootCountWithinLimits,
  isCandidateResourceBudgetWithinLimits,
  isCandidateScaleWithinLimits,
  isCandidateScaledDimensionWithinLimits,
  isCandidateScaledPixelCountWithinLimits,
  isCandidateWallTimeWithinLimits,
} from '../../src';

function createHostileNumber(): {
  value: object;
  valueOf: ReturnType<typeof vi.fn>;
  toPrimitive: ReturnType<typeof vi.fn>;
} {
  const valueOf = vi.fn(() => {
    throw new Error('valueOf must not run');
  });
  const toPrimitive = vi.fn(() => {
    throw new Error('Symbol.toPrimitive must not run');
  });

  return {
    value: { valueOf, [Symbol.toPrimitive]: toPrimitive },
    valueOf,
    toPrimitive,
  };
}

describe('CANDIDATE_RENDER_LIMITS', () => {
  it('freezes the exact candidate envelope so a widened or mutable policy cannot bypass preflight', () => {
    expect(CANDIDATE_RENDER_LIMITS).toEqual({
      maxNodes: 10_000,
      maxRoots: 32,
      maxScale: 8,
      maxDimension: 8_192,
      maxWorldDimension: 1_048_576,
      maxPixels: 64_000_000,
      maxOutputBytes: 64 * 1024 * 1024,
      maxResources: 512,
      maxInputResourceBytes: 64 * 1024 * 1024,
      minWallTimeMs: 1,
      defaultWallTimeMs: 10_000,
      maxWallTimeMs: 30_000,
    });
    expect(Object.isFrozen(CANDIDATE_RENDER_LIMITS)).toBe(true);
    expect(CANDIDATE_RENDER_LIMITS.defaultWallTimeMs).toBeGreaterThanOrEqual(1);
    expect(CANDIDATE_RENDER_LIMITS.defaultWallTimeMs).toBeLessThanOrEqual(30_000);
  });
});

describe('isCandidateResourceBudgetWithinLimits', () => {
  it('accepts an empty bundle and each exact independent maximum so zero-based inclusive budgets work', () => {
    expect(isCandidateResourceBudgetWithinLimits(0, 0)).toBe(true);
    expect(isCandidateResourceBudgetWithinLimits(512, 0)).toBe(true);
    expect(isCandidateResourceBudgetWithinLimits(0, 67_108_864)).toBe(true);
    expect(isCandidateResourceBudgetWithinLimits(512, 67_108_864)).toBe(true);
  });

  it('rejects invalid resource counts independently while valid zero bytes cannot conceal them', () => {
    for (const count of [-1, 513, Number.NaN, Infinity, -Infinity]) {
      expect(isCandidateResourceBudgetWithinLimits(count, 0)).toBe(false);
    }
  });

  it('rejects invalid aggregate input bytes independently while a valid zero count cannot conceal them', () => {
    for (const bytes of [-1, 67_108_865, Number.NaN, Infinity, -Infinity]) {
      expect(isCandidateResourceBudgetWithinLimits(0, bytes)).toBe(false);
    }
  });

  it('rejects fractional resource counts and bytes independently so aggregates are never rounded', () => {
    expect(isCandidateResourceBudgetWithinLimits(0.5, 0)).toBe(false);
    expect(isCandidateResourceBudgetWithinLimits(0, 0.5)).toBe(false);
  });

  it('rejects hostile objects in either aggregate position without coercion', () => {
    const hostileCount = createHostileNumber();
    const hostileBytes = createHostileNumber();

    expect(isCandidateResourceBudgetWithinLimits(hostileCount.value as never, 0)).toBe(false);
    expect(isCandidateResourceBudgetWithinLimits(0, hostileBytes.value as never)).toBe(false);
    expect(hostileCount.valueOf).not.toHaveBeenCalled();
    expect(hostileCount.toPrimitive).not.toHaveBeenCalled();
    expect(hostileBytes.valueOf).not.toHaveBeenCalled();
    expect(hostileBytes.toPrimitive).not.toHaveBeenCalled();
  });
});

describe('isCandidateScaledPixelCountWithinLimits', () => {
  it('accepts an exact 64M scaled factorization and rejects one scaled row above it', () => {
    expect(isCandidateScaledPixelCountWithinLimits(1_000, 1_000, 8)).toBe(true);
    expect(isCandidateScaledPixelCountWithinLimits(1_000, 1_000.125, 8)).toBe(false);
  });

  it('rejects an over-limit width even when a subnormal height makes scaled area look safe', () => {
    expect(
      isCandidateScaledPixelCountWithinLimits(8_192.000000000002, Number.MIN_VALUE, 1),
    ).toBe(false);
  });

  it('rejects an invalid scale even when two subnormal axes underflow scaled area', () => {
    for (const scale of [0, -1, 8.000000000000002, Number.NaN, Infinity, -Infinity]) {
      expect(
        isCandidateScaledPixelCountWithinLimits(Number.MIN_VALUE, Number.MIN_VALUE, scale),
      ).toBe(false);
    }
  });

  it('rejects a huge height even when a subnormal width prevents a product overflow signal', () => {
    expect(
      isCandidateScaledPixelCountWithinLimits(Number.MIN_VALUE, Number.MAX_VALUE, 1),
    ).toBe(false);
  });

  it('accepts a subnormal axis in a passing scaled aggregate without rounding it down to zero', () => {
    expect(isCandidateScaledPixelCountWithinLimits(Number.MIN_VALUE, 8_192, 1)).toBe(true);
  });

  it('rejects Number.MAX_VALUE times Number.MAX_VALUE before a scaled product can overflow', () => {
    expect(isCandidateScaledPixelCountWithinLimits(Number.MAX_VALUE, Number.MAX_VALUE, 8)).toBe(
      false,
    );
  });

  it('rejects invalid width and height classes independently under a valid scale', () => {
    for (const value of [0, -1, 8_192.000000000002, Number.NaN, Infinity, -Infinity]) {
      expect(isCandidateScaledPixelCountWithinLimits(value, 1, 1)).toBe(false);
      expect(isCandidateScaledPixelCountWithinLimits(1, value, 1)).toBe(false);
    }
  });
});

describe('isCandidateScaledDimensionWithinLimits', () => {
  it('bounds the device pixels a world axis becomes, so a tall page at a small scale is admitted', () => {
    // A 1440 × 9000 page drawn 2000 px tall.
    const scale = 2000 / 9000;
    expect(isCandidateScaledDimensionWithinLimits(9_000, scale)).toBe(true);
    expect(isCandidateScaledPixelCountWithinLimits(1_440, 9_000, scale)).toBe(true);
    // The same page at 1× is 9000 device px tall: refused.
    expect(isCandidateScaledDimensionWithinLimits(9_000, 1)).toBe(false);
    expect(isCandidateScaledPixelCountWithinLimits(1_440, 9_000, 1)).toBe(false);
  });

  it('accepts an exact scaled axis ceiling and rejects the next representable product above it', () => {
    expect(isCandidateScaledDimensionWithinLimits(1_024, 8)).toBe(true);
    expect(isCandidateScaledDimensionWithinLimits(1_024.0000000000002, 8)).toBe(false);
  });

  it('rejects a huge base dimension even when a subnormal scale makes the product look safe', () => {
    expect(isCandidateScaledDimensionWithinLimits(Number.MAX_VALUE, Number.MIN_VALUE)).toBe(false);
  });

  it('rejects an invalid scale even when a subnormal dimension makes the product look safe', () => {
    for (const scale of [0, -1, 8.000000000000002, Number.NaN, Infinity, -Infinity]) {
      expect(isCandidateScaledDimensionWithinLimits(Number.MIN_VALUE, scale)).toBe(false);
    }
  });

  it('rejects every invalid base-dimension class independently of a tiny valid scale', () => {
    for (const dimension of [0, -1, 1_048_576.0000000002, Number.NaN, Infinity, -Infinity]) {
      expect(isCandidateScaledDimensionWithinLimits(dimension, Number.MIN_VALUE)).toBe(false);
    }
  });

  it('accepts a subnormal base dimension at maximum scale without treating it as zero', () => {
    expect(isCandidateScaledDimensionWithinLimits(Number.MIN_VALUE, 8)).toBe(true);
  });
});

describe('isCandidatePixelCountWithinLimits', () => {
  it('accepts an exact 64M factorization and rejects one row above it so the aggregate cap is inclusive', () => {
    expect(isCandidatePixelCountWithinLimits(8_000, 8_000)).toBe(true);
    expect(isCandidatePixelCountWithinLimits(8_000, 8_001)).toBe(false);
  });

  it('rejects an over-limit width even when a compensating tiny height makes aggregate pixels look safe', () => {
    expect(isCandidatePixelCountWithinLimits(8_192.000000000002, 0.5)).toBe(false);
  });

  it('rejects a huge over-limit height even when a subnormal width prevents aggregate overflow', () => {
    expect(isCandidatePixelCountWithinLimits(Number.MIN_VALUE, Number.MAX_VALUE)).toBe(false);
  });

  it('accepts a subnormal axis in a passing raw aggregate without rounding it down to zero', () => {
    expect(isCandidatePixelCountWithinLimits(Number.MIN_VALUE, 8_192)).toBe(true);
  });

  it('rejects Number.MAX_VALUE times Number.MAX_VALUE before the raw product can overflow', () => {
    expect(isCandidatePixelCountWithinLimits(Number.MAX_VALUE, Number.MAX_VALUE)).toBe(false);
  });

  it('rejects invalid axes independently so zero, negative, and non-finite values cannot hide', () => {
    for (const value of [0, -1, Number.NaN, Infinity, -Infinity]) {
      expect(isCandidatePixelCountWithinLimits(value, 1)).toBe(false);
      expect(isCandidatePixelCountWithinLimits(1, value)).toBe(false);
    }
  });
});

describe('isCandidateRootCountWithinLimits', () => {
  it('accepts one root and the exact root ceiling so an inclusive positive selection is preserved', () => {
    expect(isCandidateRootCountWithinLimits(1)).toBe(true);
    expect(isCandidateRootCountWithinLimits(32)).toBe(true);
  });

  it('rejects non-positive, over-ceiling, and non-finite root counts before traversal', () => {
    for (const value of [0, -1, 33, Number.NaN, Infinity, -Infinity]) {
      expect(isCandidateRootCountWithinLimits(value)).toBe(false);
    }
  });

  it('rejects fractional root counts so selection cardinality is never rounded or coerced', () => {
    expect(isCandidateRootCountWithinLimits(1.5)).toBe(false);
    expect(isCandidateRootCountWithinLimits(31.5)).toBe(false);
  });

  it('rejects hostile root-count objects without coercion so caller code cannot execute', () => {
    const hostile = createHostileNumber();

    expect(isCandidateRootCountWithinLimits(hostile.value as never)).toBe(false);
    expect(hostile.valueOf).not.toHaveBeenCalled();
    expect(hostile.toPrimitive).not.toHaveBeenCalled();
  });
});

describe('isCandidateOutputBytesWithinLimits', () => {
  it('accepts one byte and the exact output ceiling so an inclusive positive byte range is preserved', () => {
    expect(isCandidateOutputBytesWithinLimits(1)).toBe(true);
    expect(isCandidateOutputBytesWithinLimits(67_108_864)).toBe(true);
  });

  it('rejects non-positive, over-ceiling, and non-finite output byte counts before encoding allocation', () => {
    for (const value of [0, -1, 67_108_865, Number.NaN, Infinity, -Infinity]) {
      expect(isCandidateOutputBytesWithinLimits(value)).toBe(false);
    }
  });

  it('rejects fractional output byte counts so encoded length is never rounded or coerced', () => {
    expect(isCandidateOutputBytesWithinLimits(1.5)).toBe(false);
    expect(isCandidateOutputBytesWithinLimits(67_108_863.5)).toBe(false);
  });

  it('rejects hostile output-byte objects without coercion so caller code cannot execute', () => {
    const hostile = createHostileNumber();

    expect(isCandidateOutputBytesWithinLimits(hostile.value as never)).toBe(false);
    expect(hostile.valueOf).not.toHaveBeenCalled();
    expect(hostile.toPrimitive).not.toHaveBeenCalled();
  });
});

describe('isCandidateWallTimeWithinLimits', () => {
  it('accepts the exact minimum, default, and maximum so the declared deadline range stays inclusive', () => {
    expect(isCandidateWallTimeWithinLimits(1)).toBe(true);
    expect(isCandidateWallTimeWithinLimits(10_000)).toBe(true);
    expect(isCandidateWallTimeWithinLimits(30_000)).toBe(true);
  });

  it('rejects zero and negative wall times so a request cannot claim an already-exhausted budget', () => {
    expect(isCandidateWallTimeWithinLimits(0)).toBe(false);
    expect(isCandidateWallTimeWithinLimits(-1)).toBe(false);
  });

  it('rejects non-finite, below-minimum, and next-representable-over-maximum wall times', () => {
    expect(isCandidateWallTimeWithinLimits(0.5)).toBe(false);
    expect(isCandidateWallTimeWithinLimits(30_000.000000000004)).toBe(false);
    expect(isCandidateWallTimeWithinLimits(Number.NaN)).toBe(false);
    expect(isCandidateWallTimeWithinLimits(Infinity)).toBe(false);
    expect(isCandidateWallTimeWithinLimits(-Infinity)).toBe(false);
  });

  it('accepts fractional milliseconds inside the range so valid sub-millisecond budgets are preserved', () => {
    expect(isCandidateWallTimeWithinLimits(1.5)).toBe(true);
    expect(isCandidateWallTimeWithinLimits(29_999.5)).toBe(true);
  });

  it('rejects hostile wall-time objects without coercion so caller code cannot execute at the trust boundary', () => {
    const hostile = createHostileNumber();

    expect(isCandidateWallTimeWithinLimits(hostile.value as never)).toBe(false);
    expect(hostile.valueOf).not.toHaveBeenCalled();
    expect(hostile.toPrimitive).not.toHaveBeenCalled();
  });
});

describe('isCandidateDimensionWithinLimits', () => {
  it('accepts ordinary and maximum dimensions so an inclusive per-axis range is not narrowed', () => {
    expect(isCandidateDimensionWithinLimits(1)).toBe(true);
    expect(isCandidateDimensionWithinLimits(8_192)).toBe(true);
  });

  it('rejects zero and negative dimensions so degenerate axes cannot reach allocation', () => {
    expect(isCandidateDimensionWithinLimits(0)).toBe(false);
    expect(isCandidateDimensionWithinLimits(-0.5)).toBe(false);
  });

  it('rejects non-finite and next-representable-over-maximum dimensions so the axis cap cannot leak', () => {
    expect(isCandidateDimensionWithinLimits(8_192.000000000002)).toBe(false);
    expect(isCandidateDimensionWithinLimits(Number.NaN)).toBe(false);
    expect(isCandidateDimensionWithinLimits(Infinity)).toBe(false);
    expect(isCandidateDimensionWithinLimits(-Infinity)).toBe(false);
  });

  it('accepts fractional dimensions so subpixel bounds remain renderable', () => {
    expect(isCandidateDimensionWithinLimits(Number.MIN_VALUE)).toBe(true);
    expect(isCandidateDimensionWithinLimits(0.5)).toBe(true);
    expect(isCandidateDimensionWithinLimits(8_191.5)).toBe(true);
  });

  it('rejects hostile dimension objects without coercion so caller code cannot execute at the trust boundary', () => {
    const hostile = createHostileNumber();

    expect(isCandidateDimensionWithinLimits(hostile.value as never)).toBe(false);
    expect(hostile.valueOf).not.toHaveBeenCalled();
    expect(hostile.toPrimitive).not.toHaveBeenCalled();
  });
});

describe('isCandidateScaleWithinLimits', () => {
  it('accepts ordinary and maximum scales so an inclusive range is not narrowed', () => {
    expect(isCandidateScaleWithinLimits(1)).toBe(true);
    expect(isCandidateScaleWithinLimits(8)).toBe(true);
  });

  it('rejects zero and negative scales so non-positive surfaces cannot reach allocation', () => {
    expect(isCandidateScaleWithinLimits(0)).toBe(false);
    expect(isCandidateScaleWithinLimits(-0.5)).toBe(false);
  });

  it('rejects non-finite and next-representable-over-maximum scales so the upper bound cannot leak', () => {
    expect(isCandidateScaleWithinLimits(8.000000000000002)).toBe(false);
    expect(isCandidateScaleWithinLimits(Number.NaN)).toBe(false);
    expect(isCandidateScaleWithinLimits(Infinity)).toBe(false);
    expect(isCandidateScaleWithinLimits(-Infinity)).toBe(false);
  });

  it('accepts fractional scales so valid downsampling is not mistaken for an integer-only axis', () => {
    expect(isCandidateScaleWithinLimits(Number.MIN_VALUE)).toBe(true);
    expect(isCandidateScaleWithinLimits(0.5)).toBe(true);
    expect(isCandidateScaleWithinLimits(7.5)).toBe(true);
  });

  it('rejects hostile scale objects without coercion so caller code cannot execute at the trust boundary', () => {
    const hostile = createHostileNumber();

    expect(isCandidateScaleWithinLimits(hostile.value as never)).toBe(false);
    expect(hostile.valueOf).not.toHaveBeenCalled();
    expect(hostile.toPrimitive).not.toHaveBeenCalled();
  });
});

describe('candidate limit trust-boundary regressions', () => {
  it('rejects a hostile value in every numeric argument position without invoking coercion', () => {
    const cases: ReadonlyArray<readonly [string, (value: never) => boolean]> = [
      ['scale', (value) => isCandidateScaleWithinLimits(value)],
      ['dimension', (value) => isCandidateDimensionWithinLimits(value)],
      ['outputBytes', (value) => isCandidateOutputBytesWithinLimits(value)],
      ['rootCount', (value) => isCandidateRootCountWithinLimits(value)],
      ['raw width', (value) => isCandidatePixelCountWithinLimits(value, 1)],
      ['raw height', (value) => isCandidatePixelCountWithinLimits(1, value)],
      ['scaled dimension', (value) => isCandidateScaledDimensionWithinLimits(value, 1)],
      ['scaled-dimension scale', (value) => isCandidateScaledDimensionWithinLimits(1, value)],
      ['scaled-pixel width', (value) => isCandidateScaledPixelCountWithinLimits(value, 1, 1)],
      ['scaled-pixel height', (value) => isCandidateScaledPixelCountWithinLimits(1, value, 1)],
      ['scaled-pixel scale', (value) => isCandidateScaledPixelCountWithinLimits(1, 1, value)],
      ['wall time', (value) => isCandidateWallTimeWithinLimits(value)],
      ['resource count', (value) => isCandidateResourceBudgetWithinLimits(value, 0)],
      ['resource bytes', (value) => isCandidateResourceBudgetWithinLimits(0, value)],
    ];

    for (const [name, invoke] of cases) {
      const hostile = createHostileNumber();

      expect(invoke(hostile.value as never), name).toBe(false);
      expect(hostile.valueOf, `${name} valueOf`).not.toHaveBeenCalled();
      expect(hostile.toPrimitive, `${name} Symbol.toPrimitive`).not.toHaveBeenCalled();
    }
  });

  it('returns deterministic results without mutating the frozen policy or frozen input record', () => {
    const input = Object.freeze({
      scale: 0.5,
      dimension: 0.5,
      outputBytes: 1_024,
      roots: 2,
      width: 1_000,
      height: 1_000,
      wallTimeMs: 1.5,
      resources: 0,
      resourceBytes: 0,
    });
    const before = { ...input };
    const evaluate = (): readonly boolean[] => [
      isCandidateScaleWithinLimits(input.scale),
      isCandidateDimensionWithinLimits(input.dimension),
      isCandidateOutputBytesWithinLimits(input.outputBytes),
      isCandidateRootCountWithinLimits(input.roots),
      isCandidatePixelCountWithinLimits(input.width, input.height),
      isCandidateScaledDimensionWithinLimits(input.dimension, input.scale),
      isCandidateScaledPixelCountWithinLimits(input.width, input.height, input.scale),
      isCandidateWallTimeWithinLimits(input.wallTimeMs),
      isCandidateResourceBudgetWithinLimits(input.resources, input.resourceBytes),
    ];

    expect(evaluate()).toEqual([true, true, true, true, true, true, true, true, true]);
    expect(evaluate()).toEqual([true, true, true, true, true, true, true, true, true]);
    expect(input).toEqual(before);
    expect(Object.isFrozen(input)).toBe(true);
    expect(Object.isFrozen(CANDIDATE_RENDER_LIMITS)).toBe(true);
  });
});
