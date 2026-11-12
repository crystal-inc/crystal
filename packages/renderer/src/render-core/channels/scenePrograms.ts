// packages/renderer/src/render-core/channels/scenePrograms.ts
//
// The program definitions of ONE frozen scene, for a render-core that draws
// only that scene (a detached candidate session: the agent's `look`,
// candidate rendering). The live canvas follows a document's registry through
// `programPushChannel` instead; this is the same contract over a fixed list.
import type { ProgramDefinition } from '@repo/paint';
import type { CandidateRenderDiagnosticV1 } from '../candidateRenderContracts';
import type { SerializerPrograms } from '../delta/DeltaSerializerV2';
import { WireProgramIds } from '../delta/wireProgramIds';
import { encodeProgramDefinition } from './programDefinitionCodec';

/** One definition's registration payload, numbered as the serializer writes it. */
export interface SceneProgramRegistration {
  readonly programId: string;
  readonly payload: Uint8Array;
}

export interface ScenePrograms {
  /** What the scene's serializer encodes program usages against. */
  readonly serializer: SerializerPrograms;
  /**
   * Every definition's registration payload, in definition order. A host
   * registers each with its core before the scene's delta reaches it, and
   * reports a definition the core refuses with `programNotDrawnDiagnostic`.
   */
  readonly registrations: readonly SceneProgramRegistration[];
  dispose(): void;
}

export function createScenePrograms(
  definitions: readonly ProgramDefinition[],
): ScenePrograms {
  // Owner: this scene's session; one id per definition; disposed with it.
  const ids = new WireProgramIds();
  const byId = new Map(definitions.map((def) => [def.id, def] as const));
  const registrations = Object.freeze(
    definitions.map((def) =>
      Object.freeze({
        programId: def.id,
        payload: encodeProgramDefinition(def, ids.programIdFor(def.id)),
      }),
    ),
  );
  return {
    serializer: {
      definitions: {
        get: (id) => byId.get(id),
        // A frozen scene's definitions never change.
        subscribe: () => () => {},
      },
      ids,
    },
    registrations,
    dispose() {
      ids.dispose();
    },
  };
}

/**
 * The `feature` of a program render-core refused (a compile error, a reserved
 * knob, a refused shape): `program-not-drawn:<programId>:<reason>`. Every
 * usage of that program draws nothing in the candidate's pixels.
 */
export const PROGRAM_NOT_DRAWN_FEATURE = 'program-not-drawn';

/** The longest reason a program-not-drawn diagnostic carries, in code units. */
export const MAX_PROGRAM_NOT_DRAWN_REASON = 500;

/** The candidate diagnostic for a program render-core refused to register. */
export function programNotDrawnDiagnostic(
  programId: string,
  reason: string,
): CandidateRenderDiagnosticV1 {
  const bounded =
    reason.trim().slice(0, MAX_PROGRAM_NOT_DRAWN_REASON) ||
    'render-core refused the definition';
  return Object.freeze({
    kind: 'lossy-rendering',
    feature: `${PROGRAM_NOT_DRAWN_FEATURE}:${programId}:${bounded}`,
    nodeId: null,
  });
}
