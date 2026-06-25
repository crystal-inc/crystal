import type { BaseNode } from '../nodes/types';
import type { AnyVariableValue, VariableSet } from './types';
import { asPureReference, findReferences } from './source/references';
import { forEachSource } from './walk';
import { hasSource, hasParts } from './predicates';

/** Minimal store surface consumed by `computeUsageIndex`. Compatible with
 *  both the legacy engine VariableStore and the Y-backed @repo/workspace one. */
interface VariableStoreLike {
  getSets(): ReadonlyMap<string, VariableSet>;
}

// --- Public types ---

export interface UsageLocation {
  // Exactly one of the following is set.
  node?: { pageId: string; nodeId: string; targetKey: string };
  variable?: { setId: string; path: string; kind: 'reference' | 'expression' | 'composite-field' };
}

export interface UsageInfo {
  total: number;
  nodes: UsageLocation[];
  variables: UsageLocation[];
  byCategory: {
    nodeCount: number;
    variableRefCount: number;
    variableExpressionCount: number;
    compositeFieldCount: number;
  };
}

// --- Reference extraction ---

/**
 * Extract every variable path referenced by an AnyVariableValue.
 * Walks source strings for references, composite parts, and modifier values.
 */
export function collectReferencedPaths(value: AnyVariableValue): string[] {
  const out: string[] = [];
  forEachSource(value, (src) => out.push(...findReferences(src)));
  return out;
}

// --- Main index builder ---

/**
 * Classify the top-level kind of a token for usage categorization.
 */
function classifyTokenKind(value: AnyVariableValue): 'reference' | 'expression' | 'composite-field' {
  if (hasSource(value)) {
    if (asPureReference(value.source) !== null) return 'reference';
    if (findReferences(value.source).length > 0) return 'expression';
    return 'composite-field';
  }
  if (hasParts(value)) return 'composite-field';
  return 'composite-field';
}

/**
 * Walks all nodes in every page of the graph AND all variables in every set
 * of the store, builds a Map keyed by variable path. O(nodes + variables)
 * single pass.
 *
 * The `graph` parameter is optional — when omitted (and `pages` is also
 * omitted), only variable-to-variable usages are counted (useful during
 * serialization/migration where the graph isn't yet available).
 */
export function computeUsageIndex(
  store: VariableStoreLike,
  graph?: { getAllNodes(): ReadonlyMap<string, BaseNode> } | null,
  pages?: Iterable<{ id: string; graph: { getAllNodes(): ReadonlyMap<string, BaseNode> } }>,
): Map<string, UsageInfo> {
  const index = new Map<string, UsageInfo>();

  const ensure = (path: string): UsageInfo => {
    let info = index.get(path);
    if (!info) {
      info = {
        total: 0,
        nodes: [],
        variables: [],
        byCategory: {
          nodeCount: 0,
          variableRefCount: 0,
          variableExpressionCount: 0,
          compositeFieldCount: 0,
        },
      };
      index.set(path, info);
    }
    return info;
  };

  // 1. Variable-to-variable references (every set)
  for (const set of store.getSets().values()) {
    for (const [varPath, variable] of Object.entries(set.variables)) {
      const referenced = collectReferencedPaths(variable.value);
      if (referenced.length === 0) continue;

      const kind = classifyTokenKind(variable.value);

      for (const ref of referenced) {
        if (ref === varPath) continue; // don't count self-refs (cycle)
        const info = ensure(ref);
        info.variables.push({
          variable: { setId: set.id, path: varPath, kind },
        });
        if (kind === 'reference') info.byCategory.variableRefCount++;
        else if (kind === 'expression') info.byCategory.variableExpressionCount++;
        else info.byCategory.compositeFieldCount++;
        info.total++;
      }
    }
  }

  // 2. Node bindings (single-page or multi-page)
  const walkGraph = (pageId: string, g: { getAllNodes(): ReadonlyMap<string, BaseNode> }): void => {
    for (const [, node] of g.getAllNodes()) {
      const sources = node.components.valueSources?.sources;
      if (!sources) continue;
      for (const [targetKey, entry] of Object.entries(sources)) {
        // A source string may reference 0..n variable paths (a pure binding
        // references one; an expression may reference several). Record one
        // node-usage per distinct referenced path.
        for (const path of new Set(findReferences(entry.source))) {
          const info = ensure(path);
          info.nodes.push({ node: { pageId, nodeId: node.id, targetKey } });
          info.byCategory.nodeCount++;
          info.total++;
        }
      }
    }
  };

  if (pages) {
    for (const page of pages) walkGraph(page.id, page.graph);
  } else if (graph) {
    walkGraph('', graph);
  }

  return index;
}
