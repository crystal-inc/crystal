import {
  hasComponent,
  type BaseNode,
  type BehaviorEntry,
  type BehaviorKind,
} from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  resolveInstanceTree,
  sceneTargetKey,
  type ComponentIndexReader,
  type ResolvedInstanceLayerTarget,
  type ResolvedSceneTarget,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import type { SceneDependencies } from '@/features/editor/core/engine/sceneDependencies';
import {
  finishSelectionWork,
  walkSelectionSubtree,
} from '../walkSelectionSubtree';

/** One node — concrete or an instance layer — carrying one listed entry. */
export interface BehaviorOwner {
  readonly target: SceneTarget;
  readonly nodeId: string;
  readonly name: string;
  readonly entryId: string;
}

export interface BehaviorWarning {
  readonly kind: 'missing-navigate-target';
  readonly frameId: string;
}

export interface AggregatedBehaviorRow {
  readonly key: string;
  readonly kind: BehaviorKind;
  readonly title: string;
  readonly enabled: boolean;
  /** Length = the ×n count. */
  readonly owners: readonly BehaviorOwner[];
  /** From a component source through an instance: read-only. */
  readonly inherited: boolean;
  /** Warning rows never collapse. */
  readonly warning: BehaviorWarning | null;
}

export interface CollectAggregatedBehaviorInput {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly rootIds: readonly string[];
  /** List the roots' own entries first; otherwise only their descendants'. */
  readonly includeRoots: boolean;
  /** Filled with what this aggregation read, for scoped invalidation. */
  readonly dependencies?: SceneDependencies;
}

interface Contribution {
  readonly entry: BehaviorEntry;
  readonly owner: BehaviorOwner;
  /** Siblings under one parent with the same kind and title collapse. */
  readonly parentKey: string;
  readonly inherited: boolean;
}

/**
 * What is wrong with one entry, or `null`. A navigate entry whose target no
 * longer exists holds a dangling soft reference.
 */
export function behaviorEntryWarning(
  entry: BehaviorEntry,
  graph: SceneGraphLike,
): BehaviorWarning | null {
  if (
    entry.kind === 'navigate' &&
    entry.navigate &&
    !graph.getNode(entry.navigate.frameId)
  ) {
    return { kind: 'missing-navigate-target', frameId: entry.navigate.frameId };
  }
  return null;
}

function ownEntries(node: BaseNode): readonly BehaviorEntry[] {
  return node.components.behavior?.entries ?? [];
}

function* contribute(
  out: Contribution[],
  target:
    | ResolvedSceneTarget
    | { readonly target: SceneTarget; readonly node: BaseNode },
  parentKey: string,
  inherited: boolean,
  dependencies: SceneDependencies | undefined,
): Generator<void, void> {
  const entries = ownEntries(target.node);
  if (entries.length === 0) return;
  dependencies?.nodes.add(target.node.id);
  for (const entry of entries) {
    yield;
    if (entry.navigate) dependencies?.nodes.add(entry.navigate.frameId);
    out.push({
      entry,
      parentKey,
      inherited,
      owner: {
        target: target.target,
        nodeId: target.node.id,
        name: target.node.name,
        entryId: entry.id,
      },
    });
  }
}

function* contributeInstanceLayers(
  out: Contribution[],
  input: CollectAggregatedBehaviorInput,
  instanceId: string,
  within?: Extract<SceneTarget, { kind: 'instance-layer' }>,
): Generator<void, void> {
  const { dependencies } = input;
  dependencies?.nodes.add(instanceId);
  dependencies?.subtreeRoots.add(instanceId);
  dependencies?.instances.add(instanceId);
  recordComponentSource(
    dependencies,
    input.graph.getNode(instanceId)?.components.instance?.componentSetId,
  );
  const tree = resolveInstanceTree({
    pageId: input.pageId,
    graph: input.graph,
    components: input.components,
    instanceId,
  });
  const selected = within ? tree?.hierarchy.find(within) : undefined;
  if (selected)
    yield* contribute(
      out,
      selected,
      `${instanceId}|${selected.parentTarget ? sceneTargetKey(selected.parentTarget) : ''}`,
      true,
      dependencies,
    );
  for (const layer of tree?.layers ?? []) {
    yield;
    // Every set the resolved tree renders — an instance nested in the source
    // renders another set, whose own edits change these layers too.
    dependencies?.nodes.add(layer.sourceNode.id);
    recordComponentSource(
      dependencies,
      layer.sourceNode.components.instance?.componentSetId,
    );
    const activeVariant =
      'activeVariant' in layer
        ? (layer as ResolvedInstanceLayerTarget).activeVariant
        : undefined;
    recordComponentSource(dependencies, activeVariant?.parentId ?? undefined);
    if (within && !isLayerWithin(layer.target, within)) continue;
    yield* contribute(
      out,
      layer,
      `${instanceId}|${layer.parentTarget ? sceneTargetKey(layer.parentTarget) : ''}`,
      true,
      dependencies,
    );
  }
}

function recordComponentSource(
  dependencies: SceneDependencies | undefined,
  setId: string | undefined,
): void {
  if (!dependencies || !setId) return;
  dependencies.subtreeRoots.add(setId);
  dependencies.componentSets.add(setId);
}

/** A layer strictly inside `ancestor` (an instance layer of the same instance). */
function isLayerWithin(layer: SceneTarget, ancestor: SceneTarget): boolean {
  if (layer.kind !== 'instance-layer' || ancestor.kind !== 'instance-layer') {
    return false;
  }
  return (
    layer.instanceId === ancestor.instanceId &&
    layer.layerPath.length > ancestor.layerPath.length &&
    ancestor.layerPath.every((id, i) => layer.layerPath[i] === id)
  );
}

function* contributeDescendants(
  out: Contribution[],
  input: CollectAggregatedBehaviorInput,
  nodeId: string,
): Generator<void, void> {
  for (const node of walkSelectionSubtree(input.graph, [nodeId], (node) =>
    hasComponent(node, 'instance') ? 'leaf' : 'branch',
  )) {
    yield;
    if (!node) continue;
    if (node.id !== nodeId) {
      yield* contribute(
        out,
        { target: nodeSceneTarget(node.id), node },
        node.parentId ?? '',
        false,
        input.dependencies,
      );
    }
    if (hasComponent(node, 'instance'))
      yield* contributeInstanceLayers(out, input, node.id);
  }
}

function* groupRows(
  contributions: readonly Contribution[],
  graph: SceneGraphLike,
): Generator<void, readonly AggregatedBehaviorRow[]> {
  const rows: {
    key: string;
    kind: BehaviorKind;
    title: string;
    enabled: boolean;
    owners: BehaviorOwner[];
    inherited: boolean;
    warning: BehaviorWarning | null;
  }[] = [];
  const grouped = new Map<string, (typeof rows)[number]>();
  const seen = new Set<string>();
  for (const { entry, owner, parentKey, inherited } of contributions) {
    yield;
    // One owner lists one entry once, however many roots reach it.
    const ownerKey = `${sceneTargetKey(owner.target)}|${entry.id}`;
    if (seen.has(ownerKey)) continue;
    seen.add(ownerKey);
    const warning = behaviorEntryWarning(entry, graph);
    if (warning) {
      rows.push({
        key: `warning|${sceneTargetKey(owner.target)}|${entry.id}`,
        kind: entry.kind,
        title: entry.title,
        enabled: entry.enabled,
        owners: [owner],
        inherited,
        warning,
      });
      continue;
    }
    const key = `${inherited ? 'inherited' : 'own'}|${parentKey}|${entry.kind}|${entry.title}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.owners.push(owner);
      existing.enabled &&= entry.enabled;
      continue;
    }
    const row = {
      key,
      kind: entry.kind,
      title: entry.title,
      enabled: entry.enabled,
      owners: [owner],
      inherited,
      warning: null,
    };
    grouped.set(key, row);
    rows.push(row);
  }
  return rows;
}

/**
 * Every behavior entry under `rootIds`, depth-first in root order, collapsed
 * like Selection colors: siblings with the same kind and title become one row
 * listing every owner. An instance contributes its component's entries through
 * its resolved layers, read-only. Entries with a warning keep a row of their
 * own so the broken one can be found and fixed. Disabled entries are listed.
 */
export function collectAggregatedBehavior(
  input: CollectAggregatedBehaviorInput,
): readonly AggregatedBehaviorRow[] {
  return finishSelectionWork(collectAggregatedBehaviorSteps(input));
}

export function* collectAggregatedBehaviorSteps(
  input: CollectAggregatedBehaviorInput,
): Generator<void, readonly AggregatedBehaviorRow[]> {
  const out: Contribution[] = [];
  const roots = yield* outermostRoots(input.graph, input.rootIds);
  for (const id of roots) {
    input.dependencies?.subtreeRoots.add(id);
    input.dependencies?.structureSubtrees.add(id);
    yield;
  }
  if (input.includeRoots) {
    for (const id of roots) {
      const node = input.graph.getNode(id);
      if (node) {
        yield* contribute(
          out,
          { target: nodeSceneTarget(id), node },
          node.parentId ?? '',
          false,
          input.dependencies,
        );
      }
    }
  }
  for (const id of roots) yield* contributeDescendants(out, input, id);
  return yield* groupRows(out, input.graph);
}

/** Roots in order, without any that sits inside another root's subtree. */
function* outermostRoots(
  graph: SceneGraphLike,
  rootIds: readonly string[],
): Generator<void, readonly string[]> {
  const all = new Set(rootIds);
  const roots: string[] = [];
  for (const id of all) {
    yield;
    let parentId = graph.getNode(id)?.parentId ?? null;
    const visited = new Set<string>();
    while (parentId !== null && !visited.has(parentId) && !all.has(parentId)) {
      yield;
      visited.add(parentId);
      parentId = graph.getNode(parentId)?.parentId ?? null;
    }
    if (parentId === null || !all.has(parentId)) roots.push(id);
  }
  return roots;
}

/**
 * The same aggregation for one selected instance layer: its own entries, then
 * the layers inside it — all inherited from the component, so all read-only.
 */
interface InstanceLayerBehaviorScope {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly dependencies?: SceneDependencies;
}

export function collectInstanceLayerBehavior(
  input: InstanceLayerBehaviorScope & { readonly layer: ResolvedSceneTarget },
): readonly AggregatedBehaviorRow[] {
  return finishSelectionWork(
    collectInstanceLayerBehaviorSteps({ ...input, target: input.layer.target }),
  );
}

export function* collectInstanceLayerBehaviorSteps(
  input: InstanceLayerBehaviorScope & { readonly target: SceneTarget },
): Generator<void, readonly AggregatedBehaviorRow[]> {
  const { target } = input;
  if (target.kind !== 'instance-layer') return [];
  const out: Contribution[] = [];
  yield* contributeInstanceLayers(
    out,
    { ...input, rootIds: [], includeRoots: false },
    target.instanceId,
    target,
  );
  return yield* groupRows(out, input.graph);
}
