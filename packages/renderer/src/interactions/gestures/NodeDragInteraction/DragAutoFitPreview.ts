import {
  isAutoFittingContainer,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import { createCacheScope } from '@repo/shared';
import type { OwnedLocalScene, SceneGraphLike } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../../core/EnginePlugin';
import type { GesturePresence } from '../../../core/PresenceProvider';
import {
  effectiveSceneGraph,
  type EffectiveTransformPatches,
} from '../../../rendering/helpers/effectiveSceneGraph';
import { presenceSceneGraph } from '../../../rendering/helpers/presenceSceneGraph';
import { projectedSceneGraph } from '../../../rendering/helpers/projectedSceneGraph';
import {
  applyAutoFitProjection,
  projectAutoFitContainer,
  sameAutoFitTransform,
} from '../../../rendering/helpers/autoFit';
import {
  graphGeometryRead,
  orderedGeometryIds,
} from '../../../systems/sceneGeometry/readPlan';

import {
  prepareAutoFitTranslation,
  type AutoFitTranslation,
} from '../../../rendering/helpers/autoFitTranslation';

interface AutoFitFamily {
  readonly id: string;
  readonly childIds: readonly string[];
  readonly translation: AutoFitTranslation | null;
}

/** Live auto-fit dependants of a drag. No canonical writes or independent fit formula. */
export class DragAutoFitPreview {
  // Owner: one drag. One hierarchy/translation plan, bounded by its roots/auto-fit ancestors.
  // Source identity/version, membership or another overlay's change invalidate it;
  // terminal cleanup releases its subscription and disposes the scope.
  private readonly scope = createCacheScope();
  private readonly hierarchy = this.scope.slot<{
    source: SceneGraphLike;
    version: number;
    nodeIds: readonly string[];
    parents: readonly AutoFitFamily[];
  } | null>(null);
  private readonly unsubscribe: () => void;
  // Authored preview membership, released on mode changes and every gesture exit.
  private readonly fittedIds = new Set<string>();

  private readonly context: Pick<
    SharedEngineContext,
    'state' | 'localScene' | 'worldTransformCache'
  >;
  private readonly overlay: OwnedLocalScene;

  constructor(
    context: Pick<
      SharedEngineContext,
      'state' | 'localScene' | 'worldTransformCache'
    >,
    overlay: OwnedLocalScene,
  ) {
    this.context = context;
    this.overlay = overlay;
    this.unsubscribe = context.localScene.subscribe((change) => {
      if (change.owner !== overlay.owner) this.scope.clear();
    });
  }

  /** A derived fit does not change the authored drag inputs or hierarchy. */
  hasOtherPreviews(): boolean {
    return !this.context.localScene.isEmpty(this.overlay.owner);
  }

  /** Semantic placement reads the authored scene, never this preview's answer. */
  readSource(
    transforms: EffectiveTransformPatches = new Map(),
  ): SceneGraphLike {
    const { localScene, state } = this.context;
    if (this.fittedIds.size === 0)
      return effectiveSceneGraph(state.getGraph(), localScene, transforms);
    const unfitted = new Map<string, Partial<TransformComponent>>();
    for (const id of this.fittedIds) {
      const node = localScene.getEffectiveNodeExcluding(id, this.overlay.owner);
      if (node) unfitted.set(id, node.components.transform);
    }
    for (const [id, transform] of transforms)
      unfitted.set(id, { ...unfitted.get(id), ...transform });
    return effectiveSceneGraph(state.getGraph(), localScene, unfitted);
  }

  update(presence: GesturePresence, base: SceneGraphLike): void {
    const parents = this.autoFitParents(presence.nodeIds, base);
    if (parents.length === 0 && this.fittedIds.size === 0) return;
    const live = presenceSceneGraph(
      base,
      this.context.worldTransformCache,
      presence,
    );
    const fitted = new Map<string, BaseNode>();
    const read = projectedSceneGraph(
      live,
      (id) => fitted.get(id) ?? live.getNode(id),
    );
    const setTransform = (
      node: BaseNode,
      transform: BaseNode['components']['transform'],
    ) =>
      fitted.set(node.id, {
        ...node,
        components: { ...node.components, transform },
      });
    for (const family of parents) {
      const { id, translation } = family;
      const target =
        translation && presence.kind === 'drag'
          ? presence.overrides.has(translation.childId)
            ? read.getNode(translation.childId)?.components.transform
            : undefined
          : undefined;
      if (
        translation &&
        target &&
        Number.isFinite(target.x) &&
        Number.isFinite(target.y)
      ) {
        setTransform(translation.node, translation.project(target));
        continue;
      }
      const node = read.getNode(id);
      if (!node) continue;
      const children = family.childIds
        .map((childId) => read.getNode(childId))
        .filter((child): child is BaseNode => child !== undefined);
      const projection = projectAutoFitContainer(node, children);
      if (!projection) continue;
      applyAutoFitProjection(node, children, projection, setTransform);
    }
    // Compensation can cancel a dragged child's whole local delta. Such a
    // child already has the authored box; publishing it would invalidate the
    // mirror and all consumers despite contributing no geometry to the fit.
    for (const [id, node] of fitted) {
      const source = base.getNode(id);
      if (
        source &&
        sameAutoFitTransform(
          node.components.transform,
          source.components.transform,
        )
      )
        fitted.delete(id);
    }
    this.overlay.batch(() => {
      for (const id of this.fittedIds)
        if (!fitted.has(id)) this.overlay.releaseOverride(id);
      for (const [id, node] of fitted)
        this.overlay.replaceOverride(id, {
          transform: node.components.transform,
        });
    });
    this.fittedIds.clear();
    for (const id of fitted.keys()) this.fittedIds.add(id);
  }

  private autoFitParents(
    nodeIds: readonly string[],
    base: SceneGraphLike,
  ): readonly AutoFitFamily[] {
    const source = this.context.state.getGraph();
    const version = source.getVersion();
    const cached = this.hierarchy.current;
    if (
      cached?.source === source &&
      cached.version === version &&
      (cached.nodeIds === nodeIds ||
        (cached.nodeIds.length === nodeIds.length &&
          cached.nodeIds.every((id, index) => id === nodeIds[index])))
    )
      return cached.parents;
    const affected = new Set<string>();
    for (const id of nodeIds) {
      let parentId = base.getNode(id)?.parentId;
      while (parentId && !affected.has(parentId)) {
        const parent = base.getNode(parentId);
        if (
          !parent ||
          !isAutoFittingContainer(parent) ||
          parent.components.children?.flexLayout
        )
          break;
        affected.add(parentId);
        parentId = parent.parentId;
      }
    }
    const parents = orderedGeometryIds(
      graphGeometryRead(base),
      affected,
      'bottom-up',
    ).map((id): AutoFitFamily => {
      const node = base.getNode(id)!;
      const childIds = base.getChildIds(id);
      return {
        id,
        childIds,
        translation:
          childIds.length === 1
            ? prepareAutoFitTranslation(node, [base.getNode(childIds[0]!)!])
            : null,
      };
    });
    this.hierarchy.current = { source, version, nodeIds, parents };
    return parents;
  }

  clear(): void {
    this.unsubscribe();
    this.scope.dispose();
    this.overlay.clear();
    this.fittedIds.clear();
  }
}
