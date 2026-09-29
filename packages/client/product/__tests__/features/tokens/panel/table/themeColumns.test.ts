import { describe, expect, it } from 'vitest';
import type {
  MaterializedToken,
  MaterializedTokenSet,
  Token,
  TokenId,
  TokenSetStatus,
  TokenType,
} from '@repo/engine/tokens';
import {
  deriveThemeColumnRows,
  sameAsFirst,
  themeColumnsFor,
  type ThemeSnapshotView,
} from '@/features/tokens/panel/table/domain/themeColumns';

function token(
  setId: string,
  path: string,
  type: TokenType = 'color',
  n = 1,
): MaterializedToken {
  return {
    id: `${setId}:${path}:${n}` as TokenId,
    setId,
    path,
    name: path,
    type,
    value: { type, source: '#000000ff' },
  } as MaterializedToken;
}
function set(id: string, tokens: MaterializedToken[]): MaterializedTokenSet {
  return { id, name: id, tokens: new Map(tokens.map((t) => [t.id, t])) };
}
function snapshot(
  themeId: string,
  statuses: Record<string, TokenSetStatus>,
  context: Record<string, Token>,
): ThemeSnapshotView {
  return {
    themeId,
    setStatuses: new Map(Object.entries(statuses)),
    flatContext: new Map(Object.entries(context)),
  };
}

const core = set('core', [token('core', 'space.md', 'spacing')]);
const light = set('light', [token('light', 'bg')]);
const dark = set('dark', [token('dark', 'bg')]);
const orderedSets = [core, light, dark];

describe('themeColumnsFor', () => {
  it('lists the group’s live Themes in group order', () => {
    const themes = new Map([
      ['t-dark', { id: 't-dark', name: 'Dark', groupId: 'mode', sets: [] }],
      ['t-light', { id: 't-light', name: 'Light', groupId: 'mode', sets: [] }],
    ]);
    expect(
      themeColumnsFor(
        { id: 'mode', name: 'Mode', themeIds: ['t-light', 'gone', 't-dark'] },
        themes,
      ),
    ).toEqual([
      { themeId: 't-light', name: 'Light' },
      { themeId: 't-dark', name: 'Dark' },
    ]);
  });
});

describe('deriveThemeColumnRows', () => {
  it('names the last non-disabled Set holding the path under each Theme', () => {
    const rows = deriveThemeColumnRows({
      orderedSets,
      snapshots: [
        snapshot(
          'light',
          { core: 'enabled', light: 'enabled', dark: 'disabled' },
          {
            'space.md': core.tokens.values().next().value!,
            bg: light.tokens.values().next().value!,
          },
        ),
        snapshot(
          'dark',
          { core: 'enabled', light: 'disabled', dark: 'enabled' },
          {
            'space.md': core.tokens.values().next().value!,
            bg: dark.tokens.values().next().value!,
          },
        ),
      ],
    });
    const bg = rows.find((row) => row.path === 'bg')!;
    expect(bg.suppliers.map((supplier) => supplier?.setId)).toEqual([
      'light',
      'dark',
    ]);
    const space = rows.find((row) => row.path === 'space.md')!;
    expect(space.suppliers.map((supplier) => supplier?.setId)).toEqual([
      'core',
      'core',
    ]);
  });

  it('supplies from reference-only Sets', () => {
    const [row] = deriveThemeColumnRows({
      orderedSets: [light],
      snapshots: [
        snapshot(
          't',
          { light: 'reference-only' },
          { bg: light.tokens.values().next().value! },
        ),
      ],
    });
    expect(row!.suppliers[0]?.setId).toBe('light');
  });

  it('has no supplier where a Theme does not define the path', () => {
    const rows = deriveThemeColumnRows({
      orderedSets,
      snapshots: [
        snapshot(
          'a',
          { light: 'enabled' },
          { bg: light.tokens.values().next().value! },
        ),
        snapshot('b', { light: 'disabled' }, {}),
      ],
    });
    expect(rows[0]!.suppliers).toEqual([
      expect.objectContaining({ setId: 'light' }),
      null,
    ]);
  });

  it('has no supplier where the context drops a conflicting path', () => {
    const twice = set('twice', [
      token('twice', 'bg', 'color', 1),
      token('twice', 'bg', 'color', 2),
    ]);
    // The engine removes a path its winning Set holds twice: no row at all…
    expect(
      deriveThemeColumnRows({
        orderedSets: [light, twice],
        snapshots: [snapshot('a', { light: 'enabled', twice: 'enabled' }, {})],
      }),
    ).toEqual([]);
    // …and even a context that still lists it never names the earlier Set.
    const [row] = deriveThemeColumnRows({
      orderedSets: [light, twice],
      snapshots: [
        snapshot(
          'a',
          { light: 'enabled', twice: 'enabled' },
          { bg: light.tokens.values().next().value! },
        ),
      ],
    });
    expect(row!.suppliers).toEqual([null]);
  });

  it('orders rows by registry type, then root-first path order', () => {
    const rows = deriveThemeColumnRows({
      orderedSets,
      snapshots: [
        snapshot(
          'a',
          { core: 'enabled', light: 'enabled' },
          {
            'space.md': core.tokens.values().next().value!,
            bg: light.tokens.values().next().value!,
          },
        ),
      ],
    });
    expect(rows.map((row) => `${row.type}:${row.path}`)).toEqual([
      'color:bg',
      'spacing:space.md',
    ]);
  });
});

describe('sameAsFirst', () => {
  it('marks equal cells against the first Theme only', () => {
    expect(sameAsFirst(['#fff', '#fff', '#000', '#fff'])).toEqual([
      false,
      true,
      false,
      true,
    ]);
  });
  it('never marks unresolved or missing cells equal', () => {
    expect(sameAsFirst([null, null])).toEqual([false, false]);
    expect(sameAsFirst(['16', null])).toEqual([false, false]);
  });
});
