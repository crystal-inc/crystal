import { describe, expect, it } from 'vitest';
import type { EffectType } from '@repo/paint';
import type {
  MaterializedToken,
  TokenId,
  TokenType,
} from '@repo/engine/tokens';
import type { EffectiveTokenEntry } from '@/features/tokens/panel/domain/effectiveTokens';
import {
  buildTokenTableSections,
  compareTokenPaths,
  tokenRowKeys,
} from '@/features/tokens/panel/table/domain/tokenTableRows';

function entry(
  path: string,
  type: TokenType = 'color',
  source = '#000000ff',
): EffectiveTokenEntry {
  const token = {
    id: `id:${path}` as TokenId,
    setId: 'core',
    path,
    name: path,
    type,
    value: { type, source },
  } as MaterializedToken;
  return {
    token,
    setId: 'core',
    setName: 'Core',
    applicable: true,
    inactiveReason: null,
    shadowedBy: null,
  };
}

function effectEntry(path: string, type: EffectType): EffectiveTokenEntry {
  const base = entry(path, 'effect');
  return {
    ...base,
    token: {
      ...base.token,
      value: {
        type: 'effect',
        parts:
          type === 'blur' || type === 'backgroundBlur'
            ? { type, radius: '8' }
            : {
                type,
                radius: '8',
                color: '#000000ff',
                x: '0',
                y: '4',
                spread: '0',
              },
      },
    },
  };
}

function shape(sections: ReturnType<typeof buildTokenTableSections>) {
  return sections.map((section) => ({
    type: section.type,
    rows: section.rows.map((row) =>
      row.kind === 'heading' ? `# ${row.prefix}` : row.entry.token.path,
    ),
  }));
}

describe('buildTokenTableSections', () => {
  it('orders resolved effect kinds inside each existing path group without changing headings', () => {
    const target = effectEntry('theme.effect', 'dropShadow').token;
    const sections = buildTokenTableSections(
      [
        effectEntry('z.deep.background', 'backgroundBlur'),
        effectEntry('a.blur', 'blur'),
        effectEntry('root-blur', 'blur'),
        effectEntry('z.deep.shadow.10', 'dropShadow'),
        effectEntry('z.deep.inner', 'innerShadow'),
        effectEntry('root-shadow', 'dropShadow'),
        effectEntry('z.deep.shadow.2', 'dropShadow'),
        entry('a.z-alias', 'effect', '{theme.effect}'),
        entry('a.a-missing', 'effect', '{missing.effect}'),
      ],
      '',
      new Map([[target.path, target]]),
    );
    expect(shape(sections)).toEqual([
      {
        type: 'effect',
        rows: [
          'root-shadow',
          'root-blur',
          '# a',
          'a.z-alias',
          'a.blur',
          'a.a-missing',
          '# z.deep',
          'z.deep.inner',
          'z.deep.background',
          '# z.deep.shadow',
          'z.deep.shadow.2',
          'z.deep.shadow.10',
        ],
      },
    ]);
    expect(tokenRowKeys(sections)).toEqual([
      'id:root-shadow',
      'id:root-blur',
      'id:a.z-alias',
      'id:a.blur',
      'id:a.a-missing',
      'id:z.deep.inner',
      'id:z.deep.background',
      'id:z.deep.shadow.2',
      'id:z.deep.shadow.10',
    ]);
  });

  it('builds ordered sections, heading rows, and keyboard keys from the same table', () => {
    const sections = buildTokenTableSections(
      [
        entry('space.10', 'spacing', '40'),
        entry('base', 'spacing', '16'),
        entry('brand.primary'),
        entry('ink'),
        entry('brand.tone.500'),
        entry('brand'),
        entry('space.2', 'spacing', '8'),
      ],
      '',
    );
    expect(shape(sections)).toEqual([
      {
        type: 'color',
        rows: [
          'brand',
          'ink',
          '# brand',
          'brand.primary',
          '# brand.tone',
          'brand.tone.500',
        ],
      },
      { type: 'spacing', rows: ['base', '# space', 'space.2', 'space.10'] },
    ]);
    expect(sections.map((section) => section.count)).toEqual([4, 3]);
    const [color] = sections;
    expect(color!.rows[0]).toMatchObject({ kind: 'token', key: 'id:brand' });
    expect(color!.rows[2]).toMatchObject({ kind: 'heading', prefix: 'brand' });
    expect(tokenRowKeys(sections)).toEqual([
      'id:brand',
      'id:ink',
      'id:brand.primary',
      'id:brand.tone.500',
      'id:base',
      'id:space.2',
      'id:space.10',
    ]);
  });

  it('filters by the search query before grouping', () => {
    const sections = buildTokenTableSections(
      [entry('brand.primary'), entry('space.md', 'spacing', '16')],
      'BRAND',
    );
    expect(shape(sections)).toEqual([
      { type: 'color', rows: ['# brand', 'brand.primary'] },
    ]);
  });

  it('groups paths that differ only by case under distinct, unique headings', () => {
    const sections = buildTokenTableSections(
      [entry('Brand.a'), entry('brand.b'), entry('Brand.c')],
      '',
    );
    expect(shape(sections)).toEqual([
      {
        type: 'color',
        rows: ['# Brand', 'Brand.a', 'Brand.c', '# brand', 'brand.b'],
      },
    ]);
    const keys = sections[0]!.rows.map((row) => row.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('compareTokenPaths', () => {
  it('puts a shallower parent path before its deeper sibling paths', () => {
    expect(compareTokenPaths('brand.x', 'brand.tone.x')).toBeLessThan(0);
    expect(compareTokenPaths('z', 'a.b')).toBeLessThan(0);
  });
});
