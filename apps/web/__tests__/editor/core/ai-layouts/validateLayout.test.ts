import { describe, it, expect } from 'vitest';
import type { LayoutBox } from '@/features/editor/core/ai-layouts/validateLayout';
import { validateLayout } from '@/features/editor/core/ai-layouts/validateLayout';

const box = (x: number, y: number, width: number, height: number): LayoutBox => ({ x, y, width, height });

describe('validateLayout', () => {
  it('passes a clean layout — exactly the expected ids, all in-bounds', () => {
    const bounds = new Map<string, LayoutBox>([
      ['a', box(0, 0, 100, 40)],
      ['b', box(0, 50, 100, 40)],
    ]);
    const result = validateLayout(bounds, new Set(['a', 'b']), 200, 200);
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it('flags a missing id — expected but absent from bounds', () => {
    const bounds = new Map<string, LayoutBox>([['a', box(0, 0, 100, 40)]]);
    const result = validateLayout(bounds, new Set(['a', 'b']), 200, 200);

    expect(result.ok).toBe(false);
    const missing = result.errors.filter((e) => e.kind === 'missing');
    expect(missing).toHaveLength(1);
    expect(missing[0].ids).toEqual(['b']);
    // no other error kinds
    expect(result.errors).toHaveLength(1);
  });

  it('flags an extra id — present in bounds but not expected', () => {
    const bounds = new Map<string, LayoutBox>([
      ['a', box(0, 0, 100, 40)],
      ['z', box(0, 50, 100, 40)],
    ]);
    const result = validateLayout(bounds, new Set(['a']), 200, 200);

    expect(result.ok).toBe(false);
    const extra = result.errors.filter((e) => e.kind === 'extra');
    expect(extra).toHaveLength(1);
    expect(extra[0].ids).toEqual(['z']);
    expect(result.errors).toHaveLength(1);
  });

  it('flags out-of-bounds boxes in a single error listing all offenders', () => {
    const bounds = new Map<string, LayoutBox>([
      ['ok', box(0, 0, 50, 50)],
      ['wide', box(150, 0, 100, 40)], // x+width = 250 > 200
      ['high', box(0, 160, 40, 50)], // y+height = 210 > 200 — clear of 'ok' so the only error is out-of-bounds
    ]);
    const result = validateLayout(bounds, new Set(['ok', 'wide', 'high']), 200, 200);

    expect(result.ok).toBe(false);
    const oob = result.errors.filter((e) => e.kind === 'out-of-bounds');
    expect(oob).toHaveLength(1);
    expect(new Set(oob[0].ids)).toEqual(new Set(['wide', 'high']));
    expect(result.errors).toHaveLength(1);
  });

  it('tolerates sub-pixel overflow within EPS', () => {
    const bounds = new Map<string, LayoutBox>([
      ['a', box(0, 0, 200.3, 40)], // x+width = 200.3, frameW = 200, within EPS
    ]);
    const result = validateLayout(bounds, new Set(['a']), 200, 200);
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it('reports multiple violation kinds simultaneously', () => {
    const bounds = new Map<string, LayoutBox>([
      ['a', box(0, 0, 100, 40)],
      ['extra', box(0, 50, 100, 40)], // not expected
      ['oob', box(300, 0, 50, 50)], // out of bounds
    ]);
    // 'missing' is expected but never placed
    const result = validateLayout(bounds, new Set(['a', 'missing', 'oob']), 200, 200);

    expect(result.ok).toBe(false);
    const kinds = new Set(result.errors.map((e) => e.kind));
    expect(kinds).toEqual(new Set(['missing', 'extra', 'out-of-bounds']));
    expect(result.errors.find((e) => e.kind === 'missing')!.ids).toEqual(['missing']);
    expect(result.errors.find((e) => e.kind === 'extra')!.ids).toEqual(['extra']);
    expect(result.errors.find((e) => e.kind === 'out-of-bounds')!.ids).toEqual(['oob']);
  });

  it('does not flag overlapping boxes — Yoga flex never overlaps, so no overlap check', () => {
    const bounds = new Map<string, LayoutBox>([
      ['a', box(0, 0, 100, 100)],
      ['b', box(50, 50, 100, 100)], // geometrically overlaps a, but validateLayout no longer checks
    ]);
    const result = validateLayout(bounds, new Set(['a', 'b']), 200, 200);
    expect(result).toEqual({ ok: true, errors: [] });
  });
});
