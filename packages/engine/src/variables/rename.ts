/**
 * Pure helpers for renaming a variable and rewriting references to it. The
 * `VariableStore.renameVariable` method only moves the entry within its set —
 * rewriting references across other variables and node bindings lives in the
 * consumer layer (e.g. `apps/web/.../renameConsumers.ts`) because it needs to
 * wrap the whole rewrite in a single labeled undo transaction.
 */

/**
 * Report returned by a rename-with-consumers operation.
 */
export interface RemapReport {
  oldPath: string;
  newPath: string;
  /** Dot-paths of variables whose TypedValue was rewritten. */
  variablesUpdated: string[];
  /** Node IDs whose `variableBindings` component was rewritten. */
  nodesUpdated: string[];
  /** True when newPath already existed in the same set — rename is aborted. */
  conflict: boolean;
}

/**
 * Deep-clone a TypedValue (or any plain object/array), rewriting every
 * reference to `oldPath` into `newPath`. Handles raw/reference/expression/
 * modifier kinds, recurses into composite sub-fields and arrays.
 */
export function rewriteRefsInTypedValue(value: unknown, oldPath: string, newPath: string): unknown {
  if (value === null || typeof value !== 'object') return value;
  if ('kind' in value) {
    const tv = value as Record<string, unknown> & { kind: string };
    switch (tv.kind) {
      case 'raw': {
        const next = rewriteRefsInTypedValue(tv.value, oldPath, newPath);
        return next === tv.value ? tv : { ...tv, value: next };
      }
      case 'reference':
        return tv.path === oldPath ? { ...tv, path: newPath } : tv;
      case 'expression': {
        const nextExpr = rewriteExpression(tv.expr as string, oldPath, newPath);
        return nextExpr === tv.expr ? tv : { ...tv, expr: nextExpr };
      }
      case 'modifier': {
        const base = rewriteRefsInTypedValue(tv.base, oldPath, newPath);
        const mixWith = rewriteRefsInTypedValue(tv.mixWith, oldPath, newPath);
        return base === tv.base && mixWith === tv.mixWith ? tv : { ...tv, base, mixWith };
      }
      default:
        return tv;
    }
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((v) => {
      const r = rewriteRefsInTypedValue(v, oldPath, newPath);
      if (r !== v) changed = true;
      return r;
    });
    return changed ? next : value;
  }
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(value)) {
    const prev = (value as Record<string, unknown>)[k];
    const next = rewriteRefsInTypedValue(prev, oldPath, newPath);
    if (next !== prev) changed = true;
    out[k] = next;
  }
  return changed ? out : value;
}

export function rewriteExpression(expr: string, oldPath: string, newPath: string): string {
  const escaped = oldPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return expr
    .replace(new RegExp(`\\{${escaped}\\}`, 'g'), `{${newPath}}`)
    .replace(new RegExp(`\\$${escaped}(?=\\W|$)`, 'g'), `$${newPath}`);
}
