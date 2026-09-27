import type {
  AutoLayoutSizingPreview,
  AutoLayoutSizingPreviewPort,
} from './autoLayoutSizingPreview';
import { mapAffinePoint, type Point } from '@repo/engine/geometry';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  canFillAutoLayoutAxis,
  childFillFixesParent,
  containerHugFixesFillChildren,
  getNodeAutoLayout,
  isCurrentFlexFlowChild,
} from '@repo/engine/layout';
import { componentFieldTarget, type BaseNode } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  planEditIntents,
  type LayoutEditIntent,
} from '@repo/engine/operations';
import {
  resolveSceneTarget,
  resolveInstanceTree,
  sceneTargetKey,
  type ResolvedSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../core/EnginePlugin';
import { singleSelectedTarget } from '../selection/projectSceneSelection';
import { effectiveSceneGraph } from '../rendering/helpers/effectiveSceneGraph';
import { projectedSceneGraph } from '../rendering/helpers/projectedSceneGraph';
import { projectWireAutoLayout } from '../render-core/delta/projectWireAutoLayout';
import { projectPlannedEditIntents } from '../interactions/projectPlannedEditIntents';

interface SizingBoundary {
  readonly points: readonly [Point, Point, Point, Point];
  readonly label: string;
  readonly axis: 'horizontal' | 'vertical';
}
const stores = new WeakMap<SharedEngineContext, AutoLayoutCanvasPreviewStore>();
export function autoLayoutCanvasPreviewStore(
  context: SharedEngineContext,
): AutoLayoutCanvasPreviewStore {
  let store = stores.get(context);
  if (!store) {
    store = new AutoLayoutCanvasPreviewStore(context);
    stores.set(context, store);
  }
  return store;
}
function boundary(
  resolved: ResolvedSceneTarget,
  axis: 'horizontal' | 'vertical',
  size: number,
  label: string,
): SizingBoundary {
  const { width, height } = resolved.node.components.transform;
  const w = axis === 'horizontal' ? size : width;
  const h = axis === 'vertical' ? size : height;
  const map = (x: number, y: number) =>
    mapAffinePoint(resolved.worldAffine, { x, y });
  return { points: [map(0, 0), map(w, 0), map(w, h), map(0, h)], label, axis };
}

/** A chrome-only request, projected through the same canonical writes and Flex
 * solver as a committed edit. It never owns a LocalScene overlay or history. */
export class AutoLayoutCanvasPreviewStore implements AutoLayoutSizingPreviewPort {
  private preview: AutoLayoutSizingPreview | null = null;
  private readonly context: SharedEngineContext;
  private pageId: string | null = null;
  constructor(context: SharedEngineContext) {
    this.context = context;
  }
  setPreview(preview: AutoLayoutSizingPreview): void {
    this.preview = preview;
    this.pageId = this.context.state.getActivePageId();
    this.context.requestRender();
  }
  clearPreview(): void {
    if (!this.preview) return;
    this.preview = null;
    this.context.requestRender();
  }
  resolve(): readonly SizingBoundary[] {
    const request = this.preview;
    if (!request) return [];
    const context = this.context;
    const selected = singleSelectedTarget(context.state.getSelection());
    if (
      context.state.getActivePageId() !== this.pageId ||
      !selected ||
      sceneTargetKey(selected) !== sceneTargetKey(request.target)
    ) {
      this.preview = null;
      return [];
    }
    const graph = effectiveSceneGraph(
      context.state.getGraph(),
      context.localScene,
    );
    const read = {
      graph,
      pageId: context.state.getActivePageId(),
      components: context.state.getComponentIndex(),
    };
    const resolved = resolveSceneTarget({ ...read, target: request.target });
    if (!resolved) return [];
    // Follow canonical occurrence parents too: a virtual layer's lock need not
    // exist in the physical page graph.
    let ancestor: ResolvedSceneTarget | undefined = resolved;
    while (ancestor) {
      if (
        !ancestor.node.components.appearance.visible ||
        ancestor.node.components.appearance.locked
      )
        return [];
      ancestor = ancestor.parentTarget
        ? resolveSceneTarget({ ...read, target: ancestor.parentTarget })
        : undefined;
    }
    const node = resolved.node;
    const item = node.components.layoutChild ?? DEFAULT_FLEX_ITEM_LAYOUT;
    if (request.kind === 'bounds' || request.kind === 'bound') {
      const boundaries: SizingBoundary[] = [];
      for (const axis of ['horizontal', 'vertical'] as const)
        for (const bound of ['min', 'max'] as const) {
          if (
            request.kind === 'bound' &&
            (request.axis !== axis || request.bound !== bound)
          )
            continue;
          const value = item.bounds[axis][bound];
          if (value !== undefined && Number.isFinite(value))
            boundaries.push(
              boundary(
                resolved,
                axis,
                value,
                `${bound === 'min' ? 'Min' : 'Max'} ${value}`,
              ),
            );
        }
      return boundaries;
    }
    const axis = request.axis;
    const childrenOf = (parent: ResolvedSceneTarget): ResolvedSceneTarget[] => {
      const instanceId = parent.rootInstance?.id;
      if (instanceId) {
        const tree = resolveInstanceTree({ ...read, instanceId });
        return (
          tree?.layers.filter(
            (layer) =>
              layer.parentTarget &&
              sceneTargetKey(layer.parentTarget) ===
                sceneTargetKey(parent.target),
          ) ?? []
        );
      }
      return graph.getChildIds(parent.node.id).flatMap((id) => {
        const child = resolveSceneTarget({
          ...read,
          target: { kind: 'node', nodeId: id },
        });
        return child ? [child] : [];
      });
    };
    const intents: LayoutEditIntent[] = [];
    const sizeChild = (target: SceneTarget, value: 'fixed' | 'hug' | 'fill') =>
      createSetPropertyIntent(
        target,
        componentFieldTarget('layoutChild', ['sizing', axis] as const),
        value,
      );
    const sizeContainer = (target: SceneTarget, value: 'fixed' | 'hug') =>
      createSetPropertyIntent(
        target,
        componentFieldTarget('children', [
          'flexLayout',
          'sizing',
          axis,
        ] as const),
        value,
      );
    if (request.kind === 'child-sizing') {
      const parent = resolved.parentTarget
        ? resolveSceneTarget({ ...read, target: resolved.parentTarget })
        : undefined;
      const layout = parent ? getNodeAutoLayout(parent.node) : null;
      if (
        !parent ||
        !layout ||
        (request.value === 'fill' && !canFillAutoLayoutAxis(node, layout, axis))
      )
        return [];
      intents.push(sizeChild(resolved.target, request.value));
      if (
        childFillFixesParent(
          node,
          layout,
          childrenOf(parent)
            .map((child) => child.node)
            .filter(isCurrentFlexFlowChild),
          axis,
          request.value,
        )
      )
        intents.push(sizeContainer(parent.target, 'fixed'));
    } else {
      const layout = getNodeAutoLayout(node);
      if (!layout) return [];
      intents.push(sizeContainer(resolved.target, request.value));
      if (request.value === 'hug') {
        if (layout.direction === axis)
          intents.push(
            createSetPropertyIntent(
              resolved.target,
              componentFieldTarget('children', [
                'flexLayout',
                'distribution',
                'mode',
              ] as const),
              'packed',
            ),
          );
        const flowChildren = childrenOf(resolved).filter((child) =>
          isCurrentFlexFlowChild(child.node),
        );
        if (
          containerHugFixesFillChildren(
            layout,
            flowChildren.map((child) => child.node),
            axis,
          )
        ) {
          for (const child of flowChildren)
            if (child.node.components.layoutChild?.sizing[axis] === 'fill')
              intents.push(sizeChild(child.target, 'fixed'));
        }
      }
    }
    const planned = planEditIntents(read, intents);
    if (!planned.ok) return [];
    const patches = new Map<string, BaseNode>();
    for (const [id, components] of projectPlannedEditIntents(planned.plans)) {
      const source = graph.getNode(id);
      if (source)
        patches.set(id, {
          ...source,
          components: { ...source.components, ...components },
        });
    }
    // Only the edited Flex island can reflow. Ancestor transforms remain in the
    // read graph, so the output still has the complete world affine.
    const physicalId = resolved.rootInstance?.id ?? node.id;
    let root = graph.getNode(physicalId)!;
    let parent = graph.getParent(root.id);
    while (parent && getNodeAutoLayout(parent)) {
      root = parent;
      parent = graph.getParent(root.id);
    }
    const inputs = [root, ...graph.getDescendants(root.id)].map(
      (n) => patches.get(n.id) ?? n,
    );
    try {
      const projected = projectWireAutoLayout(
        inputs,
        graph,
        read,
        context.localScene,
      );
      for (const [id, value] of projected.nodes) patches.set(id, value);
      const previewGraph = projectedSceneGraph(
        graph,
        (id) => patches.get(id) ?? graph.getNode(id),
      );
      const result = resolveSceneTarget({
        ...read,
        graph: previewGraph,
        target: request.target,
      });
      if (!result) return [];
      const value =
        result.node.components.transform[
          axis === 'horizontal' ? 'width' : 'height'
        ];
      return [
        boundary(result, axis, value, String(Math.round(value * 1e10) / 1e10)),
      ];
    } catch {
      return [];
    }
  }
}
