import {
  ATTR_BY_NAME,
  childrenOf,
  componentsFromAttrs,
  type CrystalDocument,
  type CrystalNode,
} from '@repo/crystal-format';
import {
  normalizeTransformForWrite,
  type NodeComponents,
  type NodeType,
} from '@repo/engine/nodes';
import type { CrystalLocalBox } from './types';

/** Node types whose box is the one written, unless something listed below says otherwise. */
const STATED_TYPES: ReadonlySet<NodeType> = new Set([
  'frame',
  'rect',
  'ellipse',
]);

/** What a node may say about itself and still sit exactly where it was written. */
const STATED_COMPONENTS: ReadonlySet<keyof NodeComponents> = new Set([
  'transform',
  'appearance',
  'fills',
  'strokes',
  'effects',
  'cornerRadius',
  'cornerSmoothing',
]);

/** A list of what cannot move a box, not of what can: an attribute added later goes to the editor. */
const isStated = (node: CrystalNode): boolean =>
  STATED_TYPES.has(node.type) &&
  Object.keys(node.attrs).every((key) => {
    if (key === 'name' || key === 'clip') return true;
    const component = ATTR_BY_NAME.get(key)?.component;
    return component !== undefined && STATED_COMPONENTS.has(component);
  });

/**
 * The boxes of `rootId` and everything in it where the document alone decides them, exactly as
 * `measureSceneGeometry` would answer: plain frames and shapes with no layout, text, group,
 * constraint, instance or bound value anywhere inside, nor around them: what holds the root can
 * place or resize it. `null` when any node there needs the projection, or the document does not
 * hold the root.
 */
export function statedGeometry(
  document: CrystalDocument,
  rootId: string,
): ReadonlyMap<string, CrystalLocalBox> | null {
  let above = document.nodes.get(rootId)?.parentId ?? null;
  while (above !== null) {
    const holder = document.nodes.get(above);
    if (!holder || !isStated(holder)) return null;
    above = holder.parentId;
  }
  const boxes = new Map<string, CrystalLocalBox>();
  const pending = [rootId];
  while (pending.length > 0) {
    const id = pending.pop()!;
    const node = document.nodes.get(id);
    if (!node || !isStated(node)) return null;
    const { transform } = componentsFromAttrs(
      node.type,
      node.attrs,
      null,
    ).components;
    boxes.set(id, normalizeTransformForWrite(node.type, transform));
    for (const child of childrenOf(document, `node:${id}`)) pending.push(child);
  }
  return boxes;
}
