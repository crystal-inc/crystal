import { hasComponent } from '../guards';
import type { BaseNode } from '../types';
import {
  componentNodeAddressKey,
  type ComponentNodeAddress,
} from '../../scene/ComponentIndexReader';
import type { ValidatorContext } from './types';

/** Whether the inserted subtree renders any set that would contain it. */
export function wouldCreateComponentCycle({
  parent,
  child,
  hasChildNodes,
  getAncestors,
  getDescendants,
  getComponentSources,
}: ValidatorContext<'instance'>): boolean {
  // An ordinary new layer has no references to inspect, and moving a whole
  // subtree outside component definitions cannot close a component cycle.
  const mayHaveDescendants = !!getDescendants && hasChildNodes?.() !== false;
  if (!hasComponent(child, 'instance') && !mayHaveDescendants) return false;
  const enclosingSets = new Set(
    [parent, ...(getAncestors?.() ?? [])]
      .filter((node) => hasComponent(node, 'componentSet'))
      .map((node) => node.id),
  );
  if (!enclosingSets.size) return false;

  const pending: ComponentNodeAddress[] = [];
  const queued = new Set<string>();
  const sources = getComponentSources?.();
  const pageId = sources?.pageId ?? '';
  const reference = (node: BaseNode, ownerPageId: string) => {
    if (!hasComponent(node, 'instance')) return;
    const address = {
      pageId: ownerPageId,
      nodeId: node.components.instance.componentSetId,
    };
    const key = componentNodeAddressKey(address);
    if (queued.has(key)) return;
    queued.add(key);
    pending.push(address);
  };
  reference(child, pageId);
  if (mayHaveDescendants)
    for (const desc of getDescendants(child.id)) reference(desc, pageId);

  const visited = new Set<string>();
  while (pending.length) {
    const next = pending.pop()!;
    const source = sources?.resolveComponentSet(next);
    if (sources && !source) continue;
    const address = source?.address ?? next;
    if (address.pageId === pageId && enclosingSets.has(address.nodeId))
      return true;
    const key = componentNodeAddressKey(address);
    if (visited.has(key)) continue;
    visited.add(key);
    const descendants = source
      ? source.scene.getDescendants(address.nodeId)
      : (getDescendants?.(address.nodeId) ?? []);
    for (const desc of descendants) reference(desc, address.pageId);
  }
  return false;
}
