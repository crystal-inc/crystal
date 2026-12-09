import { describe, expect, it } from 'vitest';
import type { ValueSource } from '@repo/engine/nodes';
import { bindingTargetKey } from '@repo/engine/tokens';
import {
  compositeBindingPath,
  typographyOverrides,
} from '@/features/editor/core/values/binding';

const textKey = (
  field: 'fontSize' | 'fontFamily' | 'lineHeight' | 'paragraphSpacing',
) => bindingTargetKey({ kind: 'text', field });

function styleEntries(
  path: string,
  fields: readonly ('fontSize' | 'fontFamily' | 'lineHeight')[],
) {
  return Object.fromEntries(
    fields.map((field) => [
      textKey(field),
      { source: `{${path}}`, subField: field },
    ]),
  ) as Record<string, ValueSource>;
}

describe('compositeBindingPath', () => {
  it('finds the Typography Token from any of its part entries', () => {
    expect(
      compositeBindingPath(
        styleEntries('type.heading', ['fontSize', 'fontFamily']),
        'text.typography',
      ),
    ).toBe('type.heading');
  });

  it('ignores atomic entries and the entries of another composite', () => {
    const sources: Record<string, ValueSource> = {
      [textKey('fontSize')]: { source: '{size.md}' },
      [bindingTargetKey({ kind: 'stroke', strokeKey: 's1', field: 'width' })]: {
        source: '{stroke.hairline}',
        subField: 'width',
      },
    };
    expect(compositeBindingPath(sources, 'text.typography')).toBeNull();
    expect(compositeBindingPath(sources, 'border.all')).toBe('stroke.hairline');
    expect(
      compositeBindingPath(
        { 'not-a-key': { source: '{x}', subField: 'x' } },
        'text.typography',
      ),
    ).toBeNull();
  });
});

describe('typographyOverrides', () => {
  const defined = new Set(['fontFamily', 'fontSize', 'lineHeight']);

  it("flags a part the Token defines once its entry is gone or no longer the style's", () => {
    const sources = {
      ...styleEntries('type.heading', ['fontFamily']),
      [textKey('lineHeight')]: { source: '{space.lg}' },
    };
    expect([...typographyOverrides(sources, defined)].sort()).toEqual([
      'fontSize',
      'lineHeight',
    ]);
  });

  it('ignores parts the Token does not define', () => {
    const sources = styleEntries('type.heading', [
      'fontFamily',
      'fontSize',
      'lineHeight',
    ]);
    expect(typographyOverrides(sources, defined).size).toBe(0);
    expect(typographyOverrides({}, new Set()).size).toBe(0);
  });
});
