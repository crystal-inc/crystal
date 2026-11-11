import type { ProgramDefinition } from '@repo/paint';
import type { NativeSceneSnapshotV4 } from '@repo/engine/serialization';
import type { ProgramRegistry } from '@repo/engine/programs';

/**
 * The program definitions a snapshot's fills, strokes and effects refer to,
 * read from the document's registry and ordered by id. A reference the registry
 * does not hold is skipped: the renderer treats an unresolved program as
 * absent, and the resource collector reports it as a missing resource.
 */
export function collectLookPrograms(
  snapshot: NativeSceneSnapshotV4,
  registry: Pick<ProgramRegistry, 'get'>,
): ProgramDefinition[] {
  const ids = new Set<string>();
  for (const node of snapshot.nodes) {
    for (const item of node.components.fills?.fills ?? [])
      if (item.paint.type === 'program') ids.add(item.paint.programId);
    for (const item of node.components.strokes?.strokes ?? [])
      if (item.paint.type === 'program') ids.add(item.paint.programId);
    for (const item of node.components.effects?.effects ?? [])
      if (item.type === 'program') ids.add(item.programId);
  }
  const definitions: ProgramDefinition[] = [];
  for (const id of [...ids].sort()) {
    const definition = registry.get(id);
    if (definition) definitions.push(definition);
  }
  return definitions;
}
