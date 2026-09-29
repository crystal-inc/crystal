import { describe, expect, it } from 'vitest';
import type {
  MaterializedToken,
  TokenId,
  TokenType,
} from '@repo/engine/tokens';
import type { EffectiveTokenEntry } from '@/features/tokens/panel/domain/effectiveTokens';
import { buildTokenSections } from '@/features/tokens/panel/domain/tokenSections';

function entry(
  path: string,
  type: TokenType,
  source: string,
  setId = 'core',
): EffectiveTokenEntry {
  const token = {
    id: `${setId}:${path}` as TokenId,
    setId,
    path,
    name: path,
    type,
    value: { type, source },
  } as MaterializedToken;
  return {
    token,
    setId,
    setName: setId,
    applicable: true,
    inactiveReason: null,
    shadowedBy: null,
  };
}

const ENTRIES = [
  entry('spacing.md', 'spacing', '16'),
  entry('brand.primary', 'color', '#3b5bfdff'),
  entry('ink', 'color', '#111318ff'),
  entry('brand.secondary', 'color', '#8aa0ffff', 'acme'),
  entry('text.muted', 'color', '{palette.gray.500}'),
];

describe('buildTokenSections', () => {
  it('orders Sections by the registry and omits empty types', () => {
    const sections = buildTokenSections(ENTRIES, '');
    expect(sections.map((s) => s.type)).toEqual(['color', 'spacing']);
    expect(sections[0]!.count).toBe(4);
    expect(sections[0]!.label).toBe('Color');
  });

  it('puts root tokens first, then one block per parent path in first-appearance order', () => {
    const [color] = buildTokenSections(ENTRIES, '');
    expect(color!.groups.map((g) => g.prefix)).toEqual(['', 'brand', 'text']);
    expect(color!.groups[1]!.setIds).toEqual(['core', 'acme']);
    expect(color!.groups[1]!.entries.map((e) => e.token.path)).toEqual([
      'brand.primary',
      'brand.secondary',
    ]);
  });

  it('matches path and authored value, hiding Sections without matches', () => {
    expect(buildTokenSections(ENTRIES, 'md').map((s) => s.type)).toEqual([
      'spacing',
    ]);
    expect(
      buildTokenSections(ENTRIES, 'gray.500')[0]!.groups[0]!.entries[0]!.token
        .path,
    ).toBe('text.muted');
  });

  it('matches literally and case-insensitively, including special characters', () => {
    expect(
      buildTokenSections(ENTRIES, 'BRAND').flatMap((s) => s.groups),
    ).toHaveLength(1);
    expect(() => buildTokenSections(ENTRIES, '(')).not.toThrow();
    expect(buildTokenSections(ENTRIES, '(')).toEqual([]);
    // A regex reading of `?` would make `d` optional and match `branprimary`-like text;
    // a literal reading matches nothing.
    expect(buildTokenSections(ENTRIES, 'brand?primary')).toEqual([]);
    expect(buildTokenSections(ENTRIES, 'd.pr')[0]!.count).toBe(1);
  });

  it('keeps a token whose path equals a group prefix apart from that group', () => {
    const sections = buildTokenSections(
      [
        entry('brand', 'color', '#000000ff'),
        entry('brand.primary', 'color', '#3b5bfdff'),
      ],
      '',
    );
    expect(
      sections[0]!.groups.map((g) => [
        g.prefix,
        g.entries.map((e) => e.token.path),
      ]),
    ).toEqual([
      ['', ['brand']],
      ['brand', ['brand.primary']],
    ]);
  });

  it('treats a whitespace-only query as no query', () => {
    expect(buildTokenSections(ENTRIES, '   ')).toEqual(
      buildTokenSections(ENTRIES, ''),
    );
  });
});
