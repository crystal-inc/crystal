import { describe, it, expect } from 'vitest';
import {
  withinByteBudget,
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

  it('accepts bytes without a limit or at the ceiling and rejects above it', () => {
    expect(withinByteBudget(plan(), Number.MAX_SAFE_INTEGER)).toBe(true);
    const limited = plan({ limits: { maxBytes: 1024 } });
    expect(withinByteBudget(limited, 1024)).toBe(true);
    expect(withinByteBudget(limited, 1025)).toBe(false);
  });
});
