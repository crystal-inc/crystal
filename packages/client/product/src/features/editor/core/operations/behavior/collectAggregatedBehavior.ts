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
  type ResolvedSceneTarget,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import type { FocusDiagnostic } from '@/features/focus-mode/core/stores/focusTwinReport';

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
}

interface Contribution {
  readonly entry: BehaviorEntry;
  readonly owner: BehaviorOwner;
  /** Siblings under one parent with the same kind and title collapse. */
  readonly parentKey: string;
  readonly inherited: boolean;
}

/**
 * What is wrong with one entry, or `null`. A navigate target that no longer
 * exists is a soft reference left dangling; a twin diagnostic names the entry
 * by id — a runtime one also by the node it ran on, while a rejected navigate
 * names its TARGET as the node, so it is matched by the entry alone.
 */
export function behaviorEntryWarning(
  entry: BehaviorEntry,
  ownerNodeId: string,
  graph: SceneGraphLike,
  diagnostics: readonly FocusDiagnostic[],
): BehaviorWarning | null {
  if (entry.navigate && !graph.getNode(entry.navigate.frameId)) {
    return { kind: 'missing-navigate-target', frameId: entry.navigate.frameId };
  }
  const diagnostic = diagnostics.find(
    (d) =>
      d.entryId === entry.id &&
      (d.nodeId === ownerNodeId || entry.navigate !== undefined),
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
): void {
  for (const entry of ownEntries(target.node)) {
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
  const tree = resolveInstanceTree({
    pageId: input.pageId,
    graph: input.graph,
    components: input.components,
    instanceId,
  });
  for (const layer of tree?.layers ?? []) {
    if (within && !isLayerWithin(layer.target, within)) continue;
    contribute(
      out,
      layer,
      `${instanceId}|${layer.parentTarget ? sceneTargetKey(layer.parentTarget) : ''}`,
      true,
    );
  }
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
    contribute(out, { target: nodeSceneTarget(childId), node: child }, nodeId, false);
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
  for (const { entry, owner, parentKey, inherited } of contributions) {
    const warning = behaviorEntryWarning(entry, owner.nodeId, graph, diagnostics);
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
  if (input.includeRoots) {
    for (const id of input.rootIds) {
      const node = input.graph.getNode(id);
      if (node) {
        contribute(
          out,
          { target: nodeSceneTarget(id), node },
          node.parentId ?? '',
          false,
        );
      }
    }
  }
  for (const id of input.rootIds) contributeDescendants(out, input, id);
  return groupRows(out, input.graph, input.diagnostics);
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
}): readonly AggregatedBehaviorRow[] {
  const { layer } = input;
  if (layer.target.kind !== 'instance-layer') return [];
  const out: Contribution[] = [];
  contribute(
    out,
    layer,
    `${layer.target.instanceId}|${layer.parentTarget ? sceneTargetKey(layer.parentTarget) : ''}`,
    true,
  );
  contributeInstanceLayers(
    out,
    { ...input, rootIds: [], includeRoots: false },
    layer.target.instanceId,
    layer.target,
  );
  return groupRows(out, input.graph, input.diagnostics);
}
