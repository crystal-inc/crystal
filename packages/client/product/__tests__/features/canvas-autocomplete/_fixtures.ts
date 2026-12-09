import {
  emptyDocument,
  withNode,
  type CrystalDocument,
  type CrystalNode,
} from '@repo/crystal-format';
import type { NodeType } from '@repo/engine/nodes';

export function node(
  id: string,
  type: NodeType,
  parentId: string | null,
  box: { x: number; y: number; w: number; h: number },
  extra: Record<string, unknown> = {},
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

/** One frame `f1` with three rects in a row, one loose rect `loose` at the page root. */
export function rowDocument(): CrystalDocument {
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [{ id: 'p1', name: 'Home' }],
  };
  // The generic geometry fixture intentionally allows overflow; tests for clipped frames opt in.
  doc = withNode(
    doc,
    node('f1', 'frame', null, { x: 0, y: 0, w: 400, h: 100 }, { clip: false }),
  );
  doc = withNode(
    doc,
    node('a', 'rect', 'f1', { x: 0, y: 0, w: 100, h: 80 }, { radius: 8 }),
  );
  doc = withNode(
    doc,
    node('b', 'rect', 'f1', { x: 120, y: 0, w: 100, h: 80 }, { radius: 8 }),
  );
  doc = withNode(
    doc,
    node('c', 'rect', 'f1', { x: 240, y: 0, w: 100, h: 80 }, { radius: 8 }),
  );
  doc = withNode(
    doc,
    node('loose', 'rect', null, { x: 0, y: 200, w: 50, h: 50 }),
  );
  return doc;
}
