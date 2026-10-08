import { completeChromeCleanup } from './completeChromeCleanup';
import {
  isCanonicalSelectionProvider,
  type CanonicalSelectionSpatialFold,
} from '../../core/CanonicalSelectionSpatialFold';
import { sceneTargetKey, nodeSceneTarget } from '@repo/engine/scene';
import { selectionUsesAggregateOutline } from './selectionOutlinePolicy';
import { LocalScene, SceneGraph } from '@repo/engine/scene';
import type { SelectionWorldSummary } from '../../core/SelectionWorldSummary';
import { createEffectiveTransformFrame } from '../../core/effectiveTransform';
// Exact preparation of selected geometry and its interaction policy.
// Hover, destination and transient gesture channels remain outside this cache.
import { createCacheScope } from '@repo/shared';
import { WorldTransformCache } from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import {
  isComponentIndexChangeSource,
  type ComponentIndexReader,
  type LocalSceneView,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { GesturePresence } from '../../core/PresenceProvider';
import { effectiveSceneGraph } from '../../rendering/helpers/effectiveSceneGraph';
import {
  hoveredNodeId,
  projectSelectedTargets,
  resolvedInstanceRootTargets,
  selectedNodeIds,
  type RendererSceneSelection,
  type SelectedTargetProjection,
} from '../../selection/projectSceneSelection';
import {
  SELECTION_VISIBILITY_BY_GESTURE,
  selectionOutlineVisible,
  type SelectionVisibility,
} from '../../selection/selectionAffordances';
import {
  collectSelectionChrome,
  collectCanonicalSelectionChrome,
  collectAggregateSelectionChromeFromSummary,
  type CollectedSelectionChrome,
} from './collectSelectionChrome';
import { resolvedTargetSelectionChrome } from './collectResolvedTargetChrome';
import type { HoverContourCache } from './hoverContour';

interface Key {
  readonly graph: SceneGraphLike;
  readonly version: number;
  readonly tokenStore:
    | ReturnType<NonNullable<SharedEngineContext['state']['getTokenStore']>>
    | undefined;
  readonly tokenVersion: number | null;
  readonly page: string;
  readonly targets: RendererSceneSelection['targets'];
  readonly presence: GesturePresence | null;
  readonly localScene: LocalSceneView;
  readonly localRevision: number;
  readonly components: ComponentIndexReader;
  readonly componentRevision: number;
  readonly scale: number;
  readonly editing: string | null;
  readonly soleHovered: string | null;
}
function same(a: Key, b: Key): boolean {
  return (
    a.graph === b.graph &&
    a.version === b.version &&
    a.page === b.page &&
    a.tokenStore === b.tokenStore &&
    a.tokenVersion === b.tokenVersion &&
    a.targets === b.targets &&
    a.presence === b.presence &&
    a.localScene === b.localScene &&
    a.localRevision === b.localRevision &&
    a.components === b.components &&
    a.componentRevision === b.componentRevision &&
    a.scale === b.scale &&
    a.editing === b.editing &&
    a.soleHovered === b.soleHovered
  );
}
export interface PreparedSelectionChrome {
  readonly selectedIds: ReadonlySet<string>;
  readonly projection: SelectedTargetProjection | null;
  readonly resolvedRoots: ReturnType<typeof resolvedInstanceRootTargets>;
  readonly resolvedGraph: SceneGraphLike;
  readonly visibility: SelectionVisibility | undefined;
  readonly moveActive: boolean;
  readonly selectionChrome: CollectedSelectionChrome | null;
}
interface ReadySnapshot {
  readonly kind: 'ready';
  readonly seed: PolicySeed | undefined;
  readonly candidate: FoldCandidate | undefined;
  readonly key: Key;
  readonly value: PreparedSelectionChrome;
  readonly needsComponents: boolean;
  readonly worldSummary: SelectionWorldSummary | null | undefined;
}
interface PolicySeed {
  readonly key: Key;
  readonly provider: SharedEngineContext['state'];
  readonly nonPositionVersion: number;
  readonly geometryQualified: boolean;
  readonly summary: SelectionWorldSummary;
  readonly usesComponentAccent: boolean;
}
interface FoldCandidate {
  readonly graph: SceneGraphLike;
  readonly version: number;
  readonly box: SelectionWorldSummary['box'];
}
type Snapshot =
  | ReadySnapshot
  | {
      readonly kind: 'policy';
      readonly seed: PolicySeed;
      readonly candidate?: FoldCandidate;
    };

const foldXYFields = ['x', 'y'] as const;
const foldRoles = ['instance', 'componentSet', 'componentVariant'] as const;
const foldGeometryFields = [
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'skew',
  'flipHorizontal',
] as const;
function qualifyInitialGeometry(
  id: string,
  node: import('@repo/engine/nodes').BaseNode,
): boolean {
  const parent = Object.getOwnPropertyDescriptor(node, 'parentId');
  const ownId = Object.getOwnPropertyDescriptor(node, 'id');
  const type = Object.getOwnPropertyDescriptor(node, 'type');
  const c = Object.getOwnPropertyDescriptor(node, 'components');
  const components = c && 'value' in c ? c.value : undefined;
  const transform = components
    ? Object.getOwnPropertyDescriptor(components, 'transform')
    : undefined;
  const t = transform && 'value' in transform ? transform.value : undefined;
  if (
    !parent ||
    !('value' in parent) ||
    parent.value !== null ||
    !ownId ||
    !('value' in ownId) ||
    ownId.value !== id ||
    !type ||
    !('value' in type) ||
    typeof type.value !== 'string' ||
    !t ||
    Object.getPrototypeOf(t) !== Object.prototype ||
    foldRoles.some(
      (name) => Object.getOwnPropertyDescriptor(components, name) !== undefined,
    )
  )
    return false;
  for (const name of foldGeometryFields) {
    const field = Object.getOwnPropertyDescriptor(t, name);
    if (field && !('value' in field)) return false;
    // Optional defaults must not hide inherited volatile accessors/values.
    if (
      !field &&
      (name === 'skew' || name === 'flipHorizontal') &&
      Object.getOwnPropertyDescriptor(Object.prototype, name) !== undefined
    )
      return false;
    if (name === 'flipHorizontal') {
      if (field?.value) return false;
    } else if (name !== 'skew' || field?.value !== undefined) {
      if (
        !field ||
        typeof field.value !== 'number' ||
        !Number.isFinite(field.value)
      )
        return false;
    }
  }
  return true;
}
function canCarryGeometryPolicy(
  seed: PolicySeed,
  key: Key,
  provider: SharedEngineContext['state'],
  revision: ReturnType<typeof SceneGraph.readNativeRevision>,
): boolean {
  return (
    revision?.complete === true &&
    revision.nonPositionVersion === seed.nonPositionVersion &&
    key.graph === seed.key.graph &&
    key.targets === seed.key.targets &&
    key.page === seed.key.page &&
    key.components === seed.key.components &&
    key.localScene === seed.key.localScene &&
    key.tokenStore === seed.key.tokenStore &&
    key.tokenVersion === seed.key.tokenVersion &&
    provider === seed.provider &&
    isCanonicalSelectionProvider(provider) &&
    LocalScene.readNativeEmptyBase(key.localScene, key.graph)
  );
}
function copySummary(value: SelectionWorldSummary): SelectionWorldSummary {
  return {
    box: { ...value.box },
    resize: { ...value.resize },
    rotation: { ...value.rotation },
  };
}
const EMPTY_IDS: ReadonlySet<string> = new Set();
const EMPTY_ROOTS: ReturnType<typeof resolvedInstanceRootTargets> = new Map();

export class SelectionChromePreparation {
  // Owner: this ChromeProducer/context. Validity: exact source, selection,
  // preview, scale and capability inputs. Capacity: ONE latest snapshot;
  // collected arrays retain their existing outline/contour limits. No N-key map.
  private readonly scope = createCacheScope();
  private disposed = false;
  private readonly snapshot = this.scope.slot<Snapshot | null>(null);
  private localScene: LocalSceneView | null = null;
  private localRevision = 0;
  private components: ComponentIndexReader | null = null;
  private componentRevision = 0;
  private unsubscribeLocal: (() => void) | null = null;
  private unsubscribeComponents: (() => void) | null = null;

  private readonly context: SharedEngineContext;
  private readonly contourCache: HoverContourCache | undefined;

  constructor(context: SharedEngineContext, contourCache?: HoverContourCache) {
    this.context = context;
    this.contourCache = contourCache;
  }

  private observe(
    localScene: LocalSceneView,
    components: ComponentIndexReader,
  ): void {
    if (localScene !== this.localScene) {
      this.unsubscribeLocal?.();
      this.localScene = localScene;
      this.localRevision += 1;
      this.scope.clear();
      this.unsubscribeLocal = localScene.subscribe(() => {
        // An event queued before unsubscribe must not invalidate a newer owner.
        if (this.scope.disposed || this.localScene !== localScene) return;
        this.localRevision += 1;
        this.invalidateToPolicy();
      });
    }
    if (components !== this.components) {
      this.unsubscribeComponents?.();
      this.components = components;
      this.componentRevision += 1;
      this.scope.clear();
      this.unsubscribeComponents = isComponentIndexChangeSource(components)
        ? components.subscribeComponentIndex(() => {
            if (this.scope.disposed || this.components !== components) return;
            this.componentRevision += 1;
            this.invalidateToPolicy();
          })
        : null;
    }
  }

  read(): PreparedSelectionChrome {
    if (this.disposed || this.scope.disposed)
      throw new Error('Disposed selected chrome owner');
    const ctx = this.context;
    const graph = ctx.state.getGraph();
    const selection = ctx.state.getSelection();
    const presence = ctx.presence.getLocalPresence();
    const components = ctx.state.getComponentIndex();
    this.observe(ctx.localScene, components);
    const tokenStore = ctx.state.getTokenStore?.();
    const hoverSuppressed =
      presence !== null ||
      ctx.getPlugin?.<{ readonly isHoverSuppressed: boolean }>('selection')
        ?.isHoverSuppressed === true;
    const key: Key = {
      tokenStore,
      tokenVersion: tokenStore?.getVersion() ?? null,
      graph,
      version: graph.getVersion(),
      page: ctx.state.getActivePageId(),
      targets: selection.targets,
      presence,
      localScene: ctx.localScene,
      localRevision: this.localRevision,
      components,
      componentRevision: this.componentRevision,
      scale: ctx.state.getViewport().scale,
      editing: ctx.state.getEditingState().nodeId,
      soleHovered:
        selection.targets.size === 1 && !hoverSuppressed
          ? hoveredNodeId(selection)
          : null,
    };
    const old = this.snapshot.current;
    // Missing source resolution is still a dependency: an instance/layer can
    // become ready inside the same non-notifying ComponentIndexReader.
    if (
      old?.kind === 'ready' &&
      same(old.key, key) &&
      (!old.needsComponents || this.unsubscribeComponents !== null)
    )
      return old.value;

    const seed = old?.seed;
    const candidate = old?.candidate;
    const revision =
      seed && candidate ? SceneGraph.readNativeRevision(graph) : null;
    if (
      seed &&
      candidate &&
      candidate.graph === graph &&
      revision?.complete === true &&
      revision.version === candidate.version &&
      revision.nonPositionVersion === seed.nonPositionVersion &&
      key.presence === null &&
      key.graph === seed.key.graph &&
      key.targets === seed.key.targets &&
      key.page === seed.key.page &&
      key.localScene === seed.key.localScene &&
      key.components === seed.key.components &&
      key.tokenStore === seed.key.tokenStore &&
      key.tokenVersion === seed.key.tokenVersion &&
      ctx.state === seed.provider &&
      isCanonicalSelectionProvider(ctx.state) &&
      LocalScene.readNativeEmptyBase(key.localScene, graph)
    ) {
      const summary = { ...seed.summary, box: candidate.box };
      const value: PreparedSelectionChrome = {
        selectedIds: selectedNodeIds(selection),
        projection: null,
        resolvedRoots: EMPTY_ROOTS,
        resolvedGraph: effectiveSceneGraph(graph, key.localScene),
        visibility: undefined,
        moveActive: false,
        selectionChrome: collectAggregateSelectionChromeFromSummary(
          summary,
          seed.usesComponentAccent,
          key.scale,
        ),
      };
      this.snapshot.current = {
        kind: 'ready',
        key,
        value,
        needsComponents: false,
        worldSummary: summary,
        seed: { ...seed, key, summary: copySummary(summary) },
        candidate: undefined,
      };
      return value;
    }

    const resolvedGraph = effectiveSceneGraph(graph, ctx.localScene);
    const moveActive = presence?.kind === 'drag';
    const selectedIds = moveActive ? EMPTY_IDS : selectedNodeIds(selection);
    const visibility =
      presence === null
        ? undefined
        : SELECTION_VISIBILITY_BY_GESTURE[presence.kind];
    const projection = moveActive
      ? null
      : projectSelectedTargets(selection, {
          pageId: key.page,
          graph: resolvedGraph,
          components,
        });
    const resolvedTargets = projection?.resolvedInstances ?? [];
    const resolvedRoots =
      resolvedTargets.length === 0
        ? EMPTY_ROOTS
        : resolvedInstanceRootTargets(resolvedTargets);
    const useLocalGeometry = presence === null && !ctx.localScene.isEmpty();
    const transformCache = useLocalGeometry
      ? new WorldTransformCache()
      : ctx.worldTransformCache;
    const summaryRevision =
      presence === null && !useLocalGeometry
        ? SceneGraph.readNativeRevision(graph)
        : null;
    const summaryEligible = summaryRevision?.complete === true;
    const reusedQualification =
      seed && canCarryGeometryPolicy(seed, key, ctx.state, summaryRevision)
        ? seed
        : undefined;
    let geometryQualified = reusedQualification?.geometryQualified ?? false;
    const needInitialQualification =
      summaryEligible &&
      reusedQualification === undefined &&
      selectionUsesAggregateOutline(key.targets.size) &&
      isCanonicalSelectionProvider(ctx.state) &&
      LocalScene.readNativeEmptyBase(key.localScene, graph);
    const collectConcrete = needInitialQualification
      ? (inputs: Parameters<typeof collectSelectionChrome>[0]) =>
          collectCanonicalSelectionChrome(
            inputs,
            qualifyInitialGeometry,
            (value) => {
              geometryQualified = value;
            },
          )
      : collectSelectionChrome;
    const summaryCapture: { current: SelectionWorldSummary | null } = {
      current: null,
    };
    const concrete =
      selectedIds.size > 0
        ? collectConcrete({
            selectedIds,
            viewportScale: key.scale,
            dropTargetFrameId: null,
            graph: useLocalGeometry ? resolvedGraph : graph,
            presence: ctx.presence,
            worldTransformCache: transformCache,
            editingNodeId: key.editing,
            hoveredId: key.soleHovered,
            targetContexts: projection?.contexts.length
              ? projection.contexts
              : undefined,
            resolvedNodeTargets: resolvedRoots,
            visibility,
            contourCache: this.contourCache,
            transformFrame: createEffectiveTransformFrame(presence),
            captureWorldSummary: summaryEligible
              ? (value) => {
                  summaryCapture.current = value;
                }
              : undefined,
          })
        : null;
    const virtual = selectionOutlineVisible(visibility)
      ? resolvedTargets.flatMap((resolved) =>
          resolved.target.kind === 'instance-layer'
            ? resolvedTargetSelectionChrome(
                resolved,
                selection.targets.size === 1,
                this.contourCache,
                graph.getVersion(),
              )
            : [],
        )
      : [];
    const selectionChrome =
      concrete !== null || virtual.length > 0
        ? {
            selection: [...(concrete?.selection ?? []), ...virtual],
            sizeBadges: concrete?.sizeBadges ?? [],
          }
        : null;
    const value: PreparedSelectionChrome = {
      selectedIds,
      projection,
      resolvedRoots,
      resolvedGraph,
      visibility,
      moveActive,
      selectionChrome,
    };
    // Subscribed readers invalidate every component change. Only readers
    // without notifications need to inspect targets before reusing a snapshot.
    const needsComponents =
      this.unsubscribeComponents === null &&
      !moveActive &&
      [...selection.targets.values()].some(
        (target) =>
          target.kind === 'instance-layer' ||
          (target.kind === 'node' &&
            (() => {
              const node = resolvedGraph.getNode(target.nodeId);
              return node !== undefined && hasComponent(node, 'instance');
            })()),
      );
    const finalRevision = SceneGraph.readNativeRevision(graph);
    const freshSummary = summaryEligible ? summaryCapture.current : undefined;
    const freshSeed =
      freshSummary &&
      finalRevision?.complete === true &&
      finalRevision.version === key.version &&
      isCanonicalSelectionProvider(ctx.state) &&
      LocalScene.readNativeEmptyBase(key.localScene, graph) &&
      selectionUsesAggregateOutline(key.targets.size)
        ? {
            key,
            provider: ctx.state,
            nonPositionVersion: finalRevision.nonPositionVersion,
            geometryQualified,
            summary: copySummary(freshSummary),
            usesComponentAccent:
              selectionChrome?.selection.find((record) => record.isPrimary)
                ?.usesComponentAccent ?? false,
          }
        : undefined;
    const carriedSeed =
      seed && canCarryGeometryPolicy(seed, key, ctx.state, finalRevision)
        ? seed
        : undefined;
    this.snapshot.current = {
      kind: 'ready',
      key,
      value,
      needsComponents,
      worldSummary: freshSummary,
      seed: freshSeed ?? carriedSeed,
      candidate:
        carriedSeed && candidate?.version === finalRevision?.version
          ? candidate
          : undefined,
    };

    return value;
  }

  /** Read current source state, even before any Chrome frame has run. */
  readWorldSummary(): SelectionWorldSummary | null | undefined {
    if (this.disposed || this.scope.disposed)
      throw new Error('Disposed selected chrome owner');
    const ctx = this.context;
    if (ctx.state.getSelection().targets.size === 0) return null;
    if (ctx.presence.getLocalPresence() !== null || !ctx.localScene.isEmpty())
      return undefined;
    if (SceneGraph.readNativeRevision(ctx.state.getGraph())?.complete !== true)
      return undefined;
    // An earlier foreign/replaced reader may have populated the ordinary
    // Chrome value without the native summary capability. Upgrade once after
    // it becomes eligible; do not fall back on every unchanged hover forever.
    if (
      this.snapshot.current?.kind === 'ready' &&
      this.snapshot.current.worldSummary === undefined &&
      !this.snapshot.current.seed
    )
      this.snapshot.current = null;
    this.read();
    const snapshot = this.snapshot.current;
    if (!snapshot || snapshot.kind !== 'ready') return undefined;
    const revision = SceneGraph.readNativeRevision(snapshot.key.graph);
    // A synchronous foreign callback may mutate source while resolution runs.
    // Never publish its stale result through the shared-summary capability.
    if (
      revision?.complete !== true ||
      revision.version !== snapshot.key.version
    )
      return undefined;
    return snapshot.worldSummary;
  }

  private invalidateToPolicy(): void {
    const seed = this.snapshot.current?.seed;
    // Drop selectedIds/projection/member arrays during invalidation; only the
    // existing immutable target publication identity and fixed policy survive.
    this.snapshot.current = seed ? { kind: 'policy', seed } : null;
  }

  /** Provisional geometry only. No new state/presence/token callbacks before Chrome. */
  beginCanonicalIndexFold(
    graph: SceneGraphLike,
    page: string,
    components: ComponentIndexReader,
  ): CanonicalSelectionSpatialFold | null {
    const snapshot = this.snapshot.current;
    const seed = snapshot?.seed;
    const revision = SceneGraph.readNativeRevision(graph);
    if (
      this.scope.disposed ||
      !seed ||
      !seed.geometryQualified ||
      seed.key.graph !== graph ||
      seed.key.page !== page ||
      seed.key.components !== components ||
      revision?.complete !== true ||
      revision.nonPositionVersion !== seed.nonPositionVersion ||
      !LocalScene.readNativeEmptyBase(seed.key.localScene, graph) ||
      !selectionUsesAggregateOutline(seed.key.targets.size)
    )
      return null;
    const envelope = {
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
    };
    let seen = 0;
    let invalid = false;
    let closed = false;
    const selected = (id: string) =>
      seed.key.targets.has(sceneTargetKey(nodeSceneTarget(id)));
    const geometry = {
      envelopeForNode: (
        id: string,
        node: import('@repo/engine/nodes').BaseNode,
      ) => {
        if (!selected(id)) return undefined;
        seen++;
        // Closed native non-position publication preserves qualified metadata.
        // XY can be malformed or accessor-bearing: inspect without invoking it,
        // then let the original generic corner reader retain its error/read order.
        const t = node.components.transform;
        for (const name of foldXYFields) {
          const field = Object.getOwnPropertyDescriptor(t, name);
          if (
            !field ||
            !('value' in field) ||
            typeof field.value !== 'number' ||
            !Number.isFinite(field.value)
          ) {
            invalid = true;
            return undefined;
          }
        }
        return envelope;
      },
      invalidNode: (id: string) => {
        if (selected(id)) invalid = true;
      },
    };
    return {
      geometry,
      abort: () => {
        closed = true;
      },
      finish: () => {
        if (closed) return;
        closed = true;
        const current = SceneGraph.readNativeRevision(graph);
        const width = envelope.maxX - envelope.minX;
        const height = envelope.maxY - envelope.minY;
        if (
          invalid ||
          seen !== seed.key.targets.size ||
          !current?.complete ||
          current.version !== revision.version ||
          current.nonPositionVersion !== seed.nonPositionVersion ||
          this.snapshot.current !== snapshot ||
          !LocalScene.readNativeEmptyBase(seed.key.localScene, graph) ||
          ![envelope.minX, envelope.minY, width, height].every(Number.isFinite)
        )
          return;
        this.snapshot.current = {
          kind: 'policy',
          seed,
          candidate: {
            graph,
            version: current.version,
            box: {
              x: envelope.minX,
              y: envelope.minY,
              width,
              height,
              rotation: 0,
              skew: 0,
            },
          },
        };
      },
    };
  }

  invalidate(): void {
    this.scope.clear();
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const unsubscribeLocal = this.unsubscribeLocal;
    const unsubscribeComponents = this.unsubscribeComponents;
    this.unsubscribeLocal = null;
    this.unsubscribeComponents = null;
    this.localScene = null;
    this.components = null;
    completeChromeCleanup([
      () => unsubscribeLocal?.(),
      () => unsubscribeComponents?.(),
      () => this.scope.dispose(),
    ]);
  }
}
