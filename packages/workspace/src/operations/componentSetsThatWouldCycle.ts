import { componentSourceWouldCreateCycle } from '@repo/engine/nodes';
import {
  componentNodeAddressKey,
  type ComponentNodeAddress,
} from '@repo/engine/scene';
import type { ComponentRegistry } from '../indexes/ComponentRegistry';

/**
 * Every component set a slot inside `enclosing` may not show, as address keys:
 * a picker leaves these out. The registry's reverse references name the few sets
 * worth asking about, so a file with many components is not read through.
 */
export function componentSetsThatWouldCycle(
  registry: Pick<
    ComponentRegistry,
    'getReferringComponentSets' | 'resolveComponentSet'
  >,
  enclosing: readonly ComponentNodeAddress[],
): ReadonlySet<string> {
  const refused = new Set(enclosing.map(componentNodeAddressKey));
  const pending = [...enclosing];
  while (pending.length > 0) {
    const shown = pending.pop()!;
    for (const source of registry.getReferringComponentSets(shown)) {
      const key = componentNodeAddressKey(source);
      if (refused.has(key)) continue;
      // `shown` is refused, so a component that shows it is too.
      if (
        componentSourceWouldCreateCycle({
          enclosing: [shown],
          source,
          resolveComponentSet: (reference) =>
            registry.resolveComponentSet(reference),
        })
      ) {
        refused.add(key);
        pending.push(source);
      }
    }
  }
  return refused;
}
