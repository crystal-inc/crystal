import { describe, it, expect } from 'vitest';
import { convertLayout } from '@/features/figma-import/convertLayout';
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
