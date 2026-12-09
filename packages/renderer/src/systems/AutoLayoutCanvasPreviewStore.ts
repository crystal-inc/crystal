import type {
  AutoLayoutSizingPreview,
  AutoLayoutSizingPreviewPort,
} from './autoLayoutSizingPreview';
import { mapAffinePoint, type Point } from '@repo/engine/geometry';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  getNodeAutoLayout,
} from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';
import { planEditIntents } from '@repo/engine/operations';
import {
  resolveInstanceTree,
  resolveSceneTarget,
  sceneTargetKey,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../core/EnginePlugin';
import {
  singleSelectedTarget,
  type RendererSceneRead,
} from '../selection/projectSceneSelection';
import {
  createInstanceTextLayoutProjection,
  instanceLayoutNodeProjector,
} from './sceneGeometry/instanceTextLayoutProjection';
import { effectiveSceneGraph } from '../rendering/helpers/effectiveSceneGraph';
import { projectedSceneGraph } from '../rendering/helpers/projectedSceneGraph';
import { projectWireAutoLayout } from '../render-core/delta/projectWireAutoLayout';
import { projectPlannedEditIntents } from '../interactions/projectPlannedEditIntents';
import { autoLayoutSizingIntents } from '../interactions/helpers/autoLayoutSizingIntents';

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
    const textProjection = createInstanceTextLayoutProjection(
      context.getTextLayoutMetricsProvider?.(),
    );
    const read: RendererSceneRead = {
      projectLayoutNode: instanceLayoutNodeProjector(textProjection),
      graph,
      pageId: context.state.getActivePageId(),
      components: context.state.getComponentIndex(),
    };
    const tree =
      request.target.kind === 'instance-layer'
        ? resolveInstanceTree({
            ...read,
            instanceId: request.target.instanceId,
          })
        : undefined;
    const resolved =
      request.target.kind === 'instance-layer'
        ? tree?.hierarchy.find(request.target)
        : resolveSceneTarget({ ...read, target: request.target });
    if (
      !resolved ||
      (tree && !tree.hierarchy.isVisibleAndUnlocked(resolved)) ||
      textProjection?.deferredInstanceIds.size ||
      textProjection?.refusedKeys.size
    )
      return [];
    // The tree checked its virtual layers. Continue through the physical page.
    let ancestor: ResolvedSceneTarget | undefined = tree?.root ?? resolved;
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
    const intents = autoLayoutSizingIntents(read, resolved, request);
    if (!intents) return [];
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
      // Prospective sizing is a different read; keep its cache separate while sharing admission.
      textProjection?.projectedNodes.clear();
      const projected = projectWireAutoLayout(
        inputs,
        graph,
        read,
        context.localScene,
        textProjection,
      );
      // A preview boundary measured from unsolved geometry would be a guess.
      if (
        !projected.converged ||
        textProjection?.deferredInstanceIds.size ||
        textProjection?.refusedKeys.size
      )
        return [];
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
