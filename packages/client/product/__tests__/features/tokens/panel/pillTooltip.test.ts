import { describe, expect, it } from 'vitest';
import { pillTooltip } from '@/features/tokens/panel/domain/pillTooltip';

describe('pillTooltip', () => {
  it('reads path, value, resolution and Set', () => {
    expect(
      pillTooltip({
        path: 'brand.primary',
        sourceText: '{palette.blue.600}',
        result: { kind: 'Resolved', value: { r: 0, g: 0, b: 1, a: 1 } },
        setName: 'acme-colors',
        inactiveReason: null,
        shadowedBy: null,
      }).split('\n'),
    ).toEqual([
      'brand.primary',
      'Value: {palette.blue.600}',
      'Resolved: #0000ffff',
      'Set: acme-colors',
    ]);
  });

  it('omits a resolution line that repeats a literal', () => {
    const lines = pillTooltip({
      path: 'space.md',
      sourceText: '16',
      result: { kind: 'Resolved', value: 16 },
      setName: 'core',
      inactiveReason: null,
      shadowedBy: null,
    }).split('\n');
    expect(lines).toEqual(['space.md', 'Value: 16', 'Set: core']);
  });

  it('names why a pill is unresolved, shadowed or inert', () => {
    const lines = pillTooltip({
      path: 'text.link',
      sourceText: '{missing}',
      result: { kind: 'Missing', path: 'missing' },
      setName: 'old',
      inactiveReason: 'set-disabled',
      shadowedBy: 'brand',
    }).split('\n');
    expect(lines).toContain('Resolved: unresolved — missing “missing”');
    expect(lines).toContain('Overridden by set “brand”');
    expect(lines).toContain(
      "Set “old” is disabled — this token can't be applied",
    );
  });
});
