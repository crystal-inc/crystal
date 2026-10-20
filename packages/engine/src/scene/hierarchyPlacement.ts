/**
 * A node's hierarchy placement — which parent it sits under and where among
 * its siblings — is ONE value. This module is the only place that writes or
 * decodes it from a node's Y.Map; every other reader goes through it.
 *
 * Storage during the transition
 * -----------------------------
 * A placement write stores three keys in one transaction:
 *
 *   - `sys:placement` = `{ parentId, index }` — the composite. Under the
 *     compact property store this is the node's single hierarchy property,
 *     last-writer-wins as a whole.
 *   - `sys:parentId` and `sys:index` — the LEGACY pair, kept so clients and
 *     server builds that predate the composite still read the right placement
 *     (the server runs these same packages and may be deployed ahead of or
 *     behind a client). Drop these writes only once no such reader remains.
 *
 * Why this already closes the split-placement race on Yjs: every placement
 * write — add, move AND reorder — writes all three keys together, so for any
 * two concurrent writers the three keys carry structurally identical item
 * histories and Yjs resolves each of them to the SAME writer. One writer's
 * parent can no longer meet another writer's index. (Before, a reorder wrote
 * only `sys:index`, so a reorder racing a move could win the index while the
 * move won the parent.)
 *
 * Read rule
 * ---------
 *   1. Composite present and the legacy pair absent → the composite (a writer
 *      that no longer maintains the legacy pair).
 *   2. Composite present and equal to the legacy pair → the composite.
 *   3. Otherwise → the legacy pair. Either the document predates the
 *      composite, or a writer that only knows the legacy pair placed the node
 *      after the composite was written; that write is the newer one, and
 *      reading it keeps this client agreeing with the writer that made it.
 *
 * Because current writers always write the pair alongside the composite, (2)
 * and (3) answer exactly what the legacy pair alone answered before — readers
 * see the same placement as before this module existed. The single-field
 * readers below are that same rule specialised to one field.
 */

import type * as Y from 'yjs';
import { SYS_INDEX, SYS_PARENT_ID, SYS_PLACEMENT } from './keys';

/** The stored composite. `parentId` null = page root. */
export interface StoredHierarchyPlacement {
  readonly parentId: string | null;
  readonly index: string;
}

/** Raw placement as read: the parent is NOT validated here (hierarchy
 * projection owns missing/self/cyclic parents), and either field may be
 * absent on a malformed or partially-written node. */
export interface RawHierarchyPlacement {
  readonly parentId: unknown;
  readonly index: string | undefined;
}

function decodeComposite(raw: unknown): StoredHierarchyPlacement | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { parentId, index } = raw as Record<string, unknown>;
  if (typeof index !== 'string') return null;
  if (parentId !== null && typeof parentId !== 'string') return null;
  return { parentId, index };
}

/**
 * Write a node's placement as one value plus the legacy pair (see the module
 * comment). Callers must be inside a transaction — or building a detached
 * Y.Map — so the three keys land in the same update.
 */
export function writeHierarchyPlacement(
  yNode: Y.Map<unknown>,
  parentId: string | null,
  index: string,
): void {
  const placement: StoredHierarchyPlacement = { parentId, index };
  yNode.set(SYS_PLACEMENT, placement);
  // Legacy pair: still read by clients/servers that predate SYS_PLACEMENT.
  yNode.set(SYS_PARENT_ID, parentId);
  yNode.set(SYS_INDEX, index);
}

/** Both fields of a node's placement under the read rule. */
export function readHierarchyPlacement(
  yNode: Y.Map<unknown>,
): RawHierarchyPlacement {
  const legacyParent = yNode.get(SYS_PARENT_ID);
  const legacyIndex = yNode.get(SYS_INDEX) as string | undefined;
  const composite = decodeComposite(yNode.get(SYS_PLACEMENT));
  if (composite) {
    if (!yNode.has(SYS_PARENT_ID) && !yNode.has(SYS_INDEX)) return composite;
    if (composite.parentId === legacyParent && composite.index === legacyIndex)
      return composite;
  }
  return { parentId: legacyParent, index: legacyIndex };
}

/**
 * The raw parent link under the read rule, in one map read when the legacy
 * pair is present (always, for anything a current writer touched).
 */
export function readHierarchyParent(
  yNode: Y.Map<unknown> | undefined,
): unknown {
  if (!yNode) return undefined;
  if (yNode.has(SYS_PARENT_ID)) return yNode.get(SYS_PARENT_ID);
  if (yNode.has(SYS_INDEX)) return undefined;
  return decodeComposite(yNode.get(SYS_PLACEMENT))?.parentId;
}

/** The fractional sibling index under the read rule. */
export function readHierarchyIndex(
  yNode: Y.Map<unknown> | undefined,
): string | undefined {
  if (!yNode) return undefined;
  if (yNode.has(SYS_INDEX)) return yNode.get(SYS_INDEX) as string | undefined;
  if (yNode.has(SYS_PARENT_ID)) return undefined;
  return decodeComposite(yNode.get(SYS_PLACEMENT))?.index;
}

/** Wire keys that carry a node's hierarchy placement. */
export function isHierarchyPlacementKey(key: string): boolean {
  return key === SYS_PLACEMENT || key === SYS_PARENT_ID || key === SYS_INDEX;
}
