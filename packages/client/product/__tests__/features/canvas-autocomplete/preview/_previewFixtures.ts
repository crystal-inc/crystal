import {
  diff,
  emptyDocument,
  withNode,
  type CrystalDocument,
  type CrystalNode,
} from '@repo/crystal-format';
import type { NodeType } from '@repo/engine/nodes';
import type { ValidCompletion } from '@/features/canvas-autocomplete/types';

export function node(
  id: string,
  type: NodeType,
  parentId: string | null,
  box: { x: number; y: number; w: number; h: number },
  extra: Record<string, number | string | boolean> = {},
  pageId = 'p1',
): CrystalNode {
  return {
    id,
    type,
    pageId,
    parentId,
    attrs: { name: id, ...box, ...extra },
    text: null,
  };
}

export function pageDocument(): CrystalDocument {
  return { ...emptyDocument(), pages: [{ id: 'p1', name: 'Home' }] };
}

/** One frame `f1` with three rects in a row — the window a completion is validated against. */
export function rowDocument(): CrystalDocument {
  let doc = pageDocument();
  doc = withNode(
    doc,
    node('f1', 'frame', null, { x: 0, y: 0, w: 400, h: 100 }),
  );
  for (const [i, id] of ['a', 'b', 'c'].entries())
    doc = withNode(
      doc,
      node(
        id,
        'rect',
        'f1',
        { x: i * 120, y: 0, w: 100, h: 80 },
        { radius: 8 },
      ),
    );
  return doc;
}

/** What validation hands the preview: the patch from `base` to `candidate`, and the ids it adds / changes. */
export function completionFrom(
  base: CrystalDocument,
  candidate: CrystalDocument,
): ValidCompletion {
  const patch = diff(base, candidate);
  const addedIds = patch.flatMap((op) => (op.op === 'add' ? [op.node.id] : []));
  const changedIds = patch.flatMap((op) => (op.op === 'set' ? [op.id] : []));
  return {
    kind: 'patch',
    patch,
    candidateDoc: candidate,
    addedIds,
    changedIds,
  };
}

/** Insert shape: a fourth rect `d` appended to the row. */
export function insertCompletion(): ValidCompletion {
  const base = rowDocument();
  return completionFrom(
    base,
    withNode(base, node('d', 'rect', 'f1', { x: 360, y: 0, w: 100, h: 80 })),
  );
}

/** Edit shape: every rect's radius goes from 8 to 12. */
export function editCompletion(): ValidCompletion {
  const base = rowDocument();
  let candidate = base;
  for (const id of ['a', 'b', 'c']) {
    const current = candidate.nodes.get(id)!;
    candidate = withNode(candidate, {
      ...current,
      attrs: { ...current.attrs, radius: 12 },
    });
  }
  return completionFrom(base, candidate);
}
