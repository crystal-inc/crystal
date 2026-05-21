// apps/web/src/features/ai-preview/render/GhostContainer.ts
import { Container } from 'pixi.js';
import type { Container as PixiContainer } from 'pixi.js';
import * as engine from '@repo/engine';
import type { DraftScene } from '../DraftScene';
import type { DraftEvent, DraftNode } from '../DraftScene.types';
import { buildGhostShape } from './buildGhostShape';
import { makeMirrorSprite, disposeMirror } from './groupBMirror';
import { makeOverlay, type ResolveVariableFn } from './groupCOverlay';

// Digest separators: use control characters to avoid collision with node ids
const DIGEST_FIELD_SEP = '\u001f';   // unit separator
const DIGEST_RECORD_SEP = '\u001e';  // record separator

// Narrow interface: the bits of NodeSyncRenderer the ghost layer reads.
// Avoid coupling to the full renderer class to keep tests easy and the
// dependency direction clean.
export interface GhostRendererBridge {
  getShape(id: string): { container: PixiContainer } | undefined;
  getPixiApp(): import('pixi.js').Application | null;
  /** Subscribe to per-node changes in the main scene. Returns an unsubscribe fn. */
  subscribeNode(nodeId: string, cb: (node: engine.BaseNode | undefined) => void): () => void;
  /** Force the host engine to re-render the next frame. Called after any
   *  ghost-tree mutation so the user sees the change immediately, regardless
   *  of whether other dirty signals fire. */
  requestRender?(): void;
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

  // ── digest-based gating (#1 + #2) ─────────────────────────────
  private lastVirtualParentsDigest = '';
  private lastOverridesDigest = '';

  // ── shape-ref tracking (#6) ────────────────────────────────────
  private readonly lastNodeRef = new Map<string, engine.BaseNode>();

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
    const nodesMap = draft.nodesMap();
    const virtualParentsMap = draft.virtualParentsMap();
    const overridesArray = draft.overridesArray();
    if (nodesMap.size > 0 || virtualParentsMap.size > 0 || overridesArray.length > 0) {
      this.reconcile({ added: [...nodesMap.keys()], removed: [], changed: [] });
    }
  }

  destroy(): void {
    this.offDraft?.();
    this.offDraft = null;
    for (const unsub of this.nodeUnsubs.values()) unsub();
    this.nodeUnsubs.clear();
    for (const c of this.shapeMap.values()) c.destroy({ children: true });
    for (const m of this.mirrorMap.values()) disposeMirror(m);
    for (const o of this.overlayMap.values()) o.destroy({ children: true });
    this.shapeMap.clear();
    this.mirrorMap.clear();
    this.overlayMap.clear();
    this.lastNodeRef.clear();
    this.root.destroy({ children: true });
  }

  private reconcile(evt: DraftEvent): void {
    // Always keep the ghost root as the LAST child of its parent so it
    // renders ABOVE the page's real shapes. Real shapes are appended to
    // the parent container after our root is created, so without this
    // step we'd render under them and be invisible.
    if (this.root.parent) {
      const lastIdx = this.root.parent.children.length - 1;
      const ourIdx = this.root.parent.children.indexOf(this.root);
      if (ourIdx !== -1 && ourIdx !== lastIdx) {
        this.root.parent.setChildIndex(this.root, lastIdx);
      }
    }
    for (const id of evt.removed) this.removeShape(id);
    for (const id of evt.added) this.addShape(id);

    // Fix #6: only rebuild shape when the underlying node reference changed.
    const nodesMap = this.draft.nodesMap();
    for (const id of evt.changed) {
      if (!this.shapeMap.has(id)) continue;
      const currentNode = nodesMap.get(id)?.node;
      const lastNode = this.lastNodeRef.get(id);
      if (currentNode !== lastNode) {
        this.removeShape(id);
        this.addShape(id);
      }
    }

    // Fix #1: skip reconcileMirrors when virtualParents + nodes are unchanged
    // AND no adds/removes occurred (structural changes always re-run).
    const hasStructural = evt.added.length > 0 || evt.removed.length > 0;
    const vpDigest = this.computeVirtualParentsDigest();
    if (hasStructural || vpDigest !== this.lastVirtualParentsDigest) {
      this.lastVirtualParentsDigest = vpDigest;
      this.reconcileMirrors();
    }

    // Fix #2: skip reconcileOverlays when overrides are unchanged
    // AND no changed ids overlap with override target ids.
    const ovDigest = this.computeOverridesDigest();
    if (hasStructural || ovDigest !== this.lastOverridesDigest) {
      this.lastOverridesDigest = ovDigest;
      this.reconcileOverlays();
    } else if (evt.changed.length > 0) {
      // Changed event may affect overlay targets even if override set is same.
      const ovByNode = this.draft.overridesByNodeId();
      const affectsOverlay = evt.changed.some((id) => ovByNode.has(id));
      if (affectsOverlay) {
        this.reconcileOverlays();
      }
    }
    // Force a render so the ghost change shows up immediately. Without this,
    // the host engine only re-renders when its own dirty signals fire — our
    // ghost mutations don't trigger those, and the user would see the change
    // only after the next unrelated edit.
    this.bridge.requestRender?.();
  }

  private computeVirtualParentsDigest(): string {
    const entries = [...this.draft.virtualParentsMap().entries()];
    entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return entries.map(([k, v]) => `${k}${DIGEST_FIELD_SEP}${v ?? 'null'}`).join(DIGEST_RECORD_SEP);
  }

  private computeOverridesDigest(): string {
    const parts = this.draft.overridesArray().map((o) => {
      const keyPart = o.kind === 'variable-binding-override' ? `${DIGEST_FIELD_SEP}${o.key}` : '';
      return `${o.kind}${DIGEST_FIELD_SEP}${o.nodeId}${keyPart}`;
    });
    parts.sort();
    return parts.join(DIGEST_RECORD_SEP);
  }

  private addShape(id: string): void {
    this.removeShape(id);
    const draftNode = this.draft.nodesMap().get(id);
    if (!draftNode) return;
    const container = buildGhostShape(draftNode.node);
    this.attachUnderParent(container, draftNode);
    this.shapeMap.set(id, container);
    this.lastNodeRef.set(id, draftNode.node);
  }

  private removeShape(id: string): void {
    const shape = this.shapeMap.get(id);
    if (!shape) return;
    shape.destroy({ children: true });
    this.shapeMap.delete(id);
    this.lastNodeRef.delete(id);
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
    for (const m of this.mirrorMap.values()) disposeMirror(m);
    this.mirrorMap.clear();
    const app = this.bridge.getPixiApp();
    if (!app) return;
    const virtualParents = this.draft.virtualParentsMap();
    const nodes = this.draft.nodesMap();

    // Group virtual children by draft parent so we can do one layout pass per parent.
    const byParent = new Map<string, string[]>();
    for (const [realId, parentId] of virtualParents) {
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
      const draftParentNode = nodes.get(parentId)?.node;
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
    // Fix #5: use memoised index instead of filtering full array per call.
    const byId = this.draft.overridesByNodeId();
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
        const unsub = this.bridge.subscribeNode(id, (_node) => this.rebuildOverlayForId(id));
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
    // Fix #5: use memoised index (no full-array filter).
    const entries = this.draft.overridesByNodeId().get(realId) ?? [];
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
