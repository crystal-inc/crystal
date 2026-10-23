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
import type { FocusDiagnostic } from '@/features/focus-mode/core/stores/focusTwinReport';
import type { BehaviorDependencies } from './behaviorScope';

/** One node — concrete or an instance layer — carrying one listed entry. */
export interface BehaviorOwner {
  readonly target: SceneTarget;
  readonly nodeId: string;
  readonly name: string;
  readonly entryId: string;
}

export type BehaviorWarning =
  | { readonly kind: 'missing-navigate-target'; readonly frameId: string }
  | { readonly kind: 'diagnostic'; readonly message: string };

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
  readonly diagnostics: readonly FocusDiagnostic[];
  /** Filled with what this aggregation read, for scoped invalidation. */
  readonly dependencies?: BehaviorDependencies;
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
 * longer exists holds a dangling soft reference. A twin diagnostic names the
 * entry by id — a runtime one also by the node it ran on, while a rejected
 * navigate names its TARGET as the node, so it is matched by the entry alone.
 *
 * Twin diagnostics are NOT applied to `inherited` entries. The twin reports a
 * node by `data-crystal-id`, which every occurrence of a component layer
 * shares (behavior is admitted per node id), so a diagnostic cannot say which
 * instance it came from; applying it would flag every instance. The same
 * diagnostic still marks the entry where it is edited — on the component.
 */
export function behaviorEntryWarning(
  entry: BehaviorEntry,
  ownerNodeId: string,
  graph: SceneGraphLike,
  diagnostics: readonly FocusDiagnostic[],
  inherited = false,
): BehaviorWarning | null {
  if (
    entry.kind === 'navigate' &&
    entry.navigate &&
    !graph.getNode(entry.navigate.frameId)
  ) {
    return { kind: 'missing-navigate-target', frameId: entry.navigate.frameId };
  }
  if (inherited) return null;
  const diagnostic = diagnostics.find(
    (d) =>
      d.entryId === entry.id &&
      (d.nodeId === ownerNodeId || entry.kind === 'navigate'),
  );
  return diagnostic ? { kind: 'diagnostic', message: diagnostic.message } : null;
}

function ownEntries(node: BaseNode): readonly BehaviorEntry[] {
  return node.components.behavior?.entries ?? [];
}

function contribute(
  out: Contribution[],
  target: ResolvedSceneTarget | { readonly target: SceneTarget; readonly node: BaseNode },
  parentKey: string,
  inherited: boolean,
  dependencies: BehaviorDependencies | undefined,
): void {
  dependencies?.nodes.add(target.node.id);
  for (const entry of ownEntries(target.node)) {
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

function contributeInstanceLayers(
  out: Contribution[],
  input: CollectAggregatedBehaviorInput,
  instanceId: string,
  within?: SceneTarget,
): void {
  const { dependencies } = input;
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
  for (const layer of tree?.layers ?? []) {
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
    contribute(
      out,
      layer,
      `${instanceId}|${layer.parentTarget ? sceneTargetKey(layer.parentTarget) : ''}`,
      true,
      dependencies,
    );
  }
}

function recordComponentSource(
  dependencies: BehaviorDependencies | undefined,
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

function contributeDescendants(
  out: Contribution[],
  input: CollectAggregatedBehaviorInput,
  nodeId: string,
): void {
  const node = input.graph.getNode(nodeId);
  if (!node) return;
  if (hasComponent(node, 'instance')) {
    contributeInstanceLayers(out, input, nodeId);
    return;
  }
  for (const childId of input.graph.getChildIds(nodeId)) {
    const child = input.graph.getNode(childId);
    if (!child) continue;
    contribute(
      out,
      { target: nodeSceneTarget(childId), node: child },
      nodeId,
      false,
      input.dependencies,
    );
    contributeDescendants(out, input, childId);
  }
}

function groupRows(
  contributions: readonly Contribution[],
  graph: SceneGraphLike,
  diagnostics: readonly FocusDiagnostic[],
): readonly AggregatedBehaviorRow[] {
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
    // One owner lists one entry once, however many roots reach it.
    const ownerKey = `${sceneTargetKey(owner.target)}|${entry.id}`;
    if (seen.has(ownerKey)) continue;
    seen.add(ownerKey);
    const warning = behaviorEntryWarning(
      entry,
      owner.nodeId,
      graph,
      diagnostics,
      inherited,
    );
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
  const out: Contribution[] = [];
  const roots = outermostRoots(input.graph, input.rootIds);
  for (const id of roots) input.dependencies?.subtreeRoots.add(id);
  if (input.includeRoots) {
    for (const id of roots) {
      const node = input.graph.getNode(id);
      if (node) {
        contribute(
          out,
          { target: nodeSceneTarget(id), node },
          node.parentId ?? '',
          false,
          input.dependencies,
        );
      }
    }
  }
  for (const id of roots) contributeDescendants(out, input, id);
  return groupRows(out, input.graph, input.diagnostics);
}

/** Roots in order, without any that sits inside another root's subtree. */
function outermostRoots(
  graph: SceneGraphLike,
  rootIds: readonly string[],
): readonly string[] {
  const all = new Set(rootIds);
  return [...all].filter((id) => {
    let parentId = graph.getNode(id)?.parentId ?? null;
    const visited = new Set<string>();
    while (parentId !== null && !visited.has(parentId)) {
      if (all.has(parentId)) return false;
      visited.add(parentId);
      parentId = graph.getNode(parentId)?.parentId ?? null;
    }
    return true;
  });
}

/**
 * The same aggregation for one selected instance layer: its own entries, then
 * the layers inside it — all inherited from the component, so all read-only.
 */
export function collectInstanceLayerBehavior(input: {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
  readonly components: ComponentIndexReader;
  readonly layer: ResolvedSceneTarget;
  readonly diagnostics: readonly FocusDiagnostic[];
  readonly dependencies?: BehaviorDependencies;
}): readonly AggregatedBehaviorRow[] {
  const { layer } = input;
  if (layer.target.kind !== 'instance-layer') return [];
  const out: Contribution[] = [];
  contribute(
    out,
    layer,
    `${layer.target.instanceId}|${layer.parentTarget ? sceneTargetKey(layer.parentTarget) : ''}`,
    true,
    input.dependencies,
  );
  contributeInstanceLayers(
    out,
    { ...input, rootIds: [], includeRoots: false },
    layer.target.instanceId,
    layer.target,
  );
  return groupRows(out, input.graph, input.diagnostics);
}
