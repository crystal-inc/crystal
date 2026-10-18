import { describeAccessibleNode } from '@repo/engine/accessibility';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  componentIndexChangeInstances,
  resolveSceneTarget,
  sceneTargetKey,
  isComponentIndexChangeSource,
  type ComponentIndexReader,
  type SceneGraphLike,
  type SceneGraph,
} from '@repo/engine/scene';
import { effectiveSceneGraph, type CanvasStateProvider } from '@repo/renderer';
import { resolvedInstanceGeometryGraph } from '@repo/renderer/rendering/helpers/effectiveSceneGraph';
import { projectedSceneGraph } from '@repo/renderer/rendering/helpers/projectedSceneGraph';
import { selectedNodeIds } from '@repo/renderer/selection';
import { AccessibilityBuildScheduler } from './AccessibilityBuildScheduler';
import { projectContextualControls } from './projectContextualControls';
import { SpatialMirrorDom } from './SpatialMirrorDom';
import {
  subscribeEffectiveSceneChangesFrom,
  type EffectiveSceneNodeSource,
} from '../engine/currentLocalScene';

export type AccessibilityLocalSceneSource = Pick<
  EffectiveSceneNodeSource,
  'getLocalScene' | 'subscribeLocalScene'
>;

export type AccessibilityStateProvider = Pick<
  CanvasStateProvider,
  | 'getViewport'
  | 'getSelection'
  | 'getEditingState'
  | 'getEditingPathId'
  | 'getComponentIndex'
  | 'getActivePageId'
  | 'getActiveTool'
  | 'subscribe'
> & {
  /**
   * The active page's scene graph. Typed as `ObservableGraph` — not the renderer
   * contract's `SceneGraphLike` — because the controller subscribes via
   * `subscribeAll`. Production always supplies a full `SceneGraph`, narrowed once
   * at the `attachCanvasAccessibility` boundary, so the controller stays cast-free.
   */
  getGraph(): ObservableGraph;
};

interface ObservableGraph extends SceneGraphLike {
  subscribeNodes: SceneGraph['subscribeNodes'];
  subscribeAll(listener: (dirtyIds: ReadonlySet<string>) => void): () => void;
}

interface RuntimeState {
  readonly selection: ReadonlySet<string>;
  readonly editingId: string | null;
  readonly geometryGraph: SceneGraphLike | null;
}

interface ScheduledFrame {
  readonly id: number;
  readonly generation: number;
  readonly graph: ObservableGraph;
}

function sameViewport(
  left: ReturnType<AccessibilityStateProvider['getViewport']>,
  right: ReturnType<AccessibilityStateProvider['getViewport']>,
): boolean {
  return left.x === right.x && left.y === right.y && left.scale === right.scale;
}

export class CanvasAccessibilityController {
  private readonly host: HTMLElement;
  private readonly provider: AccessibilityStateProvider;
  private readonly localSceneSource: AccessibilityLocalSceneSource | undefined;
  private effectiveSource: EffectiveSceneNodeSource | null = null;
  private mirror: SpatialMirrorDom | null = null;
  private graph: ObservableGraph | null = null;
  private components: ComponentIndexReader | null = null;
  private unsubscribeGraph: (() => void) | null = null;
  private unsubscribeComponents: (() => void) | null = null;
  private unsubscribeProvider: (() => void) | null = null;
  private pendingDirtyIds = new Set<string>();
  private pendingNeedsOrdering = false;
  private buildPhase: 'rebuild' | 'dirty' | null = null;
  private scheduledFrame: ScheduledFrame | null = null;
  private frameGeneration = 0;
  private viewport: ReturnType<
    AccessibilityStateProvider['getViewport']
  > | null = null;
  private selectedIds: ReadonlySet<string> = new Set();
  private selectionTargets: ReturnType<
    AccessibilityStateProvider['getSelection']
  >['targets'] = new Map();
  private hoveredTargetKey: string | null = null;
  private editingId: string | null = null;
  private editingPathId: string | null = null;
  private activeTool: string | null = null;
  private started = false;
  private destroyed = false;
  private readonly buildScheduler = new AccessibilityBuildScheduler({
    now: () => performance.now(),
    scheduleChunk: (run) => requestAnimationFrame(() => run()),
  });

  constructor(
    host: HTMLElement,
    provider: AccessibilityStateProvider,
    localSceneSource?: AccessibilityLocalSceneSource,
  ) {
    this.host = host;
    this.provider = provider;
    this.localSceneSource = localSceneSource;
  }

  start(): void {
    if (this.started || this.destroyed) return;
    this.started = true;
    this.mirror = new SpatialMirrorDom(this.host);
    this.viewport = this.provider.getViewport();
    this.mirror.setViewport(this.viewport);
    this.captureRuntimeState();
    this.connectGraph(this.provider.getGraph());
    this.connectComponents(this.provider.getComponentIndex());
    this.reprojectContextualControls();
    this.unsubscribeProvider = this.provider.subscribe(
      this.handleProviderChange,
    );
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.started = false;
    this.unsubscribeProvider?.();
    this.unsubscribeProvider = null;
    this.disconnectGraph();
    this.disconnectComponents();
    this.cancelPendingFrame();
    this.buildScheduler.cancel();
    this.mirror?.destroy();
    this.mirror = null;
  }

  private readonly handleProviderChange = (): void => {
    if (!this.started || this.destroyed || !this.mirror) return;

    const nextGraph = this.provider.getGraph();
    const nextComponents = this.provider.getComponentIndex();
    if (nextComponents !== this.components) {
      this.connectComponents(nextComponents);
    }
    if (nextGraph !== this.graph) {
      this.cancelPendingFrame();
      this.disconnectGraph();
      this.viewport = this.provider.getViewport();
      this.mirror.setViewport(this.viewport);
      this.captureRuntimeState();
      this.connectGraph(nextGraph);
      this.reprojectContextualControls();
      return;
    }

    // Viewport, selection, and path-edit changes each move — or change which —
    // contextual controls exist. Coalesce them into ONE reproject at the end so
    // a combined notify (e.g. pan together with a selection change) makes a
    // single DOM pass instead of two.
    let shouldReproject = false;

    const nextViewport = this.provider.getViewport();
    if (!this.viewport || !sameViewport(this.viewport, nextViewport)) {
      this.viewport = nextViewport;
      this.mirror.setViewport(nextViewport);
      // Contextual controls are SCREEN-space — pan/zoom moves them even when no
      // node changed.
      shouldReproject = true;
    }

    const nextSceneSelection = this.provider.getSelection();
    const selectionChanged =
      this.selectionTargets !== nextSceneSelection.targets;
    const nextHoveredTargetKey = nextSceneSelection.hoveredTarget
      ? sceneTargetKey(nextSceneSelection.hoveredTarget)
      : null;
    const hoverChanged = this.hoveredTargetKey !== nextHoveredTargetKey;
    if (hoverChanged) {
      this.hoveredTargetKey = nextHoveredTargetKey;
      shouldReproject = true;
    }
    const nextSelection = selectionChanged
      ? selectedNodeIds(nextSceneSelection)
      : this.selectedIds;
    const nextEditingId = this.provider.getEditingState().nodeId;
    const editingChanged = this.editingId !== nextEditingId;
    if (this.selectedIds !== nextSelection || editingChanged) {
      const runtimeDirtyIds = new Set<string>(this.selectedIds);
      for (const id of nextSelection) runtimeDirtyIds.add(id);
      if (this.editingId) runtimeDirtyIds.add(this.editingId);
      if (nextEditingId) runtimeDirtyIds.add(nextEditingId);
      this.selectedIds = nextSelection;
      this.selectionTargets = nextSceneSelection.targets;
      this.editingId = nextEditingId;
      this.queueDirty(runtimeDirtyIds);
      // Selection and inline-edit presentation both drive which contextual
      // controls exist (text editing hides resize while keeping rotation).
      if (selectionChanged || editingChanged) shouldReproject = true;
    }

    const nextEditingPathId = this.provider.getEditingPathId();
    if (this.editingPathId !== nextEditingPathId) {
      this.editingPathId = nextEditingPathId;
      // Entering / leaving path-edit mode toggles the path-vertex controls.
      shouldReproject = true;
    }

    // Auto Layout spacing knobs exist only under the move tool.
    const nextActiveTool = this.provider.getActiveTool().activeTool;
    if (this.activeTool !== nextActiveTool) {
      this.activeTool = nextActiveTool;
      shouldReproject = true;
    }

    if (shouldReproject) this.reprojectContextualControls();
  };

  private connectGraph(graph: ObservableGraph): void {
    this.graph = graph;
    const local = this.localSceneSource;
    this.effectiveSource = local
      ? {
          getGraph: () => graph,
          getLocalScene: () => {
            const scene = local.getLocalScene();
            return scene?.isBasedOn(graph) ? scene : null;
          },
          subscribeLocalScene: local.subscribeLocalScene,
          // The controller owns provider graph identity changes in handleProviderChange.
          subscribeGraph: () => () => {},
        }
      : null;
    this.rebuild();
    const changed = (
      dirtyIds: Iterable<string> | null,
      origin: 'canonical' | 'local' | 'rebind' = 'canonical',
    ) => {
      if (!this.started || this.destroyed || this.graph !== graph) return;
      if (dirtyIds === null) {
        this.rebuild();
        this.reprojectContextualControls();
      } else this.queueDirty(dirtyIds, origin !== 'local');
    };
    this.unsubscribeGraph = this.effectiveSource
      ? subscribeEffectiveSceneChangesFrom(this.effectiveSource, changed)
      : graph.subscribeAll(changed);
  }

  private disconnectGraph(): void {
    this.unsubscribeGraph?.();
    this.unsubscribeGraph = null;
    this.buildScheduler.cancel();
    this.buildPhase = null;
    this.graph = null;
    this.effectiveSource = null;
  }

  private connectComponents(components: ComponentIndexReader): void {
    this.disconnectComponents();
    this.components = components;
    if (!isComponentIndexChangeSource(components)) return;
    this.unsubscribeComponents = components.subscribeComponentIndex(
      (change) => {
        if (!this.started || this.destroyed) return;
        const activePageId = this.provider.getActivePageId();
        this.queueDirty(
          new Set(
            componentIndexChangeInstances(components, change)
              .filter((instance) => instance.pageId === activePageId)
              .map((instance) => instance.nodeId),
          ),
        );
      },
    );
  }

  private disconnectComponents(): void {
    this.unsubscribeComponents?.();
    this.unsubscribeComponents = null;
    this.components = null;
  }

  /**
   * Materialize the whole active page from scratch, chunked. Clears the mirror,
   * raises `aria-busy`, and drives the tree through the build scheduler — the
   * first chunk runs synchronously (a small page is fully built before this
   * returns), the rest are time-sliced. Readiness includes any incremental
   * publication queued while the build was running.
   */
  private rebuild(): void {
    if (!this.graph || !this.mirror) return;
    this.mirror.clear();
    this.mirror.setBusy(true);
    const graph = this.graph;
    const mirror = this.mirror;
    let runtime = this.readRuntimeState();
    const priorityIds = new Set<string>(runtime.selection);
    if (runtime.editingId) priorityIds.add(runtime.editingId);

    this.buildPhase = 'rebuild';
    this.buildScheduler.start({
      scene: {
        getRootIds: () => graph.getRootIds(),
        getChildIds: (parentId) => graph.getChildIds(parentId),
        getParentId: (id) => graph.getNode(id)?.parentId ?? null,
      },
      priorityIds,
      beforeChunk: () => {
        runtime = this.readRuntimeState();
      },
      materialize: (id) => {
        const node = graph.getNode(id);
        if (!node) return false;
        const descriptor = this.describe(node, runtime);
        if (descriptor.hidden) return false;
        mirror.upsert(descriptor);
        return true;
      },
      onComplete: () => {
        if (
          !this.started ||
          this.destroyed ||
          this.graph !== graph ||
          this.mirror !== mirror
        )
          return;
        this.buildPhase = null;
        this.clearBusyIfSettled();
      },
    });
  }

  private queueDirty(dirtyIds: Iterable<string>, needsOrdering = true): void {
    if (!this.started || this.destroyed) return;
    for (const id of dirtyIds) {
      this.pendingDirtyIds.add(id);
      this.pendingNeedsOrdering ||= needsOrdering;
    }
    if (
      this.pendingDirtyIds.size === 0 ||
      this.scheduledFrame ||
      !this.graph ||
      this.buildPhase === 'dirty'
    )
      return;
    this.mirror?.setBusy(true);
    const generation = ++this.frameGeneration;
    const graph = this.graph;
    const id = requestAnimationFrame(() => this.flushDirty(generation, graph));
    this.scheduledFrame = { id, generation, graph };
  }

  private flushDirty(generation: number, graph: ObservableGraph): void {
    const scheduled = this.scheduledFrame;
    if (
      !scheduled ||
      scheduled.generation !== generation ||
      scheduled.graph !== graph
    )
      return;
    this.scheduledFrame = null;
    if (!this.started || this.destroyed || this.graph !== graph || !this.mirror)
      return;
    const dirtyIds = this.pendingDirtyIds;
    this.pendingDirtyIds = new Set();
    let needsOrdering = this.pendingNeedsOrdering;
    this.pendingNeedsOrdering = false;

    // A dirty batch arriving while the initial chunked build is still in flight
    // reconciles a PARTIAL mirror, so an incremental upsert could orphan a node
    // whose parent chunk has not run yet. Fold the batch into a fresh rebuild
    // instead: `rebuild` clears the mirror and starts a new generation, which
    // supersedes the stale build (its queued chunks become no-ops) — no
    // duplicate element can appear and the final DOM matches the current graph.
    if (this.buildScheduler.running) {
      // `rebuild` clears the mirror INCLUDING the screen-space contextual layer,
      // so always repopulate it — an unrelated dirty node must not drop the
      // selection's handles. `reprojectContextualControls` is O(selected) and
      // no-ops to an empty layer when nothing is selected.
      this.rebuild();
      this.reprojectContextualControls();
      return;
    }

    let runtime = this.readRuntimeState();
    const materialized = new Set<string>();
    const newBranches = new Set<string>();
    let discoveredAncestors: string[] = [];

    this.buildPhase = 'dirty';
    this.buildScheduler.start({
      scene: {
        getRootIds: () => [...dirtyIds],
        getChildIds: (id) => {
          const children = newBranches.has(id) ? graph.getChildIds(id) : [];
          if (!discoveredAncestors.length) return children;
          // A child-first dirty batch may create its missing ancestors first;
          // schedule those branches too so their other children are not lost.
          const ancestors = discoveredAncestors;
          discoveredAncestors = [];
          return [...children, ...ancestors];
        },
        getParentId: () => null,
      },
      priorityIds: runtime.selection,
      beforeChunk: () => {
        runtime = this.readRuntimeState();
      },
      materialize: (id) => {
        if (materialized.has(id)) return newBranches.has(id);
        const ancestry = this.visibleAncestry(id, runtime);
        if (!ancestry) {
          this.mirror?.remove(id);
          return false;
        }
        for (const node of ancestry) {
          const existed = this.mirror?.getElement(node.id) !== undefined;
          if (node.id !== id && existed) continue;
          this.mirror?.upsert(this.describe(node, runtime));
          materialized.add(node.id);
          if (!existed) {
            newBranches.add(node.id);
            needsOrdering = true;
            if (node.id !== id) discoveredAncestors.push(node.id);
          }
        }
        return true;
      },
      onComplete: () => {
        if (!this.started || this.destroyed || this.graph !== graph) return;
        this.buildPhase = null;
        // Local geometry cannot change the committed mirror's sibling order.
        // Canonical changes and newly visible handles retain reconciliation.
        if (needsOrdering) this.orderDirtyHandles(dirtyIds);
        this.reprojectIfSelectionDirty(dirtyIds, runtime);
        // Later publications remain pending while this budgeted batch drains.
        this.queueDirty([], false);
        this.clearBusyIfSettled();
      },
    });
  }

  private clearBusyIfSettled(): void {
    if (
      !this.buildScheduler.running &&
      this.scheduledFrame === null &&
      this.pendingDirtyIds.size === 0
    )
      this.mirror?.setBusy(false);
  }

  private reprojectIfSelectionDirty(
    dirtyIds: ReadonlySet<string>,
    runtime: RuntimeState,
  ): void {
    if (this.selectedIds.size === 0) return;
    for (const id of dirtyIds) {
      // A child moving re-places the selected Auto Layout frame's gap knobs.
      const parentId = this.graph?.getNode(id)?.parentId;
      if (
        this.selectedIds.has(id) ||
        (parentId != null && this.selectedIds.has(parentId))
      ) {
        this.reprojectContextualControls(runtime);
        return;
      }
    }
  }

  private reprojectContextualControls(
    runtime: RuntimeState = this.readRuntimeState(),
  ): void {
    if (!this.started || this.destroyed || !this.mirror) return;
    this.mirror.setContextualControls(
      projectContextualControls(
        this.provider,
        runtime.geometryGraph ?? undefined,
      ),
    );
  }

  private orderDirtyHandles(dirtyIds: ReadonlySet<string>): void {
    if (!this.graph || !this.mirror) return;
    const dirtyByParent = new Map<string | null, Set<string>>();
    for (const id of dirtyIds) {
      const node = this.graph.getNode(id);
      if (!node || !this.mirror.getElement(id)) continue;
      let siblings = dirtyByParent.get(node.parentId);
      if (!siblings) {
        siblings = new Set();
        dirtyByParent.set(node.parentId, siblings);
      }
      siblings.add(id);
    }

    for (const [parentId, dirtySiblings] of dirtyByParent) {
      const siblingIds = this.graph.getChildIds(parentId);
      let nextVisibleId: string | null = null;
      for (let index = siblingIds.length - 1; index >= 0; index--) {
        const id = siblingIds[index]!;
        if (!this.mirror.getElement(id)) continue;
        if (dirtySiblings.has(id)) this.mirror.placeBefore(id, nextVisibleId);
        nextVisibleId = id;
      }
    }
  }

  private visibleAncestry(
    id: string,
    runtime: RuntimeState,
  ): BaseNode[] | null {
    if (!this.graph) return null;
    const ancestry: BaseNode[] = [];
    let node = this.graph.getNode(id);
    if (!node) return null;

    while (node) {
      if (this.describe(node, runtime).hidden) return null;
      ancestry.push(node);
      if (!node.parentId) break;
      node = this.graph.getNode(node.parentId);
      if (!node) return null;
    }
    ancestry.reverse();
    return ancestry;
  }

  private describe(node: BaseNode, runtime: RuntimeState) {
    const projected = runtime.geometryGraph?.getNode(node.id);
    // The logical mirror retains committed hierarchy. A structural preview's
    // transform is relative to its effective parent, so do not install it under
    // a different committed parent. Geometry-only views use paint's projection.
    const sameParent = projected?.parentId === node.parentId;
    const effectiveNode =
      this.graph && hasComponent(node, 'instance')
        ? sameParent
          ? (projected ?? node)
          : (resolveSceneTarget({
              pageId: this.provider.getActivePageId(),
              graph: this.graph,
              components: this.provider.getComponentIndex(),
              target: nodeSceneTarget(node.id),
            })?.node ?? node)
        : node;
    const descriptor = describeAccessibleNode(effectiveNode, {
      selected: runtime.selection.has(node.id),
      editing: runtime.editingId === node.id,
    });
    return sameParent && projected
      ? {
          ...descriptor,
          parentId: node.parentId,
          localTransform: projected.components.transform,
        }
      : descriptor;
  }

  private captureRuntimeState(): void {
    const selection = this.provider.getSelection();
    this.selectionTargets = selection.targets;
    this.hoveredTargetKey = selection.hoveredTarget
      ? sceneTargetKey(selection.hoveredTarget)
      : null;
    this.selectedIds = selectedNodeIds(selection);
    this.editingId = this.provider.getEditingState().nodeId;
    this.editingPathId = this.provider.getEditingPathId();
    this.activeTool = this.provider.getActiveTool().activeTool;
  }

  private readRuntimeState(): RuntimeState {
    const local = this.effectiveSource?.getLocalScene();
    const graph =
      this.graph && local ? effectiveSceneGraph(this.graph, local) : this.graph;
    // Memoized instance reads are shared within one scheduler chunk only;
    // the next animation frame refreshes canonical and private view inputs.
    const instances = new Map<string, BaseNode | undefined>();
    const geometryGraph = graph
      ? projectedSceneGraph(graph, (id) => {
          const node = graph.getNode(id);
          if (!node || !hasComponent(node, 'instance')) return node;
          if (!instances.has(id)) {
            // Retain the existing per-root projection budget: a large page must
            // not exhaust one shared allowance and silently expose raw boxes.
            instances.set(
              id,
              resolvedInstanceGeometryGraph({
                pageId: this.provider.getActivePageId(),
                graph,
                components: this.provider.getComponentIndex(),
              }).getNode(id),
            );
          }
          return instances.get(id);
        })
      : null;
    return {
      geometryGraph,
      selection: this.selectedIds,
      editingId: this.provider.getEditingState().nodeId,
    };
  }

  private cancelPendingFrame(): void {
    if (this.scheduledFrame) cancelAnimationFrame(this.scheduledFrame.id);
    this.scheduledFrame = null;
    this.pendingDirtyIds.clear();
    this.pendingNeedsOrdering = false;
  }
}
