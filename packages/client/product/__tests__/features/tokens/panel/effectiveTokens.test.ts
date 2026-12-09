import { describe, expect, it } from 'vitest';
import type {
  MaterializedToken,
  MaterializedTokenSet,
  TokenId,
  TokenSetStatus,
} from '@repo/engine/tokens';
import {
  deriveEffectiveTokens,
  type EffectiveTokensInput,
} from '@/features/tokens/panel/domain/effectiveTokens';

function token(
  setId: string,
  path: string,
  source = '#000000ff',
): MaterializedToken {
  return {
    id: `${setId}:${path}` as TokenId,
    setId,
    path,
    name: path,
    type: 'color',
    value: { type: 'color', source },
  };
}

function set(
  id: string,
  name: string,
  tokens: MaterializedToken[],
): MaterializedTokenSet {
  return { id, name, tokens: new Map(tokens.map((t) => [t.id, t])) };
}

/**
 * core (enabled): color.a, color.shared
 * brand (enabled, LATER): color.shared   → wins color.shared
 * base (reference-only): color.ref
 * old (disabled): color.old
 */
function input(filterSetId: string | null): EffectiveTokensInput {
  const core = set('core', 'Core', [
    token('core', 'color.a'),
    token('core', 'color.shared'),
  ]);
  const brand = set('brand', 'Brand', [
    token('brand', 'color.shared', '#ff0000ff'),
  ]);
  const base = set('base', 'Base', [token('base', 'color.ref')]);
  const old = set('old', 'Old', [token('old', 'color.old')]);
  const statuses = new Map<string, TokenSetStatus>([
    ['core', 'enabled'],
    ['brand', 'enabled'],
    ['base', 'reference-only'],
    ['old', 'disabled'],
  ]);
  return {
    orderedSets: [core, brand, base, old],
    // Winners only, in cascade order — the shape `useParticipatingTokenSets` returns.
    participating: new Map([
      ['core', set('core', 'Core', [token('core', 'color.a')])],
      ['brand', brand],
      ['base', base],
    ]),
    enabledPaths: new Set(['color.a', 'color.shared']),
    statuses,
    filterSetId,
  };
}

describe('deriveEffectiveTokens', () => {
  it('lists every applicable winner once across all Sets by default', () => {
    const entries = deriveEffectiveTokens(input(null));
    expect(entries.map((e) => `${e.setId}:${e.token.path}`)).toEqual([
      'core:color.a',
      'brand:color.shared',
    ]);
    expect(
      entries.every((e) => e.applicable && e.inactiveReason === null),
    ).toBe(true);
  });

  it('shows a shadowed path once by default and marks it in the narrowed view', () => {
    expect(
      deriveEffectiveTokens(input(null)).filter(
        (e) => e.token.path === 'color.shared',
      ),
    ).toHaveLength(1);

    const narrowed = deriveEffectiveTokens(input('core'));
    const shared = narrowed.find((e) => e.token.path === 'color.shared')!;
    expect(shared.setId).toBe('core');
    expect(shared.applicable).toBe(true);
    expect(shared.shadowedBy).toBe('Brand');
    expect(
      narrowed.find((e) => e.token.path === 'color.a')!.shadowedBy,
    ).toBeNull();
  });

  it('renders a reference-only Set inert with its reason', () => {
    const [entry] = deriveEffectiveTokens(input('base'));
    expect(entry).toMatchObject({
      applicable: false,
      inactiveReason: 'set-reference-only',
      setName: 'Base',
    });
  });

  it('renders a disabled Set inert with its reason', () => {
    const [entry] = deriveEffectiveTokens(input('old'));
    expect(entry).toMatchObject({
      applicable: false,
      inactiveReason: 'set-disabled',
    });
  });

  it('treats an unknown filter id as every Set', () => {
    expect(deriveEffectiveTokens(input('gone'))).toEqual(
      deriveEffectiveTokens(input(null)),
    );
  });
});
