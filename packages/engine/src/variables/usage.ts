import type { BaseNode } from '../nodes/types';
import type { VariableSet } from './types';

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

// --- Expression reference extraction ---

// Matches `{dot.path}` OR `$dot.path` — dots, underscores, hyphens, and digits are
// allowed in segments (must start with a letter/underscore).
const REF_REGEX = /\{([^}]+)\}|\$([A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*)/g;

function extractExprRefs(expr: string): string[] {
  const paths: string[] = [];
  for (const match of expr.matchAll(REF_REGEX)) {
    paths.push((match[1] ?? match[2]!).trim());
  }
  return paths;
}

// --- TypedValue walker ---

/**
 * Extract every variable path referenced by a single TypedValue.
 * Recurses into composite values. Pure, graph-agnostic.
 */
export function collectReferencedPaths(value: unknown): string[] {
  const out: string[] = [];
  walk(value);
  return out;

  function walk(v: unknown): void {
    if (v === null || typeof v !== 'object') return;

    // TypedValue shapes — dispatch by `kind`.
    if ('kind' in v) {
      const tv = v as {
        kind: string;
        path?: string;
        expr?: string;
        base?: unknown;
        mixWith?: unknown;
        value?: unknown;
      };
      switch (tv.kind) {
        case 'raw':
          walk(tv.value);
          return;
        case 'reference':
          if (tv.path) out.push(tv.path);
          return;
        case 'expression':
          if (tv.expr) out.push(...extractExprRefs(tv.expr));
          return;
        case 'modifier':
          // Phase 5 addition — walk base + optional mixWith colour TypedValues.
          walk(tv.base);
          walk(tv.mixWith);
          return;
        default:
          // Unknown kind — ignore. Forward-compatible hook for new TypedValue
          // variants introduced by later phases.
          return;
      }
    }

    // Plain object / array — walk children to reach nested TypedValues
    // (composite sub-fields, gradient stops, composition entries).
    if (Array.isArray(v)) {
      for (const item of v) walk(item);
      return;
    }
    for (const key of Object.keys(v)) {
      walk((v as Record<string, unknown>)[key]);
    }
  }
}

// --- Main index builder ---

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
      // Classify based on where we found the ref — straight reference vs
      // nested (expression / composite).
      const topKind = (variable.value as { kind?: string } | undefined)?.kind;
      const kind: 'reference' | 'expression' | 'composite-field' =
        topKind === 'reference' ? 'reference' :
        topKind === 'expression' ? 'expression' :
        'composite-field';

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
      const bindings = node.components.variableBindings?.bindings;
      if (!bindings) continue;
      for (const [targetKey, binding] of Object.entries(bindings)) {
        const info = ensure(binding.variablePath);
        info.nodes.push({ node: { pageId, nodeId: node.id, targetKey } });
        info.byCategory.nodeCount++;
        info.total++;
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
