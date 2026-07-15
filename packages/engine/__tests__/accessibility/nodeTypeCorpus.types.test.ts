import { describe, expectTypeOf, it } from 'vitest';
import type { NodeType } from '../../src/nodes';
import { ACCESSIBILITY_NODE_CASES } from './_nodeTypeCorpus';

type CoveredNodeType = (typeof ACCESSIBILITY_NODE_CASES)[number]['type'];

describe('ACCESSIBILITY_NODE_CASES', () => {
  it('covers every NodeType — a new type without a corpus row fails typecheck', () => {
    // If a 12th NodeType is added without a matching corpus row, the Exclude
    // stops resolving to `never` and this assertion fails the typecheck.
    expectTypeOf<Exclude<NodeType, CoveredNodeType>>().toEqualTypeOf<never>();
  });
});
