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

describe('withinPixelBudget', () => {
  it('is unbounded when no pixel limit is declared', () => {
    expect(withinPixelBudget(plan(), 100_000, 100_000)).toBe(true);
  });

  it('accounts for the device scale (surface = bounds × scale in each axis)', () => {
    // 100×100 at scale 2 → 200×200 = 40 000 device pixels.
    const p = plan({ scale: 2, limits: { maxPixels: 40_000 } });
    expect(withinPixelBudget(p, 100, 100)).toBe(true);
    expect(withinPixelBudget(p, 101, 100)).toBe(false);
  });

  it('rejects a request over the pixel ceiling', () => {
    const p = plan({ scale: 1, limits: { maxPixels: 1_000_000 } });
    expect(withinPixelBudget(p, 2000, 2000)).toBe(false);
  });
});

describe('withinByteBudget', () => {
  it('is unbounded when no byte limit is declared', () => {
    expect(withinByteBudget(plan(), Number.MAX_SAFE_INTEGER)).toBe(true);
  });

  it('accepts at the ceiling and rejects above it', () => {
    const p = plan({ limits: { maxBytes: 1024 } });
    expect(withinByteBudget(p, 1024)).toBe(true);
    expect(withinByteBudget(p, 1025)).toBe(false);
  });
});

describe('ExportPlan shape', () => {
  it('is a plain data contract — the AbortSignal + limits are optional seams', () => {
    const controller = new AbortController();
    const p: ExportPlan = plan({
      format: 'pdf',
      scale: 2,
      contentsOnly: false,
      transparentBackground: false,
      limits: { maxBytes: 10, maxPixels: 20, maxMs: 30 },
      signal: controller.signal,
    });
    expect(p.format).toBe('pdf');
    expect(p.limits).toEqual({ maxBytes: 10, maxPixels: 20, maxMs: 30 });
    expect(p.signal).toBe(controller.signal);
  });
});
