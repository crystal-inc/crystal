import type { WorkspaceDoc } from '@repo/workspace';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  resolveComponentPropertyValue,
  variantValuesFor,
} from '@repo/engine/scene';
import type { CrystalRichNode } from '@crystal/universal-plugin/crystal';

type InstancePluginProperties = Pick<
  CrystalRichNode,
  'variantProperties' | 'componentProperties'
>;

/**
 * What a plugin reads of an instance's component: its variant axes and typed
 * properties, keyed by the ids `setInstanceProperty` takes, each at the value the
 * instance shows. The plugin façade refuses a write to anything else at the
 * call. Empty for a layer that is not an instance, or whose component is gone.
 */
export function instancePluginProperties(
  doc: WorkspaceDoc,
  pageId: string,
  node: BaseNode,
): InstancePluginProperties {
  if (!hasComponent(node, 'instance')) return {};
  const source = doc.componentRegistry.resolveComponentSet({
    pageId,
    nodeId: node.components.instance.componentSetId,
  });
  const set = source?.node;
  if (!source || !set || !hasComponent(set, 'componentSet')) return {};

  const axes = set.components.componentSet.variantAxes;
  const active = doc.componentRegistry.getVariant({
    pageId: source.address.pageId,
    componentSetId: source.address.nodeId,
    variantId: node.components.instance.variantId,
  });
  const coordinates = active ? variantValuesFor(active, axes) : {};
  const variantProperties = Object.fromEntries(
    axes.map((axis) => [axis.id, coordinates[axis.id] ?? axis.defaultValue]),
  );

  const definitions = set.components.componentPropertyDefs?.definitions ?? [];
  const componentProperties = Object.fromEntries(
    definitions.map((definition) => [
      definition.id,
      {
        type: definition.type,
        value:
          resolveComponentPropertyValue(node, definition.id, definitions) ??
          definition.defaultValue,
      },
    ]),
  );
  return { variantProperties, componentProperties };
}

/** The page a scene snapshot was taken of: the one holding its nodes. */
export function snapshotPageId(
  doc: WorkspaceDoc,
  nodes: ReadonlyMap<string, BaseNode>,
): string | undefined {
  const first = nodes.entries().next();
  if (first.done) return undefined;
  const [id, node] = first.value;
  return doc.getPages().find((page) => page.sceneGraph.getNode(id) === node)
    ?.id;
}
