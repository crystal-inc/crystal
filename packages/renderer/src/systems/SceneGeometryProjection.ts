import { getParentingConfig, type NodeComponents } from "@repo/engine/nodes";
import type { LayoutConfig } from "@repo/engine/layout";
import type {
  LocalScene,
  OverlayOwner,
  OwnedLocalScene,
  SceneGraphLike,
} from "@repo/engine/scene";
import type { NodeComponentOverride } from "../core/PresenceProvider";
import type { CanvasStateProvider } from "../types";
import type { DirtyFlags } from "../types";
import type { SharedEngineContext } from "../core/EnginePlugin";
import type { EngineSystem } from "./SystemLayer";
import {
  LiveEditSession,
  type LiveEditProjection,
} from "../interactions/LiveEditSession";
import { committedConstraintSizeToken } from "../interactions/constraintCommitCoordinator";
import { DEFAULT_GEOMETRY_STAGES } from "./sceneGeometry/defaultStages";
import type { GeometryProjectionEnvironment } from "../geometry-projection/environment";
import {
  collectGeometryInvalidation,
  geometryPlansEqual,
  graphGeometryRead,
  localGeometryRead,
  mergeDesiredGeometry,
  mergeGeometryPlans,
  patchedGeometryRead,
  writeGeometryPlan,
} from "./sceneGeometry/readPlan";
import type {
  GeometryProjectionDiagnostic,
  GeometryProjectionOptions,
  GeometryProjectionResult,
  GeometryReadView,
  GeometrySize,
  GeometryStage,
  SceneGeometryPlan,
} from "./sceneGeometry/types";

export type {
  GeometryProjectionDiagnostic,
  GeometryProjectionOptions,
  GeometryProjectionResult,
  GeometryReadView,
  GeometrySize,
  GeometryStage,
  GeometryStageContext,
  SceneGeometryPlan,
} from "./sceneGeometry/types";

const ALL_SENTINEL = "__all__";

/** Pure coordinator for geometry derived from an effective scene read. */
export class SceneGeometryProjection {
  private readonly stages: readonly GeometryStage[];
  private readonly maxPasses: number;
  private readonly environment?: GeometryProjectionEnvironment;

  constructor(
    options: {
      readonly stages?: readonly GeometryStage[];
      readonly maxPasses?: number;
      readonly environment?: GeometryProjectionEnvironment;
    } = {},
  ) {
    this.environment = options.environment;
    this.stages = Object.freeze([
      ...(options.stages ??
        (options.environment
          ? options.environment.createStages(options.environment)
          : DEFAULT_GEOMETRY_STAGES)),
    ]);
    this.maxPasses = options.maxPasses ?? 8;
  }

  project(
    read: GeometryReadView,
    options: GeometryProjectionOptions = {},
  ): GeometryProjectionResult {
    const affectedIds = collectGeometryInvalidation(
      read,
      options.invalidatedIds,
      this.environment?.compareCodeUnits,
    );
    const previousContainerSizes = options.previousContainerSizes ?? new Map();
    let patches: SceneGeometryPlan = new Map();
    let passes = 0;
    let changingStages: string[] = [];

    for (let pass = 1; pass <= this.maxPasses; pass += 1) {
      passes = pass;
      const beforePass = patches;
      changingStages = [];
      for (const stage of this.stages) {
        const beforeStage = patches;
        const desired = stage.project({
          baseRead: read,
          read: patchedGeometryRead(read, patches),
          affectedIds,
          previousContainerSizes,
          environment: this.environment,
        });
        patches = mergeDesiredGeometry(read, patches, desired);
        if (!geometryPlansEqual(beforeStage, patches))
          changingStages.push(stage.name);
      }
      if (geometryPlansEqual(beforePass, patches)) {
        return { patches, passes, diagnostics: [] };
      }
    }

    return {
      patches,
      passes,
      diagnostics: [
        {
          kind: "non-convergence",
          passes,
          stages: changingStages,
          affectedIds: [...affectedIds].sort(
            this.environment?.compareCodeUnits,
          ),
        },
      ],
    };
  }
}

/** The sole production writer for derived scene geometry. */
export class SceneGeometrySystem implements EngineSystem {
  readonly name = "sceneGeometry";
  private context!: SharedEngineContext;
  private readonly projection: SceneGeometryProjection;
  private graph: SceneGraphLike | null = null;
  private version = -1;
  private previousContainerSizes = new Map<string, GeometrySize>();
  private constraintTokens = new Map<string, number>();
  private diagnostics: readonly GeometryProjectionDiagnostic[] = [];

  constructor(
    projection: SceneGeometryProjection = new SceneGeometryProjection(),
  ) {
    this.projection = projection;
  }

  init(context: SharedEngineContext): void {
    this.context = context;
    this.rebind(context.state.getGraph());
  }

  update(dirty?: DirtyFlags): void {
    const graph = this.context.state.getGraph();
    if (graph !== this.graph) this.rebind(graph);
    const versionChanged = graph.getVersion() !== this.version;
    const hasGeometryDirty = !!dirty && (dirty.nodes.size > 0 || dirty.editing);
    if (!versionChanged && !hasGeometryDirty) return;

    const currentSizes = this.captureContainerSizes(graph);
    const previousSizes = new Map(this.previousContainerSizes);
    for (const [id, size] of currentSizes) {
      const token = committedConstraintSizeToken(graph, id, size);
      if (token !== undefined && this.constraintTokens.get(id) !== token) {
        this.constraintTokens.set(id, token);
        previousSizes.set(id, size);
      }
    }
    const invalidatedIds =
      !dirty || dirty.nodes.has(ALL_SENTINEL) ? undefined : [...dirty.nodes];
    const result = this.projection.project(graphGeometryRead(graph), {
      invalidatedIds,
      previousContainerSizes: previousSizes,
    });
    this.diagnostics = result.diagnostics;

    if (result.diagnostics.length === 0 && result.patches.size > 0) {
      this.context.state.commitEphemeral(() =>
        writeGeometryPlan(graph, result.patches),
      );
      this.refeed(dirty, result.patches);
    }
    this.previousContainerSizes = this.captureContainerSizes(graph);
    this.version = graph.getVersion();
  }

  getDiagnostics(): readonly GeometryProjectionDiagnostic[] {
    return this.diagnostics;
  }

  destroy(): void {
    this.graph = null;
    this.previousContainerSizes.clear();
    this.constraintTokens.clear();
    this.diagnostics = [];
  }

  private rebind(graph: SceneGraphLike): void {
    this.graph = graph;
    this.previousContainerSizes = this.captureContainerSizes(graph);
    this.constraintTokens.clear();
    this.version = -1;
  }

  private captureContainerSizes(
    graph: SceneGraphLike,
  ): Map<string, GeometrySize> {
    const result = new Map<string, GeometrySize>();
    for (const [id, node] of graph.getAllNodes()) {
      if (!getParentingConfig(node).acceptsChildren) continue;
      const { width, height } = node.components.transform;
      result.set(id, { width, height });
    }
    return result;
  }

  private refeed(
    dirty: DirtyFlags | undefined,
    patches: SceneGeometryPlan,
  ): void {
    if (!dirty || dirty.nodes.has(ALL_SENTINEL)) return;
    for (const [id, patch] of patches) {
      dirty.nodes.add(id);
      let touched = dirty.nodeTouches.get(id);
      if (!touched) {
        touched = new Set<keyof NodeComponents>();
        dirty.nodeTouches.set(id, touched);
      }
      for (const key of Object.keys(patch) as (keyof NodeComponents)[])
        touched.add(key);
    }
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
  private readonly geometryOwner = Symbol("scene-geometry-projection");
  private readonly geometry = new SceneGeometryProjection();
  private sourceOwner: OverlayOwner | null = null;
  private source: OwnedLocalScene | null = null;
  private derived: OwnedLocalScene | null = null;
  private readonly updates = new Map<
    string,
    { layout: Partial<LayoutConfig>; detachSourceKeys: Set<string> }
  >();
  private sourceIds = new Set<string>();
  private derivedIds = new Set<string>();

  constructor(localScene: LocalScene) {
    this.localScene = localScene;
  }

  capture(): undefined {
    return undefined;
  }

  begin(owner: OverlayOwner): void {
    this.sourceOwner = owner;
    this.source = this.localScene.forOwner(owner);
    this.derived = this.localScene.forOwner(this.geometryOwner);
  }

  preview(_owner: OverlayOwner, intent: LayoutLiveEditIntent): void {
    for (const update of intent.updates) {
      const current = this.updates.get(update.id) ?? {
        layout: {},
        detachSourceKeys: new Set<string>(),
      };
      Object.assign(current.layout, update.layout);
      for (const key of update.detachSourceKeys ?? [])
        current.detachSourceKeys.add(key);
      this.updates.set(update.id, current);
    }
    this.refresh();
  }

  refresh(): boolean {
    if (
      !this.sourceOwner ||
      !this.source ||
      !this.derived ||
      this.updates.size === 0
    )
      return false;
    const sourcePlan = this.buildSourcePlan(
      localGeometryRead(this.localScene, this.sourceOwner),
    );
    this.applyPreview(this.source, this.sourceIds, sourcePlan);
    const derived = this.geometry.project(
      localGeometryRead(this.localScene, this.geometryOwner),
      { invalidatedIds: [...this.updates.keys()] },
    );
    if (derived.diagnostics.length > 0) return false;
    this.applyPreview(this.derived, this.derivedIds, derived.patches);
    return sourcePlan.size > 0;
  }

  prepareCommit(
    _intent: LayoutLiveEditIntent,
    _snapshot: undefined,
    latest: SceneGraphLike,
  ): LayoutCommitPlan {
    const sourcePlan = this.buildSourcePlan(graphGeometryRead(latest));
    const geometry = this.geometry.project(
      patchedGeometryRead(graphGeometryRead(latest), sourcePlan),
      { invalidatedIds: [...this.updates.keys()] },
    );
    if (geometry.diagnostics.length > 0) {
      throw new Error("Scene geometry projection did not converge");
    }
    return { overrides: mergeGeometryPlans(sourcePlan, geometry.patches) };
  }

  applyCommit(plan: LayoutCommitPlan, graph: SceneGraphLike): void {
    writeGeometryPlan(graph, plan.overrides);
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

  private buildSourcePlan(
    read: GeometryReadView,
  ): Map<string, NodeComponentOverride> {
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
      for (const id of previousIds)
        if (!plan.has(id)) owner.releaseOverride(id);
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
      owner: options.owner ?? Symbol("layout-live-edit"),
      projection: this.projection,
      readLatest: () => options.state.getGraph(),
      getCommitIdentity: () => options.state.getGraph(),
      runAction: (label, action) => options.state.commit(label, action),
    });
  }

  begin(): void {
    this.session.begin();
    this.unsubscribe =
      this.state.subscribe?.(() => {
        if (!this.projection.refresh()) this.cancel();
      }) ?? null;
  }
  preview(updates: readonly LayoutLiveEditUpdate[]): void {
    this.session.preview({ updates });
  }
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
