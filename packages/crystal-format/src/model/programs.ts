import type { ProgramDefinition } from '@repo/paint';
import { canonicalizeValue } from './numbers';
import type { CrystalAttrValue, CrystalNode } from './types';

/** The smallest `pass.resolutionScale` the format's 4 decimals can state. */
export const MIN_RESOLUTION_SCALE = 0.0001;

/**
 * A definition as the format holds it: every number at the format's 4 decimals,
 * object keys in canonical order, and no `undefined` members — what `print`
 * writes and `parse` reads back, so `parse(print(doc))` is `doc`.
 *
 * Rounding keeps a valid definition valid. It is monotonic, so number inputs keep
 * `min <= default <= max` and a choice default still equals one of its (equally rounded)
 * option values; the one bound rounding can break is `pass.resolutionScale > 0`, which is
 * clamped to {@link MIN_RESOLUTION_SCALE}. Pinned by `__tests__/text/programsSection.test.ts`.
 */
export function canonicalProgramDefinition(
  def: ProgramDefinition,
): ProgramDefinition {
  const canonical: Record<string, unknown> = {
    id: def.id,
    name: def.name,
    role: def.role,
    source: def.source,
    inputs: canonicalizeValue(
      JSON.parse(JSON.stringify(def.inputs)) as CrystalAttrValue,
    ),
  };
  if (def.pass !== undefined) {
    // `resolutionScale` lies in (0, 1]: a scale below the format's precision would round
    // to 0, so it is clamped to the smallest one the format can state.
    const scale = canonicalizeValue(def.pass.resolutionScale) as number;
    canonical.pass = {
      source: def.pass.source,
      resolutionScale: Math.max(MIN_RESOLUTION_SCALE, scale),
    };
  }
  if (def.bleed !== undefined) canonical.bleed = canonicalizeValue(def.bleed);
  return canonical as unknown as ProgramDefinition;
}

/** A document's programs keyed by id, in id order. */
export function programsById(
  defs: Iterable<ProgramDefinition>,
): ReadonlyMap<string, ProgramDefinition> {
  const sorted = [...defs].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  return new Map(sorted.map((def) => [def.id, def]));
}

/** Adds every `programId` a program paint or program effect inside `value` names. */
export function collectProgramIds(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectProgramIds(item, into);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  if (record.type === 'program' && typeof record.programId === 'string')
    into.add(record.programId);
  for (const item of Object.values(record)) collectProgramIds(item, into);
}

/** The program ids a node's fills, strokes, effects and text-range paints use. */
export function nodeProgramIds(
  node: CrystalNode,
  into: Set<string> = new Set(),
): Set<string> {
  collectProgramIds(node.attrs, into);
  if (node.text !== null) collectProgramIds(node.text, into);
  return into;
}
