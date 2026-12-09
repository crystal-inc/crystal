import { describe, expect, it } from 'vitest';
import type {
  MaterializedToken,
  MaterializedTokenSet,
  TokenId,
  TokenSetStatus,
  UsageInfo,
} from '@repo/engine/tokens';
import {
  boundLayerCountForSet,
  type SetDeletionContext,
} from '@/features/tokens/shared/domain/deletionImpact';

/** Usage of one path by the given layers (`page:node` or a bare node id). */
function usage(...layers: string[]): UsageInfo {
  return {
    total: layers.length,
    nodes: layers.map((layer, index) => {
      const [pageId, nodeId] = layer.includes(':')
        ? (layer.split(':') as [string, string])
        : ['page', layer];
      return { node: { pageId, nodeId, targetKey: `fill:${index}` } };
    }),
    tokens: [],
    byCategory: {
      nodeCount: layers.length,
      tokenRefCount: 0,
      tokenExpressionCount: 0,
      compositeFieldCount: 0,
    },
  };
}

function tokenSet(setId: string, paths: string[]): MaterializedTokenSet {
  const tokens = paths.map(
    (path) =>
      ({
        id: `${setId}:${path}` as TokenId,
        setId,
        path,
        name: path,
        type: 'color',
        value: { type: 'color', source: '#000000ff' },
      }) as MaterializedToken,
  );
  return {
    id: setId,
    name: setId,
    tokens: new Map(tokens.map((token) => [token.id, token])),
  };
}

/**
 * A document of Sets, each `[id, paths, status]`. `participating` is what the
 * cascade makes of it: each path owned by the LAST non-disabled Set defining
 * it (the order these fixtures list them in).
 */
function documentOf(
  entries: readonly (readonly [string, string[], TokenSetStatus])[],
  usageIndex: ReadonlyMap<string, UsageInfo>,
): SetDeletionContext {
  const sets = new Map(entries.map(([id, paths]) => [id, tokenSet(id, paths)]));
  const statuses = new Map(entries.map(([id, , status]) => [id, status]));
  const winnerOf = new Map<string, string>();
  for (const [id, paths, status] of entries) {
    if (status === 'disabled') continue;
    for (const path of paths) winnerOf.set(path, id);
  }
  const participating = new Map<string, MaterializedTokenSet>();
  for (const [id] of entries) {
    const won = [...winnerOf]
      .filter(([, owner]) => owner === id)
      .map(([p]) => p);
    if (won.length > 0) participating.set(id, tokenSet(id, won));
  }
  return { sets, statuses, participating, usage: usageIndex };
}

describe('boundLayerCountForSet', () => {
  it('counts layers bound to paths this Set wins', () => {
    const context = documentOf(
      [
        ['core', ['a', 'b'], 'enabled'],
        ['brand', ['c'], 'enabled'],
      ],
      new Map([
        ['a', usage('n1', 'n2')],
        ['b', usage('n3')],
        ['c', usage('n4', 'n5', 'n6', 'n7', 'n8')],
      ]),
    );
    expect(boundLayerCountForSet('core', context)).toBe(3);
  });

  it('counts a layer bound to two of the Set’s Tokens once', () => {
    // n1 is bound to both `a` and `b` (e.g. its fill and its stroke).
    const context = documentOf(
      [['core', ['a', 'b'], 'enabled']],
      new Map([
        ['a', usage('n1', 'n2')],
        ['b', usage('n1')],
      ]),
    );
    expect(boundLayerCountForSet('core', context)).toBe(2);
  });

  it('tells apart same-id layers on different pages', () => {
    const context = documentOf(
      [['core', ['a'], 'enabled']],
      new Map([['a', usage('p1:n1', 'p2:n1')]]),
    );
    expect(boundLayerCountForSet('core', context)).toBe(2);
  });

  /**
   * `brand` overrides `color.brand` from `core`: deleting `brand` re-resolves
   * those layers to `core`'s Token — they change, but nothing breaks.
   */
  it('does not count layers a Set’s override hands back to another Set', () => {
    const context = documentOf(
      [
        ['core', ['color.brand'], 'enabled'],
        ['brand', ['color.brand'], 'enabled'],
      ],
      new Map([['color.brand', usage('n1', 'n2', 'n3')]]),
    );
    expect(boundLayerCountForSet('brand', context)).toBe(0);
  });

  it('still counts a path whose other definition is in a disabled Set', () => {
    const context = documentOf(
      [
        ['core', ['color.brand'], 'disabled'],
        ['brand', ['color.brand'], 'enabled'],
      ],
      new Map([['color.brand', usage('n1', 'n2', 'n3')]]),
    );
    expect(boundLayerCountForSet('brand', context)).toBe(3);
  });

  it('is zero for a Set that wins nothing (shadowed, disabled or missing)', () => {
    const context = documentOf(
      [['core', ['a'], 'enabled']],
      new Map([['a', usage('n1', 'n2')]]),
    );
    expect(boundLayerCountForSet('old', context)).toBe(0);
  });
});
