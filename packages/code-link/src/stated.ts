// What a program states about a box and no design shows: the sizes and spaces
// it is given (`css.height`, `css.padding-top`) and the names other things know
// it by (`@href`, `@id`, `@data-plan`).
//
// Where a box ends up follows from everything laid out in it, so a box that
// moved says little. What it is GIVEN moves only when a constant does: these
// are how a constant shared with another box is seen, whatever is laid out
// again around it.

import type { FrameNode } from './frame';
import { isLayoutAttr } from './layout';

export const isStatedSize = (prop: string) => prop.startsWith('css.');
export const isStated = (prop: string) =>
  isStatedSize(prop) || prop.startsWith('@');

/** The sizes that a design attribute of the same box is. */
const SIZES: Record<string, readonly string[]> = {
  w: ['width', 'min-width', 'max-width', 'flex-basis'],
  h: ['height', 'min-height', 'max-height', 'flex-basis'],
  gap: ['row-gap', 'column-gap'],
  'padding.top': ['padding-top'],
  'padding.right': ['padding-right'],
  'padding.bottom': ['padding-bottom'],
  'padding.left': ['padding-left'],
};

type Nodes = ReadonlyMap<string, FrameNode>;

/** Whether a box is another one, or a bare wrapper that ends where it does. */
function coincide(nodes: Nodes, a: string, b: string): boolean {
  if (a === b) return true;
  const [na, nb] = [nodes.get(a), nodes.get(b)];
  if (!na || !nb) return false;
  if (JSON.stringify(na.box) !== JSON.stringify(nb.box)) return false;
  return isInside(nodes, a, b) || isInside(nodes, b, a);
}

function isInside(nodes: Nodes, key: string, outer: string): boolean {
  for (let p = nodes.get(key)?.parent; p; p = nodes.get(p)?.parent)
    if (p === outer) return true;
  return false;
}

/**
 * Whether the stated property `prop` of the box `on` is what the design's
 * attribute `attr` of the box `key` says, so the two move together.
 */
export function speaksFor(
  nodes: Nodes,
  key: string,
  attr: string,
  on: string,
  prop: string,
): boolean {
  if (!isStatedSize(prop)) return false;
  // a space given in `em` follows the size of the text
  if (attr === 'fontSize') return on === key || isInside(nodes, on, key);
  const size = prop.slice('css.'.length);
  if (SIZES[attr]?.includes(size)) return coincide(nodes, on, key);
  // the space between boxes is also what the boxes themselves keep free
  const parent = nodes.get(on)?.parent;
  return (
    isLayoutAttr(attr) &&
    size.startsWith('margin-') &&
    !!parent &&
    coincide(nodes, parent, key)
  );
}
