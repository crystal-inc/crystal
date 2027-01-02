import { followsParentFlexMode } from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';
import type {
  ComponentNodeAddress,
  InstanceOccurrence,
  InstanceOccurrenceLayer,
  KeyedResolvedInstanceTree,
  ResolveInstanceTreeResult,
} from '@repo/engine/scene';
import type { OccurrenceLayerRecords } from './instanceOverrideWire';

/** One instance's occurrence, looked up the way the mirror finds its records. */
export interface SentOccurrence {
  readonly tree: KeyedResolvedInstanceTree;
  /** The layer drawn from `sourceId` right below the occurrence `parentKey`. */
  layerBelow(
    parentKey: number,
    sourceId: string,
  ): InstanceOccurrenceLayer | undefined;
}

/**
 * What the mirror holds, or will once the batch is applied, and what one batch
 * works out once for all the instances it encodes. Call-local scratch: created
 * per encode and dropped with it.
 */
export interface InstanceRecordBatch {
  /** The box a physical node goes out with, where that is not its stored one. */
  sentTransform(
    nodeId: string,
  ): Readonly<BaseNode['components']['transform']> | undefined;
  /** A foreign instance may go out without its own layout records. */
  skipsRecords(nested: BaseNode, pageId: string): boolean;
  /** The occurrence that the own records of an instance inside `component` are
   * written from. */
  sentOccurrence(
    nested: BaseNode,
    component: ComponentNodeAddress,
  ): SentOccurrence | undefined;
  /** The records of an occurrence's layers, which all its instances share: one
   * entry per view they were collected in. */
  readonly layerRecords: Map<InstanceOccurrence, OccurrenceLayerRecords[]>;
  /**
   * Canonical record value → its SHA-256 hex. The digest of a string never
   * goes stale, and instances in like positions share it.
   */
  readonly digests: Map<string, string>;
}

export function createInstanceRecordBatch(reads: {
  readonly sentTransform: InstanceRecordBatch['sentTransform'];
  readonly skipsRecords?: InstanceRecordBatch['skipsRecords'];
  readonly resolve: (
    nested: BaseNode,
    component: ComponentNodeAddress,
  ) => ResolveInstanceTreeResult;
}): InstanceRecordBatch {
  const occurrences = new Map<string, SentOccurrence | undefined>();
  return {
    sentTransform: reads.sentTransform,
    skipsRecords: reads.skipsRecords ?? (() => false),
    sentOccurrence(nested, component) {
      if (occurrences.has(nested.id)) return occurrences.get(nested.id);
      const result = reads.resolve(nested, component);
      const sent =
        result.status === 'resolved'
          ? sentOccurrenceOf(result.tree)
          : undefined;
      occurrences.set(nested.id, sent);
      return sent;
    },
    layerRecords: new Map(),
    digests: new Map(),
  };
}

function sentOccurrenceOf(tree: KeyedResolvedInstanceTree): SentOccurrence {
  const below = new Map<number, Map<string, InstanceOccurrenceLayer>>();
  for (const layer of tree.occurrence.layers) {
    let siblings = below.get(layer.occurrenceParentKey);
    if (siblings === undefined) {
      siblings = new Map();
      below.set(layer.occurrenceParentKey, siblings);
    }
    siblings.set(layer.sourceNode.id, layer);
  }
  return {
    tree,
    layerBelow: (parentKey, sourceId) => below.get(parentKey)?.get(sourceId),
  };
}

/** Where an instance around a layer holds it, and what its records make of it. */
export interface RecordReach {
  /** Occurrence key of that instance, in the occurrence being encoded. */
  readonly ownerKey: number;
  readonly occurrence: SentOccurrence;
  readonly key: number;
  readonly node: BaseNode;
  readonly variantId: string | undefined;
}

/**
 * How the records of the instances nested around a layer reach it:
 * - `none`: no instance is nested around it;
 * - `same`: it is the layer their records were written for, unchanged;
 * - `lost`: another component stands here, so none of their records match;
 * - otherwise the outermost of them whose records still match it.
 */
export type NestedRecordReach = 'none' | 'same' | 'lost' | RecordReach;

/** One layer of the occurrence being encoded, linked to the layer around it. */
export interface ReachedLayer {
  readonly source: BaseNode;
  readonly layer: InstanceOccurrenceLayer | null;
  readonly parent: ReachedLayer | null;
  /** How records reach the layers right below it. */
  readonly below: NestedRecordReach;
}

function reachAt(
  around: RecordReach,
  layer: InstanceOccurrenceLayer | undefined,
): RecordReach | undefined {
  return (
    layer && {
      ownerKey: around.ownerKey,
      occurrence: around.occurrence,
      key: layer.occurrenceKey,
      node: layer.node,
      variantId: layer.activeVariant?.id,
    }
  );
}

/** How nested records reach `layer` itself. */
export function recordReachOf(
  parent: ReachedLayer,
  layer: InstanceOccurrenceLayer,
): NestedRecordReach {
  const around = parent.below;
  if (typeof around === 'string') return around;
  return (
    reachAt(
      around,
      around.occurrence.layerBelow(around.key, layer.sourceNode.id),
    ) ?? 'lost'
  );
}

/** How nested records reach the layers below `layer`, reached as `at` itself. */
export function recordReachBelow(
  at: NestedRecordReach,
  parent: ReachedLayer,
  layer: InstanceOccurrenceLayer,
  batch: InstanceRecordBatch,
  measuredPageId: string | undefined,
): NestedRecordReach {
  const variantId = layer.activeVariant?.id;
  if (variantId === undefined || at === 'same') return at;
  if (at === 'none') {
    if (batch.skipsRecords(layer.sourceNode, layer.enclosingComponent.pageId))
      return 'none';
    // Only the active page measures text. A foreign record can still hold its stored box.
    if (
      (measuredPageId === undefined ||
        measuredPageId === layer.enclosingComponent.pageId) &&
      showsItsOwnOccurrence(parent, layer, batch)
    )
      return 'same';
  }
  if (typeof at !== 'string' && at.variantId === variantId) return at;
  // Another variant than the records of that instance know: the instances
  // inside it, and this one itself, may still know it.
  const path: InstanceOccurrenceLayer[] = [layer];
  let found: RecordReach | undefined;
  for (let around: ReachedLayer | null = parent; ; around = around.parent) {
    const owner = path[path.length - 1]!;
    if (owner.activeVariant !== undefined)
      found = reachFrom(owner, path, variantId, batch) ?? found;
    const outer = around?.layer;
    if (!around || !outer) break;
    if (typeof at !== 'string' && outer.occurrenceKey <= at.ownerKey) break;
    path.push(outer);
  }
  return found ?? 'lost';
}

/** `path` runs from the layer out to `owner`, both included. */
function reachFrom(
  owner: InstanceOccurrenceLayer,
  path: readonly InstanceOccurrenceLayer[],
  variantId: string,
  batch: InstanceRecordBatch,
): RecordReach | undefined {
  if (batch.skipsRecords(owner.sourceNode, owner.enclosingComponent.pageId))
    return undefined;
  const occurrence = batch.sentOccurrence(
    owner.sourceNode,
    owner.enclosingComponent,
  );
  if (occurrence === undefined) return undefined;
  const root = occurrence.tree.root.node;
  let reach: RecordReach | undefined = {
    ownerKey: owner.occurrenceKey,
    occurrence,
    key: 0,
    node: root,
    variantId: root.components.instance?.variantId,
  };
  for (let index = path.length - 2; index >= 0 && reach; index -= 1)
    reach = reachAt(
      reach,
      occurrence.layerBelow(reach.key, path[index]!.sourceNode.id),
    );
  return reach?.variantId === variantId ? reach : undefined;
}

/**
 * Whether an instance placed directly in the component lays out below it just
 * as it does on its own, which is what its records already say.
 */
function showsItsOwnOccurrence(
  parent: ReachedLayer,
  layer: InstanceOccurrenceLayer,
  batch: InstanceRecordBatch,
): boolean {
  const { sourceNode: source, node } = layer;
  if (
    layer.overridesBelow ||
    layer.directOverrides.length > 0 ||
    layer.activeVariant?.id !== source.components.instance?.variantId
  )
    return false;
  const sent = batch.sentTransform(source.id) ?? source.components.transform;
  const box = node.components.transform;
  if (box.width !== sent.width || box.height !== sent.height) return false;
  const around = parent.layer?.node ?? parent.source;
  const flow = around.components.children?.flexLayout;
  return !flow || !followsParentFlexMode(node, flow);
}
