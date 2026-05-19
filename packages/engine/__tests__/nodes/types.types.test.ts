import { describe, it, expectTypeOf } from 'vitest';
import type { NodeId, BaseNode } from '@repo/engine/nodes';

describe('NodeId', () => {
  it('is structurally equivalent to string and BaseNode.id', () => {
    expectTypeOf<NodeId>().toEqualTypeOf<string>();
    expectTypeOf<NodeId>().toEqualTypeOf<BaseNode['id']>();
  });
});
