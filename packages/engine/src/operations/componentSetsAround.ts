import { hasComponent } from '../nodes/guards';
import type {
  ComponentIndexReader,
  ComponentNodeAddress,
} from '../scene/ComponentIndexReader';
import { isComponentLayerPathPrefix } from '../scene/instanceOverrideStorage';
import { resolveInstanceTree } from '../scene/resolvedInstanceTree';
import type { ResolvedSceneTarget } from '../scene/resolveSceneTarget';
import type { SceneGraphLike } from '../scene/SceneGraphLike';

export interface ComponentSetsAroundInput {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly resolved: ResolvedSceneTarget;
  /**
   * `itself`: around the instance, for a swap of what it shows. `slots`: around
   * the slots inside it, its own set included, for a swap property's value.
   */
  readonly of: 'itself' | 'slots';
}

/**
 * The component sets an instance is drawn inside, so the ones it may not show:
 * those whose definition holds it, and for a layer of an instance those each
 * instance above it shows. None for an instance placed on a page.
 */
export function componentSetsAround({
  pageId,
  graph,
  components,
  resolved,
  of,
}: ComponentSetsAroundInput): readonly ComponentNodeAddress[] {
  const { layerPath } = resolved;
  const root = resolved.rootInstance ?? resolved.node;
  const around: ComponentNodeAddress[] = graph
    .getAncestors(root.id)
    .filter((node) => hasComponent(node, 'componentSet'))
    .map(({ id }) => ({ pageId, nodeId: id }));
  if (layerPath.length === 0 && of === 'itself') return around;

  const shown = components.resolveComponentSet({
    pageId,
    nodeId: root.components.instance?.componentSetId ?? '',
  });
  if (shown) around.push(shown.address);
  if (layerPath.length === 0) return around;

  const tree = resolveInstanceTree({
    pageId,
    graph,
    components,
    instanceId: root.id,
  });
  for (const layer of tree?.layers ?? []) {
    const setId = layer.activeVariant?.parentId;
    if (
      setId &&
      isComponentLayerPathPrefix(layer.layerPath, layerPath) &&
      (of === 'slots' || layer.layerPath.length < layerPath.length)
    )
      around.push({
        pageId: layer.componentSourcePageId ?? pageId,
        nodeId: setId,
      });
  }
  return around;
}
