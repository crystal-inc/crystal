import type { OperationResult } from '@repo/workspace/operations';
import {
  hasComponent,
  type BaseNode,
  type ComponentSetComponent,
  type NodeId,
} from '@repo/engine/nodes';
import {
  generateVariantAxisId,
  variantNameFromValues,
  type SceneGraph,
  type VariantAxis,
  type VariantAxisId,
} from '@repo/engine/scene';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { executeOperationAction } from '@/features/editor/core/workspace/workspaceOperationContext';
import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';

/** The value every variant starts with on a property added beside others. */
const INITIAL_VALUE = 'Default';

type VariantValues = Readonly<Record<VariantAxisId, string>>;

interface Variant {
  readonly id: string;
  readonly name: string;
  /** One value per axis: a missing coordinate reads as the axis default. */
  readonly values: VariantValues;
}

function readVariants(
  graph: SceneGraph,
  setId: string,
  axes: readonly VariantAxis[],
): Variant[] {
  return graph.getChildIds(setId).flatMap((id) => {
    const node = graph.getNode(id);
    if (!node || !hasComponent(node, 'componentVariant')) return [];
    const { coordinates } = node.components.componentVariant;
    return [
      {
        id,
        name: node.name,
        values: Object.fromEntries(
          axes.map((axis) => [
            axis.id,
            coordinates[axis.id] ?? axis.defaultValue,
          ]),
        ) as VariantValues,
      },
    ];
  });
}

/**
 * Write a set's axes together with its variants' values, so that neither ever
 * names something the other lacks. A variant named after its values keeps
 * spelling them out; a name the designer chose stays.
 */
function writeVariantProperties(
  graph: SceneGraph,
  set: { readonly id: string; readonly axes: readonly VariantAxis[] },
  axes: readonly VariantAxis[],
  valuesOf: (variant: Variant) => VariantValues,
): void {
  const variants = readVariants(graph, set.id, set.axes);
  graph.updateComponent(set.id, 'componentSet', { variantAxes: [...axes] });
  for (const variant of variants) {
    const values = valuesOf(variant);
    graph.updateComponent(variant.id, 'componentVariant', {
      coordinates: values,
    });
    const named =
      set.axes.length > 0 &&
      variant.name === variantNameFromValues(set.axes, variant.values);
    if (!named || axes.length === 0) continue;
    const name = variantNameFromValues(axes, values);
    if (name !== variant.name) graph.updateNode(variant.id, { name });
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
  setId: string,
  sourceVariantId: string,
): {
  readonly axes: readonly VariantAxis[];
  readonly coordinates: VariantValues;
  /** `null` when the source has a name of its own rather than its values. */
  readonly name: string | null;
} | null {
  const axes = graph.getNode(setId)?.components.componentSet?.variantAxes ?? [];
  const last = axes[axes.length - 1];
  const variants = readVariants(graph, setId, axes);
  const source = variants.find(({ id }) => id === sourceVariantId);
  if (!last || !source) return null;

  let number = variants.length + 1;
  while (last.values.includes(`Variant ${number}`)) number += 1;
  const value = `Variant ${number}`;
  const nextAxes = axes.map((axis) =>
    axis.id === last.id ? { ...axis, values: [...axis.values, value] } : axis,
  );
  const coordinates = { ...source.values, [last.id]: value };
  return {
    axes: nextAxes,
    coordinates,
    name:
      source.name === variantNameFromValues(axes, source.values)
        ? variantNameFromValues(nextAxes, coordinates)
        : null,
  };
}

interface EditedSet {
  readonly id: string;
  readonly axes: readonly VariantAxis[];
  readonly component: ComponentSetComponent;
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
  return executeOperationAction(
    doc,
    label,
    async () => {
      try {
        const graph = context?.graph ?? requireGraph();
        const set = findSet(graph);
        if (!set || !hasComponent(set, 'componentSet'))
          return failure('not-component-set', 'node is not a component set');
        const component = set.components.componentSet;
        return edit(graph, {
          id: set.id,
          axes: component.variantAxes,
          component,
        });
      } catch (error) {
        return failure(
          'edit-variant-properties-failed',
          error instanceof Error ? error.message : String(error),
        );
      }
    },
    context,
  );
}

/**
 * Give one variant a value on one property. A value the property lacks is added
 * to it, and the one the variant leaves goes when no other variant has it.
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
      const variants = readVariants(graph, set.id, set.axes);
      const previous = variants.find(({ id }) => id === input.variantId)
        ?.values[input.axisId];
      if (previous === undefined)
        return failure('property-not-found', 'variant property not found');
      if (previous === value) return { ok: true };

      const stillUsed = variants.some(
        ({ id, values }) =>
          id !== input.variantId && values[input.axisId] === previous,
      );
      const isDefault = set.component.defaultVariantId === input.variantId;
      writeVariantProperties(
        graph,
        set,
        set.axes.map((axis) => {
          if (axis.id !== input.axisId) return axis;
          const kept = axis.values.filter(
            (known) => known !== previous || stillUsed,
          );
          return {
            ...axis,
            values: kept.includes(value) ? kept : [...kept, value],
            defaultValue:
              isDefault || (axis.defaultValue === previous && !stillUsed)
                ? value
                : axis.defaultValue,
          };
        }),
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
 * Add a variant property. The first one takes its values from the variants'
 * names, so each stays reachable; a later one starts the same on all of them.
 */
export async function addVariantProperty(
  input: { setId: NodeId; name: string },
  context?: WorkspaceSceneContext,
): Promise<OperationResult<{ axisId: VariantAxisId }>> {
  return editVariantProperties(
    'Add variant property',
    context,
    (graph) => graph.getNode(input.setId),
    (graph, set) => {
      const axisId = generateVariantAxisId();
      const valueOf = (variant: Variant) =>
        set.axes.length === 0 ? variant.name : INITIAL_VALUE;
      const variants = readVariants(graph, set.id, set.axes);
      const defaultVariant =
        variants.find(({ id }) => id === set.component.defaultVariantId) ??
        variants[0];
      if (!defaultVariant)
        return failure('no-variants', 'component set has no variants');
      writeVariantProperties(
        graph,
        set,
        [
          ...set.axes,
          {
            id: axisId,
            name: input.name,
            values: [...new Set(variants.map(valueOf))],
            defaultValue: valueOf(defaultVariant),
          },
        ],
        (variant) => ({ ...variant.values, [axisId]: valueOf(variant) }),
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
      writeVariantProperties(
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
      writeVariantProperties(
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
