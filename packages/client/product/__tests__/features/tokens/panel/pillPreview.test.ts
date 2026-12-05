import { describe, expect, it } from 'vitest';
import type { ResolutionResult, ResolvedValue } from '@repo/engine/tokens';
import { pillPreview } from '@/features/tokens/panel/domain/pillPreview';

const ok = (value: ResolvedValue): ResolutionResult<ResolvedValue> => ({
  kind: 'Resolved',
  value,
});

describe('pillPreview', () => {
  it('prints number-like values', () => {
    expect(pillPreview('spacing', ok(16))).toEqual({
      kind: 'value',
      text: '16',
    });
    expect(pillPreview('opacity', ok(0.456))).toEqual({
      kind: 'value',
      text: '0.46',
    });
    expect(pillPreview('fontWeight', ok(600))).toEqual({
      kind: 'value',
      text: '600',
    });
  });

  it('clamps a border radius into the pill', () => {
    expect(pillPreview('borderRadius', ok(4))).toEqual({
      kind: 'radius',
      radiusPx: 4,
      text: '4',
    });
    expect(pillPreview('borderRadius', ok(999))).toEqual({
      kind: 'radius',
      radiusPx: 12,
      text: '999',
    });
    expect(pillPreview('borderRadius', ok(-3))).toMatchObject({ radiusPx: 0 });
  });

  it('summarises typography as size / weight', () => {
    expect(
      pillPreview(
        'typography',
        ok({
          fontFamily: 'Inter',
          fontSize: 32,
          fontWeight: 600,
          lineHeight: 40,
          letterSpacing: 0,
        }),
      ),
    ).toEqual({ kind: 'typography', fontWeight: 600, text: '32 / 600' });
  });

  it('identifies all effect kinds with their radius', () => {
    for (const type of [
      'dropShadow',
      'innerShadow',
      'blur',
      'backgroundBlur',
    ] as const) {
      const value =
        type === 'blur' || type === 'backgroundBlur'
          ? { type, radius: 12 }
          : {
              type,
              radius: 12,
              x: 0,
              y: 4,
              spread: 0,
              color: { r: 0, g: 0, b: 0, a: 0.2 },
            };
      expect(pillPreview('effect', ok(value)), type).toEqual({
        kind: 'effect',
        effectType: type,
        text: '12',
      });
    }
  });

  it('shortens long text values', () => {
    expect(pillPreview('fontFamily', ok('Inter Display Condensed'))).toEqual({
      kind: 'value',
      text: 'Inter Displ…',
    });
    expect(pillPreview('boolean', ok(true))).toEqual({
      kind: 'value',
      text: 'true',
    });
  });

  it('previews resolved and missing swatches and scalar values', () => {
    expect(pillPreview('color', ok({ r: 1, g: 0, b: 0, a: 1 }))).toEqual({
      kind: 'swatch',
      color: 'rgba(255, 0, 0, 1)',
    });
    expect(pillPreview('color', { kind: 'Missing', path: 'x' })).toEqual({
      kind: 'unresolved',
      swatch: true,
    });
    expect(pillPreview('spacing', { kind: 'Missing', path: 'x' })).toEqual({
      kind: 'unresolved',
      swatch: false,
    });
    expect(pillPreview('spacing', ok('abc' as unknown as number))).toEqual({
      kind: 'value',
      text: 'abc',
    });
  });
});
