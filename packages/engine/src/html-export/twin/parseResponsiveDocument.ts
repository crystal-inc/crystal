import type { ResponsiveDocument } from '../responsiveModel';

/** Thrown inside the parser only; never escapes it. */
const INVALID = Symbol('invalid');

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw INVALID;
  return value as Record<string, unknown>;
}

function finite(value: unknown): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw INVALID;
}

function strings(value: unknown): void {
  if (!Array.isArray(value)) throw INVALID;
  for (const item of value as unknown[])
    if (typeof item !== 'string') throw INVALID;
}

function optionalRecord(value: unknown): void {
  if (value !== undefined) record(value);
}

function checkNode(value: unknown): void {
  const node = record(value);
  if (typeof node.key !== 'string') throw INVALID;
  const source = record(node.source);
  finite(source.x);
  finite(source.y);
  finite(source.width);
  finite(source.height);
  if (source.rotation !== undefined) finite(source.rotation);
  const affine = record(node.affine);
  for (const field of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const)
    finite(affine[field]);
  strings(node.children);
  const constraints = record(node.constraints);
  if (
    typeof constraints.horizontal !== 'string' ||
    typeof constraints.vertical !== 'string'
  )
    throw INVALID;
  if (typeof node.constrainsChildren !== 'boolean') throw INVALID;
  // Produced by this exporter and consumed as such: shape only.
  optionalRecord(node.flex);
  optionalRecord(node.item);
  optionalRecord(node.text);
  optionalRecord(node.paint);
}

/**
 * `value` itself when it has the shape of a responsive layout model the
 * runtime can solve, else null. Total: never throws, whatever `value` is.
 */
export function parseResponsiveDocument(
  value: unknown,
): ResponsiveDocument | null {
  try {
    const model = record(value);
    strings(model.roots);
    finite(model.width);
    finite(model.height);
    const nodes = model.nodes;
    if (!Array.isArray(nodes)) throw INVALID;
    for (const node of nodes as unknown[]) checkNode(node);
    return value as ResponsiveDocument;
  } catch {
    return null;
  }
}
