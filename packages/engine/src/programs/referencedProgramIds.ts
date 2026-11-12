/**
 * Which program definitions a set of nodes names: the `programId` of every
 * program paint in its fills and strokes, every program effect, and every
 * program usage inside an instance override's value (an instance can override
 * a layer's fills or effects with a program the component itself does not use).
 *
 * The ONE answer to that question — the clipboard, the renderer's resource
 * collector and the local agent's look all ask it. It reads plain node values
 * structurally, so a live scene node, a native snapshot node and a detached
 * clipboard clone all qualify.
 */
export interface ProgramReferencingNode {
  readonly components: {
    readonly fills?: {
      readonly fills: readonly { readonly paint: { readonly type: string } }[];
    };
    readonly strokes?: {
      readonly strokes: readonly {
        readonly paint: { readonly type: string };
      }[];
    };
    readonly effects?: {
      readonly effects: readonly { readonly type: string }[];
    };
    readonly instanceOverrides?: {
      readonly properties: readonly { readonly value: unknown }[];
    };
  };
}

/** Every program id the nodes name, once each, in first-use order. */
export function referencedProgramIds(
  nodes: Iterable<ProgramReferencingNode>,
): Set<string> {
  const ids = new Set<string>();
  for (const node of nodes) {
    const c = node.components;
    for (const fill of c.fills?.fills ?? []) addUsage(fill.paint, ids);
    for (const stroke of c.strokes?.strokes ?? []) addUsage(stroke.paint, ids);
    for (const effect of c.effects?.effects ?? []) addUsage(effect, ids);
    for (const override of c.instanceOverrides?.properties ?? [])
      addNestedUsages(override.value, ids);
  }
  return ids;
}

function addUsage(value: unknown, into: Set<string>): boolean {
  if (value === null || typeof value !== 'object') return false;
  const record = value as { type?: unknown; programId?: unknown };
  if (record.type !== 'program' || typeof record.programId !== 'string')
    return false;
  into.add(record.programId);
  return true;
}

/** An override value has the shape of the property it overrides, so walk it. */
function addNestedUsages(value: unknown, into: Set<string>): void {
  if (value === null || typeof value !== 'object') return;
  if (addUsage(value, into)) return;
  for (const item of Array.isArray(value) ? value : Object.values(value))
    addNestedUsages(item, into);
}
