import { z } from 'zod';
import {
  decodeNativeSceneResourceBundle,
  parseNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { IdSchema, Sha256Schema } from './identity';

export const RUN_DECISION_SCENE_SCHEMA_ID =
  'design-agent.decision-scene.v1' as const;
export const RunDecisionSceneSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: IdSchema,
    candidateId: IdSchema,
    candidateHash: Sha256Schema,
    snapshot: z.unknown().transform(parseNativeSceneSnapshot),
    resources: z
      .unknown()
      .transform((value) => decodeNativeSceneResourceBundle(value)),
  })
  .strict();
export type RunDecisionSceneV1 = z.infer<typeof RunDecisionSceneSchema>;
