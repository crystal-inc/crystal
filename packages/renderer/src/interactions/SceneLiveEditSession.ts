import {
  EditIntentRejectedError,
  planEditIntents,
  type EditIntent,
  type PlannedSetPropertyIntent,
} from '@repo/engine/operations';
import type {
  ComponentIndexReader,
  OwnedLocalScene,
  SceneGraphLike,
} from '@repo/engine/scene';
import type { NodeComponents } from '@repo/engine/nodes';
import type { CanvasStateProvider } from '../types';
import { LiveEditSession, type LiveEditProjection } from './LiveEditSession';

interface SceneEditRead {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
}

type SceneEditCommit = (intents: readonly EditIntent[]) => Promise<void>;

class SceneLiveEditProjection implements LiveEditProjection<
  readonly EditIntent[],
  undefined,
  SceneEditRead,
  readonly EditIntent[],
  SceneEditCommit
> {
  private readonly readLatest: () => SceneEditRead;
  private readonly localScene: OwnedLocalScene;
  private projectedNodeIds = new Set<string>();

  constructor(options: {
    readonly readLatest: () => SceneEditRead;
    readonly localScene: OwnedLocalScene;
  }) {
    this.readLatest = options.readLatest;
    this.localScene = options.localScene;
  }

  capture(): undefined {
    return undefined;
  }

  begin(): void {}

  preview(_owner: symbol | string, intents: readonly EditIntent[]): void {
    const plans = this.requirePlans(this.readLatest(), intents);
    const projections = projectionPatches(plans);
    this.localScene.batch(() => {
      for (const nodeId of this.projectedNodeIds) {
        this.localScene.releaseOverride(nodeId);
      }
      for (const [nodeId, patch] of projections) {
        this.localScene.overrideNode(nodeId, patch);
      }
    });
    this.projectedNodeIds = new Set(projections.keys());
  }

  prepareCommit(
    intents: readonly EditIntent[],
    _snapshot: undefined,
    latest: SceneEditRead,
  ): readonly EditIntent[] {
    this.requirePlans(latest, intents);
    return intents;
  }

  applyCommit(
    intents: readonly EditIntent[],
    commit: SceneEditCommit,
  ): Promise<void> {
    return commit(intents);
  }

  release(): void {
    this.localScene.clear();
    this.projectedNodeIds.clear();
  }

  private requirePlans(
    read: SceneEditRead,
    intents: readonly EditIntent[],
  ): readonly PlannedSetPropertyIntent[] {
    const result = planEditIntents(read, intents);
    if (!result.ok) {
      throw new EditIntentRejectedError(result.intent, result.decision);
    }
    return result.plans;
  }
}

function projectionPatches(
  plans: readonly PlannedSetPropertyIntent[],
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
    const property = plan.intent.property;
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
    readonly EditIntent[],
    SceneEditCommit
  >;

  constructor(options: {
    readonly state: Pick<
      CanvasStateProvider,
      'getGraph' | 'getActivePageId' | 'getComponentIndex'
    >;
    readonly localScene: OwnedLocalScene;
    readonly commit: (
      label: string,
      intents: readonly EditIntent[],
    ) => Promise<void>;
  }) {
    const readLatest = (): SceneEditRead => ({
      pageId: options.state.getActivePageId(),
      graph: options.state.getGraph(),
      components: options.state.getComponentIndex(),
    });
    const projection = new SceneLiveEditProjection({
      readLatest,
      localScene: options.localScene,
    });
    this.session = new LiveEditSession({
      owner: options.localScene.owner,
      projection,
      readLatest,
      getCommitIdentity: () => options.state.getGraph(),
      runAction: (label, action) =>
        Promise.resolve(
          action((intents) => options.commit(label, intents)),
        ),
    });
  }

  begin(): void {
    this.session.begin();
  }

  preview(intents: readonly EditIntent[]): void {
    this.session.preview(intents);
  }

  commit(label: string): Promise<void> {
    return this.session.commit(label);
  }

  cancel(): void {
    this.session.cancel();
  }
}
