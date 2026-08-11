import { expectTypeOf } from 'vitest';
import type { BaseNode, NodeId } from '../../src/nodes';
import type {
  ComponentIndexReader,
  ComponentLayerAddress,
  ComponentNodeAddress,
  ComponentVariantAddress,
} from '../../src/scene';

declare const reader: ComponentIndexReader;
declare const nodeAddress: ComponentNodeAddress;
declare const variantAddress: ComponentVariantAddress;
declare const layerAddress: ComponentLayerAddress;

expectTypeOf(nodeAddress.pageId).toEqualTypeOf<string>();
expectTypeOf(nodeAddress.nodeId).toEqualTypeOf<NodeId>();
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
