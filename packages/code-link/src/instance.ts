// Whether a design still shows a layer of an instance: what the component says
// is said of that layer only as long as it does.

import type { CrystalDocument, CrystalNode } from '@repo/crystal-format';
import type { Contract } from './contract';

function isIn(doc: CrystalDocument, id: string, layer: unknown): boolean {
  for (let n = doc.nodes.get(id); n; n = doc.nodes.get(n.parentId ?? ''))
    if (n.id === layer) return true;
  return false;
}

/** The instance of that id; `outer/inner` is one in the component `outer` shows. */
function instanceAt(doc: CrystalDocument, id: string): CrystalNode | undefined {
  const cut = doc.nodes.has(id) ? -1 : id.lastIndexOf('/');
  const node = doc.nodes.get(id.slice(cut + 1));
  if (node?.attrs.of === undefined) return undefined;
  if (cut < 0) return node;
  const outer = instanceAt(doc, id.slice(0, cut));
  return outer && isIn(doc, node.id, outer.attrs.of) ? node : undefined;
}

/**
 * The instance through which the design shows this layer of a contract; none
 * when the instance was deleted, detached or shows another component now, or
 * when the component lost the layer.
 */
export function instanceShowing(
  doc: CrystalDocument,
  id: string,
  { instance: at, master }: Contract['nodes'][string],
): CrystalNode | undefined {
  if (!at || !master) return undefined;
  const instance = instanceAt(doc, at);
  const shows =
    instance &&
    (id === at
      ? instance.attrs.of === master
      : isIn(doc, master, instance.attrs.of));
  return shows ? instance : undefined;
}
