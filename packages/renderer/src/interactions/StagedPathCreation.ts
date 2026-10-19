import { generateId } from '@repo/shared';
import type { PresenceProvider } from '../core/PresenceProvider';
import { createAuthoredLocalScenePublisher } from '../core/AuthoredLocalScenePublisher';
import { assignNumberedNodeNames } from '@repo/engine/operations';
import { cloneNode, type BaseNode } from '@repo/engine/nodes';
import type {
  LocalSceneView,
  OverlayOwner,
  OwnedLocalScene,
} from '@repo/engine/scene';
import type { CanvasStateProvider } from '../types';

export interface StagedPathCreationOptions {
  readonly localScene: LocalSceneView;
  readonly state: CanvasStateProvider;
  readonly presence?: PresenceProvider;
  readonly owner?: OverlayOwner;
}

/**
 * Owner-scoped path creation projection.
 *
 * A path exists only in LocalScene while it is being authored. The latest
 * immutable snapshot is added to the canonical graph by one labeled terminal
 * commit. Cancellation and teardown therefore have no document write to undo.
 */
export class StagedPathCreation {
  private readonly localScene: LocalSceneView;
  private readonly state: CanvasStateProvider;
  private readonly owner: OverlayOwner;
  private overlay: OwnedLocalScene;
  private staged: {
    readonly node: BaseNode;
    readonly parentId: string | null;
  } | null = null;
  private terminal = false;
  private readonly previewId = generateId();
  private readonly presence: PresenceProvider | undefined;

  constructor(options: StagedPathCreationOptions) {
    this.localScene = options.localScene;
    this.presence = options.presence;
    this.state = options.state;
    this.owner = options.owner ?? Symbol('staged-path-creation');
    const scene = options.localScene.forOwner(this.owner);
    this.overlay = options.presence
      ? createAuthoredLocalScenePublisher(
          options.presence,
          this.previewId,
        ).wrap(scene)
      : scene;
  }

  get isActive(): boolean {
    return this.staged !== null && !this.terminal;
  }

  get node(): BaseNode | null {
    return this.staged?.node ?? null;
  }

  preview(node: BaseNode, parentId: string | null): void {
    if (!this.state.isEditable()) {
      this.cancel();
      return;
    }
    if (this.terminal)
      throw new Error('StagedPathCreation is already terminal');
    const snapshot = cloneNode(node, 'variant');
    const previous = this.staged;
    if (previous && previous.node.id !== snapshot.id) {
      throw new Error('StagedPathCreation cannot change node identity');
    }
    if (!previous) {
      this.overlay.addGhost(snapshot, parentId);
    } else {
      this.overlay.batch(() => {
        this.overlay.overrideNode(snapshot.id, snapshot.components);
        if (previous.parentId !== parentId)
          this.overlay.reparent(snapshot.id, parentId);
      });
    }
    this.staged = Object.freeze({ node: snapshot, parentId });
  }

  async commit(label: string): Promise<BaseNode | null> {
    if (!this.state.isEditable()) {
      this.cancel();
      return null;
    }
    if (this.terminal) return null;
    const staged = this.staged;
    this.terminal = true;
    if (!staged) {
      this.release();
      return null;
    }
    const end = this.presence?.beginAuthoredCommit?.(this.previewId);
    const committed = { ...staged.node };
    try {
      await this.state.commit(label, (scene) => {
        assignNumberedNodeNames(scene, [committed]);
        scene.addNode(committed, staged.parentId ?? undefined);
      });
      return committed;
    } finally {
      end?.();
      this.release();
    }
  }

  cancel(): void {
    if (this.terminal) return;
    this.terminal = true;
    this.release();
  }

  destroy(): void {
    this.cancel();
  }

  private release(): void {
    this.staged = null;
    this.overlay.clear();
    this.localScene.releaseOwner(this.owner);
  }
}
