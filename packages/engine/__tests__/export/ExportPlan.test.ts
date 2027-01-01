import { describe, it, expect } from 'vitest';
import {
  withinByteBudget,
  withinFormatSides,
  withinPixelBudget,
  type ExportPlan,
} from '@repo/engine/export';

function plan(overrides: Partial<ExportPlan> = {}): ExportPlan {
  return {
    format: 'png',
    scale: 1,
    contentsOnly: true,
    transparentBackground: true,
    ...overrides,
  };
}

describe('export budgets', () => {
  it('enforces only a declared pixel limit, after device scaling', () => {
    expect(withinPixelBudget(plan(), 100_000, 100_000)).toBe(true);

    // 100×100 at scale 2 → 200×200 = 40 000 device pixels.
    const scaled = plan({ scale: 2, limits: { maxPixels: 40_000 } });
    expect(withinPixelBudget(scaled, 100, 100)).toBe(true);
    expect(withinPixelBudget(scaled, 101, 100)).toBe(false);

    const unscaled = plan({ scale: 1, limits: { maxPixels: 1_000_000 } });
    expect(withinPixelBudget(unscaled, 2000, 2000)).toBe(false);
  });

  it('knows the longest side a JPG can have, after device scaling', () => {
    const jpg = plan({ format: 'jpg', scale: 2 });
    expect(withinFormatSides(jpg, 1440, 32_767.5)).toBe(true);
    expect(withinFormatSides(jpg, 1440, 32_768)).toBe(false);
    expect(withinFormatSides(plan({ scale: 2 }), 1440, 32_768)).toBe(true);
  });

  it('bounds PNG rows and columns after scaling', () => {
    const png = plan({ scale: 2 });
    expect(withinFormatSides(png, 131_072, 1)).toBe(true);
    expect(withinFormatSides(png, 131_072.5, 1)).toBe(false);
    expect(withinFormatSides(png, 1, 131_072.5)).toBe(false);
  });

  it('accepts bytes without a limit or at the ceiling and rejects above it', () => {
    expect(withinByteBudget(plan(), Number.MAX_SAFE_INTEGER)).toBe(true);
    const limited = plan({ limits: { maxBytes: 1024 } });
    expect(withinByteBudget(limited, 1024)).toBe(true);
    expect(withinByteBudget(limited, 1025)).toBe(false);
  });
});
