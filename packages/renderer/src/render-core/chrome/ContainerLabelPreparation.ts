import { ChromeSourceSubscriptions } from './ChromeSourceSubscriptions';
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
  readonly graph: SceneGraphLike;
  readonly hasInstances: boolean;
  readonly candidates: readonly Candidate[];
  readonly forest: ReadonlyMap<string, Dependency>;
  readonly componentSources: ReadonlyMap<string, ComponentNodeAddress>;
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

/** Source topology and live transform pose have separate validity domains. */
export class ContainerLabelPreparation {
  // One latest source + pose; O(Nlabels + unique label ancestry nodes/edges),
  // bounded by current source, cleared on replacement/dispose. No history map.
  private readonly scope = createCacheScope();
  private disposed = false;
  private readonly topology = this.scope.slot<Topology | null>(null);
  private readonly pose = this.scope.slot<Pose | null>(null);
  private readonly sources = new ChromeSourceSubscriptions(this.scope, () =>
    this.scope.clear(),
  );
  private readonly ctx: SharedEngineContext;

  constructor(ctx: SharedEngineContext) {
    this.ctx = ctx;
  }
  read(): LabelSource {
    if (this.disposed || this.scope.disposed)
      throw new Error('Disposed label owner');
    const ctx = this.ctx,
      committed = ctx.state.getGraph(),
      components = ctx.state.getComponentIndex();
    this.sources.observe(ctx.localScene, components);
    const version = committed.getVersion(),
      page = ctx.state.getActivePageId(),
      tokens = ctx.state.getTokenStore?.(),
      tokenVersion = tokens?.getVersion() ?? null;
    let topology = this.topology.current;
    if (
      !topology ||
      topology.committed !== committed ||
      topology.version !== version ||
      topology.page !== page ||
      topology.tokens !== tokens ||
      topology.tokenVersion !== tokenVersion ||
      (!this.sources.notifyingComponents && topology.hasInstances)
    ) {
      const effective = effectiveSceneGraph(committed, ctx.localScene);
      const graph = effectiveInstanceRootGraph({
        pageId: page,
        graph: effective,
        components,
      });
      const candidates: Candidate[] = [],
        forest = new Map<string, Dependency>();
      const componentSources = new Map<string, ComponentNodeAddress>();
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
      // The same nodes, in the same order, as the effective scene's — without
      // projecting a large page through the overlay first. A node's type is
      // unchanged except when a ghost replaces it, and only a type that
      // holds children and shows a label can be a candidate; only an instance
      // contributes a component source. Everything else is skipped on its
      // committed value alone, unless the overlay patches it (a patch may add
      // a component). Ghosts follow, as the overlay enumerates them.
      const overridden = new Set(ctx.localScene.overriddenIds());
      const ghosts = new Set(ctx.localScene.ghostIds());
      const committedNodes = committed.getAllNodes();
      const examined = function* (): Iterable<string> {
        for (const [id, node] of committedNodes)
          if (
            labelCapableType(node) ||
            hasComponent(node, 'instance') ||
            overridden.has(id) ||
            ghosts.has(id)
          )
            yield id;
        for (const id of ghosts)
          if (!committedNodes.has(id)) yield id;
      };
      for (const id of examined()) {
        const concrete = effective.getNode(id);
        if (concrete === undefined) continue;
        if (hasComponent(concrete, 'instance')) {
          hasInstances = true;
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
        if (!structurallyEligibleForLabel(concrete, effective)) continue;
        const node = graph.getNode(id);
        if (node === undefined || !eligibleForLabel(node, graph)) continue;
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
      topology = {
        committed,
        version,
        page,
        tokens,
        tokenVersion,
        graph,
        hasInstances,
        candidates,
        forest,
        componentSources,
      };
      this.topology.current = topology;
      this.pose.current = null;
    }
    const presence = ctx.presence.getLocalPresence(),
      kind = presence?.kind ?? null;
    const prior = this.pose.current;
    // Presence snapshots/override maps are immutable by their provider contract.
    // Source validity was checked first, including all subscriptions/versions.
    if (prior?.presence === presence) return prior.value;
    let affected: Set<number> | null = null,
      changed: Set<string> | null = null,
      nextSignatures: Map<string, Signature> | null = null;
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
        const dependency = topology.forest.get(id)!;
        if (dependency.labelOrdinal !== undefined)
          affected.add(dependency.labelOrdinal);
        for (const child of dependency.children) pending.push(child);
      }
    }
    if (prior && affected === null) {
      this.pose.current = { ...prior, presence, kind };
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
  invalidate(): void {
    this.scope.clear();
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sources.dispose();
  }
}
