// apps/web/src/features/ai-preview/render/GhostContainer.ts
import { Container } from 'pixi.js';
import type { Container as PixiContainer } from 'pixi.js';
import * as engine from '@repo/engine';
import type { DraftScene } from '../DraftScene';
import type { DraftEvent, DraftNode, OverrideEntry } from '../DraftScene.types';
import { buildGhostShape } from './buildGhostShape';
import { makeMirrorSprite } from './groupBMirror';
import { makeOverlay, type ResolveVariableFn } from './groupCOverlay';

// Narrow interface: the bits of NodeSyncRenderer the ghost layer reads.
// Avoid coupling to the full renderer class to keep tests easy and the
// dependency direction clean.
export interface GhostRendererBridge {
  getShape(id: string): { container: PixiContainer } | undefined;
  getPixiApp(): import('pixi.js').Application | null;
  /** Subscribe to per-node changes in the main scene. Returns an unsubscribe fn. */
  subscribeNode(nodeId: string, cb: () => void): () => void;
}

export class GhostContainer {
  readonly root: PixiContainer;
  private readonly shapeMap = new Map<string, PixiContainer>();
  private readonly mirrorMap = new Map<string, PixiContainer>();
  private readonly overlayMap = new Map<string, PixiContainer>();
  private readonly nodeUnsubs = new Map<string, () => void>();
  private readonly draft: DraftScene;
  private readonly bridge: GhostRendererBridge;
  private readonly getRealNode: ((id: string) => engine.BaseNode | undefined) | undefined;
  private readonly resolveVariable: ResolveVariableFn | undefined;
  private offDraft: (() => void) | null = null;

  constructor(
    draft: DraftScene,
    parent: PixiContainer,
    bridge: GhostRendererBridge,
    getRealNode?: (id: string) => engine.BaseNode | undefined,
    resolveVariable?: ResolveVariableFn,
  ) {
    this.draft = draft;
    this.bridge = bridge;
    this.getRealNode = getRealNode;
    this.resolveVariable = resolveVariable;
    this.root = new Container();
    this.root.label = 'ai-preview-ghost';
    this.root.alpha = 0.5;
    this.root.eventMode = 'none';
    this.root.sortableChildren = false;
    parent.addChild(this.root);

    this.offDraft = draft.subscribe((evt) => this.reconcile(evt));
    const snap = draft.snapshot();
    if (snap.nodes.size > 0 || snap.virtualParents.size > 0 || snap.overrides.length > 0) {
      this.reconcile({ added: [...snap.nodes.keys()], removed: [], changed: [] });
    }
  }

  destroy(): void {
    this.offDraft?.();
    this.offDraft = null;
    for (const unsub of this.nodeUnsubs.values()) unsub();
    this.nodeUnsubs.clear();
    for (const c of this.shapeMap.values()) c.destroy({ children: true });
    for (const m of this.mirrorMap.values()) m.destroy({ children: true });
    for (const o of this.overlayMap.values()) o.destroy({ children: true });
    this.shapeMap.clear();
    this.mirrorMap.clear();
    this.overlayMap.clear();
    this.root.destroy({ children: true });
  }

  private reconcile(evt: DraftEvent): void {
    for (const id of evt.removed) this.removeShape(id);
    for (const id of evt.added) this.addShape(id);
    for (const id of evt.changed) {
      if (this.shapeMap.has(id)) {
        this.removeShape(id);
        this.addShape(id);
      }
    }
    this.reconcileMirrors();
    this.reconcileOverlays();
  }

  private addShape(id: string): void {
    const draftNode = this.draft.snapshot().nodes.get(id);
    if (!draftNode) return;
    const container = buildGhostShape(draftNode.node);
    this.attachUnderParent(container, draftNode);
    this.shapeMap.set(id, container);
  }

  private removeShape(id: string): void {
    const shape = this.shapeMap.get(id);
    if (!shape) return;
    shape.destroy({ children: true });
    this.shapeMap.delete(id);
  }

  private attachUnderParent(container: PixiContainer, draftNode: DraftNode): void {
    const parentId = draftNode.node.parentId;
    if (parentId !== null && this.shapeMap.has(parentId)) {
      this.shapeMap.get(parentId)!.addChild(container);
    } else {
      this.root.addChild(container);
    }
  }

  private reconcileMirrors(): void {
    // Coarse but correct at draft sizes (typically <10 mirrors per cycle).
    for (const m of this.mirrorMap.values()) m.destroy({ children: true });
    this.mirrorMap.clear();
    const app = this.bridge.getPixiApp();
    if (!app) return;
    const snap = this.draft.snapshot();

    // Group virtual children by draft parent so we can do one layout pass per parent.
    const byParent = new Map<string, string[]>();
    for (const [realId, parentId] of snap.virtualParents) {
      if (parentId === null) continue;
      if (!byParent.has(parentId)) byParent.set(parentId, []);
      byParent.get(parentId)!.push(realId);
    }

    for (const [parentId, realIds] of byParent) {
      const parentContainer = this.shapeMap.get(parentId);

      if (!parentContainer) {
        // No draft shape for this parent — render mirrors at world position under root.
        for (const realId of realIds) {
          const realShape = this.bridge.getShape(realId)?.container;
          if (!realShape) continue;
          const mirror = makeMirrorSprite({ app, realShapeContainer: realShape });
          this.root.addChild(mirror);
          this.mirrorMap.set(realId, mirror);
        }
        continue;
      }

      // Parent IS a draft container — check for layout config.
      const draftParentNode = snap.nodes.get(parentId)?.node;
      const layout = draftParentNode?.components.children?.layout ?? null;

      if (!layout) {
        // No layout config — place mirrors at world-minus-parent-world (local coords).
        for (const realId of realIds) {
          const realShape = this.bridge.getShape(realId)?.container;
          if (!realShape) continue;
          const mirror = makeMirrorSprite({ app, realShapeContainer: realShape, parentContainer });
          parentContainer.addChild(mirror);
          this.mirrorMap.set(realId, mirror);
        }
        continue;
      }

      // Layout config present — compute laid-out positions and apply them.
      if (!this.getRealNode || !draftParentNode) continue;

      const childInputs: engine.LayoutChildInput[] = [];
      for (const realId of realIds) {
        const realNode = this.getRealNode(realId);
        if (!realNode) continue;
        childInputs.push({
          id: realId,
          transform: realNode.components.transform,
          layoutChild: realNode.components.layoutChild,
        });
      }
      if (childInputs.length === 0) continue;

      const results = engine.computeLayout(draftParentNode.components.transform, layout, childInputs);

      for (const realId of realIds) {
        const realShape = this.bridge.getShape(realId)?.container;
        if (!realShape) continue;
        const mirror = makeMirrorSprite({ app, realShapeContainer: realShape });
        const result = results.get(realId);
        if (result) {
          mirror.position.set(result.x, result.y);
        }
        parentContainer.addChild(mirror);
        this.mirrorMap.set(realId, mirror);
      }
    }
  }

  private reconcileOverlays(): void {
    for (const o of this.overlayMap.values()) o.destroy({ children: true });
    this.overlayMap.clear();
    if (!this.getRealNode) return;
    const snap = this.draft.snapshot();
    // Group overrides by node id so a single overlay carries all patches for that node.
    const byId = new Map<string, OverrideEntry[]>();
    for (const o of snap.overrides) {
      if (!byId.has(o.nodeId)) byId.set(o.nodeId, []);
      byId.get(o.nodeId)!.push(o);
    }
    for (const [realId, entries] of byId) {
      const realNode = this.getRealNode(realId);
      if (!realNode) continue;
      const overlay = makeOverlay({ realNode, entries, resolveVariable: this.resolveVariable });
      this.root.addChild(overlay);
      this.overlayMap.set(realId, overlay);
    }

    // Reconcile per-node subscriptions: subscribe for new ids, unsubscribe stale ones.
    const currentIds = new Set(this.overlayMap.keys());
    for (const [id, unsub] of this.nodeUnsubs) {
      if (!currentIds.has(id)) {
        unsub();
        this.nodeUnsubs.delete(id);
      }
    }
    for (const id of currentIds) {
      if (!this.nodeUnsubs.has(id)) {
        const unsub = this.bridge.subscribeNode(id, () => this.rebuildOverlayForId(id));
        this.nodeUnsubs.set(id, unsub);
      }
    }
  }

  private rebuildOverlayForId(realId: string): void {
    // Only rebuild if we still have an overlay for this id.
    if (!this.overlayMap.has(realId)) return;
    if (!this.getRealNode) return;
    // Destroy old overlay.
    const old = this.overlayMap.get(realId);
    old?.destroy({ children: true });
    // Build new from current state.
    const entries = this.draft.snapshot().overrides.filter((o) => o.nodeId === realId);
    if (entries.length === 0) {
      this.overlayMap.delete(realId);
      return;
    }
    const realNode = this.getRealNode(realId);
    if (!realNode) {
      this.overlayMap.delete(realId);
      return;
    }
    const overlay = makeOverlay({ realNode, entries, resolveVariable: this.resolveVariable });
    this.root.addChild(overlay);
    this.overlayMap.set(realId, overlay);
  }
}
