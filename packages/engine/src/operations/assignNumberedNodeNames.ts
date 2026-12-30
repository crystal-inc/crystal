import {
  authoredName,
  nameBase,
  reserveSuffix,
  type NamedNode,
  type NameNumber,
  type NameUsage,
} from '../scene/NodeNames';
import { getNodeDefaultsDefinition } from '../nodes/typeConfig/accessors';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { setInstancePropertyOverride } from '../scene/instanceOverrideStorage';

type NamingScene = Pick<
  SceneGraphLike,
  'getAllNodes' | 'getNodeNames' | 'acquireNodeNames'
>;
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
 * One synchronous naming action, with one snapshot per affected page.
 * The call-local scratch maps reserve names across all inserts in the action.
 * Creation always numbers; paste preserves free names and numbers exact collisions.
 * Scratch is cleared even if writing fails; the allocator cannot survive an await.
 */
export function withNumberedNodeNames<T>(
  write: (assign: NodeNameAssigner) => T,
  policy: 'always-number' | 'collision-only' = 'always-number',
): T {
  const usage = new Map<NamingScene, NameUsage>();
  const pages = new Map<NamingScene, Map<string, NameNumber>>();
  const occupiedPages =
    policy === 'collision-only'
      ? new Map<NamingScene, Set<string>>()
      : undefined;
  let active = true;
  try {
    return write((graph, node, baseName) => {
      if (!active) throw new Error('Node naming batch has ended');
      let highest = pages.get(graph);
      let occupied = occupiedPages?.get(graph);
      if (highest === undefined) {
        highest = new Map();
        if (occupiedPages) {
          occupied = new Set();
          occupiedPages.set(graph, occupied);
        }
        const index = graph.acquireNodeNames?.();
        if (index) usage.set(graph, index);
        else {
          const names =
            graph.getNodeNames?.() ??
            Array.from(graph.getAllNodes().values(), authoredName);
          for (const name of names) {
            occupied?.add(name);
            reserveSuffix(highest, name);
          }
        }
        pages.set(graph, highest);
      }
      const index = usage.get(graph);
      const currentName = authoredName(node);
      const name = currentName.trim()
        ? currentName
        : getNodeDefaultsDefinition(node.type).name;
      if (occupied && !occupied.has(name) && !index?.has(name)) {
        occupied.add(name);
        reserveSuffix(highest, name);
        node.name = name;
        return;
      }
      const base = baseName ?? nameBase(name);
      const reserved = highest.get(base) ?? 0;
      const used = index?.highest(base) ?? 0;
      const previous = used > reserved ? used : reserved;
      const next =
        typeof previous === 'number' && previous < Number.MAX_SAFE_INTEGER
          ? previous + 1
          : BigInt(previous) + 1n;
      highest.set(base, next);
      node.name = `${base} ${next}`;
      const components = node.components;
      if (components?.instance) {
        // Root names otherwise inherit from the component source. Replace
        // only the copy's override; final reservation may share a preview.
        node.components = {
          ...components,
          instanceOverrides: {
            properties: setInstancePropertyOverride(
              components.instanceOverrides?.properties ?? [],
              {
                layerPath: [],
                property: { kind: 'node-field', field: 'name' },
                value: { kind: 'value', value: node.name },
              },
            ),
          },
        };
      }
      occupied?.add(node.name);
    });
  } finally {
    active = false;
    for (const index of usage.values()) index.release();
    usage.clear();
    for (const highest of pages.values()) highest.clear();
    pages.clear();
    if (occupiedPages) {
      for (const occupied of occupiedPages.values()) occupied.clear();
      occupiedPages.clear();
    }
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
