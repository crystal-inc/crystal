import { describe, it, expect } from 'vitest';
import { convertLayout, convertLayoutChild } from '@/features/figma-import/convertLayout';
import type { FigmaNodeChange } from '@/features/figma-import/parseFigFile';

function nc(overrides: Partial<FigmaNodeChange>): FigmaNodeChange {
  return { stackMode: 'HORIZONTAL', ...overrides } as FigmaNodeChange;
}

describe('convertLayout — primary axis distribution', () => {
  it('maps the modern SPACE_BETWEEN token to space-between (was dropped → min)', () => {
    // Figma's `.fig` StackJustify enum gained SPACE_BETWEEN=4 in newer schemas;
    // it is what the UI's "Space between" writes today. Previously unhandled →
    // silently imported as packed `min`.
    expect(convertLayout(nc({ stackPrimaryAlignItems: 'SPACE_BETWEEN' }))?.primaryAxisAlign).toBe('space-between');
  });

  it('maps the legacy SPACE_EVENLY token to space-between (Figma has no CSS space-evenly)', () => {
    // In older `.fig` schemas SPACE_EVENLY=3 is Figma's internal name for the
    // one-and-only distribution mode — visually CSS `space-between`. It must
    // NOT map to our new `space-evenly` (that would add end pads Figma lacks).
    expect(convertLayout(nc({ stackJustify: 'SPACE_EVENLY' }))?.primaryAxisAlign).toBe('space-between');
    expect(convertLayout(nc({ stackPrimaryAlignItems: 'SPACE_EVENLY' }))?.primaryAxisAlign).toBe('space-between');
  });

  it('maps the packed positional modes', () => {
    expect(convertLayout(nc({ stackPrimaryAlignItems: 'MIN' }))?.primaryAxisAlign).toBe('min');
    expect(convertLayout(nc({ stackPrimaryAlignItems: 'CENTER' }))?.primaryAxisAlign).toBe('center');
    expect(convertLayout(nc({ stackPrimaryAlignItems: 'MAX' }))?.primaryAxisAlign).toBe('max');
    expect(convertLayout(nc({}))?.primaryAxisAlign).toBe('min');
  });

  it('returns null when the frame has no auto-layout', () => {
    expect(convertLayout(nc({ stackMode: 'NONE' }))).toBeNull();
    expect(convertLayout(nc({ stackMode: undefined }))).toBeNull();
  });
});

describe('convertLayoutChild — flex-grow', () => {
  it('maps stackChildPrimaryGrow > 0 to a fill child', () => {
    const child = convertLayoutChild(nc({ stackChildPrimaryGrow: 1 }));
    expect(child?.sizingAlongPrimary).toBe('fill');
  });

  it('carries a non-trivial numeric grow weight into primaryGrow (was collapsed to fill)', () => {
    // Figma's public model is binary (0/1), but the .fig float field could carry
    // a fractional weight from a plugin / newer schema — preserve it, don't drop.
    const child = convertLayoutChild(nc({ stackChildPrimaryGrow: 2.5 }));
    expect(child?.sizingAlongPrimary).toBe('fill');
    expect(child?.primaryGrow).toBe(2.5);
  });

  it('leaves primaryGrow undefined for the normal Figma grow=1 (equal-split default)', () => {
    const child = convertLayoutChild(nc({ stackChildPrimaryGrow: 1 }));
    expect(child?.primaryGrow).toBeUndefined();
  });

  it('maps a non-growing child to fixed sizing', () => {
    expect(convertLayoutChild(nc({ stackChildPrimaryGrow: 0 }))).toBeNull();
    expect(convertLayoutChild(nc({}))).toBeNull();
  });

  it('keeps STRETCH cross sizing independent of grow', () => {
    const child = convertLayoutChild(nc({ stackChildAlignSelf: 'STRETCH' }));
    expect(child?.sizingAlongCross).toBe('fill');
    expect(child?.primaryGrow).toBeUndefined();
  });
});

describe('convertLayout — baseline cross-align (L3-baseline)', () => {
  it('maps Figma BASELINE counter-align to our baseline', () => {
    expect(convertLayout(nc({ stackCounterAlignItems: 'BASELINE' }))?.crossAxisAlign).toBe('baseline');
  });

  it('keeps mapping the positional cross-align modes', () => {
    expect(convertLayout(nc({ stackCounterAlignItems: 'MIN' }))?.crossAxisAlign).toBe('min');
    expect(convertLayout(nc({ stackCounterAlignItems: 'CENTER' }))?.crossAxisAlign).toBe('center');
    expect(convertLayout(nc({ stackCounterAlignItems: 'MAX' }))?.crossAxisAlign).toBe('max');
  });
});

describe('convertLayoutChild — min/max sizing (L3-minmax)', () => {
  it('carries Figma min/max width/height 1:1', () => {
    const child = convertLayoutChild(
      nc({ stackChildPrimaryGrow: 1, minWidth: 40, maxWidth: 200, minHeight: 10, maxHeight: 80 }),
    );
    expect(child?.minWidth).toBe(40);
    expect(child?.maxWidth).toBe(200);
    expect(child?.minHeight).toBe(10);
    expect(child?.maxHeight).toBe(80);
  });

  it('treats null clamps as absent (no field)', () => {
    const child = convertLayoutChild(
      nc({ stackChildPrimaryGrow: 1, minWidth: null, maxWidth: null, minHeight: null, maxHeight: null }),
    );
    expect(child?.minWidth).toBeUndefined();
    expect(child?.maxWidth).toBeUndefined();
    expect(child?.minHeight).toBeUndefined();
    expect(child?.maxHeight).toBeUndefined();
  });

  it('persists the component for a fixed/fixed child that only has a clamp', () => {
    // Without the clamp this would be null (all defaults); the clamp forces it.
    const child = convertLayoutChild(nc({ maxWidth: 120 }));
    expect(child).not.toBeNull();
    expect(child?.sizingAlongPrimary).toBe('fixed');
    expect(child?.maxWidth).toBe(120);
  });
});
