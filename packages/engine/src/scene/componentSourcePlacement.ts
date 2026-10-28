import type { BaseNode, NodeComponents } from '../nodes/types';
import { instanceContentAffine } from './instanceContentAffine';

/** A source's canvas placement is independent from existing occurrences.
 * Conservative: content carriers and layout changes still invalidate consumers. */
export function isComponentSourcePlacementChange(
  before: BaseNode | undefined,
  after: BaseNode | undefined,
  getParent: (nodeId: string) => BaseNode | null | undefined,
): boolean {
  if (
    !before ||
    !after ||
    before.id !== after.id ||
    before.type !== after.type ||
    before.parentId !== after.parentId ||
    before.components.text ||
    after.components.text
  )
    return false;
  const parent = getParent(after.id);
  if ((parent?.id ?? null) !== after.parentId) return false;
  const sourceSet = after.components.componentSet ? after : parent;
  if (!sourceSet?.components.componentSet) return false;
  // A nested source's placement can still be content of an enclosing source.
  let ancestor = getParent(sourceSet.id);
  if (ancestor) {
    const seen = new Set<string>([sourceSet.id]);
    while (ancestor) {
      if (
        seen.has(ancestor.id) ||
        ancestor.components.componentVariant ||
        ancestor.components.componentSet
      )
        return false;
      seen.add(ancestor.id);
      ancestor = getParent(ancestor.id);
    }
  }
  const keys = Object.keys(before.components) as (keyof NodeComponents)[];
  if (
    keys.length !== Object.keys(after.components).length ||
    keys.some(
      (key) =>
        key !== 'transform' && before.components[key] !== after.components[key],
    )
  )
    return false;
  if (before.components.componentSet && after.components.componentSet) {
    return (
      !before.components.children?.flexLayout &&
      !after.components.children?.flexLayout
    );
  }
  if (!before.components.componentVariant || !after.components.componentVariant)
    return false;
  const a = before.components.transform,
    b = after.components.transform;
  if (a.width !== b.width || a.height !== b.height) return false;
  const left = instanceContentAffine(before),
    right = instanceContentAffine(after);
  return (
    left.a === right.a &&
    left.b === right.b &&
    left.c === right.c &&
    left.d === right.d &&
    left.tx === right.tx &&
    left.ty === right.ty
  );
}
