// apps/web/src/features/ai-preview/render/GhostContainer.ts
import { Container } from 'pixi.js';
import type { Container as PixiContainer } from 'pixi.js';
import type { DraftScene } from '../DraftScene';
import type { DraftEvent, DraftNode } from '../DraftScene.types';
import { buildGhostShape } from './buildGhostShape';

export class GhostContainer {
  readonly root: PixiContainer;
  private readonly shapeMap = new Map<string, PixiContainer>();
  private readonly draft: DraftScene;
  private offDraft: (() => void) | null = null;

  constructor(draft: DraftScene, parent: PixiContainer) {
    this.draft = draft;
    this.root = new Container();
    this.root.label = 'ai-preview-ghost';
    this.root.alpha = 0.5;
    this.root.eventMode = 'none';
    this.root.sortableChildren = false;
    parent.addChild(this.root);

    this.offDraft = draft.subscribe((evt) => this.reconcile(evt));
    // Apply current draft state on init (in case nodes were added before subscription).
    const snap = draft.snapshot();
    if (snap.nodes.size > 0) {
      this.reconcile({ added: [...snap.nodes.keys()], removed: [], changed: [] });
    }
  }

  destroy(): void {
    this.offDraft?.();
    this.offDraft = null;
    for (const c of this.shapeMap.values()) c.destroy({ children: true });
    this.shapeMap.clear();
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
      // Parent is another ghost — nest under it.
      this.shapeMap.get(parentId)!.addChild(container);
    } else {
      // Parent is real (or null/root) — attach directly to the ghost root.
      // The container's local transform already carries world coords via buildGhostShape.
      this.root.addChild(container);
    }
  }
}
