import {
  describeAccessibleNode,
  type AccessibleSceneNode,
} from '@repo/engine/accessibility';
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
   * The active page's scene graph. Typed as `ObservableGraph`, not the renderer
   * contract's `SceneGraphLike`, because the controller subscribes via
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

type Describe = (node: BaseNode) => AccessibleSceneNode;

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
  // Parents a live build must order once it drains (null when no build runs).
  private buildDisordered: Set<string | null> | null = null;
  private scheduledFrame: ScheduledFrame | null = null;
  private frameGeneration = 0;
  private viewport: ReturnType<
    AccessibilityStateProvider['getViewport']
  > | null = null;
  // Nodes read by the current controls, including ancestors that position them.
  private readonly controlGeometryIds = new Set<string>();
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
    this.buildDisordered = null;
    this.controlGeometryIds.clear();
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

    // Viewport, selection, and path-edit changes each move, or change which,
    // contextual controls exist. Coalesce them into ONE reproject at the end so
    // a combined notify (e.g. pan together with a selection change) makes a
    // single DOM pass instead of two.
    let shouldReproject = false;

    const nextViewport = this.provider.getViewport();
    if (!this.viewport || !sameViewport(this.viewport, nextViewport)) {
      this.viewport = nextViewport;
      this.mirror.setViewport(nextViewport);
      // Contextual controls are SCREEN-space: pan/zoom moves them even when no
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
    this.rebuild(true);
    const changed = (dirtyIds: Iterable<string> | null) => {
      if (!this.started || this.destroyed || this.graph !== graph) return;
      if (dirtyIds === null) {
        this.rebuild(false);
        this.reprojectContextualControls();
      } else this.queueDirty(dirtyIds);
    };
    this.unsubscribeGraph = this.effectiveSource
      ? subscribeEffectiveSceneChangesFrom(this.effectiveSource, changed)
      : graph.subscribeAll(changed);
  }

  private disconnectGraph(): void {
    this.unsubscribeGraph?.();
    this.unsubscribeGraph = null;
    this.buildScheduler.cancel();
    this.buildDisordered = null;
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
   * Materialize the whole active page, chunked; `reset` starts from an empty
   * mirror, otherwise existing elements are reconciled in place (diffed writes).
   * Edits landing meanwhile apply incrementally instead of restarting the walk.
   */
  private rebuild(reset: boolean): void {
    if (!this.graph || !this.mirror) return;
    if (reset) this.mirror.clear();
    this.mirror.setBusy(true);
    const graph = this.graph;
    const mirror = this.mirror;
    let runtime = this.readRuntimeState();
    let describe = this.describer(runtime);
    const priorityIds = new Set<string>(runtime.selection);
    if (runtime.editingId) priorityIds.add(runtime.editingId);
    const disordered = new Set<string | null>();
    // Priority branches are built out of root order.
    if (priorityIds.size) disordered.add(null);
    this.buildDisordered = disordered;
    const lastPlaced = new Map<string | null, string>();

    this.buildScheduler.start({
      scene: {
        getRootIds: () => graph.getRootIds(),
        getChildIds: (parentId) => graph.getChildIds(parentId),
        getParentId: (id) => graph.getNode(id)?.parentId ?? null,
      },
      priorityIds,
      beforeChunk: () => {
        // The walk reads the graph live, so edits queued since the last chunk go in first: the
        // mirror it walks has every node where the graph has it, and a node that moved is handed
        // back to this build before the build can end without it.
        this.publishDirty();
        runtime = this.readRuntimeState();
        describe = this.describer(runtime);
      },
      materialize: (id) => {
        const node = graph.getNode(id);
        if (!node) return false;
        const { parentId } = node;
        if (parentId !== null && !mirror.getElement(parentId)) return 'defer';
        const descriptor = describe(node);
        if (descriptor.hidden) {
          mirror.remove(id);
          return false;
        }
        mirror.upsert(descriptor);
        mirror.placeAfter(id, lastPlaced.get(parentId) ?? null);
        lastPlaced.set(parentId, id);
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
        this.buildDisordered = null;
        for (const parentId of disordered)
          mirror.orderChildren(parentId, this.childIdsOf(parentId));
        this.clearBusyIfSettled();
      },
    });
  }

  /** Per-pass memo: one runtime read describes each node at most once. */
  private describer(runtime: RuntimeState): Describe {
    const memo = new Map<string, AccessibleSceneNode>();
    return (node) => {
      let descriptor = memo.get(node.id);
      if (!descriptor) {
        descriptor = this.describe(node, runtime);
        memo.set(node.id, descriptor);
      }
      return descriptor;
    };
  }

  private childIdsOf(parentId: string | null): readonly string[] {
    if (!this.graph) return [];
    return parentId === null
      ? this.graph.getRootIds()
      : this.graph.getChildIds(parentId);
  }

  /**
   * Show a node under its graph parent, which must be shown. When both moved since the mirror last
   * caught up, that parent can still be shown inside the node itself, and an element cannot enter
   * its own branch: everything above the node then goes where the graph has it first.
   */
  private show(descriptor: AccessibleSceneNode): void {
    if (!this.graph || !this.mirror) return;
    const { id, parentId } = descriptor;
    if (parentId !== null && this.mirror.holds(id, parentId)) {
      const above: BaseNode[] = [];
      let node = this.graph.getNode(parentId);
      while (node) {
        above.push(node);
        node = node.parentId ? this.graph.getNode(node.parentId) : undefined;
      }
      // Topmost first, so each one enters a branch that already stands where it should.
      for (const ancestor of above.reverse())
        this.mirror.reparent(ancestor.id, ancestor.parentId);
    }
    this.mirror.upsert(descriptor);
  }

  private removeBranch(id: string): void {
    if (!this.mirror) return;
    this.buildScheduler.forget(this.mirror.remove(id));
  }

  private queueDirty(dirtyIds: Iterable<string>): void {
    if (!this.started || this.destroyed) return;
    for (const id of dirtyIds) this.pendingDirtyIds.add(id);
    if (this.pendingDirtyIds.size === 0 || this.scheduledFrame || !this.graph)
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
    this.publishDirty();
  }

  /** Bring the mirror up to every edit queued so far, instead of at the frame they wait for. */
  private publishDirty(): void {
    if (!this.started || this.destroyed || !this.graph || !this.mirror) return;
    const dirtyIds = this.pendingDirtyIds;
    this.cancelPendingFrame();
    if (dirtyIds.size === 0) return;

    // While a chunked build runs, edits inside its expanded part apply here; a
    // node under a parent the build has not expanded is left to the build, which
    // reads the graph live, so incoming writes never restart it.
    const building = this.buildScheduler.running;
    const describe = this.describer(this.readRuntimeState());
    const touched = new Set<string | null>();

    for (const id of dirtyIds) {
      const ancestry = this.visibleAncestry(id, describe);
      if (!ancestry) {
        this.removeBranch(id);
        continue;
      }
      const missing = ancestry.find(
        (node) => !this.mirror!.getElement(node.id),
      );
      if (!missing) {
        const node = ancestry[ancestry.length - 1]!;
        this.show(describe(node));
        touched.add(node.parentId);
        // An element kept from before a non-reset build, now under a parent the
        // build already expanded: the build skips the node's old listing, so
        // its branch would never be rebuilt. Hand it back to the build.
        if (
          building &&
          !this.buildScheduler.hasVisited(node.id) &&
          (node.parentId === null ||
            this.buildScheduler.hasVisited(node.parentId))
        )
          this.buildScheduler.revisit(node.id, node.parentId);
      } else if (
        building &&
        missing.parentId !== null &&
        !this.buildScheduler.hasVisited(missing.parentId)
      ) {
        // The build has not listed this parent's children yet; it will place
        // the node there, so drop any element left where it used to be.
        this.removeBranch(id);
      } else {
        touched.add(missing.parentId);
        this.materializeBranch(missing.id, describe, building);
      }
    }

    for (const parentId of touched) {
      if (this.buildDisordered) this.buildDisordered.add(parentId);
      else this.mirror.orderChildren(parentId, this.childIdsOf(parentId));
    }

    // A selected node's geometry (or its ancestor's) may have moved: reproject
    // its contextual controls so their screen positions stay in step.
    this.reprojectIfSelectionDirty(dirtyIds);
    this.clearBusyIfSettled();
  }

  private clearBusyIfSettled(): void {
    if (
      !this.buildScheduler.running &&
      this.scheduledFrame === null &&
      this.pendingDirtyIds.size === 0
    )
      this.mirror?.setBusy(false);
  }

  private reprojectIfSelectionDirty(dirtyIds: ReadonlySet<string>): void {
    for (const id of dirtyIds) {
      // A child moving re-places the selected Auto Layout frame's gap knobs.
      const parentId = this.graph?.getNode(id)?.parentId;
      if (
        this.controlGeometryIds.has(id) ||
        (parentId != null && this.selectedIds.has(parentId))
      ) {
        this.reprojectContextualControls();
        return;
      }
    }
  }

  private reprojectContextualControls(): void {
    if (!this.started || this.destroyed || !this.mirror) return;
    this.controlGeometryIds.clear();
    this.mirror.setContextualControls(
      projectContextualControls(
        this.provider,
        this.readRuntimeState(this.controlGeometryIds).geometryGraph ??
          undefined,
      ),
    );
  }

  private visibleAncestry(id: string, describe: Describe): BaseNode[] | null {
    if (!this.graph) return null;
    const ancestry: BaseNode[] = [];
    let node = this.graph.getNode(id);
    if (!node) return null;

    while (node) {
      if (describe(node).hidden) return null;
      ancestry.push(node);
      if (!node.parentId) break;
      node = this.graph.getNode(node.parentId);
      if (!node) return null;
    }
    ancestry.reverse();
    return ancestry;
  }

  /** Show a node whose element is missing, with its whole visible branch. */
  private materializeBranch(
    id: string,
    describe: Describe,
    building: boolean,
  ): void {
    if (!this.graph || !this.mirror) return;
    const node = this.graph.getNode(id);
    if (!node) return;
    const descriptor = describe(node);
    if (descriptor.hidden) return;
    this.show(descriptor);
    if (building) this.buildScheduler.markVisited(id);
    const childIds = this.graph.getChildIds(id);
    for (const childId of childIds)
      this.materializeBranch(childId, describe, building);
    // A child shown before this branch came here is still in its old place among the others.
    this.mirror.orderChildren(id, childIds);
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

  private readRuntimeState(readIds?: Set<string>): RuntimeState {
    const local = this.effectiveSource?.getLocalScene();
    const graph =
      this.graph && local ? effectiveSceneGraph(this.graph, local) : this.graph;
    // Memoized instance reads are shared within one scheduler chunk only;
    // the next animation frame refreshes canonical and private view inputs.
    const instances = new Map<string, BaseNode | undefined>();
    const geometryGraph = graph
      ? projectedSceneGraph(graph, (id) => {
          readIds?.add(id);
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
    this.pendingDirtyIds = new Set();
  }
}
