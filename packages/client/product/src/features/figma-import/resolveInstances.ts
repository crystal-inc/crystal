import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { findEnclosingComponentSet } from '@repo/engine/scene';
import type { FigmaTreeNode } from './buildTree';
import type { FigmaGUID, FigmaNodeChange } from './parseFigFile';

export function guidKey(guid: FigmaGUID | undefined): string | null {
  if (!guid) return null;
  return `${guid.sessionID}:${guid.localID}`;
}

/**
 * The main-component references of an INSTANCE, the one that counts first: the
 * component it was swapped to (`overriddenSymbolID`), `symbolData.symbolID`
 * (Sketch-era naming), or a top-level `componentID` for any source format that
 * uses it.
 */
function componentGuids(nc: FigmaNodeChange | undefined) {
  return [nc?.overriddenSymbolID, nc?.symbolData?.symbolID, nc?.componentID];
}

/** The component an INSTANCE shows; one the file does not have gives way to the next. */
export function instanceComponent(
  nc: FigmaNodeChange,
  library: ReadonlyMap<string, FigmaTreeNode>,
): FigmaTreeNode | undefined {
  for (const guid of componentGuids(nc)) {
    const component = library.get(guidKey(guid) ?? '');
    if (component) return component;
  }
  return undefined;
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
    const targetKey = guidKey(componentGuids(nc).find(Boolean));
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
