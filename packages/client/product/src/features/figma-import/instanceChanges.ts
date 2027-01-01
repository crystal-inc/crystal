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

export interface InstanceChanges {
  /** The fields this step's layer gets; absent when only deeper layers change. */
  fields?: Partial<FigmaNodeChange>;
  layers?: Map<string, InstanceChanges>;
}

/** Resolved fields that describe the layer's box and drawn contour. */
const RESOLVED_FIELDS = [
  'size',
  'transform',
  'fillGeometry',
  'strokeGeometry',
] as const;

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

const NO_CHANGES: InstanceChanges = {};

/**
 * The changes of an instance, by layer. Read from the file's entries once, which
 * are let go then: a large file holds more of them than it has layers.
 */
export function instanceChangesOf(instance: FigmaTreeNode): InstanceChanges {
  if (instance.changes) return instance.changes;
  const { node } = instance;
  const { symbolData, derivedSymbolData } = node;
  const root: InstanceChanges = {};
  for (const { guidPath, ...fields } of symbolData?.symbolOverrides ?? []) {
    const step = stepInto(root, guidPath?.guids ?? []);
    step.fields = { ...step.fields, ...fields };
  }
  for (const resolved of derivedSymbolData ?? []) {
    let fields: Partial<FigmaNodeChange> | undefined;
    for (const field of RESOLVED_FIELDS)
      if (resolved[field] !== undefined)
        fields = { ...fields, [field]: resolved[field] };
    if (!fields) continue;
    const step = stepInto(root, resolved.guidPath?.guids ?? []);
    step.fields = { ...step.fields, ...fields };
  }
  if (symbolData) symbolData.symbolOverrides = undefined;
  node.derivedSymbolData = undefined;
  instance.changes = root.layers || root.fields ? root : NO_CHANGES;
  return instance.changes;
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
