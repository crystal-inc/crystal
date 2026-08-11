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
import type { NodeComponents } from '@repo/engine/nodes';
import { generateId } from '@repo/shared';
import type { CanvasStateProvider } from '../types';
import type { GestureKind, PresenceProvider } from '../core/PresenceProvider';
import { LiveEditSession, type LiveEditProjection } from './LiveEditSession';

interface SceneEditRead {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
}

type SceneEditCommit = (intents: readonly EditIntent[]) => Promise<void>;

export type SceneLiveEditPreview =
  | {
      readonly kind: 'local-scene';
      readonly scene: OwnedLocalScene;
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
  private projectedNodeIds = new Set<string>();

  constructor(options: {
    readonly readLatest: () => SceneEditRead;
    readonly preview: SceneLiveEditPreview;
  }) {
    this.readLatest = options.readLatest;
    this.previewTarget = options.preview;
    this.gestureId =
      options.preview.kind === 'presence'
        ? (options.preview.gestureId ?? generateId())
        : undefined;
  }

  capture(): undefined {
    return undefined;
  }

  begin(): void {
    if (this.previewTarget.kind !== 'presence') return;
    this.previewTarget.presence.setLocalPresence({
      gestureId: this.gestureId!,
      kind: this.previewTarget.gestureKind,
      nodeIds: this.previewTarget.seedNodeIds ?? [],
      overrides: new Map(),
    });
  }

  preview(_owner: symbol | string, intents: readonly EditIntent[]): void {
    const plans = this.requirePlans(this.readLatest(), intents);
    const projections = projectionPatches(plans);
    if (this.previewTarget.kind === 'presence') {
      const nodeIds = new Set(this.previewTarget.seedNodeIds);
      for (const nodeId of projections.keys()) nodeIds.add(nodeId);
      this.previewTarget.presence.setLocalPresence({
        gestureId: this.gestureId!,
        kind: this.previewTarget.gestureKind,
        nodeIds: [...nodeIds],
        overrides: projections,
      });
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
    if (this.previewTarget.kind === 'local-scene') {
      this.previewTarget.scene.clear();
    } else if (
      this.previewTarget.presence.getLocalPresence()?.gestureId ===
      this.gestureId
    ) {
      this.previewTarget.presence.setLocalPresence(null);
    }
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

function projectionPatches(
  plans: readonly PlannedEditIntent[],
): ReadonlyMap<string, Partial<NodeComponents>> {
  const patches = new Map<string, Partial<NodeComponents>>();
  for (const plan of plans) {
    if (plan.write.kind === 'instance-property-override') {
      patches.set(plan.write.instanceId, {
        ...patches.get(plan.write.instanceId),
        instanceOverrides: { properties: plan.write.properties },
      });
      continue;
    }
    if (plan.write.kind === 'node-binding') {
      patches.set(plan.write.nodeId, {
        ...patches.get(plan.write.nodeId),
        valueSources: { sources: plan.write.sources },
      });
      continue;
    }
    const property = plan.property;
    if (property.kind === 'node-field' || property.kind === 'text-field') {
      continue;
    }
    const component = property.component;
    const value = plan.effectiveNode.components[component];
    if (value === undefined) continue;
    patches.set(plan.write.nodeId, {
      ...patches.get(plan.write.nodeId),
      [component]: value,
    });
  }
  return patches;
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
  private readonly intentsByKey = new Map<string, EditIntent>();

  constructor(options: {
    readonly state: Pick<
      CanvasStateProvider,
      'getGraph' | 'getActivePageId' | 'getComponentIndex' | 'commitEditIntents'
    >;
    readonly preview: SceneLiveEditPreview;
  }) {
    const readLatest = (): SceneEditRead => ({
      pageId: options.state.getActivePageId(),
      graph: options.state.getGraph(),
      components: options.state.getComponentIndex(),
    });
    const projection = new SceneLiveEditProjection({
      readLatest,
      preview: options.preview,
    });
    const owner =
      options.preview.kind === 'local-scene'
        ? options.preview.scene.owner
        : (options.preview.owner ?? Symbol('scene-live-edit'));
    this.session = new LiveEditSession({
      owner,
      projection,
      readLatest,
      getCommitIdentity: () => options.state.getGraph(),
      runAction: (label, action) =>
        Promise.resolve(
          action((intents) => options.state.commitEditIntents(label, intents)),
        ),
    });
  }

  begin(): void {
    this.intentsByKey.clear();
    this.session.begin();
  }

  preview(intents: readonly EditIntent[]): void {
    const next = new Map(this.intentsByKey);
    for (const intent of intents) next.set(editIntentKey(intent), intent);
    const batch = [...next.values()];
    this.session.preview(batch);
    this.intentsByKey.clear();
    for (const [key, intent] of next) this.intentsByKey.set(key, intent);
  }

  async commit(label: string): Promise<void> {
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
