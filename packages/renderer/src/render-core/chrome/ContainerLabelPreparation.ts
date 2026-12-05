import { ChromeSourceSubscriptions } from './ChromeSourceSubscriptions';
import { completeChromeCleanup } from './completeChromeCleanup';
import { createCacheScope } from '@repo/shared';
import {
  getDisplayConfig,
  getParentingConfigByType,
  hasComponent,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import {
  componentNodeAddressKey,
  type ComponentNodeAddress,
  type LocalSceneChange,
  type LocalSceneView,
  type SceneChangeReader,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import { createEffectiveTransformFrame } from '../../core/effectiveTransform';
import {
  effectiveInstanceRootGraph,
  effectiveSceneGraph,
} from '../../rendering/helpers/effectiveSceneGraph';
import { effectiveWorldBox } from '../../rendering/helpers/effectiveWorldBox';
import {
  visibleSceneRead,
  EVALUATED_SCENE_PRESENCE,
} from '../../rendering/helpers/visibleSceneRead';
import {
  eligibleForLabel,
  structurallyEligibleForLabel,
  CONTAINER_NAME_PLACEMENT,
  type PreparedContainerLabel,
} from '../../rendering/helpers/containerLabelLayout';
import { resolveBoxLabelPlacement } from '../../rendering/helpers/boxLabelPlacement';

interface Candidate {
  readonly id: string;
  readonly node: BaseNode;
  readonly ordinal: number;
}
interface Dependency {
  readonly id: string;
  readonly parent: string | null;
  readonly children: string[];
  labelOrdinal?: number;
}
interface Topology {
  readonly committed: SceneGraphLike;
  readonly version: number;
  readonly page: string;
  readonly tokens: unknown;
  readonly tokenVersion: number | null;
  readonly componentRevision: number;
  /** Staged landings show no label; a reveal rebuilds. */
  readonly stagingRevision: number;
  readonly graph: SceneGraphLike;
  readonly hasInstances: boolean;
  /** Examined instance ids: a change to one can move a component source. */
  readonly instances: ReadonlySet<string>;
  readonly candidates: Candidate[];
  readonly forest: ReadonlyMap<string, Dependency>;
  readonly componentSources: ReadonlyMap<string, ComponentNodeAddress>;
  /** Ids whose label stays regardless of type; a different set rebuilds. */
  readonly persistentStatusIds: ReadonlySet<string> | undefined;
}
/**
 * The committed ids that can carry a label or a component source, in page
 * order, kept current through the owner's own change reader so a structural
 * edit does not walk every node of the page.
 */
interface LabelSources {
  readonly committed: SceneGraphLike;
  readonly page: string;
  version: number;
  readonly reader: SceneChangeReader | null;
  readonly ids: Set<string>;
}
/** Overlay ids changed since the last read; `all` when a change names none. */
interface LocalFeed {
  readonly source: LocalSceneView;
  stop: () => void;
  readonly ids: Set<string>;
  all: boolean;
}
interface LabelSource {
  readonly graph: SceneGraphLike;
  readonly labels: readonly PreparedContainerLabel[];
}
const FIELDS = [
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'skew',
  'flipHorizontal',
] as const satisfies readonly (keyof TransformComponent)[];
type Signature = readonly (number | boolean | undefined)[] | null;
interface Pose {
  readonly presence: ReturnType<
    SharedEngineContext['presence']['getLocalPresence']
  >;
  readonly topology: Topology;
  readonly kind: string | null;
  readonly signatures: ReadonlyMap<string, Signature>;
  readonly records: ReadonlyMap<number, PreparedContainerLabel>;
  readonly value: LabelSource;
}
function signature(t: Partial<TransformComponent> | undefined): Signature {
  return t ? FIELDS.map((k) => t[k]) : null;
}
function equal(
  t: Partial<TransformComponent> | undefined,
  old: Signature | undefined,
): boolean {
  return t === undefined
    ? old === null
    : old !== null &&
        old !== undefined &&
        FIELDS.every((k, i) => Object.is(t[k], old[i]));
}

/** Whether a node's TYPE lets it carry a container label at all. */
function labelCapableType(node: BaseNode): boolean {
  return (
    getParentingConfigByType(node.type).acceptsChildren &&
    getDisplayConfig(node).showsContainerLabel
  );
}

/** Whether a committed node is worth examining for a label or a source. */
function labelSourceNode(node: BaseNode): boolean {
  return labelCapableType(node) || hasComponent(node, 'instance');
}

/**
 * The label node a candidate resolves to, or `null` when it carries none. A
 * persistent status keeps its label whatever its type, while it and its
 * ancestors stay visible.
 */
function labelCandidate(
  concrete: BaseNode,
  effective: SceneGraphLike,
  graph: SceneGraphLike,
  persistentStatus: boolean,
): BaseNode | null {
  if (!persistentStatus && !structurallyEligibleForLabel(concrete, effective))
    return null;
  const node = graph.getNode(concrete.id);
  if (!node) return null;
  if (persistentStatus)
    return node.components.appearance.visible &&
      !graph
        .getAncestors(concrete.id)
        .some((parent) => !parent.components.appearance.visible)
      ? node
      : null;
  return eligibleForLabel(node, graph) ? node : null;
}

/** Source topology and live transform pose have separate validity domains. */
export class ContainerLabelPreparation {
  // One latest source + pose; O(Nlabels + unique label ancestry nodes/edges),
  // bounded by current source, cleared on replacement/dispose. No history map.
  // `labelSources` holds one id per label-capable or instance node of the
  // bound page, valid for that committed graph and page.
  private readonly scope = createCacheScope();
  private disposed = false;
  private readonly topology = this.scope.slot<Topology | null>(null);
  private readonly pose = this.scope.slot<Pose | null>(null);
  private readonly labelSources = this.scope.slot<LabelSources | null>(null);
  /** Label dependencies a patched topology moved: their labels re-pose. */
  private readonly poseStale = this.scope.set<string>();
  // A component change invalidates every source; overlay changes arrive with
  // their ids through `localFeed` and are applied incrementally.
  private readonly sources = new ChromeSourceSubscriptions(this.scope, () => {});
  private localFeed: LocalFeed | null = null;
  private readonly ctx: SharedEngineContext;

  constructor(ctx: SharedEngineContext) {
    this.ctx = ctx;
    this.scope.own(() => {
      this.labelSources.current?.reader?.dispose();
      if (this.localFeed) this.localFeed.all = true;
    });
  }
  read(persistentStatusIds?: ReadonlySet<string>): LabelSource {
    if (this.disposed || this.scope.disposed)
      throw new Error('Disposed label owner');
    const ctx = this.ctx,
      committed = ctx.state.getGraph(),
      components = ctx.state.getComponentIndex();
    this.sources.observe(ctx.localScene, components);
    const feed = this.observeLocal(ctx.localScene);
    const version = committed.getVersion(),
      page = ctx.state.getActivePageId(),
      tokens = ctx.state.getTokenStore?.(),
      tokenVersion = tokens?.getVersion() ?? null,
      componentRevision = this.sources.componentRevision;
    const { sources, changed } = this.readLabelSources(committed, page, version);
    let topology = this.topology.current;
    const overlayChanged = feed.all || feed.ids.size > 0;
    const changedIds = new Set<string>(changed?.keys());
    for (const id of feed.ids) changedIds.add(id);
    const fullUpdates = new Set<string>(feed.ids);
    if (changed) for (const [id, row] of changed) if (!row) fullUpdates.add(id);
    feed.ids.clear();
    const local = feed.all;
    feed.all = false;
    if (
      !topology ||
      topology.committed !== committed ||
      topology.page !== page ||
      topology.tokens !== tokens ||
      topology.tokenVersion !== tokenVersion ||
      topology.componentRevision !== componentRevision ||
      topology.stagingRevision !== (ctx.staging?.revision ?? 0) ||
      topology.persistentStatusIds !== persistentStatusIds ||
      (!this.sources.notifyingComponents && topology.hasInstances) ||
      local ||
      changed === null
    ) {
      topology = this.buildTopology(
        sources,
        version,
        tokens,
        tokenVersion,
        persistentStatusIds,
      );
    } else if (topology.version !== version || overlayChanged) {
      topology =
        this.patchTopology(topology, version, changedIds, fullUpdates) ??
        this.buildTopology(
          sources,
          version,
          tokens,
          tokenVersion,
          persistentStatusIds,
        );
    }
    return this.readPose(topology, components, page);
  }

  /** Subscribe to the overlay's changes, with their ids. */
  private observeLocal(source: LocalSceneView): LocalFeed {
    const current = this.localFeed;
    if (current?.source === source) return current;
    current?.stop();
    const ids = new Set<string>();
    const feed: LocalFeed = { source, ids, all: true, stop: () => {} };
    this.localFeed = feed;
    const stop = source.subscribe((change: LocalSceneChange) => {
      if (this.localFeed !== feed) return;
      if (change.affectedIds.length === 0) feed.all = true;
      else for (const id of change.affectedIds) ids.add(id);
    });
    feed.stop = stop;
    return feed;
  }

  /**
   * The page's label source ids, and the committed changes since the last
   * read (`row` absent = a full update). `changed === null` when unknown: the
   * sources were just rebuilt and every topology must be too.
   */
  private readLabelSources(
    committed: SceneGraphLike,
    page: string,
    version: number,
  ): {
    readonly sources: LabelSources;
    readonly changed: ReadonlyMap<string, true | undefined> | null;
  } {
    const current = this.labelSources.current;
    if (current?.committed === committed && current.page === page) {
      if (current.version === version)
        return { sources: current, changed: new Map() };
      const changes = current.reader?.read();
      if (changes) {
        current.version = version;
        const changed = new Map<string, true | undefined>();
        for (const [id, row] of changes) {
          changed.set(id, row.touched === undefined ? undefined : true);
          const node = committed.getNode(id);
          if (node && labelSourceNode(node)) current.ids.add(id);
          else current.ids.delete(id);
        }
        return { sources: current, changed };
      }
    }
    current?.reader?.dispose();
    const ids = new Set<string>();
    for (const [id, node] of committed.getAllNodes())
      if (labelSourceNode(node)) ids.add(id);
    const sources: LabelSources = {
      committed,
      page,
      version,
      reader: committed.createChangeReader?.() ?? null,
      ids,
    };
    this.labelSources.current = sources;
    return { sources, changed: null };
  }

  private buildTopology(
    sources: LabelSources,
    version: number,
    tokens: unknown,
    tokenVersion: number | null,
    persistentStatusIds: ReadonlySet<string> | undefined,
  ): Topology {
    const ctx = this.ctx,
      committed = sources.committed,
      page = sources.page,
      components = ctx.state.getComponentIndex();
    const effective = effectiveSceneGraph(committed, ctx.localScene);
    const graph = effectiveInstanceRootGraph({
      pageId: page,
      graph: effective,
      components,
    });
    const candidates: Candidate[] = [],
      forest = new Map<string, Dependency>();
    const componentSources = new Map<string, ComponentNodeAddress>();
    const instances = new Set<string>();
    const ensureBranch = (id: string) => {
      let current: string | null = id;
      const added: Dependency[] = [];
      while (current !== null && !forest.has(current)) {
        const parent: string | null = graph.getParent(current)?.id ?? null;
        const dependency: Dependency = { id: current, parent, children: [] };
        forest.set(current, dependency);
        added.push(dependency);
        current = parent;
      }
      for (const dependency of added)
        if (dependency.parent !== null)
          forest.get(dependency.parent)!.children.push(dependency.id);
    };
    let hasInstances = false;
    // The same nodes as the effective scene's, without projecting a large
    // page through the overlay first or walking it: only a type that holds
    // children and shows a label can be a candidate, and only an instance
    // contributes a component source — the label sources. Overlay-patched
    // nodes follow (a patch may add a component), then ghosts.
    const overridden = new Set(ctx.localScene.overriddenIds());
    const ghosts = ctx.localScene.ghostIds();
    const examined = function* (): Iterable<string> {
      yield* sources.ids;
      for (const id of overridden)
        if (!sources.ids.has(id) && committed.getNode(id)) yield id;
      // A ghost may replace a committed node of another type under its id.
      const yieldedGhosts = persistentStatusIds ? new Set<string>() : null;
      for (const id of ghosts)
        if (!sources.ids.has(id) && !overridden.has(id)) {
          yieldedGhosts?.add(id);
          yield id;
        }
      // A persistent status labels a node whatever its type.
      if (persistentStatusIds)
        for (const id of persistentStatusIds)
          if (
            !sources.ids.has(id) &&
            !overridden.has(id) &&
            !yieldedGhosts!.has(id)
          )
            yield id;
    };
    for (const id of examined()) {
      const concrete = effective.getNode(id);
      if (concrete === undefined) continue;
      if (hasComponent(concrete, 'instance')) {
        hasInstances = true;
        instances.add(id);
        const source = components.resolveComponentSet({
          pageId: page,
          nodeId: concrete.components.instance.componentSetId,
        });
        if (source?.address.pageId === page) {
          componentSources.set(source.address.nodeId, source.address);
          const variantId =
            concrete.components.instance.variantId ??
            source.node.components.componentSet?.defaultVariantId;
          if (variantId) componentSources.set(variantId, source.address);
        }
      }
      // Resolving an instance root keeps its type and parent: only a node
      // its type admits is worth resolving (most instances sit in a frame).
      if (ctx.staging?.isStaged(id)) continue;
      const node = labelCandidate(
        concrete,
        effective,
        graph,
        persistentStatusIds?.has(id) ?? false,
      );
      if (node === null) continue;
      const ordinal = candidates.length;
      candidates.push({ id, node, ordinal });
      // Keep collapsed/nonfinite candidates: a future pose may give them an edge.
      ensureBranch(id);
      forest.get(id)!.labelOrdinal = ordinal;
    }
    // Same-page variant poses can resize dependent instance names without a
    // committed graph/index notification. Observe their source roots once;
    // the canonical reverse index supplies exact consumers during a change.
    for (const id of componentSources.keys()) ensureBranch(id);
    const topology: Topology = {
      committed,
      version,
      page,
      tokens,
      tokenVersion,
      componentRevision: this.sources.componentRevision,
      stagingRevision: ctx.staging?.revision ?? 0,
      graph,
      hasInstances,
      instances,
      candidates,
      forest,
      componentSources,
      persistentStatusIds,
    };
    this.topology.current = topology;
    this.pose.current = null;
    this.poseStale.clear();
    return topology;
  }

  /**
   * `topology` with `changedIds` applied in place, or `null` when a change
   * alters the forest itself (a label appears or goes, a dependency moves, an
   * instance changes) and the topology must be rebuilt. A change to a node
   * outside the forest moves no label and keeps the topology as it is.
   */
  private patchTopology(
    topology: Topology,
    version: number,
    changedIds: ReadonlySet<string>,
    fullUpdates: ReadonlySet<string>,
  ): Topology | null {
    // A persistent status label reads its ancestors' visibility, which a
    // patch does not track: rebuild while any is shown.
    if (topology.persistentStatusIds?.size) return null;
    const ctx = this.ctx;
    const effective = effectiveSceneGraph(topology.committed, ctx.localScene);
    const graph = effectiveInstanceRootGraph({
      pageId: topology.page,
      graph: effective,
      components: ctx.state.getComponentIndex(),
    });
    const isCandidate = (id: string, concrete: BaseNode): BaseNode | null => {
      if (ctx.staging?.isStaged(id)) return null;
      return labelCandidate(concrete, effective, graph, false);
    };
    const replaced: Candidate[] = [];
    const stale: string[] = [];
    for (const id of changedIds) {
      const dependency = topology.forest.get(id);
      const concrete = effective.getNode(id);
      if (topology.instances.has(id) || topology.componentSources.has(id))
        return null;
      if (!concrete) {
        if (dependency) return null;
        continue;
      }
      if (hasComponent(concrete, 'instance')) return null;
      if (
        dependency &&
        dependency.parent !== (graph.getParent(id)?.id ?? null)
      )
        return null;
      const node = isCandidate(id, concrete);
      if ((node !== null) !== (dependency?.labelOrdinal !== undefined))
        return null;
      // A full update may have changed the type its children's eligibility
      // reads (`hidesChildContainerLabels`).
      if (fullUpdates.has(id))
        for (const childId of effective.getChildIds(id)) {
          const child = effective.getNode(childId);
          const was =
            topology.forest.get(childId)?.labelOrdinal !== undefined;
          if ((child !== undefined && isCandidate(childId, child) !== null) !== was)
            return null;
        }
      if (!dependency) continue;
      stale.push(id);
      if (node !== null)
        replaced.push({ id, node, ordinal: dependency.labelOrdinal! });
    }
    if (stale.length === 0) {
      // Nothing a label depends on changed: the topology stands as it is.
      const kept = { ...topology, version };
      this.topology.current = kept;
      if (this.pose.current) this.pose.current = { ...this.pose.current, topology: kept };
      return kept;
    }
    for (const candidate of replaced)
      topology.candidates[candidate.ordinal] = candidate;
    const patched: Topology = { ...topology, version, graph };
    this.topology.current = patched;
    for (const id of stale) this.poseStale.add(id);
    return patched;
  }

  private readPose(
    topology: Topology,
    components: ReturnType<SharedEngineContext['state']['getComponentIndex']>,
    page: string,
  ): LabelSource {
    const ctx = this.ctx;
    const presence = ctx.presence.getLocalPresence(),
      kind = presence?.kind ?? null;
    const prior = this.pose.current;
    // Presence snapshots/override maps are immutable by their provider contract.
    // Source validity was checked first, including all subscriptions/versions.
    if (
      prior?.presence === presence &&
      prior.topology === topology &&
      this.poseStale.size === 0
    )
      return prior.value;
    let affected: Set<number> | null = null,
      changed: Set<string> | null = null,
      nextSignatures: Map<string, Signature> | null = null;
    // A patched topology moved these dependencies: re-pose their labels.
    if (this.poseStale.size > 0) {
      changed = new Set(this.poseStale);
      this.poseStale.clear();
    }
    // Probe only label dependencies, never carried keys. Allocate updated
    // signatures/affected sets lazily, so a disjoint rect drag keeps its source.
    for (const id of topology.forest.keys()) {
      const transform = presence?.overrides.get(id)?.transform;
      const old = prior?.signatures.get(id);
      if (
        !prior ||
        !equal(transform, old) ||
        (prior.kind !== kind &&
          (transform !== undefined || (old !== null && old !== undefined)))
      ) {
        changed ??= new Set();
        changed.add(id);
        nextSignatures ??= new Map(prior?.signatures);
        nextSignatures.set(id, signature(transform));
      }
    }
    // Walk only the relevant forest under changed dependencies. Shared
    // ancestor/descendant changes cannot visit a label or edge twice.
    if (changed) {
      affected = new Set();
      const visited = new Set<string>();
      const pending = [...changed];
      if (prior && topology.componentSources.size > 0) {
        const sourceSets = new Set<string>();
        for (const id of changed) {
          const source = topology.componentSources.get(id);
          if (!source) continue;
          const key = componentNodeAddressKey(source);
          if (sourceSets.has(key)) continue;
          sourceSets.add(key);
          for (const instance of components.getInstances(source)) {
            if (
              instance.pageId === page &&
              topology.forest.has(instance.nodeId)
            )
              pending.push(instance.nodeId);
          }
        }
      }
      while (pending.length) {
        const id = pending.pop()!;
        if (visited.has(id)) continue;
        visited.add(id);
        const dependency = topology.forest.get(id);
        if (!dependency) continue;
        if (dependency.labelOrdinal !== undefined)
          affected.add(dependency.labelOrdinal);
        for (const child of dependency.children) pending.push(child);
      }
    }
    if (prior && affected === null) {
      this.pose.current = { ...prior, presence, kind, topology };
      return prior.value;
    }
    const signatures =
      nextSignatures ?? prior?.signatures ?? new Map<string, Signature>();
    const sceneRead = visibleSceneRead(ctx, presence);
    const poseGraph = topology.hasInstances
      ? effectiveInstanceRootGraph(sceneRead)
      : sceneRead.graph;
    const frame = createEffectiveTransformFrame(null),
      records = new Map(prior?.records);
    for (const ordinal of affected ?? []) {
      const candidate = topology.candidates[ordinal]!;
      const box = effectiveWorldBox(
        poseGraph,
        ctx.worldTransformCache,
        EVALUATED_SCENE_PRESENCE,
        candidate.id,
        frame,
      );
      const placement = box
        ? resolveBoxLabelPlacement(box, CONTAINER_NAME_PLACEMENT)
        : null;
      if (!box || !placement) records.delete(ordinal);
      else
        records.set(ordinal, {
          id: candidate.id,
          node: candidate.node,
          placement,
          area: box.width * box.height,
        });
    }
    const labels = [...records]
      .sort(([ai, a], [bi, b]) => b.area - a.area || ai - bi)
      .map(([, label]) => label);
    const value = { graph: topology.graph, labels };
    this.pose.current = {
      presence,
      topology,
      kind,
      signatures,
      records,
      value,
    };
    return value;
  }
  /**
   * Forget the topology and poses for dirtiness no source signal carries.
   * The label sources stay: they follow committed changes on their own.
   */
  invalidate(): void {
    if (this.disposed) return;
    this.topology.current = null;
    this.pose.current = null;
    this.poseStale.clear();
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const feed = this.localFeed;
    this.localFeed = null;
    completeChromeCleanup([
      () => this.sources.dispose(),
      () => feed?.stop(),
    ]);
  }
}
