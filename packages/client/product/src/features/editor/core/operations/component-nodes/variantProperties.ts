import type { OperationResult } from '@repo/workspace/operations';
import { hasComponent, type BaseNode, type NodeId } from '@repo/engine/nodes';
import { writeVariantProperties } from '@repo/engine/operations';
import {
  establishVariantIdentityFromNames,
  generateVariantAxisId,
  getVariantsOf,
  isVariantNamedAfterValues,
  readVariantProperties,
  variantNameFromValues,
  type SceneGraph,
  type VariantAxis,
  type VariantAxisId,
  type VariantValues,
} from '@repo/engine/scene';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';

/** The value every variant starts with on a property added beside others. */
const INITIAL_VALUE = 'Default';

interface Variant {
  readonly id: string;
  readonly name: string;
  readonly values: VariantValues;
}

/** A component set as an edit of its variant properties finds it. */
interface EditedSet {
  readonly id: string;
  readonly defaultVariantId: string;
  readonly axes: readonly VariantAxis[];
  readonly variants: readonly Variant[];
}

function readSet(
  graph: SceneGraph,
  set: BaseNode | null | undefined,
): EditedSet | null {
  if (!set || !hasComponent(set, 'componentSet')) return null;
  const { defaultVariantId, variantAxes } = set.components.componentSet;
  const variants = getVariantsOf(set.id, (id) => graph.getChildren(id));
  const { axes, valuesOf } = readVariantProperties(
    variantAxes,
    variants,
    defaultVariantId,
  );
  return {
    id: set.id,
    defaultVariantId,
    axes,
    variants: variants.map(({ id, name }) => ({
      id,
      name,
      values: valuesOf(id)!,
    })),
  };
}

/**
 * A set without properties as its variants' names spell it (`Size=Large,
 * State=Hover`), or as it is unless every name does: a variant read from a name
 * that says less would share its values with another.
 */
function withPropertiesFromNames(set: EditedSet): EditedSet {
  if (set.axes.length > 0) return set;
  const { axes, coordinatesByVariantId } = establishVariantIdentityFromNames(
    set.variants,
    set.defaultVariantId,
  );
  const variants = set.variants.map((variant) => ({
    ...variant,
    values: coordinatesByVariantId[variant.id]!,
  }));
  return variants.every(({ name, values }) =>
    isVariantNamedAfterValues(name, axes, values),
  )
    ? { ...set, axes, variants }
    : set;
}

/**
 * Give a set new axes and its variants new values. A variant named after its
 * values keeps spelling them out, and once the last property is gone its name is
 * the value alone, so that it names no property the set does not have. A name
 * the designer chose stays.
 */
function applyVariantProperties(
  graph: SceneGraph,
  set: EditedSet,
  axes: readonly VariantAxis[],
  valuesOf: (variant: Variant) => VariantValues,
): void {
  const next = new Map(
    set.variants.map((variant) => [variant.id, valuesOf(variant)]),
  );
  const written = writeVariantProperties(graph, set.id, axes, next);
  for (const { id, name, values } of set.variants) {
    if (!isVariantNamedAfterValues(name, set.axes, values)) continue;
    const spelled =
      written.length > 0
        ? variantNameFromValues(written, next.get(id)!)
        : Object.values(values).join(', ');
    if (spelled !== name) graph.updateNode(id, { name: spelled });
  }
}

/**
 * The identity of a variant about to join a set that has properties: the values
 * of the variant it is copied from, with one of its own on the last property.
 * Sharing every value with another variant would leave it out of reach of an
 * instance's menus. Returns `null` for a set without properties.
 */
export function identityForAddedVariant(
  graph: SceneGraph,
  input: {
    readonly setId: string;
    readonly sourceVariantId: string;
    /** What the new variant is called where variants have names of their own. */
    readonly name: string;
  },
): {
  readonly axes: readonly VariantAxis[];
  readonly coordinates: VariantValues;
  readonly name: string;
  /** What the variants already in the set show. */
  readonly valuesByVariantId: ReadonlyMap<string, VariantValues>;
} | null {
  const set = readSet(graph, graph.getNode(input.setId));
  const last = set?.axes[set.axes.length - 1];
  const source = set?.variants.find(({ id }) => id === input.sourceVariantId);
  if (!set || !last || !source) return null;

  const spelled = isVariantNamedAfterValues(
    source.name,
    set.axes,
    source.values,
  );
  let number = set.variants.length + 1;
  let value = spelled ? `Variant ${number}` : input.name;
  while (last.values.includes(value)) {
    value = `Variant ${number}`;
    number += 1;
  }
  const axes = set.axes.map((axis) =>
    axis === last ? { ...axis, values: [...axis.values, value] } : axis,
  );
  const coordinates = { ...source.values, [last.id]: value };
  return {
    axes,
    coordinates,
    name: spelled ? variantNameFromValues(axes, coordinates) : input.name,
    valuesByVariantId: new Map(
      set.variants.map(({ id, values }) => [id, values]),
    ),
  };
}

/** `name`, or the first `Property N` after it that the set does not use. */
function freePropertyName(name: string, taken: ReadonlySet<string>): string {
  const stem = name.replace(/\s*\d+$/, '');
  let free = name;
  for (let n = 1; taken.has(free); n += 1) free = `${stem} ${n}`;
  return free;
}

function failure(code: string, message: string): OperationResult<never> {
  return { ok: false, error: { code, message } };
}

/** Run one undoable edit of a component set's variant properties. */
async function editVariantProperties<T>(
  label: string,
  context: WorkspaceSceneContext | undefined,
  findSet: (graph: SceneGraph) => BaseNode | null | undefined,
  edit: (graph: SceneGraph, set: EditedSet) => OperationResult<T>,
): Promise<OperationResult<T>> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) return failure('no-doc', 'No active workspace document');
  try {
    // An error leaves through the action, which takes back what was written.
    return await executeOperationAction(
      doc,
      label,
      () => {
        const graph = context?.graph ?? requireGraph();
        const set = readSet(graph, findSet(graph));
        return set
          ? edit(graph, set)
          : failure('not-component-set', 'node is not a component set');
      },
      context,
    );
  } catch (error) {
    return failure(
      'edit-variant-properties-failed',
      error instanceof Error ? error.message : String(error),
    );
  }
}

/**
 * Give one variant a value on one property. A value the property lacks is added
 * to it, in the place of the one the variant leaves when no other variant has
 * that one.
 */
export async function setVariantPropertyValue(
  input: { variantId: NodeId; axisId: VariantAxisId; value: string },
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const value = input.value.trim();
  return editVariantProperties(
    'Change variant property',
    context,
    (graph) => graph.getParent(input.variantId),
    (graph, set) => {
      if (value === '') return failure('empty-value', 'a value needs a name');
      const previous = set.variants.find(({ id }) => id === input.variantId)
        ?.values[input.axisId];
      if (previous === undefined)
        return failure('property-not-found', 'variant property not found');

      const replaced = set.variants.every(
        ({ id, values }) =>
          id === input.variantId || values[input.axisId] !== previous,
      );
      applyVariantProperties(
        graph,
        set,
        set.axes.map((axis) =>
          axis.id === input.axisId && replaced && !axis.values.includes(value)
            ? {
                ...axis,
                values: axis.values.map((known) =>
                  known === previous ? value : known,
                ),
              }
            : axis,
        ),
        (variant) =>
          variant.id === input.variantId
            ? { ...variant.values, [input.axisId]: value }
            : variant.values,
      );
      return { ok: true };
    },
  );
}

/**
 * Add a variant property. Beside others it starts the same on every variant.
 * The first one takes its values from the variants' names, so each stays
 * reachable, unless the names spell out properties: then those come first, and
 * the new one gets a free name beside them.
 */
export async function addVariantProperty(
  input: { setId: NodeId; name: string },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ axisId: VariantAxisId }>> {
  return editVariantProperties(
    'Add variant property',
    context,
    (graph) => graph.getNode(input.setId),
    (graph, stored) => {
      if (stored.variants.length === 0)
        return failure('no-variants', 'component set has no variants');
      const set = withPropertiesFromNames(stored);
      const typed =
        graph.getNode(set.id)?.components.componentPropertyDefs?.definitions ??
        [];
      const name = freePropertyName(
        input.name,
        new Set([...set.axes, ...typed].map((property) => property.name)),
      );
      const axisId = generateVariantAxisId();
      applyVariantProperties(
        graph,
        set,
        [...set.axes, { id: axisId, name, values: [], defaultValue: '' }],
        (variant) => ({
          ...variant.values,
          [axisId]:
            (set.axes.length === 0 && variant.name.trim()) || INITIAL_VALUE,
        }),
      );
      return { ok: true, data: { axisId } };
    },
  );
}

/** Rename a variant property. Its id, and so every variant's value, stays. */
export async function renameVariantProperty(
  input: { setId: NodeId; axisId: VariantAxisId; name: string },
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const name = input.name.trim();
  return editVariantProperties(
    'Rename variant property',
    context,
    (graph) => graph.getNode(input.setId),
    (graph, set) => {
      if (name === '') return failure('empty-name', 'a property needs a name');
      applyVariantProperties(
        graph,
        set,
        set.axes.map((axis) =>
          axis.id === input.axisId ? { ...axis, name } : axis,
        ),
        (variant) => variant.values,
      );
      return { ok: true };
    },
  );
}

/** Remove a variant property from the set and its value from every variant. */
export async function removeVariantProperty(
  input: { setId: NodeId; axisId: VariantAxisId },
  context?: WorkspaceSceneContext,
): Promise<OperationResult> {
  return editVariantProperties(
    'Delete variant property',
    context,
    (graph) => graph.getNode(input.setId),
    (graph, set) => {
      applyVariantProperties(
        graph,
        set,
        set.axes.filter(({ id }) => id !== input.axisId),
        (variant) =>
          Object.fromEntries(
            Object.entries(variant.values).filter(
              ([axisId]) => axisId !== input.axisId,
            ),
          ) as VariantValues,
      );
      return { ok: true };
    },
  );
}
