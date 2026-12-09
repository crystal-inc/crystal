import type { TokenSetStatus } from '@repo/engine/tokens';
import type { ProgramDefinition } from '@repo/paint';
import type {
  CrystalAttrs,
  CrystalNode,
  CrystalTextDoc,
  CrystalThemeGroup,
  CrystalToken,
  CrystalTokenSet,
  CrystalPageRole,
} from '../model/types';

/**
 * `diff` emits ops in this order, and `applyPatchToModel` / `applyPatch` rely on it:
 *
 * 1. `baseFontSize`
 * 2. tokenSet removes, tokenSet adds/updates, tokenSet `reorder`, token removes, token sets
 *    (per set), `themes`
 * 3. program removes, then program adds / updates (in id order)
 * 4. page adds / renames
 * 5. removes of RE-ADDED TOPS — the top node of every subtree that is re-added because its
 *    OWN type changed (a "re-added root"), freeing its id before anything is placed. A
 *    type-changed node still re-adds its WHOLE original subtree — every descendant that was
 *    under it in the source document is re-created too, even one that independently survives
 *    unchanged elsewhere in the target (known limitation: this can re-emit a descendant's
 *    unchanged attrs/text instead of a plain `move`).
 * 6. PLACEMENT, in pre-order of the target document — for each node: an `add` if it is absent
 *    from the source or re-added, else a `move` if its parent changed (or it is a page root
 *    whose page changed). Interleaving adds and moves in one pre-order pass guarantees a
 *    child's parent already exists — and already sits on the right page — when the child is
 *    placed, and moves a node OUT of a subtree that is about to be removed (step 7) before
 *    that removal happens, so unwrapping a container keeps the children's identity instead of
 *    destroying and re-creating them.
 * 7. removes of GONE TOPS — nodes gone from the target (and not re-added), top of each removed
 *    subtree only: an id whose surviving ancestor chain has already been placed elsewhere (step
 *    6) does not get its own remove, and neither does an id under another gone top.
 * 8. reorders, sets, texts, page removes.
 *
 * Page reordering is not diffed (stage 1 limitation).
 */
export type CrystalPatchOp =
  | { readonly op: 'baseFontSize'; readonly value: number }
  | {
      readonly op: 'page';
      readonly action: 'add';
      readonly id: string;
      readonly name: string;
      readonly index: number;
      readonly role?: CrystalPageRole;
    }
  | { readonly op: 'page'; readonly action: 'remove'; readonly id: string }
  | {
      readonly op: 'page';
      readonly action: 'rename';
      readonly id: string;
      readonly name: string;
    }
  | { readonly op: 'add'; readonly node: CrystalNode; readonly index: number }
  | { readonly op: 'remove'; readonly id: string }
  | {
      readonly op: 'set';
      readonly id: string;
      readonly attrs: CrystalAttrs;
      readonly unset: readonly string[];
    }
  | { readonly op: 'text'; readonly id: string; readonly doc: CrystalTextDoc }
  | {
      readonly op: 'move';
      readonly id: string;
      readonly pageId: string;
      readonly parentId: string | null;
      readonly index: number;
    }
  | {
      readonly op: 'reorder';
      readonly pageId: string;
      readonly parentId: string | null;
      readonly order: readonly string[];
    }
  | {
      readonly op: 'tokenSet';
      readonly action: 'add';
      readonly set: CrystalTokenSet;
      readonly index: number;
    }
  | { readonly op: 'tokenSet'; readonly action: 'remove'; readonly id: string }
  | {
      readonly op: 'tokenSet';
      readonly action: 'update';
      readonly id: string;
      readonly name?: string;
      readonly status?: TokenSetStatus;
    }
  | {
      readonly op: 'tokenSet';
      readonly action: 'reorder';
      readonly order: readonly string[];
    }
  | {
      readonly op: 'token';
      readonly action: 'set';
      readonly setId: string;
      readonly token: CrystalToken;
    }
  | {
      readonly op: 'token';
      readonly action: 'remove';
      readonly setId: string;
      readonly path: string;
    }
  | { readonly op: 'themes'; readonly groups: readonly CrystalThemeGroup[] }
  /** `add` and `update` both carry the whole definition; applying either one upserts it. */
  | {
      readonly op: 'program';
      readonly action: 'add' | 'update';
      readonly id: string;
      readonly definition: ProgramDefinition;
    }
  | { readonly op: 'program'; readonly action: 'remove'; readonly id: string };

export type CrystalPatch = readonly CrystalPatchOp[];

/** Every node id an op creates, changes, moves or removes (for ownership and conflict bookkeeping). */
export function opNodeId(op: CrystalPatchOp): string | null {
  switch (op.op) {
    case 'add':
      return op.node.id;
    case 'remove':
    case 'set':
    case 'text':
    case 'move':
      return op.id;
    default:
      return null;
  }
}
