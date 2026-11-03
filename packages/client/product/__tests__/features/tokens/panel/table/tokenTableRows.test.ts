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
import { TOKEN_TYPE_CATALOG } from '@/features/tokens/shared/domain/tokenTypeGroups';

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

  it('lists root tokens first, then each parent path under one heading', () => {
    const sections = buildTokenTableSections(
      [
        entry('brand.primary'),
        entry('ink'),
        entry('brand.tone.500'),
        entry('brand'),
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
    ]);
  });

  it('keeps a token whose path equals a group prefix a root row', () => {
    const rows = buildTokenTableSections(
      [entry('brand.primary'), entry('brand')],
      '',
    )[0]!.rows;
    expect(rows[0]).toMatchObject({ kind: 'token', key: 'id:brand' });
    expect(rows[1]).toMatchObject({ kind: 'heading', prefix: 'brand' });
  });

  it('orders numerically inside a parent path', () => {
    const rows = buildTokenTableSections(
      [entry('space.10', 'spacing', '40'), entry('space.2', 'spacing', '8')],
      '',
    )[0]!.rows;
    expect(
      rows.map((row) =>
        row.kind === 'token' ? row.entry.token.path : row.prefix,
      ),
    ).toEqual(['space', 'space.2', 'space.10']);
  });

  it('splits by registry type in registry order and counts tokens', () => {
    const sections = buildTokenTableSections(
      [entry('space.md', 'spacing', '16'), entry('ink')],
      '',
    );
    const order = TOKEN_TYPE_CATALOG.map((catalog) => catalog.type);
    expect(sections.map((section) => section.type)).toEqual(
      ['color', 'spacing'].sort(
        (a, b) => order.indexOf(a as TokenType) - order.indexOf(b as TokenType),
      ),
    );
    expect(sections.map((section) => section.count)).toEqual(
      sections.map(
        (section) => section.rows.filter((row) => row.kind === 'token').length,
      ),
    );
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

  it('exposes token rows in display order for keyboard navigation', () => {
    const sections = buildTokenTableSections([entry('b.x'), entry('a')], '');
    expect(tokenRowKeys(sections)).toEqual(['id:a', 'id:b.x']);
  });
});

describe('compareTokenPaths', () => {
  it('puts a shallower parent path before its deeper sibling paths', () => {
    expect(compareTokenPaths('brand.x', 'brand.tone.x')).toBeLessThan(0);
    expect(compareTokenPaths('z', 'a.b')).toBeLessThan(0);
  });
});
