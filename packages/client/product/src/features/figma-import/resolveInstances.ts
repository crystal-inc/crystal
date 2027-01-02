import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { findEnclosingComponentSet } from '@repo/engine/scene';
import type { FigmaGUID, FigmaNodeChange } from './parseFigFile';

export function guidKey(guid: FigmaGUID | undefined): string | null {
  if (!guid) return null;
  return `${guid.sessionID}:${guid.localID}`;
}

/**
 * The main-component reference of an INSTANCE. Figma stores it on
 * `symbolData.symbolID` (Sketch-era naming); we fall back to a top-level
 * `componentID` for any source format that uses it.
 */
export function instanceComponentGuid(
  nc: FigmaNodeChange | undefined,
): FigmaGUID | undefined {
  return nc?.symbolData?.symbolID ?? nc?.componentID;
}

/**
 * Fills `instance.componentSetId` + `variantId` on every node carrying
 * the `instance` component, using the supplied guid map to resolve the
 * Figma `componentID` reference to an engine variant id. Instances whose
 * reference is missing or unresolvable stay dangling (empty refs).
 */
export function resolveInstances(
  nodes: BaseNode[],
  guidMap: Map<string, string>,
  ncMap: Map<string, FigmaNodeChange>,
): void {
  const byId = new Map(nodes.map((n) => [n.id, n]));

  for (const node of nodes) {
    if (!hasComponent(node, 'instance')) continue;
    const nc = ncMap.get(node.id);
    const targetKey = guidKey(instanceComponentGuid(nc));
    if (!targetKey) continue;
    const variantId = guidMap.get(targetKey);
    if (!variantId) continue;

    const variant = byId.get(variantId);
    if (!variant) continue;
    const found = findEnclosingComponentSet(variant, (n) =>
      n.parentId ? (byId.get(n.parentId) ?? null) : null,
    );
    if (!found) continue;

    node.components.instance = {
      componentSetId: found.set.id,
      variantId: variantId,
    };
  }
}
