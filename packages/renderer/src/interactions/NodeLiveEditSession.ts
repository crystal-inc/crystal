import { LocalMutationDeniedError } from '@repo/engine/scene';
import {
  devTrace,
  devTraceId,
  devTraceObjectId,
  generateId,
} from '@repo/shared';
import type {
  OwnedLocalScene,
  OverlayOwner,
  SceneGraphLike,
} from '@repo/engine/scene';
import type {
  NodeComponentOverride,
  PresenceProvider,
  GestureKind,
} from '../core/PresenceProvider';
import {
  createAuthoredEditProjectionPublisher,
  type AuthoredEditProjectionPublisher,
} from '../core/AuthoredEditProjection';
import type { CanvasStateProvider } from '../types';
import { LiveEditSession, type LiveEditProjection } from './LiveEditSession';

export interface NodeLiveEditIntent {
  readonly kind: 'node';
  readonly id: string;
  readonly patch: NodeComponentOverride;
  readonly transformSpace?: 'world' | 'local';
}

export type OverlayBackend = 'presence' | 'localScene';

export type NodeLiveEditFinalize = (graph: SceneGraphLike) => void;

interface NodeCommitPlan {
  readonly finalize: NodeLiveEditFinalize;
}

const PRESENCE_ROUTED_KEYS = ['transform'] as const;

class NodeLiveEditProjection implements LiveEditProjection<
  NodeLiveEditIntent,
  undefined,
  SceneGraphLike,
  NodeCommitPlan,
  SceneGraphLike
> {
  private readonly debugId = devTraceId('node-projection');
  private readonly presence: PresenceProvider;
  private readonly localScene: OwnedLocalScene;
  private readonly overlay: OverlayBackend | undefined;
  private readonly gestureId: string;
  private readonly kind: GestureKind;
  private readonly authoredEditPublisher: AuthoredEditProjectionPublisher | null;
  private overrides = new Map<string, NodeComponentOverride>();
  private transformSpaces = new Map<string, 'world' | 'local'>();
  private usedPresence = false;
  private seedNodeIds: readonly string[] | undefined;
  private finalizeCommit: NodeLiveEditFinalize | undefined;

  constructor(options: {
    readonly presence: PresenceProvider;
    readonly localScene: OwnedLocalScene;
    readonly overlay?: OverlayBackend;
    readonly gestureId?: string;
    readonly kind?: GestureKind;
    /** Publish this authored edit even when LocalScene renders its preview. */
    readonly publishAuthoredEdit?: boolean;
  }) {
    this.presence = options.presence;
    this.localScene = options.localScene;
    this.overlay = options.overlay;
    this.gestureId = options.gestureId ?? generateId();
    this.kind = options.kind ?? 'drag';
    const publishAuthoredEdit =
      options.publishAuthoredEdit ?? options.overlay === 'presence';
    this.authoredEditPublisher = publishAuthoredEdit
      ? createAuthoredEditProjectionPublisher(this.presence, this.gestureId)
      : null;
    devTrace('node-projection.created', () => ({
      projectionId: this.debugId,
      overlay: this.overlay ?? 'routed',
      gestureId: this.gestureId,
      kind: this.kind,
      localScene: devTraceObjectId(this.localScene as object, 'overlay'),
    }));
  }

  seed(nodeIds: readonly string[] | undefined): void {
    this.seedNodeIds = nodeIds;
    devTrace('node-projection.seed', () => ({
      projectionId: this.debugId,
      nodeIds,
    }));
  }

  finalize(finalize: NodeLiveEditFinalize): void {
    this.finalizeCommit = finalize;
    devTrace('node-projection.finalize-set', () => ({
      projectionId: this.debugId,
      hasFinalize: finalize !== undefined,
    }));
  }

  beginAuthoredCommit(): (() => void) | undefined {
    return this.presence.beginAuthoredCommit?.(this.gestureId);
  }

  getCommitGestureId(): string {
    return this.gestureId;
  }

  capture(): undefined {
    return undefined;
  }

  begin(): void {
    this.overrides.clear();
    this.transformSpaces.clear();
    this.usedPresence = false;
    devTrace('node-projection.begin', () => ({
      projectionId: this.debugId,
      overlay: this.overlay ?? 'routed',
      seedNodeIds: this.seedNodeIds,
    }));
    if (this.seedNodeIds !== undefined && this.overlay === 'presence') {
      this.usedPresence = true;
      const snapshot = {
        gestureId: this.gestureId,
        kind: this.kind,
        nodeIds: this.seedNodeIds,
        overrides: new Map(),
      };
      this.presence.setLocalPresence(snapshot);
      this.authoredEditPublisher?.publish(snapshot);
    } else if (this.seedNodeIds !== undefined && this.authoredEditPublisher) {
      this.authoredEditPublisher.publish({
        gestureId: this.gestureId,
        kind: this.kind,
        nodeIds: this.seedNodeIds,
        overrides: new Map(),
      });
    }
  }

  preview(_owner: OverlayOwner, intent: NodeLiveEditIntent): void {
    const transformSpaces = new Map(this.transformSpaces);
    this.validateTransformSpace(intent, transformSpaces);
    this.transformSpaces = transformSpaces;
    // Every published frame owns its map. Copy before the incremental edit so
    // subscribers may retain the previous snapshot without seeing it mutate.
    this.overrides = new Map(this.overrides);
    this.mergeOverride(intent);
    const routedToPresence = this.backendFor(intent.patch) === 'presence';
    if (routedToPresence) {
      this.usedPresence = true;
    } else {
      this.localScene.overrideNode(intent.id, intent.patch);
    }
    this.publishCurrentFrame();
  }

  previewBatch(
    _owner: OverlayOwner,
    intents: readonly NodeLiveEditIntent[],
  ): void {
    if (intents.length === 0) return;
    // A batch is one complete preview frame. Build it independently so an id
    // omitted by the next frame cannot retain a stale transform/appearance.
    const transformSpaces = new Map<string, 'world' | 'local'>();
    for (const intent of intents) {
      this.validateTransformSpace(intent, transformSpaces);
    }
    const previousOverrideIds = [...this.overrides.keys()];
    const nextOverrides = new Map<string, NodeComponentOverride>();
    let routedToPresence = false;
    this.localScene.batch(() => {
      for (const id of previousOverrideIds) {
        this.localScene.releaseOverride(id);
      }
      for (const intent of intents) {
        const previous = nextOverrides.get(intent.id);
        nextOverrides.set(
          intent.id,
          previous ? { ...previous, ...intent.patch } : intent.patch,
        );
        if (this.backendFor(intent.patch) === 'presence') {
          routedToPresence = true;
        } else {
          this.localScene.overrideNode(intent.id, intent.patch);
        }
      }
    });
    this.overrides = nextOverrides;
    this.transformSpaces = transformSpaces;

    if (routedToPresence) {
      this.usedPresence = true;
    }
    this.publishCurrentFrame();
  }

  private publishCurrentFrame(): void {
    const snapshot = this.snapshot();
    this.authoredEditPublisher?.publish(snapshot);
    if (this.usedPresence) this.presence.setLocalPresence(snapshot);
  }

  private mergeOverride(intent: NodeLiveEditIntent): void {
    const previous = this.overrides.get(intent.id);
    this.overrides.set(
      intent.id,
      previous ? { ...previous, ...intent.patch } : intent.patch,
    );
  }

  private snapshot() {
    return {
      gestureId: this.gestureId,
      kind: this.kind,
      nodeIds: [...this.overrides.keys()],
      overrides: this.overrides,
    };
  }

  prepareCommit(): NodeCommitPlan {
    devTrace('node-projection.prepare-commit', () => ({
      projectionId: this.debugId,
      overrideIds: [...this.overrides.keys()],
      hasFinalize: this.finalizeCommit !== undefined,
    }));
    if (!this.finalizeCommit) {
      throw new Error('Node overlay commit requires an explicit finalize');
    }
    return { finalize: this.finalizeCommit };
  }

  prepareBatchCommit(): NodeCommitPlan {
    return this.prepareCommit();
  }

  applyCommit(plan: NodeCommitPlan, graph: SceneGraphLike): void {
    devTrace('node-projection.apply.begin', () => ({
      projectionId: this.debugId,
      graph: devTraceObjectId(graph as object, 'graph-capability'),
      overrideIds: [...this.overrides.keys()],
    }));
    plan.finalize(graph);
    devTrace('node-projection.apply.end', () => ({
      projectionId: this.debugId,
      graph: devTraceObjectId(graph as object, 'graph-capability'),
    }));
  }

  release(): void {
    devTrace('node-projection.release.begin', () => ({
      projectionId: this.debugId,
      usedPresence: this.usedPresence,
      overrideIds: [...this.overrides.keys()],
      localSceneEmpty: this.localScene.isEmpty(),
    }));
    if (
      this.usedPresence &&
      this.presence.getLocalPresence()?.gestureId === this.gestureId
    ) {
      this.presence.setLocalPresence(null);
    }
    this.authoredEditPublisher?.clear();
    this.localScene.clear();
    // Do not mutate the map owned by the last published snapshot.
    this.overrides = new Map();
    this.transformSpaces.clear();
    this.usedPresence = false;
    devTrace('node-projection.release.end', () => ({
      projectionId: this.debugId,
      localSceneEmpty: this.localScene.isEmpty(),
    }));
  }

  private backendFor(patch: NodeComponentOverride): OverlayBackend {
    if (this.overlay) return this.overlay;
    return PRESENCE_ROUTED_KEYS.some((key) => patch[key] !== undefined)
      ? 'presence'
      : 'localScene';
  }

  private validateTransformSpace(
    intent: NodeLiveEditIntent,
    transformSpaces: Map<string, 'world' | 'local'>,
  ): void {
    if (intent.patch.transform === undefined) return;
    const expected =
      this.kind === 'creation' || this.kind === 'local-transform'
        ? 'local'
        : 'world';
    const space = intent.transformSpace ?? 'world';
    if (space !== expected) {
      throw new Error(
        `NodeLiveEditSession transform space '${space}' conflicts with '${this.kind}' gesture`,
      );
    }
    const previous = transformSpaces.get(intent.id);
    if (previous !== undefined && previous !== space) {
      throw new Error(
        `NodeLiveEditSession transform space changed from '${previous}' to '${space}' for '${intent.id}'`,
      );
    }
    transformSpaces.set(intent.id, space);
  }
}

/** Node-domain specialization of the generic LiveEditSession lifecycle. */
export class NodeLiveEditSession {
  private readonly debugId = devTraceId('node-live-edit');
  private readonly isEditable: () => boolean;
  private readonly projection: NodeLiveEditProjection;
  private readonly session: LiveEditSession<
    NodeLiveEditIntent,
    undefined,
    SceneGraphLike,
    NodeCommitPlan,
    SceneGraphLike
  >;

  constructor(options: {
    readonly presence: PresenceProvider;
    readonly state: CanvasStateProvider;
    readonly localScene: OwnedLocalScene;
    readonly overlay?: OverlayBackend;
    readonly gestureId?: string;
    readonly kind?: GestureKind;
    /** Publish this authored edit even when LocalScene renders its preview. */
    readonly publishAuthoredEdit?: boolean;
    readonly owner?: OverlayOwner;
  }) {
    this.isEditable = () => options.state.isEditable();
    this.projection = new NodeLiveEditProjection(options);
    this.session = new LiveEditSession({
      owner: options.owner ?? Symbol('node-live-edit'),
      projection: this.projection,
      readLatest: () => options.state.getGraph(),
      getCommitIdentity: () => options.state.getGraph(),
      runAction: async (label, action) => {
        const end = options.presence.beginAuthoredCommit?.(
          this.projection.getCommitGestureId(),
        );
        try {
          await options.state.commit(label, action);
        } finally {
          end?.();
        }
      },
    });
    devTrace('node-live-edit.created', () => ({
      sessionId: this.debugId,
      projection: devTraceObjectId(this.projection, 'projection'),
      graph: devTraceObjectId(options.state.getGraph() as object, 'graph'),
      overlay: options.overlay ?? 'routed',
    }));
  }

  /** Scope direct authored amendments that deliberately bypass a second history action. */
  runAuthoredCommit<T>(action: () => T): T {
    const end = this.projection.beginAuthoredCommit();
    try {
      return action();
    } finally {
      end?.();
    }
  }

  begin(nodeIds?: readonly string[]): void {
    if (!this.isEditable()) return;
    devTrace('node-live-edit.begin', () => ({
      sessionId: this.debugId,
      nodeIds,
    }));
    this.projection.seed(nodeIds);
    this.session.begin();
  }

  preview(intent: NodeLiveEditIntent): void {
    if (!this.isEditable()) {
      this.cancel();
      return;
    }
    devTrace('node-live-edit.preview', () => ({
      sessionId: this.debugId,
      nodeId: intent.id,
      patchKeys: Object.keys(intent.patch),
    }));
    this.session.preview(intent);
  }

  previewBatch(intents: readonly NodeLiveEditIntent[]): void {
    if (!this.isEditable()) {
      this.cancel();
      return;
    }
    this.session.previewBatch(intents);
  }

  commit(label: string, finalize: NodeLiveEditFinalize): Promise<void> {
    if (!this.isEditable()) {
      this.cancel();
      return Promise.reject(
        new LocalMutationDeniedError('This workspace is read only.'),
      );
    }
    devTrace('node-live-edit.commit', () => ({
      sessionId: this.debugId,
      label,
      hasFinalize: true,
    }));
    this.projection.finalize(finalize);
    return this.session.commit(label);
  }

  cancel(): void {
    devTrace('node-live-edit.cancel', () => ({ sessionId: this.debugId }));
    this.session.cancel();
  }
}
