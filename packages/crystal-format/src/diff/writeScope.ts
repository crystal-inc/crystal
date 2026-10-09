import type { CrystalPatchOp } from './patch';

/** `null` is a page root; `undefined` means the node is unknown. */
export type ParentLookup = (id: string) => string | null | undefined;

const MAX_DEPTH = 10_000;

/** True for the scope root itself or one of its descendants. */
export function isWithinScope(id: string, rootId: string, parentOf: ParentLookup): boolean {
  let current: string | null | undefined = id;
  for (let depth = 0; current !== null && current !== undefined && depth < MAX_DEPTH; depth += 1) {
    if (current === rootId) return true;
    current = parentOf(current);
  }
  return false;
}

/** The single rule for writes confined to a subagent's target frame. */
export function writeScopeAllows(op: CrystalPatchOp, rootId: string, parentOf: ParentLookup): boolean {
  const within = (id: string | null): boolean => id !== null && isWithinScope(id, rootId, parentOf);
  switch (op.op) {
    case 'add':
      return within(op.node.parentId);
    case 'remove':
      return op.id !== rootId && within(op.id);
    case 'set':
    case 'text':
      return within(op.id);
    case 'move':
      return op.id !== rootId && within(op.id) && within(op.parentId);
    case 'reorder':
      return within(op.parentId);
    default:
      return false;
  }
}
