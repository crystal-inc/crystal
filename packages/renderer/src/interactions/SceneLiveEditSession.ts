import { LocalMutationDeniedError } from '@repo/engine/scene';
import {
  EditIntentRejectedError,
  editIntentKey,
  planEditIntents,
  type EditIntent,
  type PlannedEditIntent,
} from '@repo/engine/operations';
import type {
  ComponentIndexReader,
  OwnedLocalScene,
  OverlayOwner,
  SceneGraphLike,
} from '@repo/engine/scene';
import { generateId } from '@repo/shared';
import type { CanvasStateProvider } from '../types';
import type { GestureKind, PresenceProvider } from '../core/PresenceProvider';
import {
  createAuthoredEditProjectionPublisher,
  type AuthoredEditProjectionPublisher,
} from '../core/AuthoredEditProjection';
import { LiveEditSession, type LiveEditProjection } from './LiveEditSession';
import { projectPlannedEditIntents } from './projectPlannedEditIntents';
import {
  projectEditGeometry,
  type SceneGeometryProjection,
} from '../systems/SceneGeometryProjection';
import { mergeGeometryPlans } from '../systems/sceneGeometry/readPlan';

interface SceneEditRead {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
}

type SceneEditCommit = (intents: readonly EditIntent[]) => Promise<void>;

export type SceneLiveEditPreview =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'local-scene';
      readonly scene: OwnedLocalScene;
      /** Explicit authored channel; absent for private/plugin previews. */
      readonly presence?: PresenceProvider;
      readonly publishAuthoredEdit?: boolean;
      readonly gestureId?: string;
      readonly gestureKind?: GestureKind;
    }
  | {
      readonly kind: 'presence';
      readonly presence: PresenceProvider;
      readonly gestureKind: GestureKind;
      readonly gestureId?: string;
      readonly seedNodeIds?: readonly string[];
      readonly owner?: OverlayOwner;
    };

interface SceneEditCommitPlan {
  readonly intents: readonly EditIntent[];
  readonly plans: readonly PlannedEditIntent[];
}

class SceneLiveEditProjection implements LiveEditProjection<
  readonly EditIntent[],
  undefined,
  SceneEditRead,
  SceneEditCommitPlan,
  SceneEditCommit
> {
  private readonly readLatest: () => SceneEditRead;
  private readonly previewTarget: SceneLiveEditPreview;
  private readonly gestureId: string | undefined;
  private readonly authoredEditPublisher: AuthoredEditProjectionPublisher | null;
  private projectedNodeIds = new Set<string>();
  private readonly geometry?: SceneGeometryProjection;

  constructor(options: {
    readonly readLatest: () => SceneEditRead;
    readonly preview: SceneLiveEditPreview;
    readonly geometry?: SceneGeometryProjection;
  }) {
    this.readLatest = options.readLatest;
    this.geometry = options.geometry;
    this.previewTarget = options.preview;
    this.gestureId =
      options.preview.kind === 'presence' ||
      (options.preview.kind === 'local-scene' &&
        (options.preview.publishAuthoredEdit ||
          options.preview.gestureId !== undefined) &&
        options.preview.presence)
        ? (options.preview.gestureId ?? generateId())
        : undefined;
    this.authoredEditPublisher =
      (options.preview.kind === 'presence' ||
        (options.preview.kind === 'local-scene' &&
          options.preview.publishAuthoredEdit)) &&
      options.preview.presence
        ? createAuthoredEditProjectionPublisher(
            options.preview.presence,
            this.gestureId!,
          )
        : null;
  }

  getCommitGestureId(): string | undefined {
    return this.gestureId;
  }

  capture(): undefined {
    return undefined;
  }

  begin(): void {
    if (this.previewTarget.kind === 'local-scene') {
      this.authoredEditPublisher?.publish({
        gestureId: this.gestureId!,
        kind: this.previewTarget.gestureKind ?? 'local-transform',
        nodeIds: [],
        overrides: new Map(),
      });
      return;
    }
    if (this.previewTarget.kind !== 'presence') return;
    const snapshot = {
      gestureId: this.gestureId!,
      kind: this.previewTarget.gestureKind,
      nodeIds: this.previewTarget.seedNodeIds ?? [],
      overrides: new Map(),
    };
    this.previewTarget.presence.setLocalPresence(snapshot);
    this.authoredEditPublisher!.publish(snapshot);
  }

  preview(_owner: symbol | string, intents: readonly EditIntent[]): void {
    const read = this.readLatest();
    const plans = this.requirePlans(read, intents);
    if (this.previewTarget.kind === 'none') return;
    const source = projectPlannedEditIntents(plans);
    const derived = this.geometry
      ? projectEditGeometry(this.geometry, read, source, [...source.keys()])
      : null;
    if (derived?.diagnostics.length)
      throw new Error('Scene edit preview geometry did not converge');
    const projections = derived
      ? mergeGeometryPlans(source, derived.patches)
      : source;
    if (this.previewTarget.kind === 'presence') {
      const nodeIds = new Set(this.previewTarget.seedNodeIds);
      for (const nodeId of projections.keys()) nodeIds.add(nodeId);
      const snapshot = {
        gestureId: this.gestureId!,
        kind: this.previewTarget.gestureKind,
        nodeIds: [...nodeIds],
        overrides: projections,
      };
      this.previewTarget.presence.setLocalPresence(snapshot);
      this.authoredEditPublisher!.publish(snapshot);
      this.projectedNodeIds = new Set(projections.keys());
      return;
    }
    const localScene = this.previewTarget.scene;
    localScene.batch(() => {
      for (const nodeId of this.projectedNodeIds) {
        localScene.releaseOverride(nodeId);
      }
      for (const [nodeId, patch] of projections) {
        localScene.overrideNode(nodeId, patch);
      }
    });
    this.projectedNodeIds = new Set(projections.keys());
    this.authoredEditPublisher?.publish({
      gestureId: this.gestureId!,
      kind: this.previewTarget.gestureKind ?? 'local-transform',
      nodeIds: [...projections.keys()],
      overrides: projections,
    });
  }

  prepareCommit(
    intents: readonly EditIntent[],
    _snapshot: undefined,
    latest: SceneEditRead,
  ): SceneEditCommitPlan {
    return { intents, plans: this.requirePlans(latest, intents) };
  }

  shouldCommit(plan: SceneEditCommitPlan): boolean {
    return plan.plans.length > 0;
  }

  applyCommit(
    plan: SceneEditCommitPlan,
    commit: SceneEditCommit,
  ): Promise<void> {
    return commit(plan.intents);
  }

  release(): void {
    if (this.previewTarget.kind === 'none') {
      this.projectedNodeIds.clear();
      return;
    }
    if (this.previewTarget.kind === 'local-scene') {
      this.previewTarget.scene.clear();
    } else if (
      this.previewTarget.presence.getLocalPresence()?.gestureId ===
      this.gestureId
    ) {
      this.previewTarget.presence.setLocalPresence(null);
    }
    this.authoredEditPublisher?.clear();
    this.projectedNodeIds.clear();
  }

  private requirePlans(
    read: SceneEditRead,
    intents: readonly EditIntent[],
  ): readonly PlannedEditIntent[] {
    const result = planEditIntents(read, intents);
    if (!result.ok) {
      throw new EditIntentRejectedError(result.intent, result.decision);
    }
    return result.plans;
  }
}

/** Semantic scene-edit lifecycle shared by property controls and canvas tools. */
export class SceneLiveEditSession {
  private readonly session: LiveEditSession<
    readonly EditIntent[],
    undefined,
    SceneEditRead,
    SceneEditCommitPlan,
    SceneEditCommit
  >;
  private readonly isEditable: () => boolean;
  private readonly intentsByKey = new Map<string, EditIntent>();

  constructor(options: {
    readonly state: Pick<
      CanvasStateProvider,
      | 'isEditable'
      | 'getGraph'
      | 'getActivePageId'
      | 'getComponentIndex'
      | 'commitEditIntents'
    >;
    readonly preview: SceneLiveEditPreview;
    readonly geometry?: SceneGeometryProjection;
  }) {
    this.isEditable = () => options.state.isEditable();
    const readLatest = (): SceneEditRead => ({
      pageId: options.state.getActivePageId(),
      graph: options.state.getGraph(),
      components: options.state.getComponentIndex(),
    });
    const projection = new SceneLiveEditProjection({
      readLatest,
      preview: options.preview,
      geometry: options.geometry,
    });
    const owner =
      options.preview.kind === 'local-scene'
        ? options.preview.scene.owner
        : options.preview.kind === 'presence'
          ? (options.preview.owner ?? Symbol('scene-live-edit'))
          : Symbol('scene-live-edit');
    this.session = new LiveEditSession({
      owner,
      projection,
      readLatest,
      getCommitIdentity: () => options.state.getGraph(),
      runAction: async (label, action) => {
        const gestureId = projection.getCommitGestureId();
        const end =
          options.preview.kind !== 'none' && gestureId
            ? options.preview.presence?.beginAuthoredCommit?.(gestureId)
            : undefined;
        try {
          await action((intents) =>
            options.state.commitEditIntents(label, intents),
          );
        } finally {
          end?.();
        }
      },
    });
  }

  begin(): void {
    if (!this.isEditable()) return;
    this.intentsByKey.clear();
    this.session.begin();
  }

  preview(intents: readonly EditIntent[]): void {
    if (!this.isEditable()) {
      this.cancel();
      return;
    }
    const next = new Map(this.intentsByKey);
    for (const intent of intents) next.set(editIntentKey(intent), intent);
    const batch = [...next.values()];
    this.session.preview(batch);
    this.intentsByKey.clear();
    for (const [key, intent] of next) this.intentsByKey.set(key, intent);
  }

  async commit(label: string): Promise<void> {
    if (!this.isEditable()) {
      this.cancel();
      throw new LocalMutationDeniedError('This workspace is read only.');
    }
    try {
      await this.session.commit(label);
    } finally {
      this.intentsByKey.clear();
    }
  }

  cancel(): void {
    this.session.cancel();
    this.intentsByKey.clear();
  }
}
