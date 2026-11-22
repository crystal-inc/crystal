import type { BaseNode } from '@repo/engine/nodes';
import {
  programSourceHash,
  referencedProgramIds,
  type ProgramRegistry,
} from '@repo/engine/programs';
import { validateProgramDefinition, type ProgramDefinition } from '@repo/paint';
import { NATIVE_SCENE_RESOURCE_LIMITS } from '@repo/engine/serialization';
import { generateId } from '@repo/shared';

/**
 * Bring the program definitions a pasted forest names into the target file.
 *
 * Per program the copy names (decided by `programSourceHash`, i.e. by what it
 * DOES, never by its name):
 * - the target holds the same id with the same source → reuse it;
 * - the target holds the same source under another id → point the copy at it;
 * - the target holds the id with a DIFFERENT or unreadable source → mint a new
 *   id, carry the definition under it, and rewrite every usage in the forest;
 * - the target lacks the id → carry the definition as it was copied.
 *
 * A definition missing from the copy, or one `validateProgramDefinition`
 * refuses, is skipped: the usage pastes unchanged and renders nothing, as any
 * unresolved program does. Pure: `upserts` are written by the caller, inside
 * the paste's own atomic.
 */
export function materializeClipboardPrograms(
  nodes: readonly BaseNode[],
  captured: readonly ProgramDefinition[],
  target: Pick<ProgramRegistry, 'has' | 'get' | 'findBySourceHash'>,
): { nodes: readonly BaseNode[]; upserts: ProgramDefinition[] } {
  const capturedById = new Map(captured.map((def) => [def.id, def]));
  const upserts: ProgramDefinition[] = [];
  const plannedByHash = new Map<string, string>();
  const renamed = new Map<string, string>();
  let admitted = 0;
  for (const id of referencedProgramIds(nodes)) {
    const def = capturedById.get(id);
    if (!def) continue;
    if (admitted === NATIVE_SCENE_RESOURCE_LIMITS.maxPrograms) break;
    admitted++;
    if (!validateProgramDefinition(def).ok) continue;
    const hash = programSourceHash(def);
    const existing = target.get(id);
    if (existing && programSourceHash(existing) === hash) continue;
    const reuse = plannedByHash.get(hash) ?? target.findBySourceHash(hash)?.id;
    if (reuse !== undefined) {
      if (reuse !== id) renamed.set(id, reuse);
      continue;
    }
    const nextId =
      target.has(id) || upserts.some((d) => d.id === id) ? generateId() : id;
    upserts.push(nextId === id ? def : { ...def, id: nextId });
    plannedByHash.set(hash, nextId);
    if (nextId !== id) renamed.set(id, nextId);
  }
  if (renamed.size === 0) return { nodes, upserts };
  return {
    nodes: nodes.map((node) => renameNodePrograms(node, renamed)),
    upserts,
  };
}

function renameNodePrograms(
  node: BaseNode,
  renamed: ReadonlyMap<string, string>,
): BaseNode {
  const c = node.components;
  const fills = c.fills && renameUsages(c.fills.fills, renamed);
  const strokes = c.strokes && renameUsages(c.strokes.strokes, renamed);
  const effects = c.effects && renameUsages(c.effects.effects, renamed);
  const overrides =
    c.instanceOverrides &&
    renameUsages(c.instanceOverrides.properties, renamed);
  if (
    fills === c.fills?.fills &&
    strokes === c.strokes?.strokes &&
    effects === c.effects?.effects &&
    overrides === c.instanceOverrides?.properties
  )
    return node;
  return {
    ...node,
    components: {
      ...c,
      ...(c.fills && fills ? { fills: { ...c.fills, fills } } : {}),
      ...(c.strokes && strokes ? { strokes: { ...c.strokes, strokes } } : {}),
      ...(c.effects && effects ? { effects: { ...c.effects, effects } } : {}),
      ...(c.instanceOverrides && overrides
        ? {
            instanceOverrides: {
              ...c.instanceOverrides,
              properties: overrides,
            },
          }
        : {}),
    },
  };
}

/**
 * Rename every program usage (`{ type: 'program', programId }`) inside a
 * value, copying only the path to a renamed usage — the same usages
 * `referencedProgramIds` reads, override values included.
 */
function renameUsages<T>(value: T, renamed: ReadonlyMap<string, string>): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item: unknown) => {
      const renamedItem = renameUsages(item, renamed);
      if (renamedItem !== item) changed = true;
      return renamedItem;
    });
    return (changed ? next : value) as T;
  }
  const record = value as Record<string, unknown>;
  if (record.type === 'program' && typeof record.programId === 'string') {
    const nextId = renamed.get(record.programId);
    return (
      nextId === undefined ? value : { ...record, programId: nextId }
    ) as T;
  }
  let next: Record<string, unknown> | null = null;
  for (const [key, item] of Object.entries(record)) {
    const renamedItem = renameUsages(item, renamed);
    if (renamedItem !== item) (next ??= { ...record })[key] = renamedItem;
  }
  return (next ?? value) as T;
}
