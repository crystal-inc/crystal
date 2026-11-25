import { sameDocumentJson as same } from '../model/canonical';
import { documentPrograms, emptyDocument } from '../model/document';
import type { CrystalDocument } from '../model/types';
import type { CrystalPatch, CrystalPatchOp } from './patch';

/**
 * `diff(emptyDocument(), target)` restated as `diff(fresh, target)`, for a
 * `fresh` document that is empty but for its pages (a newly created
 * workspace's default page). The diff from empty can be made where `target`
 * is (a background task) and rebased here without it, because a diff reads
 * the source's pages only to add, rename or remove them.
 *
 * Throws when `fresh` holds anything but pages: the rebase would be wrong.
 */
export function rebaseOntoFreshDocument(
  patch: CrystalPatch,
  fresh: CrystalDocument,
): CrystalPatch {
  const empty = emptyDocument();
  if (
    fresh.nodes.size > 0 ||
    fresh.baseFontSize !== empty.baseFontSize ||
    !same(fresh.tokenSets, empty.tokenSets) ||
    !same(fresh.themeGroups, empty.themeGroups) ||
    documentPrograms(fresh).size > 0
  )
    throw new Error('rebaseOntoFreshDocument: the document holds more than pages');
  const freshPages = new Map(fresh.pages.map((page) => [page.id, page]));
  const targetPages = new Set<string>();
  const ops: CrystalPatchOp[] = [];
  for (const op of patch) {
    if (op.op !== 'page' || op.action !== 'add') {
      ops.push(op);
      continue;
    }
    targetPages.add(op.id);
    const before = freshPages.get(op.id);
    if (!before) ops.push(op);
    else if (before.name !== op.name)
      ops.push({ op: 'page', action: 'rename', id: op.id, name: op.name });
  }
  // Page removes come last, as `diff` writes them.
  for (const page of fresh.pages)
    if (!targetPages.has(page.id))
      ops.push({ op: 'page', action: 'remove', id: page.id });
  return ops;
}
