import type { BaseNode } from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  resolveEffectiveInstanceBody,
  resolveInstanceTreeResult,
  type SceneTarget,
  type ResolveInstanceTreeInput,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { InternalClipboardItem } from '@repo/renderer';
import {
  createInstanceTextLayoutProjection,
  projectInstanceLayoutNode,
  MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  type TextLayoutMetricsProvider,
} from '@repo/renderer/geometry-projection';
import type { WorkspaceDoc } from '@repo/workspace';

type ProjectOccurrence = NonNullable<
  ResolveInstanceTreeInput['projectLayoutNode']
>;

interface ClipboardResourceVisitor {
  readonly occurrences: boolean;
  /** A font evaluated in the occurrence's theme needs a visit for each placement. */
  visit(node: BaseNode, target: SceneTarget): boolean;
}

/** Whether a copy holds text whose box its foreign form must measure. */
export function clipboardNeedsTextLayout(
  nodes: Iterable<{
    readonly node: BaseNode;
    readonly autoResize?: string;
  }>,
): boolean {
  for (const { node, autoResize } of nodes) {
    const { components } = node;
    const resize = autoResize ?? components.text?.autoResize;
    if (
      (resize !== undefined && resize !== 'fixed') ||
      components.instanceOverrides?.properties.some(
        ({ property }) =>
          property.kind === 'component-field' &&
          property.component === 'text' &&
          property.path[0] === 'autoResize',
      )
    )
      return true;
  }
  return false;
}

/**
 * Visit the effective layers each copied occurrence renders, for resources
 * a copy cannot bound from its frozen definitions alone (Token-bound fonts
 * resolved in a placement's theme). Resolves instance trees: copy-time work.
 */
export function visitClipboardOccurrences(
  doc: WorkspaceDoc,
  pageId: string,
  graph: SceneGraphLike,
  items: readonly InternalClipboardItem[],
  sourceIds: ReadonlyMap<string, string>,
  resources: ClipboardResourceVisitor,
): void {
  // An occurrence without inputs of its own is a function of its definition,
  // its own box and its parent's Flex allocation: copies sharing those share
  // one resolution. Font bindings read placement themes.
  const sharedOccurrences = new Set<string>();
  const capture = (instanceId: string) => {
    if (!resources.occurrences) return;
    const node = graph.getNode(instanceId);
    if (!node?.components.instance) return;
    const shared = sharedOccurrenceKey(graph, node);
    if (shared !== undefined && sharedOccurrences.has(shared)) return;
    let placementDependent = false;
    const result = resolveInstanceTreeResult({
      pageId,
      graph,
      components: doc.componentIndex,
      instanceId,
    });
    if (result.status !== 'resolved') return;
    const { root, layers } = result.tree;
    const effective = root.node.components.instance!;
    const source = doc.componentIndex.resolveComponentSet({
      pageId,
      nodeId: effective.componentSetId,
    });
    const variant =
      source &&
      doc.componentIndex.getVariant({
        pageId: source.address.pageId,
        componentSetId: source.address.nodeId,
        variantId: effective.variantId,
      });
    const visit = (node: BaseNode, target: SceneTarget, variant?: BaseNode) => {
      if (node.components.instance) {
        const body = resolveEffectiveInstanceBody(node, variant);
        // Resolved descendants already carry their applied overrides. The
        // foreign body drops the override list, including dormant entries.
        const { instanceOverrides: _overrides, ...components } =
          body.components;
        node = { ...body, components };
      }
      if (resources.visit(node, target)) placementDependent = true;
    };
    visit(root.node, root.target, variant);
    for (const layer of layers)
      visit(layer.node, layer.target, layer.activeVariant);
    if (shared !== undefined && !placementDependent)
      sharedOccurrences.add(shared);
  };
  for (const item of items) {
    if (item.kind === 'subtree') {
      for (const node of item.nodes) {
        const id = sourceIds.get(node.id);
        if (!id) continue;
        if (node.components.instance) capture(id);
        else if (node.components.text)
          resources.visit(node, nodeSceneTarget(id));
      }
    } else {
      const root = graph.getNode(item.variantId);
      if (root) resources.visit(root, nodeSceneTarget(root.id));
      for (const node of graph.getDescendants(item.variantId)) {
        if (node.components.instance) capture(node.id);
        else resources.visit(node, nodeSceneTarget(node.id));
      }
    }
  }
}

/**
 * Size the text of each occurrence a foreign paste materializes with the
 * pasting canvas's metrics. Faces are process-wide and pushed into every
 * render-core, so the copy's registered bodies measure as on its source;
 * placements sharing a layer's text share its cached measurement. A paste is
 * one commit with no later frame, so it takes the per-pass budget.
 */
export function clipboardOccurrenceLayout(
  provider: TextLayoutMetricsProvider,
): ProjectOccurrence {
  const projection = createInstanceTextLayoutProjection(
    provider,
    MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  )!;
  return (node, key, source, instanceId) =>
    projectInstanceLayoutNode(projection, instanceId, node, key, source);
}

/**
 * Everything the resolver reads about a placement without inputs of its own,
 * except its position and layer names (the only overrides it may carry): its
 * components and its direct parent's Flex layout. `undefined` when it has some.
 */
function sharedOccurrenceKey(
  graph: SceneGraphLike,
  instance: BaseNode,
): string | undefined {
  const { components } = instance;
  if (
    components.instanceOverrides?.properties.some(
      ({ property }) =>
        property.kind !== 'node-field' || property.field !== 'name',
    ) ||
    (components.componentProperties &&
      Object.keys(components.componentProperties.values).length) ||
    components.fills ||
    components.strokes ||
    components.image ||
    components.text ||
    components.valueSources
  )
    return undefined;
  const { transform, instanceOverrides: _names, ...rest } = components;
  return JSON.stringify([
    { ...rest, transform: { ...transform, x: 0, y: 0 } },
    instance.parentId === null
      ? null
      : (graph.getNode(instance.parentId)?.components.children?.flexLayout ??
        null),
  ]);
}
