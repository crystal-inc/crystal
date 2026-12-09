import type { BaseNode } from '../nodes/types';
import type { TokenValue, MaterializedTokenSet } from './types';
import { asPureReference, findReferences } from './source/references';
import { forEachSource } from './walk';
import { hasSource, hasParts } from './predicates';

/** Minimal canonical store surface consumed by `computeUsageIndex`. */
interface TokenStoreLike {
  getSets(): ReadonlyMap<string, MaterializedTokenSet>;
}

// --- Public types ---

export interface UsageLocation {
  // Exactly one of the following is set.
  node?: { pageId: string; nodeId: string; targetKey: string };
  token?: {
    setId: string;
    path: string;
    kind: 'reference' | 'expression' | 'composite-field';
  };
}

export interface UsageInfo {
  total: number;
  nodes: UsageLocation[];
  tokens: UsageLocation[];
  byCategory: {
    nodeCount: number;
    tokenRefCount: number;
    tokenExpressionCount: number;
    compositeFieldCount: number;
  };
}

// --- Reference extraction ---

/**
 * Extract every token path referenced by an TokenValue.
 * Walks source strings for references, composite parts, and modifier values.
 */
export function collectReferencedPaths(value: TokenValue): string[] {
  const out: string[] = [];
  forEachSource(value, (src) => out.push(...findReferences(src)));
  return out;
}

// --- Main index builder ---

/**
 * Classify the top-level kind of a token for usage categorization.
 */
function classifyTokenKind(
  value: TokenValue,
): 'reference' | 'expression' | 'composite-field' {
  if (hasSource(value)) {
    if (asPureReference(value.source) !== null) return 'reference';
    if (findReferences(value.source).length > 0) return 'expression';
    return 'composite-field';
  }
  if (hasParts(value)) return 'composite-field';
  return 'composite-field';
}

/**
 * Walks all nodes in every page of the graph AND all tokens in every set
 * of the store, builds a Map keyed by token path. O(nodes + tokens)
 * single pass.
 *
 * The `graph` parameter is optional — when omitted (and `pages` is also
 * omitted), only token-to-token usages are counted (useful during
 * serialization/import where the graph isn't yet available).
 */
export function computeUsageIndex(
  store: TokenStoreLike,
  graph?: { getAllNodes(): ReadonlyMap<string, BaseNode> } | null,
  pages?: Iterable<{
    id: string;
    graph: { getAllNodes(): ReadonlyMap<string, BaseNode> };
  }>,
): Map<string, UsageInfo> {
  const index = new Map<string, UsageInfo>();

  const ensure = (path: string): UsageInfo => {
    let info = index.get(path);
    if (!info) {
      info = {
        total: 0,
        nodes: [],
        tokens: [],
        byCategory: {
          nodeCount: 0,
          tokenRefCount: 0,
          tokenExpressionCount: 0,
          compositeFieldCount: 0,
        },
      };
      index.set(path, info);
    }
    return info;
  };

  // 1. Token-to-token references (every set)
  for (const set of store.getSets().values()) {
    for (const token of set.tokens.values()) {
      const varPath = token.path ?? token.name;
      const referenced = collectReferencedPaths(token.value);
      if (referenced.length === 0) continue;

      const kind = classifyTokenKind(token.value);

      for (const ref of referenced) {
        if (ref === varPath) continue; // don't count self-refs (cycle)
        const info = ensure(ref);
        info.tokens.push({
          token: { setId: set.id, path: varPath, kind },
        });
        if (kind === 'reference') info.byCategory.tokenRefCount++;
        else if (kind === 'expression') info.byCategory.tokenExpressionCount++;
        else info.byCategory.compositeFieldCount++;
        info.total++;
      }
    }
  }

  // 2. Node bindings (single-page or multi-page)
  const walkGraph = (
    pageId: string,
    g: { getAllNodes(): ReadonlyMap<string, BaseNode> },
  ): void => {
    for (const [, node] of g.getAllNodes()) {
      const sources = node.components.valueSources?.sources;
      if (!sources) continue;
      for (const [targetKey, entry] of Object.entries(sources)) {
        // A source string may reference 0..n token paths (a pure binding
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
