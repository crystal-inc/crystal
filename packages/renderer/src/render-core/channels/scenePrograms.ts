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
 * knob, a refused shape) starts with `program-not-drawn:` and is followed by
 * `JSON.stringify({ programId, reason })`: both may hold any character, `:`
 * and quotes included, so only JSON keeps them apart. Every usage of that
 * program draws nothing in the candidate's pixels. This module is the one
 * owner of the format: build it with `programNotDrawnDiagnostic`, read it
 * with `parseProgramNotDrawn`.
 */
export const PROGRAM_NOT_DRAWN_FEATURE = 'program-not-drawn';

const PROGRAM_NOT_DRAWN_PREFIX = `${PROGRAM_NOT_DRAWN_FEATURE}:`;
const PROGRAM_RENDER_PREFIX = 'program-render:';

/** A bounded render-core message produced while painting, which may describe a degraded draw. */
export interface ProgramRenderMessage {
  readonly wireId: number;
  readonly message: string;
}

/** Preserve painter messages without claiming that a warning means every usage was omitted. */
export function programRenderDiagnostics(
  registrations: readonly SceneProgramRegistration[],
  messages: readonly ProgramRenderMessage[],
): CandidateRenderDiagnosticV1[] {
  const ids = new Map(
    registrations.map(({ programId, payload }) => [
      new DataView(
        payload.buffer,
        payload.byteOffset,
        payload.byteLength,
      ).getUint32(0, true),
      programId,
    ]),
  );
  return messages.slice(0, 64).flatMap(({ wireId, message }) => {
    const programId = ids.get(wireId);
    const reason = message.trim().slice(0, MAX_PROGRAM_NOT_DRAWN_REASON);
    return programId === undefined || !reason
      ? []
      : [
          {
            kind: 'lossy-rendering' as const,
            feature:
              PROGRAM_RENDER_PREFIX + JSON.stringify({ programId, reason }),
            nodeId: null,
          },
        ];
  });
}

/** The longest reason a program-not-drawn diagnostic carries, in code units. */
export const MAX_PROGRAM_NOT_DRAWN_REASON = 500;

/**
 * The reason a usage of a program id the document defines nowhere is reported
 * with: render-core never sees such a program, so no host can refuse it.
 */
export const PROGRAM_NO_DEFINITION_REASON = 'no definition';

/** A program the candidate's render-core did not draw, and why. */
export interface ProgramNotDrawn {
  readonly programId: string;
  readonly reason: string;
}

/**
 * A program render-core refused, stated once: its reason trimmed and bounded
 * to `MAX_PROGRAM_NOT_DRAWN_REASON` code units, or a generic reason when the
 * core gave none. Every host reporting a refusal goes through this.
 */
export function programNotDrawn(
  programId: string,
  reason: string,
): ProgramNotDrawn {
  return Object.freeze({
    programId,
    reason:
      reason.trim().slice(0, MAX_PROGRAM_NOT_DRAWN_REASON) ||
      'render-core refused the definition',
  });
}

/** The candidate diagnostic for a program render-core refused to register. */
export function programNotDrawnDiagnostic(
  programId: string,
  reason: string,
): CandidateRenderDiagnosticV1 {
  return Object.freeze({
    kind: 'lossy-rendering',
    feature:
      PROGRAM_NOT_DRAWN_PREFIX +
      JSON.stringify(programNotDrawn(programId, reason)),
    nodeId: null,
  });
}

/**
 * The program and reason a `programNotDrawnDiagnostic` feature names, or
 * `null` for any other feature (including a malformed one).
 */
export function parseProgramNotDrawn(feature: string): ProgramNotDrawn | null {
  return parseProgramDiagnostic(feature, PROGRAM_NOT_DRAWN_PREFIX);
}

/** A painter warning has its own feature: it does not prove the program was absent. */
export function parseProgramRenderDiagnostic(
  feature: string,
): ProgramNotDrawn | null {
  return parseProgramDiagnostic(feature, PROGRAM_RENDER_PREFIX);
}

function parseProgramDiagnostic(
  feature: string,
  prefix: string,
): ProgramNotDrawn | null {
  if (!feature.startsWith(prefix)) return null;
  let value: unknown;
  try {
    value = JSON.parse(feature.slice(prefix.length));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const keys = Object.keys(value).sort();
  if (keys.length !== 2 || keys[0] !== 'programId' || keys[1] !== 'reason') {
    return null;
  }
  const { programId, reason } = value as Record<string, unknown>;
  if (typeof programId !== 'string' || typeof reason !== 'string') return null;
  return Object.freeze({ programId, reason });
}
