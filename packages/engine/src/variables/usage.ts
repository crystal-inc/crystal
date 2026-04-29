import type { BaseNode } from '../nodes/types';
import type { AnyToken, VariableSet } from './types';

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

// Matches `{dot.path}` — dots, underscores, hyphens, and digits are
// allowed in segments (must start with a letter/underscore).
const REF_IN_SOURCE_RE = /\{([^}]+)\}/g;

// Also matches `$dot.path` syntax in expression strings
const DOLLAR_REF_RE = /\$([A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*)/g;

function extractSourceRefs(src: string): string[] {
  const paths: string[] = [];
  for (const match of src.matchAll(REF_IN_SOURCE_RE)) {
    paths.push(match[1]!.trim());
  }
  for (const match of src.matchAll(DOLLAR_REF_RE)) {
    paths.push(match[1]!.trim());
  }
  return paths;
}

/**
 * Extract every variable path referenced by an AnyToken.
 * Walks source strings for references, composite parts, and modifier values.
 */
export function collectReferencedPaths(token: unknown): string[] {
  const out: string[] = [];
  walk(token);
  return out;

  function walkSource(src: string): void {
    out.push(...extractSourceRefs(src));
  }

  function walk(v: unknown): void {
    if (v === null || typeof v !== 'object') return;

    const obj = v as Record<string, unknown>;

    // New Token shape: has `type` and either `source` or `parts`
    if ('type' in obj && typeof obj.type === 'string') {
      // Primitive token: { type, source, modifier? }
      if ('source' in obj && typeof obj.source === 'string') {
        walkSource(obj.source);
        // Walk modifier if present (only color tokens have modifiers)
        if ('modifier' in obj && obj.modifier && typeof obj.modifier === 'object') {
          const mod = obj.modifier as Record<string, unknown>;
          // modifier.value is the amount source string
          if (typeof mod.value === 'string') walkSource(mod.value);
          // modifier.color (for mix) is also a source string
          if (typeof mod.color === 'string') walkSource(mod.color);
        }
        return;
      }
      // Composite token: { type, parts } or { type, source }
      if ('parts' in obj && obj.parts) {
        walkParts(obj.parts);
        return;
      }
      return;
    }

    // Legacy TypedValue shape: has `kind` — kept for backward compat during
    // transition period (usage.ts is called from web app which may pass old values)
    if ('kind' in obj && typeof obj.kind === 'string') {
      const kind = obj.kind;
      switch (kind) {
        case 'raw':
          walk(obj.value);
          return;
        case 'reference':
          if (typeof obj.path === 'string') out.push(obj.path);
          return;
        case 'expression':
          if (typeof obj.expr === 'string') {
            out.push(...extractSourceRefs(obj.expr));
          }
          return;
        case 'modifier':
          walk(obj.base);
          walk(obj.mixWith);
          return;
        default:
          return;
      }
    }

    // Plain object / array — walk children
    if (Array.isArray(v)) {
      for (const item of v) walk(item);
      return;
    }
    for (const key of Object.keys(obj)) {
      walk(obj[key]);
    }
  }

  function walkParts(parts: unknown): void {
    if (!parts || typeof parts !== 'object') return;
    if (Array.isArray(parts)) {
      for (const part of parts) walkParts(part);
      return;
    }
    const obj = parts as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      // Skip the `type` discriminant field ('dropShadow'/'innerShadow')
      if (key === 'type') continue;
      const val = obj[key];
      if (typeof val === 'string') walkSource(val);
    }
  }
}

// --- Main index builder ---

/**
 * Classify the top-level kind of a token for usage categorization.
 */
function classifyTokenKind(token: unknown): 'reference' | 'expression' | 'composite-field' {
  if (!token || typeof token !== 'object') return 'composite-field';
  const obj = token as Record<string, unknown>;

  // New Token shape
  if ('type' in obj && 'source' in obj && typeof obj.source === 'string') {
    const src = obj.source.trim();
    if (/^\{[^}]+\}$/.test(src)) return 'reference';
    if (/\{/.test(src) || /\$/.test(src)) return 'expression';
    return 'composite-field';
  }
  if ('type' in obj && 'parts' in obj) return 'composite-field';

  // Legacy TypedValue shape
  if ('kind' in obj) {
    const kind = obj.kind;
    if (kind === 'reference') return 'reference';
    if (kind === 'expression') return 'expression';
    return 'composite-field';
  }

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
