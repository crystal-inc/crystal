import type { AnyVariableValue } from './types';
import { hasParts, hasSource } from './predicates';

/**
 * Visit every source string inside a variable value:
 *  - primitive `source`,
 *  - color modifier `value` and `color` strings,
 *  - composite `parts` (string-valued fields, recursing into arrays for boxShadow).
 *
 * Read-only — used by reference extraction (`usage.collectReferencedPaths`).
 */
export function forEachSource(value: AnyVariableValue, visit: (src: string) => void): void {
  if (hasSource(value)) {
    visit(value.source);
    const modifier = (value as { modifier?: { value?: unknown; color?: unknown } }).modifier;
    if (modifier && typeof modifier === 'object') {
      if (typeof modifier.value === 'string') visit(modifier.value);
      if (typeof modifier.color === 'string') visit(modifier.color);
    }
    return;
  }
  if (hasParts(value)) {
    visitParts((value as { parts: unknown }).parts, visit);
  }
}

function visitParts(parts: unknown, visit: (src: string) => void): void {
  if (parts === null || typeof parts !== 'object') return;
  if (Array.isArray(parts)) {
    for (const item of parts) visitParts(item, visit);
    return;
  }
  for (const [key, val] of Object.entries(parts as Record<string, unknown>)) {
    if (key === 'type') continue; // discriminant on boxShadow parts
    if (typeof val === 'string') visit(val);
  }
}

/**
 * Return a new value with every source string transformed. When `transform`
 * returns the same string for every input, the result is the same reference
 * as the input (identity-stable for cheap diffing).
 *
 * Used by reference rewriting on rename.
 */
export function mapSources(
  value: AnyVariableValue,
  transform: (src: string) => string,
): AnyVariableValue {
  if (hasSource(value)) {
    const newSource = transform(value.source);
    let changed = newSource !== value.source;
    let newModifier: unknown = (value as { modifier?: unknown }).modifier;
    const mod = newModifier;
    if (mod && typeof mod === 'object') {
      const m = mod as Record<string, unknown>;
      const next: Record<string, unknown> = { ...m };
      let modChanged = false;
      if (typeof m.value === 'string') {
        const v = transform(m.value);
        if (v !== m.value) { next.value = v; modChanged = true; }
      }
      if (typeof m.color === 'string') {
        const c = transform(m.color);
        if (c !== m.color) { next.color = c; modChanged = true; }
      }
      if (modChanged) { newModifier = next; changed = true; }
    }
    if (!changed) return value;
    const out = { ...(value as Record<string, unknown>), source: newSource } as Record<string, unknown>;
    if (newModifier !== (value as { modifier?: unknown }).modifier) out.modifier = newModifier;
    return out as AnyVariableValue;
  }

  if (hasParts(value)) {
    const parts = (value as { parts: unknown }).parts;
    const newParts = mapParts(parts, transform);
    if (newParts === parts) return value;
    return { ...(value as Record<string, unknown>), parts: newParts } as AnyVariableValue;
  }

  return value;
}

function mapParts(parts: unknown, transform: (src: string) => string): unknown {
  if (parts === null || typeof parts !== 'object') return parts;
  if (Array.isArray(parts)) {
    let changed = false;
    const next = parts.map((p) => {
      const r = mapParts(p, transform);
      if (r !== p) changed = true;
      return r;
    });
    return changed ? next : parts;
  }
  const obj = parts as Record<string, unknown>;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (k !== 'type' && typeof v === 'string') {
      const next = transform(v);
      if (next !== v) { out[k] = next; changed = true; continue; }
    }
    out[k] = v;
  }
  return changed ? out : parts;
}
