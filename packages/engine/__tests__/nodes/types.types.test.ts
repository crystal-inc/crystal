import { describe, it, expectTypeOf } from 'vitest';
import type {
  BaseNode,
  NodeId,
  NodeType,
  SectionNode,
} from '@repo/engine/nodes';

describe('NodeId', () => {
  it('is structurally equivalent to string and BaseNode.id', () => {
    expectTypeOf<NodeId>().toEqualTypeOf<string>();
    expectTypeOf<NodeId>().toEqualTypeOf<BaseNode['id']>();
  });
});

describe('SectionNode', () => {
  it('has a section discriminator that is a NodeType', () => {
    expectTypeOf<SectionNode['type']>().toEqualTypeOf<'section'>();
    expectTypeOf<SectionNode['type']>().toExtend<NodeType>();
  });
});
