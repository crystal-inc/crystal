import {
  getAutoLayoutConfig,
  type BaseNode,
} from '@repo/engine/nodes';
import { resolveAutoLayout, type LayoutChildInput, type LayoutConfig } from '@repo/engine/layout';
import type {
  LocalScene,
  LocalSceneView,
  OverlayOwner,
  OwnedLocalScene,
  SceneGraphLike,
} from '@repo/engine/scene';
import type { NodeComponentOverride } from '../core/PresenceProvider';
import type { CanvasStateProvider } from '../types';
import { LiveEditSession, type LiveEditProjection } from '../interactions/LiveEditSession';
import { writeOverridesToGraph } from '../interactions/writeOverrides';
import { resolveAutoLayoutBaselineOffset } from './autoLayoutBaseline';

export interface GeometryReadView {
  getNode(id: string): BaseNode | undefined;
  getChildIds(parentId: string): readonly string[];
}

export type SceneGeometryPlan = ReadonlyMap<string, NodeComponentOverride>;

function mergeComponents(
  components: BaseNode['components'],
  patch: NodeComponentOverride,
): BaseNode['components'] {
  const result: Record<string, unknown> = { ...components };
  for (const [key, value] of Object.entries(patch)) {
    const previous = result[key];
    result[key] =
      previous && value && typeof previous === 'object' && typeof value === 'object'
        ? { ...(previous as object), ...(value as object) }
        : value;
  }
  return result as unknown as BaseNode['components'];
}

function patchedRead(base: GeometryReadView, patches: SceneGeometryPlan): GeometryReadView {
  return {
    getNode(id) {
      const node = base.getNode(id);
      const patch = patches.get(id);
      return node && patch ? { ...node, components: mergeComponents(node.components, patch) } : node;
    },
    getChildIds: (parentId) => base.getChildIds(parentId),
  };
}

function graphRead(graph: SceneGraphLike): GeometryReadView {
  return {
    getNode: (id) => graph.getNode(id),
    getChildIds: (parentId) => graph.getChildIds(parentId),
  };
}

function localRead(localScene: LocalSceneView, excludedOwner: OverlayOwner): GeometryReadView {
  return {
    getNode: (id) => localScene.getEffectiveNodeExcluding(id, excludedOwner),
    getChildIds: (parentId) => localScene.getEffectiveChildrenExcluding(parentId, excludedOwner),
  };
}

function mergePlans(...plans: readonly SceneGeometryPlan[]): Map<string, NodeComponentOverride> {
  const result = new Map<string, NodeComponentOverride>();
  for (const plan of plans) {
    for (const [id, patch] of plan) result.set(id, { ...result.get(id), ...patch });
  }
  return result;
}

/** Pure coordinator for geometry derived from an effective scene read. */
export class SceneGeometryProjection {
  projectAutoLayout(read: GeometryReadView, frameIds: readonly string[]): SceneGeometryPlan {
    const plan = new Map<string, NodeComponentOverride>();
    const effective = patchedRead(read, plan);
    const frames = [...new Set(frameIds)].sort((left, right) =>
      this.depth(read, right) - this.depth(read, left),
    );

    for (const frameId of frames) {
      const frame = effective.getNode(frameId);
      const layout = frame?.components.children?.layout;
      if (!frame || !layout) continue;
      const wantsBaseline = layout.mode === 'horizontal' && layout.crossAxisAlign === 'baseline';
      const children: LayoutChildInput[] = [];
      for (const childId of effective.getChildIds(frameId)) {
        const child = effective.getNode(childId);
        if (!child || !getAutoLayoutConfig(child).participates) continue;
        const input: LayoutChildInput = {
          id: childId,
          transform: child.components.transform,
          layoutChild: child.components.layoutChild,
        };
        if (wantsBaseline) {
          const baseline = resolveAutoLayoutBaselineOffset(child);
          if (baseline !== null && baseline !== undefined) input.baselineOffset = baseline;
        }
        children.push(input);
      }

      const { frameSize, children: positions } = resolveAutoLayout(
        frame.components.transform,
        layout,
        children,
      );
      const frameTransform = frame.components.transform;
      if (frameTransform.width !== frameSize.width || frameTransform.height !== frameSize.height) {
        plan.set(frameId, {
          ...plan.get(frameId),
          transform: { ...frameTransform, width: frameSize.width, height: frameSize.height },
        });
      }
      for (const [childId, position] of positions) {
        const child = effective.getNode(childId);
        if (!child) continue;
        const current = child.components.transform;
        if (
          current.x === position.x && current.y === position.y &&
          current.width === position.width && current.height === position.height
        ) continue;
        plan.set(childId, {
          ...plan.get(childId),
          transform: { ...current, ...position },
        });
      }
    }
    return plan;
  }

  private depth(read: GeometryReadView, id: string): number {
    let depth = 0;
    let current = read.getNode(id);
    const seen = new Set<string>();
    while (current?.parentId && !seen.has(current.parentId)) {
      seen.add(current.parentId);
      depth += 1;
      current = read.getNode(current.parentId);
    }
    return depth;
  }
}

export interface LayoutLiveEditUpdate {
  readonly id: string;
  readonly layout: Partial<LayoutConfig>;
  readonly detachSourceKeys?: readonly string[];
}

interface LayoutLiveEditIntent {
  readonly updates: readonly LayoutLiveEditUpdate[];
}

interface LayoutCommitPlan {
  readonly overrides: SceneGeometryPlan;
}

class LayoutLiveEditProjection implements LiveEditProjection<
  LayoutLiveEditIntent,
  undefined,
  SceneGraphLike,
  LayoutCommitPlan,
  SceneGraphLike
> {
  private readonly localScene: LocalScene;
  private readonly geometryOwner = Symbol('scene-geometry-projection');
  private readonly geometry = new SceneGeometryProjection();
  private sourceOwner: OverlayOwner | null = null;
  private source: OwnedLocalScene | null = null;
  private derived: OwnedLocalScene | null = null;
  private readonly updates = new Map<string, { layout: Partial<LayoutConfig>; detachSourceKeys: Set<string> }>();
  private sourceIds = new Set<string>();
  private derivedIds = new Set<string>();

  constructor(localScene: LocalScene) {
    this.localScene = localScene;
  }

  capture(): undefined { return undefined; }

  begin(owner: OverlayOwner): void {
    this.sourceOwner = owner;
    this.source = this.localScene.forOwner(owner);
    this.derived = this.localScene.forOwner(this.geometryOwner);
  }

  preview(_owner: OverlayOwner, intent: LayoutLiveEditIntent): void {
    for (const update of intent.updates) {
      const current = this.updates.get(update.id) ?? { layout: {}, detachSourceKeys: new Set<string>() };
      Object.assign(current.layout, update.layout);
      for (const key of update.detachSourceKeys ?? []) current.detachSourceKeys.add(key);
      this.updates.set(update.id, current);
    }
    this.refresh();
  }

  refresh(): boolean {
    if (!this.sourceOwner || !this.source || !this.derived || this.updates.size === 0) return false;
    const sourcePlan = this.buildSourcePlan(localRead(this.localScene, this.sourceOwner));
    this.applyPreview(this.source, this.sourceIds, sourcePlan);
    const derivedPlan = this.geometry.projectAutoLayout(
      localRead(this.localScene, this.geometryOwner),
      [...this.updates.keys()],
    );
    this.applyPreview(this.derived, this.derivedIds, derivedPlan);
    return sourcePlan.size > 0;
  }

  prepareCommit(_intent: LayoutLiveEditIntent, _snapshot: undefined, latest: SceneGraphLike): LayoutCommitPlan {
    const sourcePlan = this.buildSourcePlan(graphRead(latest));
    const geometryPlan = this.geometry.projectAutoLayout(
      patchedRead(graphRead(latest), sourcePlan),
      [...this.updates.keys()],
    );
    return { overrides: mergePlans(sourcePlan, geometryPlan) };
  }

  applyCommit(plan: LayoutCommitPlan, graph: SceneGraphLike): void {
    writeOverridesToGraph(graph, plan.overrides);
  }

  release(): void {
    this.source?.clear();
    this.derived?.clear();
    this.source = null;
    this.derived = null;
    this.sourceOwner = null;
    this.sourceIds.clear();
    this.derivedIds.clear();
    this.updates.clear();
  }

  private buildSourcePlan(read: GeometryReadView): Map<string, NodeComponentOverride> {
    const plan = new Map<string, NodeComponentOverride>();
    for (const [id, update] of this.updates) {
      const node = read.getNode(id);
      const currentLayout = node?.components.children?.layout;
      if (!node || !currentLayout) continue;
      const patch: NodeComponentOverride = {
        children: { layout: { ...currentLayout, ...update.layout } },
      };
      if (update.detachSourceKeys.size > 0) {
        const sources = { ...node.components.valueSources?.sources };
        for (const key of update.detachSourceKeys) delete sources[key];
        patch.valueSources = { sources };
      }
      plan.set(id, patch);
    }
    return plan;
  }

  private applyPreview(
    owner: OwnedLocalScene,
    previousIds: Set<string>,
    plan: SceneGeometryPlan,
  ): void {
    owner.batch(() => {
      for (const id of previousIds) if (!plan.has(id)) owner.releaseOverride(id);
      for (const [id, patch] of plan) owner.overrideNode(id, patch);
    });
    previousIds.clear();
    for (const id of plan.keys()) previousIds.add(id);
  }
}

/** Owner-scoped semantic layout gesture with one final workspace action. */
export class LayoutLiveEditSession {
  private readonly projection: LayoutLiveEditProjection;
  private readonly state: CanvasStateProvider;
  private unsubscribe: (() => void) | null = null;
  private readonly session: LiveEditSession<
    LayoutLiveEditIntent,
    undefined,
    SceneGraphLike,
    LayoutCommitPlan,
    SceneGraphLike
  >;

  constructor(options: {
    readonly state: CanvasStateProvider;
    readonly localScene: LocalScene;
    readonly owner?: OverlayOwner;
  }) {
    this.state = options.state;
    this.projection = new LayoutLiveEditProjection(options.localScene);
    this.session = new LiveEditSession({
      owner: options.owner ?? Symbol('layout-live-edit'),
      projection: this.projection,
      readLatest: () => options.state.getGraph(),
      runAction: (label, action) => options.state.commit(label, action),
    });
  }

  begin(): void {
    this.session.begin();
    this.unsubscribe = this.state.subscribe?.(() => {
      if (!this.projection.refresh()) this.cancel();
    }) ?? null;
  }
  preview(updates: readonly LayoutLiveEditUpdate[]): void { this.session.preview({ updates }); }
  commit(label: string): Promise<void> {
    this.stopObserving();
    return this.session.commit(label);
  }
  cancel(): void {
    this.stopObserving();
    this.session.cancel();
  }

  private stopObserving(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }
}
