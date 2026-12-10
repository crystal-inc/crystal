import { expectTypeOf, test } from 'vitest';
import type { BaseNode, NodeId } from '../../src/nodes';
import type {
  ComponentIndexReader,
  ComponentLayerAddress,
  ComponentNodeAddress,
  ResolvedComponentSet,
  ComponentVariantAddress,
} from '../../src/scene';

declare const reader: ComponentIndexReader;
declare const nodeAddress: ComponentNodeAddress;
declare const variantAddress: ComponentVariantAddress;
declare const layerAddress: ComponentLayerAddress;

test('component index reader resolves addresses to typed nodes', () => {
  expectTypeOf(nodeAddress.pageId).toEqualTypeOf<string>();
  expectTypeOf(nodeAddress.nodeId).toEqualTypeOf<NodeId>();
  expectTypeOf(reader.resolveComponentSet(nodeAddress)).toEqualTypeOf<
    ResolvedComponentSet | undefined
  >();
  expectTypeOf(reader.getComponentSet(nodeAddress)).toEqualTypeOf<
    BaseNode | undefined
  >();
  expectTypeOf(reader.getVariant(variantAddress)).toEqualTypeOf<
    BaseNode | undefined
  >();
  expectTypeOf(reader.getVariantLayer(layerAddress)).toEqualTypeOf<
    BaseNode | undefined
  >();
  expectTypeOf(reader.getInstances(nodeAddress)).toEqualTypeOf<
    readonly ComponentNodeAddress[]
  >();
  expectTypeOf(
    reader.resolveComponentSet(nodeAddress)?.scene.getNode(nodeAddress.nodeId),
  ).toEqualTypeOf<BaseNode | undefined>();
  expectTypeOf(
    reader
      .resolveComponentSet(nodeAddress)
      ?.scene.getChildren(nodeAddress.nodeId),
  ).toEqualTypeOf<readonly BaseNode[] | undefined>();
});
