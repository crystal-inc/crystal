import type { ProgramDefinition } from '@repo/paint';
import type { NativeSceneSnapshotV4 } from '@repo/engine/serialization';
import {
  referencedProgramIds,
  type ProgramRegistry,
} from '@repo/engine/programs';

/**
 * The program definitions a snapshot's nodes refer to (`referencedProgramIds`),
 * read from the document's registry and ordered by id. A reference the registry
 * does not hold is skipped: the renderer treats an unresolved program as
 * absent, and the resource collector reports it as a missing resource.
 */
export function collectLookPrograms(
  snapshot: NativeSceneSnapshotV4,
  registry: Pick<ProgramRegistry, 'get'>,
): ProgramDefinition[] {
  const ids = referencedProgramIds(snapshot.nodes);
  const definitions: ProgramDefinition[] = [];
  for (const id of [...ids].sort()) {
    const definition = registry.get(id);
    if (definition) definitions.push(definition);
  }
  return definitions;
}
