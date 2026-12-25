import { readPlainText } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';

/**
 * Numbers what layers say: their texts and the values of their instances, with
 * those of every layer in them. Two that say the same have the same number.
 */
function contents(): (graph: SceneGraph, id: string) => number {
  const numbers = new Map<string, number>();
  const known = new Map<string, number>();
  const contentOf = (graph: SceneGraph, id: string): number => {
    const before = known.get(id);
    if (before !== undefined) return before;
    const { type, name, components } = graph.getNode(id)!;
    const { text, componentProperties, instanceOverrides } = components;
    const says = JSON.stringify([
      type,
      name,
      text ? readPlainText(text.doc) : null,
      componentProperties?.values,
      // a copy of the component has other ids for the layers these are about
      instanceOverrides?.properties
        .map(({ property, value }) => JSON.stringify([property, value]))
        .sort(),
      graph.getChildIds(id).map((child) => contentOf(graph, child)),
    ]);
    const number = numbers.get(says) ?? numbers.size;
    numbers.set(says, number);
    known.set(id, number);
    return number;
  };
  return contentOf;
}

function groupBy<K>(
  ids: readonly string[],
  keyOf: (id: string) => K,
): Map<K, string[]> {
  const groups = new Map<K, string[]>();
  for (const id of ids) {
    const key = keyOf(id);
    groups.set(key, [...(groups.get(key) ?? []), id]);
  }
  return groups;
}

/**
 * Pairs the layers of a page with a copy of it, level by level. A pair says that
 * the code of the one shows what the other became, so a layer nothing surely
 * tells apart has none:
 *
 * - layers of one name and type pair in their order while there are as many of
 *   them; after one was added or removed, only by what they say;
 * - a renamed layer pairs by its place, unless one was added or removed beside it.
 */
export function variantIds(
  from: SceneGraph,
  to: SceneGraph,
): Map<string, string> {
  const pairs = new Map<string, string>();
  const contentOf = contents();
  const kindIn = (graph: SceneGraph) => (id: string) => {
    const node = graph.getNode(id);
    return `${node?.type} ${node?.name}`;
  };
  const walk = (a: readonly string[], b: readonly string[]) => {
    const found = new Map<string, string>();
    const pair = (as: readonly string[], bs: readonly string[]) =>
      as.forEach((id, i) => found.set(id, bs[i]!));

    const before = groupBy(a, kindIn(from));
    const now = groupBy(b, kindIn(to));
    for (const [kind, as] of before) {
      const bs = now.get(kind) ?? [];
      if (as.length === bs.length) {
        pair(as, bs);
        continue;
      }
      const saying = groupBy(bs, (id) => contentOf(to, id));
      for (const [said, alike] of groupBy(as, (id) => contentOf(from, id))) {
        const same = saying.get(said) ?? [];
        if (alike.length === same.length) pair(alike, same);
      }
    }
    if (a.length === b.length)
      a.forEach((id, i) => {
        const there = b[i]!;
        const renamed = !found.has(id) && !before.has(kindIn(to)(there));
        if (renamed && from.getNode(id)?.type === to.getNode(there)?.type)
          pair([id], [there]);
      });

    for (const [id, copy] of found) {
      pairs.set(id, copy);
      walk(from.getChildIds(id), to.getChildIds(copy));
    }
  };
  walk(from.getRootIds(), to.getRootIds());
  return pairs;
}
