import type { BaseNode, NodeId } from '../nodes/types';
import type { ComponentLayerPath } from './componentIdentity';

/** A concrete node address in a multi-page workspace. */
export interface ComponentNodeAddress {
  readonly pageId: string;
  readonly nodeId: NodeId;
}

/** A variant address is always qualified by its owning component set. */
export interface ComponentVariantAddress {
  readonly pageId: string;
  readonly componentSetId: NodeId;
  readonly variantId: NodeId;
}

/** One logical source layer inside a concrete variant. */
export interface ComponentLayerAddress extends ComponentVariantAddress {
  readonly layerPath: ComponentLayerPath;
}

/**
 * Minimal live component index consumed by Engine target resolution.
 *
 * Workspace may expose additional cross-page discovery APIs, but Engine only
 * depends on these exact lookups. Every key carries page context; a logical
 * layer id is never treated as globally unique.
 */
export interface ComponentIndexReader {
  getComponentSet(address: ComponentNodeAddress): BaseNode | undefined;
  getVariant(address: ComponentVariantAddress): BaseNode | undefined;
  getVariantLayer(address: ComponentLayerAddress): BaseNode | undefined;
  getInstances(componentSet: ComponentNodeAddress): readonly ComponentNodeAddress[];
}
