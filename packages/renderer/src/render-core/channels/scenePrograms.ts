// packages/renderer/src/render-core/channels/scenePrograms.ts
//
// The program definitions of ONE frozen scene, for a render-core that draws
// only that scene (a detached candidate session: the agent's `look`,
// candidate rendering). The live canvas follows a document's registry through
// `programPushChannel` instead; this is the same contract over a fixed list.
import type { ProgramDefinition } from '@repo/paint';
import type { SerializerPrograms } from '../delta/DeltaSerializerV2';
import { WireProgramIds } from '../delta/wireProgramIds';
import type { RenderCoreHost } from '../RenderCoreHost';
import { encodeProgramDefinition } from './programDefinitionCodec';

export interface ScenePrograms {
  /** What the scene's serializer encodes program usages against. */
  readonly serializer: SerializerPrograms;
  /**
   * Register every definition with `core`, under the numbers `serializer`
   * writes. Call before the scene's delta reaches `core`. A host without
   * program registration draws no program usage.
   */
  registerAll(core: Pick<RenderCoreHost, 'registerProgram'>): void;
  dispose(): void;
}

export function createScenePrograms(
  definitions: readonly ProgramDefinition[],
): ScenePrograms {
  // Owner: this scene's session; one id per definition; disposed with it.
  const ids = new WireProgramIds();
  const byId = new Map(definitions.map((def) => [def.id, def] as const));
  return {
    serializer: {
      definitions: {
        get: (id) => byId.get(id),
        // A frozen scene's definitions never change.
        subscribe: () => () => {},
      },
      ids,
    },
    registerAll(core) {
      if (!core.registerProgram) return;
      for (const def of definitions)
        core.registerProgram(
          encodeProgramDefinition(def, ids.programIdFor(def.id)),
        );
    },
    dispose() {
      ids.dispose();
    },
  };
}
