import { describe, it, expect } from 'vitest';
import { convertConstraints } from '@/features/figma-import/convertConstraints';
import type { FigmaNodeChange } from '@/features/figma-import/parseFigFile';
import type {
  ImportWarning,
  PushWarning,
} from '@/features/figma-import/importWarnings';

const nc = (h?: string, v?: string): FigmaNodeChange =>
  ({ horizontalConstraint: h, verticalConstraint: v }) as FigmaNodeChange;

function collector(): { push: PushWarning; warnings: ImportWarning[] } {
  const warnings: ImportWarning[] = [];
  return {
    warnings,
    push: (feature, reason, nodeId) =>
      warnings.push({ feature, reason, nodeId }),
  };
}

describe('convertConstraints', () => {
  it('preserves authored axes, defaults an omitted axis and skips the default component', () => {
    expect(convertConstraints(nc('MAX', 'CENTER'))).toEqual({
      horizontal: 'max',
      vertical: 'center',
    });
    expect(convertConstraints(nc('STRETCH', 'SCALE'))).toEqual({
      horizontal: 'stretch',
      vertical: 'scale',
    });
    expect(convertConstraints(nc('MIN', 'MAX'))).toEqual({
      horizontal: 'min',
      vertical: 'max',
    });
    expect(convertConstraints(nc('MAX', undefined))).toEqual({
      horizontal: 'max',
      vertical: 'min',
    });
    expect(convertConstraints(nc('MIN', 'MIN'))).toBeNull();
    expect(convertConstraints(nc(undefined, undefined))).toBeNull();
  });

  it('an unknown enum falls back to min AND pushes a lossy-report entry', () => {
    const { push, warnings } = collector();
    const out = convertConstraints(nc('WEIRD', 'MAX'), push);
    expect(out).toEqual({ horizontal: 'min', vertical: 'max' });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.feature).toBe('Constraints');
    expect(warnings[0]!.reason).toContain('WEIRD');
  });
});
