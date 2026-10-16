import { expectTypeOf } from 'vitest';
import type { SceneNodeSnapshot, NodeId } from '../../src/nodes';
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

expectTypeOf(nodeAddress.pageId).toEqualTypeOf<string>();
expectTypeOf(nodeAddress.nodeId).toEqualTypeOf<NodeId>();
expectTypeOf(reader.resolveComponentSet(nodeAddress)).toEqualTypeOf<
  ResolvedComponentSet | undefined
>();
expectTypeOf(reader.getComponentSet(nodeAddress)).toEqualTypeOf<
  SceneNodeSnapshot | undefined
>();
expectTypeOf(reader.getVariant(variantAddress)).toEqualTypeOf<
  SceneNodeSnapshot | undefined
>();
expectTypeOf(reader.getVariantLayer(layerAddress)).toEqualTypeOf<
  SceneNodeSnapshot | undefined
>();
expectTypeOf(reader.getInstances(nodeAddress)).toEqualTypeOf<
  readonly ComponentNodeAddress[]
>();
expectTypeOf(
  reader.resolveComponentSet(nodeAddress)?.scene.getNode(nodeAddress.nodeId),
).toEqualTypeOf<SceneNodeSnapshot | undefined>();
expectTypeOf(
  reader
    .resolveComponentSet(nodeAddress)
    ?.scene.getChildren(nodeAddress.nodeId),
).toEqualTypeOf<readonly SceneNodeSnapshot[] | undefined>();
