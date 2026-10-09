import type { BaseNode } from '../nodes/types';
import { getNodeDefaultsDefinition } from '../nodes/typeConfig/accessors';
import type { SceneGraphLike } from '../scene/SceneGraphLike';

type NamingScene = Pick<SceneGraphLike, 'getAllNodes' | 'getNodeNames'>;
type NamedNode = Pick<BaseNode, 'name' | 'type'>;

type NameNumber = number | bigint;

/** Find a canonical integer suffix without allocating a regex match. */
function suffixStart(name: string): number {
  const start = name.lastIndexOf(' ') + 1;
  if (start === 0 || start === name.length) return -1;
  if (name.charCodeAt(start) === 48 && start + 1 < name.length) return -1;
  for (let i = start; i < name.length; i++) {
    const digit = name.charCodeAt(i);
    if (digit < 48 || digit > 57) return -1;
  }
  return start;
}

function nameBase(name: string): string {
  const start = suffixStart(name);
  return start < 0 ? name : name.slice(0, start - 1);
}

/** Recognize both legacy bare defaults and their automatically numbered form. */
export function isDefaultNodeName(node: NamedNode): boolean {
  return nameBase(node.name) === getNodeDefaultsDefinition(node.type).name;
}

export type NodeNameAssigner = (
  graph: NamingScene,
  node: NamedNode,
  baseName?: string,
) => void;

/**
 * One synchronous naming action, with a single live scan per affected page.
 * The call-local scratch maps reserve names across all inserts in the action.
 * They are cleared even if writing fails; the allocator cannot survive an await.
 */
export function withNumberedNodeNames<T>(
  write: (assign: NodeNameAssigner) => T,
): T {
  const pages = new Map<NamingScene, Map<string, NameNumber>>();
  let active = true;
  try {
    return write((graph, node, baseName) => {
      if (!active) throw new Error('Node naming batch has ended');
      let highest = pages.get(graph);
      if (highest === undefined) {
        highest = new Map();
        const names =
          graph.getNodeNames?.() ??
          Array.from(graph.getAllNodes().values(), (current) => current.name);
        for (const name of names) {
          const start = suffixStart(name);
          if (start < 0) continue;
          const suffix = name.slice(start);
          const value = Number(suffix);
          const number = Number.isSafeInteger(value) ? value : BigInt(suffix);
          const base = name.slice(0, start - 1);
          if (number > (highest.get(base) ?? 0)) highest.set(base, number);
        }
        pages.set(graph, highest);
      }
      const name = node.name.trim()
        ? node.name
        : getNodeDefaultsDefinition(node.type).name;
      const base = baseName ?? nameBase(name);
      const previous = highest.get(base) ?? 0;
      const next =
        typeof previous === 'number' && previous < Number.MAX_SAFE_INTEGER
          ? previous + 1
          : BigInt(previous) + 1n;
      highest.set(base, next);
      node.name = `${base} ${next}`;
    });
  } finally {
    active = false;
    for (const highest of pages.values()) highest.clear();
    pages.clear();
  }
}

/** Name fresh nodes after the highest suffix CURRENTLY used on their page. */
export function assignNumberedNodeNames(
  graph: NamingScene,
  nodes: readonly NamedNode[],
  baseName?: string,
): void {
  if (nodes.length === 0) return;
  withNumberedNodeNames((assign) => {
    for (const node of nodes) assign(graph, node, baseName);
  });
}
