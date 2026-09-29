import { describe, expect, it } from 'vitest';
import type {
  MaterializedToken,
  MaterializedTokenSet,
  TokenId,
  UsageInfo,
} from '@repo/engine/tokens';
import { boundLayerCountForSet } from '@/features/tokens/shared/domain/deletionImpact';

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

function winners(setId: string, paths: string[]): MaterializedTokenSet {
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

describe('boundLayerCountForSet', () => {
  it('counts layers bound to paths this Set wins', () => {
    const participating = new Map([
      ['core', winners('core', ['a', 'b'])],
      ['brand', winners('brand', ['c'])],
    ]);
    const index = new Map([
      ['a', usage('n1', 'n2')],
      ['b', usage('n3')],
      ['c', usage('n4', 'n5', 'n6', 'n7', 'n8')],
    ]);
    expect(boundLayerCountForSet('core', participating, index)).toBe(3);
  });

  it('counts a layer bound to two of the Set’s Tokens once', () => {
    const participating = new Map([['core', winners('core', ['a', 'b'])]]);
    // n1 is bound to both `a` and `b` (e.g. its fill and its stroke).
    const index = new Map([
      ['a', usage('n1', 'n2')],
      ['b', usage('n1')],
    ]);
    expect(boundLayerCountForSet('core', participating, index)).toBe(2);
  });

  it('tells apart same-id layers on different pages', () => {
    const participating = new Map([['core', winners('core', ['a'])]]);
    const index = new Map([['a', usage('p1:n1', 'p2:n1')]]);
    expect(boundLayerCountForSet('core', participating, index)).toBe(2);
  });

  it('is zero for a Set that wins nothing (shadowed, disabled or missing)', () => {
    expect(
      boundLayerCountForSet('old', new Map(), new Map([['a', usage('n1', 'n2')]])),
    ).toBe(0);
  });
});
