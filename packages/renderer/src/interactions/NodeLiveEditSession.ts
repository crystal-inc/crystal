import type { NodeComponents } from '@repo/engine/nodes';
import { LocalMutationDeniedError } from '@repo/engine/scene';
import {
  measureDevWork,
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
  RigidGestureTranslation,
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

/** A complete, producer-owned immutable presence snapshot (no per-node replay).
 * The producer keeps membership consistent and never mutates either collection
 * after publication, just as full component values in NodeLiveEditIntent.
 */
export interface NodePresenceFrame {
  readonly nodeIds: readonly string[];
  readonly overrides: ReadonlyMap<string, NodeComponentOverride>;
  readonly transformSpace: 'world' | 'local';
  readonly rigidTranslation?: RigidGestureTranslation;
  /** Sparse semantic changes that native box modifiers cannot express. */
  readonly semanticOverrides?: ReadonlyMap<string, NodeComponentOverride>;
}

type NodeLiveEditInput =
  | NodeLiveEditIntent
  | {
      readonly kind: 'presence-frame';
      readonly frame: NodePresenceFrame;
    };

export type OverlayBackend = 'presence' | 'localScene';

export type NodeLiveEditFinalize = (graph: SceneGraphLike) => void;

interface NodeCommitPlan {
  readonly finalize: NodeLiveEditFinalize;
}

const PRESENCE_ROUTED_KEYS = ['transform'] as const;

class NodeLiveEditProjection implements LiveEditProjection<
  NodeLiveEditInput,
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
  private overrides: ReadonlyMap<string, NodeComponentOverride> = new Map();
  private frameNodeIds: readonly string[] | undefined;
  private usedPresence = false;
  private readonly presenceComponentIds = new Set<string>();
  private seedNodeIds: readonly string[] | undefined;
  private finalizeCommit: NodeLiveEditFinalize | undefined;
  private rigidTranslation: RigidGestureTranslation | undefined;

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
    this.rigidTranslation = undefined;
    this.overrides = new Map();
    this.frameNodeIds = undefined;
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

  preview(_owner: OverlayOwner, input: NodeLiveEditInput): void {
    if (input.kind === 'presence-frame') {
      this.replacePresenceFrame(input.frame);
      return;
    }
    const intent = input;
    this.frameNodeIds = undefined;
    this.rigidTranslation = undefined;
    if (intent.patch.transform !== undefined)
      this.validateTransformSpace(intent.transformSpace ?? 'world');
    // Every published frame owns its map. Copy before the incremental edit so
    // subscribers may retain the previous snapshot without seeing it mutate.
    const nextOverrides = new Map(this.overrides);
    const previous = nextOverrides.get(intent.id);
    nextOverrides.set(
      intent.id,
      previous ? { ...previous, ...intent.patch } : intent.patch,
    );
    this.overrides = nextOverrides;
    const routedToPresence = this.backendFor(intent.patch) === 'presence';
    if (routedToPresence) {
      this.usedPresence = true;
      this.projectPresenceComponents(this.overrides);
    } else {
      this.localScene.overrideNode(intent.id, intent.patch);
    }
    this.publishCurrentFrame();
  }

  private publishCurrentFrame(): void {
    return measureDevWork(
      'preview.publish',
      () => {
        const snapshot = this.snapshot();
        measureDevWork('preview.publish-authored', () =>
          this.authoredEditPublisher?.publish(snapshot),
        );
        if (this.usedPresence)
          measureDevWork('preview.publish-presence', () =>
            this.presence.setLocalPresence(snapshot),
          );
      },
      () => ({ gestureId: this.gestureId, overrides: this.overrides.size }),
    );
  }

  private replacePresenceFrame(frame: NodePresenceFrame): void {
    if (this.overlay !== 'presence')
      throw new Error(
        'A complete presence frame requires the presence backend',
      );
    this.validateTransformSpace(frame.transformSpace);
    this.overrides = frame.overrides;
    this.frameNodeIds = frame.nodeIds;
    this.rigidTranslation = frame.rigidTranslation;
    this.usedPresence = true;
    this.projectPresenceComponents(frame.semanticOverrides);
    this.publishCurrentFrame();
  }

  /** Native modifiers carry boxes and baked contours; semantic component changes
   * must reach the native graph through this gesture's ordinary scene overlay. */
  private projectPresenceComponents(
    overrides?: ReadonlyMap<string, NodeComponentOverride>,
  ): void {
    if (!overrides?.size && this.presenceComponentIds.size === 0) return;
    const nextIds = new Set<string>();
    this.localScene.batch(() => {
      for (const [id, patch] of overrides ?? []) {
        let components: NodeComponentOverride | undefined;
        for (const key in patch) {
          if (key === 'transform' || key === 'points' || key === 'path')
            continue;
          components ??= {};
          Object.assign(components, {
            [key]: patch[key as keyof NodeComponents],
          });
        }
        if (components) {
          nextIds.add(id);
          this.localScene.replaceOverride(id, components);
        }
      }
      for (const id of this.presenceComponentIds)
        if (!nextIds.has(id)) this.localScene.releaseOverride(id);
    });
    this.presenceComponentIds.clear();
    for (const id of nextIds) this.presenceComponentIds.add(id);
  }

  private snapshot() {
    return measureDevWork(
      'preview.snapshot',
      () => {
        return {
          gestureId: this.gestureId,
          kind: this.kind,
          nodeIds: this.frameNodeIds ?? [...this.overrides.keys()],
          overrides: this.overrides,
          ...(this.rigidTranslation
            ? { rigidTranslation: this.rigidTranslation }
            : {}),
        };
      },
      () => ({ gestureId: this.gestureId, overrides: this.overrides.size }),
    );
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

  applyCommit(plan: NodeCommitPlan, graph: SceneGraphLike): void {
    return measureDevWork(
      'live-edit.finalize',
      () => {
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
      },
      () => ({ gestureId: this.gestureId, overrides: this.overrides.size }),
    );
  }

  release(): void {
    return measureDevWork(
      'preview.release',
      () => {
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
        this.presenceComponentIds.clear();
        // Do not mutate the map owned by the last published snapshot.
        this.overrides = new Map();
        this.frameNodeIds = undefined;
        this.rigidTranslation = undefined;
        this.usedPresence = false;
        devTrace('node-projection.release.end', () => ({
          projectionId: this.debugId,
          localSceneEmpty: this.localScene.isEmpty(),
        }));
      },
      () => ({ gestureId: this.gestureId, overrides: this.overrides.size }),
    );
  }

  private backendFor(patch: NodeComponentOverride): OverlayBackend {
    if (this.overlay) return this.overlay;
    return PRESENCE_ROUTED_KEYS.some((key) => patch[key] !== undefined)
      ? 'presence'
      : 'localScene';
  }

  private validateTransformSpace(space: 'world' | 'local'): void {
    const expected =
      this.kind === 'creation' || this.kind === 'local-transform'
        ? 'local'
        : 'world';
    if (space !== expected) {
      throw new Error(
        `NodeLiveEditSession transform space '${space}' conflicts with '${this.kind}' gesture`,
      );
    }
  }
}

/** Node-domain specialization of the generic LiveEditSession lifecycle. */
export class NodeLiveEditSession {
  private readonly debugId = devTraceId('node-live-edit');
  private readonly isEditable: () => boolean;
  private readonly projection: NodeLiveEditProjection;
  private readonly session: LiveEditSession<
    NodeLiveEditInput,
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

  previewPresenceFrame(frame: NodePresenceFrame): void {
    if (!this.isEditable()) {
      this.cancel();
      return;
    }
    this.session.preview({ kind: 'presence-frame', frame });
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
