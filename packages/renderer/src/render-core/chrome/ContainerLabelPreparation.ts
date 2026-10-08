import { completeChromeCleanup } from './completeChromeCleanup';
import { createCacheScope } from '@repo/shared';
import {
  hasComponent,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import {
  isComponentIndexChangeSource,
  type ComponentIndexReader,
  type LocalSceneView,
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
  eligibleForLabel,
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

/** Source topology and live transform pose have separate validity domains. */
export class ContainerLabelPreparation {
  // One latest source + pose; O(Nlabels + unique label ancestry nodes/edges),
  // bounded by current source, cleared on replacement/dispose. No history map.
  private readonly scope = createCacheScope();
  private disposed = false;
  private readonly topology = this.scope.slot<Topology | null>(null);
  private readonly pose = this.scope.slot<Pose | null>(null);
  private local: LocalSceneView | null = null;
  private components: ComponentIndexReader | null = null;
  private unsubscribeLocal: (() => void) | null = null;
  private unsubscribeComponents: (() => void) | null = null;
  private readonly ctx: SharedEngineContext;

  constructor(ctx: SharedEngineContext) {
    this.ctx = ctx;
  }
  private observe(
    local: LocalSceneView,
    components: ComponentIndexReader,
  ): void {
    if (local !== this.local) {
      this.unsubscribeLocal?.();
      this.local = local;
      this.scope.clear();
      this.unsubscribeLocal = local.subscribe(() => {
        if (!this.scope.disposed && this.local === local) this.scope.clear();
      });
    }
    if (components !== this.components) {
      this.unsubscribeComponents?.();
      this.components = components;
      this.scope.clear();
      this.unsubscribeComponents = isComponentIndexChangeSource(components)
        ? components.subscribeComponentIndex(() => {
            if (!this.scope.disposed && this.components === components)
              this.scope.clear();
          })
        : null;
    }
  }
  read(): LabelSource {
    if (this.disposed || this.scope.disposed)
      throw new Error('Disposed label owner');
    const ctx = this.ctx,
      committed = ctx.state.getGraph(),
      components = ctx.state.getComponentIndex();
    this.observe(ctx.localScene, components);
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
      (!this.unsubscribeComponents && topology.hasInstances)
    ) {
      const graph = effectiveInstanceRootGraph({
        pageId: page,
        graph: effectiveSceneGraph(committed, ctx.localScene),
        components,
      });
      const candidates: Candidate[] = [],
        forest = new Map<string, Dependency>();
      let hasInstances = false;
      for (const [id, node] of graph.getAllNodes()) {
        hasInstances ||= hasComponent(node, 'instance');
        if (!eligibleForLabel(node, graph)) continue;
        const ordinal = candidates.length;
        candidates.push({ id, node, ordinal });
        // Keep collapsed/nonfinite candidates: a future pose may give them an edge.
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
        forest.get(id)!.labelOrdinal = ordinal;
      }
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
    const frame = createEffectiveTransformFrame(presence),
      records = new Map(prior?.records);
    for (const ordinal of affected ?? []) {
      const candidate = topology.candidates[ordinal]!;
      const box = effectiveWorldBox(
        topology.graph,
        ctx.worldTransformCache,
        ctx.presence,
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
    const unsubscribeLocal = this.unsubscribeLocal;
    const unsubscribeComponents = this.unsubscribeComponents;
    this.unsubscribeLocal = null;
    this.unsubscribeComponents = null;
    this.local = null;
    this.components = null;
    completeChromeCleanup([
      () => unsubscribeLocal?.(),
      () => unsubscribeComponents?.(),
      () => this.scope.dispose(),
    ]);
  }
}
