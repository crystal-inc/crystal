import type { ProgramDefinition } from '@repo/paint';
import { canonicalizeValue } from './numbers';
import type { CrystalAttrValue, CrystalDocument, CrystalNode } from './types';

/**
 * A definition as the format holds it: every number at the format's 4 decimals,
 * object keys in canonical order, and no `undefined` members — what `print`
 * writes and `parse` reads back, so `parse(print(doc))` is `doc`.
 */
export function canonicalProgramDefinition(def: ProgramDefinition): ProgramDefinition {
  const canonical: Record<string, unknown> = {
    id: def.id,
    name: def.name,
    role: def.role,
    source: def.source,
    inputs: canonicalizeValue(JSON.parse(JSON.stringify(def.inputs)) as CrystalAttrValue),
  };
  if (def.pass !== undefined) {
    canonical.pass = { source: def.pass.source, resolutionScale: canonicalizeValue(def.pass.resolutionScale) };
  }
  if (def.bleed !== undefined) canonical.bleed = canonicalizeValue(def.bleed);
  return canonical as unknown as ProgramDefinition;
}

/** A document's programs keyed by id, in id order. */
export function programsById(defs: Iterable<ProgramDefinition>): ReadonlyMap<string, ProgramDefinition> {
  const sorted = [...defs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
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
  if (record.type === 'program' && typeof record.programId === 'string') into.add(record.programId);
  for (const item of Object.values(record)) collectProgramIds(item, into);
}

/** The program ids a node's fills, strokes, effects and text-range paints use. */
export function nodeProgramIds(node: CrystalNode, into: Set<string> = new Set()): Set<string> {
  collectProgramIds(node.attrs, into);
  if (node.text !== null) collectProgramIds(node.text, into);
  return into;
}

/** The ids, among `doc.programs`, that the given nodes use, in id order. */
export function programsUsedBy(doc: CrystalDocument, nodeIds: Iterable<string>): string[] {
  const used = new Set<string>();
  for (const id of nodeIds) {
    const node = doc.nodes.get(id);
    if (node) nodeProgramIds(node, used);
  }
  return [...doc.programs.keys()].filter((id) => used.has(id));
}
