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

  it('flags unintended overlap between two flow boxes (no free ids)', () => {
    const bounds = new Map<string, LayoutBox>([
      ['a', box(0, 0, 100, 100)],
      ['b', box(50, 50, 100, 100)], // overlaps a
    ]);
    const result = validateLayout(bounds, new Set(['a', 'b']), 200, 200);

    expect(result.ok).toBe(false);
    const overlap = result.errors.filter((e) => e.kind === 'overlap');
    expect(overlap).toHaveLength(1);
    expect(new Set(overlap[0].ids)).toEqual(new Set(['a', 'b']));
    expect(result.errors).toHaveLength(1);
  });

  it('does not flag overlap when a free-positioned id is involved', () => {
    const bounds = new Map<string, LayoutBox>([
      ['card', box(0, 0, 100, 100)],
      ['badge', box(50, 50, 100, 100)], // overlaps card — but badge is free-positioned
    ]);
    const result = validateLayout(bounds, new Set(['card', 'badge']), 200, 200, new Set(['badge']));
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it('does not treat edge-touching boxes as overlap', () => {
    const bounds = new Map<string, LayoutBox>([
      ['a', box(0, 0, 100, 40)],
      ['b', box(100, 0, 100, 40)], // b.x === a.x + a.width — shares an edge, no area overlap
    ]);
    const result = validateLayout(bounds, new Set(['a', 'b']), 300, 200);
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it('still flags out-of-bounds for a free-positioned child (free does not exempt OOB)', () => {
    const bounds = new Map<string, LayoutBox>([
      ['free', box(250, 0, 50, 50)], // x = frameW + 50, escapes the frame
    ]);
    const result = validateLayout(bounds, new Set(['free']), 200, 200, new Set(['free']));

    expect(result.ok).toBe(false);
    const oob = result.errors.filter((e) => e.kind === 'out-of-bounds');
    expect(oob).toHaveLength(1);
    expect(oob[0].ids).toEqual(['free']);
    expect(result.errors.some((e) => e.kind === 'overlap')).toBe(false);
  });
});
