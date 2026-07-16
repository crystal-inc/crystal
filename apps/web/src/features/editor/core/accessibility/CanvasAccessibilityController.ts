import { describeAccessibleNode } from '@repo/engine/accessibility';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { CanvasStateProvider } from '@repo/renderer';
import { projectContextualControls } from './projectContextualControls';
import { SpatialMirrorDom } from './SpatialMirrorDom';

export type AccessibilityStateProvider = Pick<
  CanvasStateProvider,
  | 'getGraph'
  | 'getViewport'
  | 'getSelection'
  | 'getEditingState'
  | 'getEditingPathId'
  | 'subscribe'
>;

interface ObservableGraph extends SceneGraphLike {
  subscribeAll(listener: (dirtyIds: ReadonlySet<string>) => void): () => void;
}

interface RuntimeState {
  readonly selection: ReadonlySet<string>;
  readonly editingId: string | null;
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
  private mirror: SpatialMirrorDom | null = null;
  private graph: ObservableGraph | null = null;
  private unsubscribeGraph: (() => void) | null = null;
  private unsubscribeProvider: (() => void) | null = null;
  private pendingDirtyIds = new Set<string>();
  private scheduledFrame: ScheduledFrame | null = null;
  private frameGeneration = 0;
  private viewport: ReturnType<AccessibilityStateProvider['getViewport']> | null = null;
  private selectedIds: ReadonlySet<string> = new Set();
  private editingId: string | null = null;
  private editingPathId: string | null = null;
  private started = false;
  private destroyed = false;

  constructor(
    host: HTMLElement,
    provider: AccessibilityStateProvider,
  ) {
    this.host = host;
    this.provider = provider;
  }

  start(): void {
    if (this.started || this.destroyed) return;
    this.started = true;
    this.mirror = new SpatialMirrorDom(this.host);
    this.viewport = this.provider.getViewport();
    this.mirror.setViewport(this.viewport);
    this.captureRuntimeState();
    this.connectGraph(this.provider.getGraph() as ObservableGraph);
    this.reprojectContextualControls();
    this.unsubscribeProvider = this.provider.subscribe(this.handleProviderChange);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.started = false;
    this.unsubscribeProvider?.();
    this.unsubscribeProvider = null;
    this.disconnectGraph();
    this.cancelPendingFrame();
    this.mirror?.destroy();
    this.mirror = null;
  }

  private readonly handleProviderChange = (): void => {
    if (!this.started || this.destroyed || !this.mirror) return;

    const nextGraph = this.provider.getGraph() as ObservableGraph;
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

    const nextViewport = this.provider.getViewport();
    if (!this.viewport || !sameViewport(this.viewport, nextViewport)) {
      this.viewport = nextViewport;
      this.mirror.setViewport(nextViewport);
      // Contextual controls are SCREEN-space — pan/zoom moves them even when no
      // node changed, so reproject on every viewport change.
      this.reprojectContextualControls();
    }

    const nextSelection = this.provider.getSelection().selectedIds;
    const nextEditingId = this.provider.getEditingState().nodeId;
    if (this.selectedIds !== nextSelection || this.editingId !== nextEditingId) {
      const runtimeDirtyIds = new Set<string>(this.selectedIds);
      for (const id of nextSelection) runtimeDirtyIds.add(id);
      if (this.editingId) runtimeDirtyIds.add(this.editingId);
      if (nextEditingId) runtimeDirtyIds.add(nextEditingId);
      const selectionChanged = this.selectedIds !== nextSelection;
      this.selectedIds = nextSelection;
      this.editingId = nextEditingId;
      this.queueDirty(runtimeDirtyIds);
      // Selection drives which contextual controls exist — reproject the layer.
      if (selectionChanged) this.reprojectContextualControls();
    }

    const nextEditingPathId = this.provider.getEditingPathId();
    if (this.editingPathId !== nextEditingPathId) {
      this.editingPathId = nextEditingPathId;
      // Entering / leaving path-edit mode toggles the path-vertex controls —
      // reproject the layer (same pattern as the selection-change reproject).
      this.reprojectContextualControls();
    }
  };

  private connectGraph(graph: ObservableGraph): void {
    this.graph = graph;
    this.rebuild();
    this.unsubscribeGraph = graph.subscribeAll((dirtyIds) => {
      if (!this.started || this.destroyed || this.graph !== graph) return;
      this.queueDirty(dirtyIds);
    });
  }

  private disconnectGraph(): void {
    this.unsubscribeGraph?.();
    this.unsubscribeGraph = null;
    this.graph = null;
  }

  private rebuild(): void {
    if (!this.graph || !this.mirror) return;
    this.mirror.clear();
    const runtime = this.readRuntimeState();
    for (const id of this.graph.getRootIds()) {
      this.materializeBranch(id, runtime);
    }
  }

  private materializeBranch(id: string, runtime: RuntimeState): void {
    if (!this.graph || !this.mirror) return;
    const node = this.graph.getNode(id);
    if (!node) return;
    const descriptor = this.describe(node, runtime);
    if (descriptor.hidden) return;
    this.mirror.upsert(descriptor);
    for (const childId of this.graph.getChildIds(id)) {
      this.materializeBranch(childId, runtime);
    }
  }

  private queueDirty(dirtyIds: ReadonlySet<string>): void {
    if (!this.started || this.destroyed) return;
    for (const id of dirtyIds) this.pendingDirtyIds.add(id);
    if (this.pendingDirtyIds.size === 0 || this.scheduledFrame || !this.graph) return;
    const generation = ++this.frameGeneration;
    const graph = this.graph;
    const id = requestAnimationFrame(() => this.flushDirty(generation, graph));
    this.scheduledFrame = { id, generation, graph };
  }

  private flushDirty(generation: number, graph: ObservableGraph): void {
    const scheduled = this.scheduledFrame;
    if (!scheduled || scheduled.generation !== generation || scheduled.graph !== graph) return;
    this.scheduledFrame = null;
    if (!this.started || this.destroyed || this.graph !== graph || !this.mirror) return;
    const dirtyIds = this.pendingDirtyIds;
    this.pendingDirtyIds = new Set();
    const runtime = this.readRuntimeState();
    const materialized = new Set<string>();

    for (const id of dirtyIds) {
      if (materialized.has(id)) continue;
      const ancestry = this.visibleAncestry(id, runtime);
      if (!ancestry) {
        this.mirror.remove(id);
        continue;
      }

      const targetExisted = this.mirror.getElement(id) !== undefined;
      for (const node of ancestry) {
        if (node.id !== id && this.mirror.getElement(node.id)) continue;
        this.mirror.upsert(this.describe(node, runtime));
        materialized.add(node.id);
      }
      if (!targetExisted) {
        for (const childId of this.graph.getChildIds(id)) {
          this.materializeDirtyBranch(childId, runtime, materialized);
        }
      }
    }

    this.orderDirtyHandles(dirtyIds);

    // A selected node's geometry (or its ancestor's) may have moved — reproject
    // its contextual controls so their screen positions stay in step.
    for (const id of dirtyIds) {
      if (this.selectedIds.has(id)) {
        this.reprojectContextualControls();
        break;
      }
    }
  }

  private reprojectContextualControls(): void {
    if (!this.started || this.destroyed || !this.mirror) return;
    this.mirror.setContextualControls(projectContextualControls(this.provider));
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

  private visibleAncestry(id: string, runtime: RuntimeState): BaseNode[] | null {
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

  private materializeDirtyBranch(
    id: string,
    runtime: RuntimeState,
    materialized: Set<string>,
  ): void {
    if (!this.graph || !this.mirror) return;
    const node = this.graph.getNode(id);
    if (!node) return;
    const descriptor = this.describe(node, runtime);
    if (descriptor.hidden) return;
    this.mirror.upsert(descriptor);
    materialized.add(id);
    for (const childId of this.graph.getChildIds(id)) {
      this.materializeDirtyBranch(childId, runtime, materialized);
    }
  }

  private describe(node: BaseNode, runtime: RuntimeState) {
    return describeAccessibleNode(node, {
      selected: runtime.selection.has(node.id),
      editing: runtime.editingId === node.id,
    });
  }

  private captureRuntimeState(): void {
    this.selectedIds = this.provider.getSelection().selectedIds;
    this.editingId = this.provider.getEditingState().nodeId;
    this.editingPathId = this.provider.getEditingPathId();
  }

  private readRuntimeState(): RuntimeState {
    return {
      selection: this.provider.getSelection().selectedIds,
      editingId: this.provider.getEditingState().nodeId,
    };
  }

  private cancelPendingFrame(): void {
    if (this.scheduledFrame) cancelAnimationFrame(this.scheduledFrame.id);
    this.scheduledFrame = null;
    this.pendingDirtyIds.clear();
  }
}
