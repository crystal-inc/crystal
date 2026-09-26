import type { CrystalDocument, CrystalNode } from '@repo/crystal-format';
import type { ValidCompletion } from '../types';

// TODO(task-7): import Box and boxOf from '../validation/collisions' once it is committed — same shape.
interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

function boxOf(node: CrystalNode): Box {
  return { x: num(node.attrs.x), y: num(node.attrs.y), w: num(node.attrs.w), h: num(node.attrs.h) };
}

function worldBox(doc: CrystalDocument, node: CrystalNode): Box {
  const own = boxOf(node);
  let x = own.x;
  let y = own.y;
  let parent = node.parentId === null ? undefined : doc.nodes.get(node.parentId);
  while (parent) {
    const box = boxOf(parent);
    x += box.x;
    y += box.y;
    parent = parent.parentId === null ? undefined : doc.nodes.get(parent.parentId);
  }
  return { x, y, w: own.w, h: own.h };
}

/** Where the "Tab · Esc" caption hangs: the first added node, else the first changed one. Rotation is ignored on purpose. */
export function captionAnchor(completion: ValidCompletion): { pageId: string; box: Box } | null {
  const id = completion.addedIds[0] ?? completion.changedIds[0];
  if (id === undefined) return null;
  const node = completion.candidateDoc.nodes.get(id);
  return node ? { pageId: node.pageId, box: worldBox(completion.candidateDoc, node) } : null;
}
