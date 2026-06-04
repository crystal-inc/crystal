import { describe, it, expect } from 'vitest';
import type { LayoutBox } from '@/features/editor/core/ai-layouts/validateLayout';
import { validateLayout } from '@/features/editor/core/ai-layouts/validateLayout';

const box = (x: number, y: number, width: number, height: number): LayoutBox => ({ x, y, width, height });

describe('validateLayout', () => {
  it('passes a clean layout — exactly the expected ids, none escaping top/left', () => {
    const bounds = new Map<string, LayoutBox>([
      ['a', box(0, 0, 100, 40)],
      ['b', box(0, 50, 100, 40)],
    ]);
    expect(validateLayout(bounds, new Set(['a', 'b']))).toEqual({ ok: true, errors: [] });
  });

  it('flags a missing id — expected but absent from bounds', () => {
    const bounds = new Map<string, LayoutBox>([['a', box(0, 0, 100, 40)]]);
    const result = validateLayout(bounds, new Set(['a', 'b']));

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
    const result = validateLayout(bounds, new Set(['a']));

    expect(result.ok).toBe(false);
    const extra = result.errors.filter((e) => e.kind === 'extra');
    expect(extra).toHaveLength(1);
    expect(extra[0].ids).toEqual(['z']);
    expect(result.errors).toHaveLength(1);
  });

  it('flags a TOP/LEFT escape (negative coordinate), listing all offenders in one error', () => {
    const bounds = new Map<string, LayoutBox>([
      ['ok', box(0, 0, 50, 50)],
      ['left', box(-20, 0, 100, 40)], // x < 0 — escaped off the left edge
      ['up', box(0, -10, 40, 50)], // y < 0 — escaped off the top edge
    ]);
    const result = validateLayout(bounds, new Set(['ok', 'left', 'up']));

    expect(result.ok).toBe(false);
    const oob = result.errors.filter((e) => e.kind === 'out-of-bounds');
    expect(oob).toHaveLength(1);
    expect(new Set(oob[0].ids)).toEqual(new Set(['left', 'up']));
    expect(result.errors).toHaveLength(1);
  });

  it('ALLOWS right/bottom overflow — a scroll peek, not an error', () => {
    const bounds = new Map<string, LayoutBox>([
      ['visible', box(0, 0, 200, 40)],
      ['peek', box(380, 0, 100, 40)], // far past the right edge — a horizontal scroll row
      ['below', box(0, 1200, 100, 40)], // far past the bottom — a vertically-scrolling body
    ]);
    expect(
      validateLayout(bounds, new Set(['visible', 'peek', 'below'])),
    ).toEqual({ ok: true, errors: [] });
  });

  it('tolerates a sub-pixel negative within EPS', () => {
    const bounds = new Map<string, LayoutBox>([
      ['a', box(-0.3, -0.3, 100, 40)], // just shy of 0, within EPS
    ]);
    expect(validateLayout(bounds, new Set(['a']))).toEqual({ ok: true, errors: [] });
  });

  it('reports multiple violation kinds simultaneously', () => {
    const bounds = new Map<string, LayoutBox>([
      ['a', box(0, 0, 100, 40)],
      ['extra', box(0, 50, 100, 40)], // not expected
      ['oob', box(-50, 0, 50, 50)], // escaped off the left
    ]);
    // 'missing' is expected but never placed
    const result = validateLayout(bounds, new Set(['a', 'missing', 'oob']));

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
    expect(validateLayout(bounds, new Set(['a', 'b']))).toEqual({ ok: true, errors: [] });
  });
});
