import type { WorkspaceDoc } from '@repo/workspace';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  materializeInstancePropertyOverrides,
  resolveComponentPropertyValue,
  variantValuesFor,
} from '@repo/engine/scene';
import {
  componentPropertyValueProblem,
  type CrystalRichNode,
} from '@crystal/universal-plugin/crystal';

type InstancePluginProperties = Pick<
  CrystalRichNode,
  'variantProperties' | 'componentProperties'
>;

function instanceComponentSource(
  doc: WorkspaceDoc,
  pageId: string,
  componentSetId: string,
) {
  const source = doc.componentRegistry.resolveComponentSet({
    pageId,
    nodeId: componentSetId,
  });
  if (!source || !hasComponent(source.node, 'componentSet')) return undefined;
  return { ...source, node: source.node };
}

/**
 * What a plugin reads of an instance's component: its variant axes and typed
 * properties, keyed by the ids `setInstanceProperty` takes, each at the value the
 * instance shows. Empty for a layer that is not an instance, or whose component is gone.
 */
export function instancePluginProperties(
  doc: WorkspaceDoc,
  pageId: string,
  node: BaseNode,
): InstancePluginProperties {
  if (!hasComponent(node, 'instance')) return {};
  const source = instanceComponentSource(
    doc,
    pageId,
    node.components.instance.componentSetId,
  );
  if (!source) return {};
  const set = source.node;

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
  const effective = materializeInstancePropertyOverrides(
    node,
    [],
    node.components.instanceOverrides?.properties.filter(
      ({ property }) =>
        property.kind === 'component-field' &&
        property.component === 'componentProperties',
    ) ?? [],
  );
  const componentProperties = Object.fromEntries(
    definitions.map((definition) => [
      definition.id,
      {
        type: definition.type,
        value:
          resolveComponentPropertyValue(effective, definition.id, [
            definition,
          ]) ?? definition.defaultValue,
      },
    ]),
  );
  return { variantProperties, componentProperties };
}

export function instancePluginPropertyProblem(
  doc: WorkspaceDoc,
  pageId: string,
  componentSetId: string,
  defId: string,
  value: string | boolean,
): string | null {
  const source = instanceComponentSource(doc, pageId, componentSetId);
  if (!source) return 'instance component set not found';
  const { componentSet, componentPropertyDefs } = source.node.components;
  const type = componentSet.variantAxes.some(({ id }) => id === defId)
    ? 'variant'
    : componentPropertyDefs?.definitions.find(({ id }) => id === defId)?.type;
  return componentPropertyValueProblem(type, defId, value);
}

/** The page a scene snapshot was taken of: the one holding its nodes. */
export function snapshotPageId(
  doc: WorkspaceDoc,
  nodes: ReadonlyMap<string, BaseNode>,
): string | undefined {
  const first = nodes.entries().next();
  if (first.done) return undefined;
  return sceneNodePageId(doc, first.value[1]);
}

export function sceneNodePageId(
  doc: WorkspaceDoc,
  node: BaseNode,
): string | undefined {
  return doc
    .getPages()
    .find((page) => page.sceneGraph.getNode(node.id) === node)?.id;
}
