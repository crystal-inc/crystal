import type { CrystalPatchOp } from './patch';

/** `null` is a page root; `undefined` means the node is unknown. */
export type ParentLookup = (id: string) => string | null | undefined;

/** A parent-approved Token Set whose existing content may change; any other set takes only additions. */
export type TokenSetWriteGrant = Readonly<{
  id: string;
  allowChanges?: boolean;
}>;

/** Existence must reflect the current document, including earlier operations in this patch. */
export interface TokenWriteScope {
  readonly grants: readonly TokenSetWriteGrant[];
  hasSet(id: string): boolean;
  hasToken(setId: string, path: string): boolean;
  /**
   * Whether the file already holds a program definition with this id. Without it every
   * program op is refused: a scoped writer may only ADD a program, never change one
   * an unscoped part of the document may already use.
   */
  hasProgram?(id: string): boolean;
}

/** True for the scope root itself or one of its descendants. */
export function isWithinScope(
  id: string,
  rootId: string,
  parentOf: ParentLookup,
): boolean {
  let current: string | null | undefined = id;
  const visited = new Set<string>();
  while (current !== null && current !== undefined && !visited.has(current)) {
    if (current === rootId) return true;
    visited.add(current);
    current = parentOf(current);
  }
  return false;
}

const grantFor = (scope: TokenWriteScope, id: string): TokenSetWriteGrant =>
  scope.grants.find((candidate) => candidate.id === id) ?? { id };

/** The single rule for writes confined to a subagent's assigned frames and Token Sets. */
export function writeScopeAllows(
  op: CrystalPatchOp,
  scope: string | readonly string[],
  parentOf: ParentLookup,
  tokenScope?: TokenWriteScope,
): boolean {
  const roots = typeof scope === 'string' ? [scope] : scope;
  const within = (id: string | null): boolean =>
    id !== null && roots.some((rootId) => isWithinScope(id, rootId, parentOf));
  const containsRoot = (id: string): boolean =>
    roots.some((rootId) => isWithinScope(rootId, id, parentOf));
  switch (op.op) {
    case 'add':
      return within(op.node.parentId);
    case 'remove':
      return !containsRoot(op.id) && within(op.id);
    case 'set':
      // Placement belongs to the parent; children may resize their target but cannot stack it on another variant.
      if (
        roots.includes(op.id) &&
        (Object.hasOwn(op.attrs, 'x') ||
          Object.hasOwn(op.attrs, 'y') ||
          op.unset.some((key) => key === 'x' || key === 'y'))
      )
        return false;
      return within(op.id);
    case 'text':
      return within(op.id);
    case 'move':
      return !containsRoot(op.id) && within(op.id) && within(op.parentId);
    case 'reorder':
      return within(op.parentId);
    case 'tokenSet': {
      if (!tokenScope || op.action === 'reorder') return false;
      const id = op.action === 'add' ? op.set.id : op.id;
      const grant = grantFor(tokenScope, id);
      if (op.action !== 'add') return grant.allowChanges === true;
      // Adding an existing ID also reorders the global Set list and upserts embedded tokens.
      // Existing Sets must use explicit update/token operations, even with change permission.
      if (tokenScope.hasSet(id)) return false;
      // Embedded duplicate paths are sequential replacements, not additive writes.
      return (
        grant.allowChanges === true ||
        new Set(op.set.tokens.map((token) => token.path)).size ===
          op.set.tokens.length
      );
    }
    case 'token': {
      if (!tokenScope) return false;
      if (grantFor(tokenScope, op.setId).allowChanges === true) return true;
      return (
        op.action === 'set' && !tokenScope.hasToken(op.setId, op.token.path)
      );
    }
    case 'program':
      return (
        op.action === 'add' &&
        tokenScope?.hasProgram !== undefined &&
        !tokenScope.hasProgram(op.id)
      );
    default:
      return false;
  }
}
