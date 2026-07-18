import { generateId } from '@repo/shared';
import type { OwnedLocalScene, OverlayOwner, SceneGraphLike } from '@repo/engine/scene';
import type { NodeComponentOverride, PresenceProvider, GestureKind } from '../core/PresenceProvider';
import type { CanvasStateProvider } from '../types';
import { LiveEditSession, type LiveEditProjection } from './LiveEditSession';
import { writeOverridesToGraph } from './writeOverrides';

export interface NodeLiveEditIntent {
  readonly kind: 'node';
  readonly id: string;
  readonly patch: NodeComponentOverride;
}

export type OverlayBackend = 'presence' | 'localScene';

export type NodeLiveEditFinalize = (graph: SceneGraphLike) => void;

interface NodeCommitPlan {
  readonly overrides: ReadonlyMap<string, NodeComponentOverride>;
  readonly finalize?: NodeLiveEditFinalize;
}

const PRESENCE_ROUTED_KEYS = ['transform'] as const;

class NodeLiveEditProjection
  implements LiveEditProjection<NodeLiveEditIntent, undefined, SceneGraphLike, NodeCommitPlan, SceneGraphLike>
{
  private readonly presence: PresenceProvider;
  private readonly localScene: OwnedLocalScene;
  private readonly overlay: OverlayBackend | undefined;
  private readonly gestureId: string;
  private readonly kind: GestureKind;
  private overrides = new Map<string, NodeComponentOverride>();
  private usedPresence = false;
  private seedNodeIds: readonly string[] | undefined;
  private finalizeCommit: NodeLiveEditFinalize | undefined;

  constructor(options: {
    readonly presence: PresenceProvider;
    readonly localScene: OwnedLocalScene;
    readonly overlay?: OverlayBackend;
    readonly gestureId?: string;
    readonly kind?: GestureKind;
  }) {
    this.presence = options.presence;
    this.localScene = options.localScene;
    this.overlay = options.overlay;
    this.gestureId = options.gestureId ?? generateId();
    this.kind = options.kind ?? 'drag';
  }

  seed(nodeIds: readonly string[] | undefined): void {
    this.seedNodeIds = nodeIds;
  }

  finalize(finalize: NodeLiveEditFinalize | undefined): void {
    this.finalizeCommit = finalize;
  }

  capture(): undefined {
    return undefined;
  }

  begin(): void {
    this.overrides.clear();
    this.usedPresence = false;
    if (this.seedNodeIds !== undefined && this.overlay === 'presence') {
      this.usedPresence = true;
      this.presence.setLocalPresence({
        gestureId: this.gestureId,
        kind: this.kind,
        nodeIds: this.seedNodeIds,
        overrides: new Map(),
      });
    }
  }

  preview(_owner: OverlayOwner, intent: NodeLiveEditIntent): void {
    const previous = this.overrides.get(intent.id);
    this.overrides.set(intent.id, previous ? { ...previous, ...intent.patch } : intent.patch);
    if (this.backendFor(intent.patch) === 'presence') {
      this.usedPresence = true;
      this.presence.setLocalPresence({
        gestureId: this.gestureId,
        kind: this.kind,
        nodeIds: [...this.overrides.keys()],
        overrides: new Map(this.overrides),
      });
      return;
    }
    this.localScene.overrideNode(intent.id, intent.patch);
  }

  prepareCommit(): NodeCommitPlan {
    return {
      overrides: new Map(this.overrides),
      ...(this.finalizeCommit ? { finalize: this.finalizeCommit } : {}),
    };
  }

  applyCommit(plan: NodeCommitPlan, graph: SceneGraphLike): void {
    if (plan.finalize) plan.finalize(graph);
    else writeOverridesToGraph(graph, plan.overrides);
  }

  release(): void {
    if (this.usedPresence && this.presence.getLocalPresence()?.gestureId === this.gestureId) {
      this.presence.setLocalPresence(null);
    }
    this.localScene.clear();
    this.overrides.clear();
    this.usedPresence = false;
  }

  private backendFor(patch: NodeComponentOverride): OverlayBackend {
    if (this.overlay) return this.overlay;
    return PRESENCE_ROUTED_KEYS.some((key) => patch[key] !== undefined) ? 'presence' : 'localScene';
  }
}

/** Node-domain specialization of the generic LiveEditSession lifecycle. */
export class NodeLiveEditSession {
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
    readonly owner?: OverlayOwner;
  }) {
    this.projection = new NodeLiveEditProjection(options);
    this.session = new LiveEditSession({
      owner: options.owner ?? Symbol('node-live-edit'),
      projection: this.projection,
      readLatest: () => options.state.getGraph(),
      getCommitIdentity: () => options.state.getGraph(),
      runAction: (label, action) => options.state.commit(label, action),
    });
  }

  begin(nodeIds?: readonly string[]): void {
    this.projection.seed(nodeIds);
    this.session.begin();
  }

  preview(intent: NodeLiveEditIntent): void {
    this.session.preview(intent);
  }

  commit(label: string, finalize?: NodeLiveEditFinalize): Promise<void> {
    this.projection.finalize(finalize);
    return this.session.commit(label);
  }

  cancel(): void {
    this.session.cancel();
  }
}
