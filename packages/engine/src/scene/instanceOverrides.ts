import type { BaseNode } from '../nodes/types';
import {
  clearCollectionValueSourceEntries,
  clearValueSourceEntries,
} from '../variables/binding/valueSourceEntries';
import {
  COLLECTION_KEYS,
  type CollectionKey,
  type SceneGraphLike,
} from './SceneGraphLike';
import { TRANSFORM_HEIGHT, TRANSFORM_WIDTH } from './keys';

/**
 * One thing an instance says differently from the component it is an instance
 * of, addressed precisely enough to be undone on its own.
 *
 * `kind` is the mechanism, because that is what undoing it depends on:
 * a collection is dropped, a property value is deleted, a name and a size are
 * copied back from their respective sources. `label` is the user's word for
 * it, and the caller shows exactly these — a menu built from anything else can
 * offer to reset something that is not overridden, which reads as a broken
 * button.
 */
export type InstanceOverride =
  | { kind: 'collection'; key: CollectionKey; label: string }
  | { kind: 'property'; defId: string; label: string }
  | { kind: 'name'; label: string }
  | { kind: 'size'; label: string };

const COLLECTION_LABELS: Record<CollectionKey, string> = {
  fills: 'Fill',
  strokes: 'Stroke',
  effects: 'Effects',
};

const INSTANCE_SIZE_SOURCE_KEYS = [TRANSFORM_WIDTH, TRANSFORM_HEIGHT] as const;

function hasExplicitSizeSource(node: BaseNode): boolean {
  const sources = node.components.valueSources?.sources;
  return (
    sources !== undefined &&
    INSTANCE_SIZE_SOURCE_KEYS.some((key) => sources[key] !== undefined)
  );
}

/**
 * Whether this instance's size still follows the variant.
 *
 * The one question the document can answer about an instance's box, asked from
 * three directions: enumerating a `size` override reports a NO, undoing one
 * stops on a YES, and a variant switch adopts the incoming size only for an
 * instance that answers YES about the variant it is leaving. Three hand-written
 * comparisons would agree only by coincidence, and disagreeing means a switch
 * that fabricates the very override the enumeration then offers to reset.
 *
 * Equal resolved numbers are not enough when width or height has an explicit
 * value source: that metadata records the user's ownership and must survive a
 * variant switch. Position is not part of it. Where an instance sits is
 * placement, chosen every time one is dropped on the canvas.
 */
export function isInstanceSizedLike(
  instance: BaseNode,
  variant: BaseNode,
): boolean {
  if (hasExplicitSizeSource(instance)) return false;
  const own = instance.components.transform;
  const theirs = variant.components.transform;
  return own.width === theirs.width && own.height === theirs.height;
}

/**
 * Everything this instance overrides, in the order a menu should offer it.
 *
 * Empty for a node that is not an instance, and empty for an instance that has
 * diverged in nothing — which is the answer a caller needs in order to say
 * "there is nothing to reset" rather than offering a no-op.
 *
 * SIZE counts, position does not. Where an instance sits is placement, chosen
 * every time one is dropped on the canvas; how big it is was decided by the
 * component until someone resized this one.
 *
 * What is NOT here, because the document cannot express it: an override on a
 * CHILD of the instance. An instance owns no children — it draws the variant's
 * — so a child's fill belongs to the component and changing it changes every
 * instance. Per-child overrides need addressing that does not exist yet, and
 * this enumeration grows a `kind` when it does.
 */
export function listInstanceOverrides(
  graph: Pick<SceneGraphLike, 'getNode'>,
  node: BaseNode,
): readonly InstanceOverride[] {
  const instance = node.components.instance;
  if (instance === undefined) return [];
  const variant = graph.getNode(instance.variantId);

  const overrides: InstanceOverride[] = [];

  // The name belongs to the COMPONENT, not to the variant currently on show.
  // An instance is created carrying the component's name, the panel header
  // above the menu prints that same name, and switching variants does not
  // rename anything — so comparing against a variant (called 'Default', or
  // 'Variant 2') would report a name override on every instance in the
  // document. Missing component: nothing to compare against, so no claim.
  const mainComponent = graph.getNode(instance.componentSetId);
  if (mainComponent !== undefined && node.name !== mainComponent.name) {
    overrides.push({ kind: 'name', label: 'Name' });
  }
  for (const key of COLLECTION_KEYS) {
    // Presence IS the override — an explicitly empty collection still overrides
    // a variant that paints something.
    if (node.components[key] !== undefined) {
      overrides.push({
        kind: 'collection',
        key,
        label: COLLECTION_LABELS[key],
      });
    }
  }
  // A missing variant makes its intended size unknowable, but does not hide
  // independent overrides stored on the instance or its main component.
  if (variant !== undefined && !isInstanceSizedLike(node, variant)) {
    overrides.push({ kind: 'size', label: 'Size' });
  }
  for (const [defId, label] of overriddenPropertyLabels(
    graph,
    node,
    instance.componentSetId,
  )) {
    overrides.push({ kind: 'property', defId, label });
  }
  return overrides;
}

/**
 * The property values this instance carries, named as the component names them.
 *
 * A value equal to the definition's default is still an override: the user set
 * it, the component can move underneath it, and resetting is what re-attaches
 * it to whatever the component says next.
 */
function overriddenPropertyLabels(
  graph: Pick<SceneGraphLike, 'getNode'>,
  node: BaseNode,
  componentSetId: string,
): readonly (readonly [string, string])[] {
  const values = node.components.componentProperties?.values;
  if (values === undefined) return [];
  const definitions =
    graph.getNode(componentSetId)?.components.componentPropertyDefs
      ?.definitions ?? [];
  // A VARIANT axis is not a change to undo — it is which variant this instance
  // shows. It has its own control in the panel, and resetting it would swap the
  // visible design for a different one while `variantId` disagreed.
  const nameOf = new Map(definitions.map((def) => [def.id, def.name]));
  return Object.keys(values)
    .filter((defId) => nameOf.has(defId))
    .map((defId) => [defId, nameOf.get(defId) as string] as const);
}

/**
 * One line in a reset menu, and every override it stands for.
 *
 * `key` is what decided the merge, and the caller renders the row under it — so
 * the list on screen is keyed by the same answer that built it rather than by a
 * string rebuilt in the view.
 */
export interface InstanceOverrideRow {
  kind: InstanceOverride['kind'];
  key: string;
  label: string;
  overrides: readonly InstanceOverride[];
}

/**
 * The union of several instances' overrides, in first-seen order.
 *
 * Pure: it reads only the descriptors it is handed, so a caller enumerates each
 * selected instance once and merges without touching the graph again.
 */
export function mergeInstanceOverrides(
  lists: readonly (readonly InstanceOverride[])[],
): readonly InstanceOverrideRow[] {
  const rows = new Map<
    string,
    InstanceOverrideRow & { overrides: InstanceOverride[] }
  >();
  for (const list of lists) {
    for (const override of list) {
      const key = overrideRowKey(override);
      const existing = rows.get(key);
      if (existing === undefined) {
        rows.set(key, {
          kind: override.kind,
          key,
          label: override.label,
          overrides: [override],
        });
      } else {
        existing.overrides.push(override);
      }
    }
  }
  return [...rows.values()];
}

/**
 * What makes this override its OWN row in a reset menu.
 *
 * Exhaustive on `kind`, and deliberately in the same file as
 * `clearInstanceOverride` — a new kind has to answer "what distinguishes my
 * rows" right beside "how do I undo one". The per-child override this
 * enumeration is documented as growing is exactly why: `clearInstanceOverride`
 * and `sameOverride` both refuse to compile for a new kind, but merging is the
 * one part of the seam that would NOT — a fallthrough on `label` alone would
 * fold two children that each override Fill into one row, and resetting it
 * would reset both. That is the failure `sameOverride` exists to prevent,
 * escaping one layer earlier.
 *
 * `kind` prefixes every key, so a property named "Fill" never merges with the
 * fill collection. It is a closed set of identifiers with no colon in it, so
 * the key splits back into exactly one pair whatever the rest holds.
 */
export function overrideRowKey(override: InstanceOverride): string {
  switch (override.kind) {
    // The collection IS the row, and its label is its name — the same partition
    // either way, stated in terms of the thing rather than the word for it.
    case 'collection':
      return `collection:${override.key}`;
    // By what a person READS, not by `defId`: two components can each define a
    // property named "Label", and a menu printing "Label" twice with no way to
    // tell the rows apart is worse than one row that resets both.
    case 'property':
      return `property:${override.label}`;
    // An instance has exactly one name and one size, so kind IS identity.
    case 'name':
      return 'name';
    case 'size':
      return 'size';
  }
}

/**
 * Put one override back the way the component says it, and report whether that
 * changed anything.
 *
 * Dispatching on `kind` is the point: `kind` records the MECHANISM, which is
 * exactly what undoing depends on. A collection is dropped so inheritance
 * resumes, a property value is deleted so the definition is read again, a name
 * and a size are copied back from the variant.
 *
 * Position is never touched. Where an instance sits is placement.
 */
export function clearInstanceOverride(
  graph: SceneGraphLike,
  instanceId: string,
  override: InstanceOverride,
): boolean {
  const node = graph.getNode(instanceId);
  const instance = node?.components.instance;
  if (node === undefined || instance === undefined) return false;

  switch (override.kind) {
    case 'collection': {
      if (node.components[override.key] === undefined) return false;
      clearCollectionValueSourceEntries(graph, instanceId, override.key);
      graph.removeComponent(instanceId, override.key);
      return true;
    }
    case 'property': {
      const values = node.components.componentProperties?.values;
      if (values === undefined || !(override.defId in values)) return false;
      graph.removeComponentPropertyValue(instanceId, override.defId);
      return true;
    }
    case 'name': {
      // The COMPONENT's name — the one a fresh instance is created with and the
      // one the panel header shows. Restoring the variant's would rename the
      // user's layer to 'Default'.
      const mainComponent = graph.getNode(instance.componentSetId);
      if (mainComponent === undefined || node.name === mainComponent.name)
        return false;
      graph.updateNode(instanceId, { name: mainComponent.name });
      return true;
    }
    case 'size': {
      const variant = graph.getNode(instance.variantId);
      if (variant === undefined) return false;
      if (isInstanceSizedLike(node, variant)) return false;
      const { width, height } = variant.components.transform;
      clearValueSourceEntries(graph, instanceId, INSTANCE_SIZE_SOURCE_KEYS);
      graph.updateComponent(instanceId, 'transform', { width, height });
      return true;
    }
  }
}
