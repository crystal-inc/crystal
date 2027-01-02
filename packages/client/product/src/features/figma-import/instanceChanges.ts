/**
 * What one INSTANCE changes in its component, as a `.fig` file stores it.
 *
 * Every entry of `symbolOverrides` (authored) and `derivedSymbolData` (the
 * resolved layout) names its layer by a path: one step per instance entered,
 * then the layer. A step is the layer's `overrideKey`, or its guid when it has
 * none. The entries become one tree of steps, so a nested instance's changes are
 * a subtree that can be read, or handed on, by itself.
 */
import type { FigmaTreeNode } from './buildTree';
import type {
  FigmaComponentPropAssignment,
  FigmaGUID,
  FigmaNodeChange,
} from './parseFigFile';
import { guidKey } from './resolveInstances';
import { scaleBox } from './scaleLayer';

export interface InstanceChanges {
  /** What the designer changed on this step's layer, in the scale of its
   *  component; absent when only deeper layers change. */
  fields?: Partial<FigmaNodeChange>;
  /** Where Figma put the layer then, in the scale it is shown in. */
  resolved?: ResolvedFields;
  layers?: Map<string, InstanceChanges>;
}

/** Resolved fields that describe the layer's box and drawn contour. */
export const RESOLVED_FIELDS = [
  'size',
  'transform',
  'fillGeometry',
  'strokeGeometry',
] as const;

export type ResolvedFields = Partial<
  Pick<FigmaNodeChange, (typeof RESOLVED_FIELDS)[number]>
>;

/** The name a path step uses for this layer. */
export function layerKey(layer: FigmaTreeNode): string | null {
  return guidKey(layer.node.overrideKey) ?? guidKey(layer.node.guid);
}

function stepInto(
  root: InstanceChanges,
  guids: readonly FigmaGUID[],
): InstanceChanges {
  let step = root;
  for (const guid of guids) {
    const key = `${guid.sessionID}:${guid.localID}`;
    step.layers ??= new Map();
    let next = step.layers.get(key);
    if (!next) step.layers.set(key, (next = {}));
    step = next;
  }
  return step;
}

/** What the designer changed in an instance, by layer. Read from the file's
 *  entries once, which are let go then. */
export function authoredChangesOf(instance: FigmaTreeNode): InstanceChanges {
  if (instance.changes) return instance.changes;
  const { symbolData } = instance.node;
  const root: InstanceChanges = {};
  for (const { guidPath, ...fields } of symbolData?.symbolOverrides ?? []) {
    const step = stepInto(root, guidPath?.guids ?? []);
    step.fields = { ...step.fields, ...fields };
  }
  if (symbolData) symbolData.symbolOverrides = undefined;
  instance.changes = root;
  return root;
}

/**
 * All that an instance changes, by layer: the designer's changes and the layout
 * Figma resolved for the layers it shows. A large file has no room for that of
 * every instance at once, so it is the caller's to keep.
 */
export function instanceChangesOf(instance: FigmaTreeNode): InstanceChanges {
  const resolved: InstanceChanges = {};
  for (const entry of instance.node.derivedSymbolData ?? []) {
    let fields: ResolvedFields | undefined;
    for (const field of RESOLVED_FIELDS)
      if (entry[field] !== undefined && isFiniteValue(entry[field]))
        (fields ??= {})[field] = entry[field] as never;
    if (!fields) continue;
    const step = stepInto(resolved, entry.guidPath?.guids ?? []);
    step.resolved = { ...step.resolved, ...fields };
  }
  return mergeInstanceChanges(authoredChangesOf(instance), resolved)!;
}

/** Whether Figma resolved the box of any layer an instance shows. A box the
 *  designer gave one, the instance's own among them, says nothing of the rest. */
export function statesBoxes(changes: InstanceChanges | undefined): boolean {
  for (const layer of changes?.layers?.values() ?? [])
    if (layer.resolved?.size || layer.resolved?.transform || statesBoxes(layer))
      return true;
  return false;
}

/** Whether every number in a value is one the engine can store. Files hold
 *  boxes that are not, and such a box counts as not stated. */
export function isFiniteValue(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || value === null) return true;
  for (const key in value)
    if (!isFiniteValue(value[key as keyof typeof value])) return false;
  return true;
}

/** Both sets of changes as one; where both set a field, `outer` wins. */
export function mergeInstanceChanges(
  inner: InstanceChanges | undefined,
  outer: InstanceChanges | undefined,
): InstanceChanges | undefined {
  if (!inner || !outer) return outer ?? inner;
  const merged: InstanceChanges = {};
  if (inner.fields || outer.fields)
    merged.fields = mergeFields(inner.fields, outer.fields);
  if (inner.resolved || outer.resolved) {
    merged.resolved = { ...inner.resolved, ...outer.resolved };
    // A box the designer changed since is not the one Figma resolved before.
    for (const field of RESOLVED_FIELDS)
      if (outer.fields?.[field] && !outer.resolved?.[field])
        delete merged.resolved[field];
  }
  if (inner.layers || outer.layers) {
    merged.layers = new Map(inner.layers);
    for (const [key, changes] of outer.layers ?? [])
      merged.layers.set(
        key,
        mergeInstanceChanges(merged.layers.get(key), changes)!,
      );
  }
  return merged;
}

/** The changes of an instance that is itself shown scaled. */
export function scaleResolved(
  changes: InstanceChanges,
  factor: number,
): InstanceChanges {
  if (factor === 1) return changes;
  const { fields, resolved, layers } = changes;
  return {
    fields,
    resolved: resolved && { ...resolved, ...scaleBox(resolved, factor) },
    layers:
      layers &&
      new Map(
        [...layers].map(([key, inside]) => [
          key,
          scaleResolved(inside, factor),
        ]),
      ),
  };
}

/** `outer` over `inner`; component property values merge one by one. */
export function mergeFields<Fields extends Partial<FigmaNodeChange>>(
  inner: Fields | undefined,
  outer: Partial<FigmaNodeChange> | undefined,
): Fields {
  const merged = { ...inner, ...outer } as Fields;
  if (inner?.componentPropAssignments && outer?.componentPropAssignments)
    merged.componentPropAssignments = mergeAssignments(
      inner.componentPropAssignments,
      outer.componentPropAssignments,
    );
  return merged;
}

export function mergeAssignments(
  inner: readonly FigmaComponentPropAssignment[],
  outer: readonly FigmaComponentPropAssignment[],
): FigmaComponentPropAssignment[] {
  const byDefinition = new Map<string | null, FigmaComponentPropAssignment>();
  for (const assignment of [...inner, ...outer])
    byDefinition.set(guidKey(assignment.defID), assignment);
  return [...byDefinition.values()];
}
