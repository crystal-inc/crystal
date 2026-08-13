import type {
  ComponentIndexReader,
  ComponentSourceScene,
  ResolvedComponentSet,
} from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { DeltaWireRegistry } from './deltaWireRegistry';

export function isSerializable(_node: BaseNode): boolean {
  return true;
}

export function variantRef(
  graph: Pick<ComponentSourceScene, 'getNode'>,
  registry: DeltaWireRegistry,
  variantId: string,
): number {
  const node = graph.getNode(variantId);
  if (node === undefined || !isSerializable(node)) return 0;
  return registry.intern(variantId);
}

export interface InstanceWireDependency {
  readonly source: ResolvedComponentSet;
  readonly variant: BaseNode;
}

/** Resolve an instance source relative to the page that owns the reference. */
export function resolveInstanceWireDependency(
  pageId: string,
  components: ComponentIndexReader,
  node: BaseNode,
): InstanceWireDependency | undefined {
  const instance = node.components.instance;
  if (instance === undefined) return undefined;
  const source = components.resolveComponentSet({
    pageId,
    nodeId: instance.componentSetId,
  });
  if (source === undefined) return undefined;
  const variant = components.getVariant({
    pageId: source.address.pageId,
    componentSetId: source.address.nodeId,
    variantId: instance.variantId,
  });
  return variant === undefined ? undefined : { source, variant };
}
