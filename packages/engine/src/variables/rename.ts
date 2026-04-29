/**
 * Pure helpers for renaming a variable and rewriting references to it. The
 * `VariableStore.renameVariable` method only moves the entry within its set —
 * rewriting references across other variables and node bindings lives in the
 * consumer layer (e.g. `apps/web/.../renameConsumers.ts`) because it needs to
 * wrap the whole rewrite in a single labeled undo transaction.
 */

import type { AnyToken } from './types';

/**
 * Report returned by a rename-with-consumers operation.
 */
export interface RemapReport {
  oldPath: string;
  newPath: string;
  /** Dot-paths of variables whose Token was rewritten. */
  variablesUpdated: string[];
  /** Node IDs whose `variableBindings` component was rewritten. */
  nodesUpdated: string[];
  /** True when newPath already existed in the same set — rename is aborted. */
  conflict: boolean;
}

/**
 * Rewrite every reference to `oldPath` into `newPath` within an AnyToken's
 * source strings (and composite parts and modifier value/color strings).
 *
 * Returns a new token object if any reference was changed, or the same
 * object reference if nothing changed (identity-stable for cheap diffing).
 */
export function rewriteRefsInToken(token: AnyToken, oldPath: string, newPath: string): AnyToken {
  const result = rewriteInValue(token, oldPath, newPath);
  return result as AnyToken;
}

/**
 * Rewrite references within any token-shaped value (recurses into parts,
 * modifier.value, modifier.color). Used by `rewriteRefsInToken` and also
 * callable directly when the caller doesn't know the static type.
 */
export function rewriteRefsInTypedValue(value: unknown, oldPath: string, newPath: string): unknown {
  return rewriteInValue(value, oldPath, newPath);
}

function rewriteInValue(value: unknown, oldPath: string, newPath: string): unknown {
  if (value === null || typeof value !== 'object') return value;

  const obj = value as Record<string, unknown>;

  // New Token shape: has `type` string
  if ('type' in obj && typeof obj.type === 'string') {
    // Primitive token: { type, source, modifier? }
    if ('source' in obj && typeof obj.source === 'string') {
      const newSource = rewriteExpression(obj.source, oldPath, newPath);
      let changed = newSource !== obj.source;
      let newModifier = obj.modifier;
      if (obj.modifier && typeof obj.modifier === 'object') {
        newModifier = rewriteModifier(obj.modifier as Record<string, unknown>, oldPath, newPath);
        if (newModifier !== obj.modifier) changed = true;
      }
      if (!changed) return value;
      return { ...obj, source: newSource, ...(newModifier !== obj.modifier ? { modifier: newModifier } : {}) };
    }
    // Composite token: { type, parts } or { type, source }
    if ('parts' in obj && obj.parts) {
      const newParts = rewriteParts(obj.parts, oldPath, newPath);
      if (newParts === obj.parts) return value;
      return { ...obj, parts: newParts };
    }
    return value;
  }

  // Legacy TypedValue shape: has `kind`
  if ('kind' in obj && typeof obj.kind === 'string') {
    const tv = obj;
    switch (tv.kind) {
      case 'raw': {
        const next = rewriteInValue(tv.value, oldPath, newPath);
        return next === tv.value ? tv : { ...tv, value: next };
      }
      case 'reference':
        return tv.path === oldPath ? { ...tv, path: newPath } : tv;
      case 'expression': {
        const nextExpr = rewriteExpression(tv.expr as string, oldPath, newPath);
        return nextExpr === tv.expr ? tv : { ...tv, expr: nextExpr };
      }
      case 'modifier': {
        const base = rewriteInValue(tv.base, oldPath, newPath);
        const mixWith = rewriteInValue(tv.mixWith, oldPath, newPath);
        return base === tv.base && mixWith === tv.mixWith ? tv : { ...tv, base, mixWith };
      }
      default:
        return tv;
    }
  }

  // Plain array
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((v) => {
      const r = rewriteInValue(v, oldPath, newPath);
      if (r !== v) changed = true;
      return r;
    });
    return changed ? next : value;
  }

  // Plain object — walk children
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(obj)) {
    const prev = obj[k];
    const next = rewriteInValue(prev, oldPath, newPath);
    if (next !== prev) changed = true;
    out[k] = next;
  }
  return changed ? out : value;
}

function rewriteModifier(
  mod: Record<string, unknown>,
  oldPath: string,
  newPath: string,
): Record<string, unknown> {
  let changed = false;
  const result = { ...mod };
  if (typeof mod.value === 'string') {
    const next = rewriteExpression(mod.value, oldPath, newPath);
    if (next !== mod.value) { result.value = next; changed = true; }
  }
  if (typeof mod.color === 'string') {
    const next = rewriteExpression(mod.color, oldPath, newPath);
    if (next !== mod.color) { result.color = next; changed = true; }
  }
  return changed ? result : mod;
}

function rewriteParts(parts: unknown, oldPath: string, newPath: string): unknown {
  if (!parts || typeof parts !== 'object') return parts;
  if (Array.isArray(parts)) {
    let changed = false;
    const next = parts.map((p) => {
      const r = rewriteParts(p, oldPath, newPath);
      if (r !== p) changed = true;
      return r;
    });
    return changed ? next : parts;
  }
  const obj = parts as Record<string, unknown>;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(obj)) {
    const prev = obj[k];
    if (typeof prev === 'string') {
      const next = rewriteExpression(prev, oldPath, newPath);
      if (next !== prev) { out[k] = next; changed = true; continue; }
    }
    out[k] = prev;
  }
  return changed ? out : parts;
}

export function rewriteExpression(expr: string, oldPath: string, newPath: string): string {
  const escaped = oldPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return expr
    .replace(new RegExp(`\\{${escaped}\\}`, 'g'), `{${newPath}}`)
    .replace(new RegExp(`\\$${escaped}(?=\\W|$)`, 'g'), `$${newPath}`);
}
