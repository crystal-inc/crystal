import { describe, expect, it } from 'vitest';
import {
  TokenDependencyIndex,
  type MaterializedToken,
  type TokenId,
} from '../../src/tokens';

const id = (value: string) => value as TokenId;
const token = (path: string, source: string): MaterializedToken => ({
  id: id(`id-${path}`),
  setId: 'set',
  path,
  name: path,
  type: 'number',
  value: { type: 'number', source },
});

describe('TokenDependencyIndex', () => {
  it('returns cycle-safe reverse transitive closure in deterministic breadth-first order', () => {
    const index = new TokenDependencyIndex();
    index.rebuild([
      token('primitive', '4'),
      token('semantic', '{primitive} * 2'),
      token('component', '{semantic} + 1'),
      token('cycle-a', '{cycle-b}'),
      token('cycle-b', '{cycle-a} + {primitive}'),
    ]);

    expect(index.getAffectedPaths(['primitive'])).toEqual([
      'primitive',
      'cycle-b',
      'semantic',
      'cycle-a',
      'component',
    ]);
  });

  it('deduplicates repeated references and changed roots', () => {
    const index = new TokenDependencyIndex();
    index.rebuild([token('semantic', '{primitive} + {primitive}')]);
    expect(index.getAffectedPaths(['primitive', 'primitive'])).toEqual([
      'primitive',
      'semantic',
    ]);
  });
});
