import type { ProgramDefinition } from '@repo/paint';
import {
  NATIVE_SCENE_RESOURCE_LIMITS,
  type NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import {
  referencedProgramIds,
  type ProgramRegistry,
} from '@repo/engine/programs';

export interface ScenePrograms {
  /** The definitions to carry, ordered by id, at most the bundle's program limit. */
  readonly programs: ProgramDefinition[];
  /** Defined programs past that limit: not carried, so they render as absent. */
  readonly omittedIds: string[];
  /** Referenced ids the registry holds no definition for: their usages draw nothing. */
  readonly undefinedIds: string[];
}

/**
 * The program definitions a snapshot's nodes refer to (`referencedProgramIds`),
 * read from the document's registry and ordered by id. A reference the registry
 * does not hold is listed in `undefinedIds`: the renderer treats an unresolved
 * program as absent, so the look reports it as not drawn. At most
 * `NATIVE_SCENE_RESOURCE_LIMITS.maxPrograms` definitions are carried (the
 * bundle refuses more), as the clipboard capture does; the rest are reported.
 */
export function collectScenePrograms(
  snapshot: NativeSceneSnapshotV4,
  registry: Pick<ProgramRegistry, 'get'>,
): ScenePrograms {
  const ids = referencedProgramIds(snapshot.nodes);
  const programs: ProgramDefinition[] = [];
  const omittedIds: string[] = [];
  const undefinedIds: string[] = [];
  for (const id of [...ids].sort()) {
    const definition = registry.get(id);
    if (!definition) {
      undefinedIds.push(id);
      continue;
    }
    if (programs.length < NATIVE_SCENE_RESOURCE_LIMITS.maxPrograms)
      programs.push(definition);
    else omittedIds.push(id);
  }
  return { programs, omittedIds, undefinedIds };
}
