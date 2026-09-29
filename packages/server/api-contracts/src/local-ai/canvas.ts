import { z } from 'zod';
import {
  CanvasRootAuthoringRequestSchema,
  RootAuthoringDecisionSchema,
  SpecializedWorkInvocationCapabilitySchema,
  SpecializedWorkInvocationIdSchema,
  SpecializedWorkInvocationRequestSchema,
} from '../specialized-work/contract';
import { LocalAiIdSchema } from './id';

const device = {
  deviceId: LocalAiIdSchema,
  connectionId: LocalAiIdSchema,
  capability: SpecializedWorkInvocationCapabilitySchema,
};
const workUnitId = z.string().min(1).max(512);
const step = z.number().int().min(0).safe();
const promptHash = z.string().min(1).max(128);

/** Only the five child-facing canvas operations cross the authenticated device bridge. */
export const LocalAiCanvasRequestSchema = z.discriminatedUnion('operation', [
  z
    .object({
      ...device,
      operation: z.literal('invoke'),
      request: SpecializedWorkInvocationRequestSchema,
    })
    .strict(),
  z
    .object({
      ...device,
      operation: z.literal('beginRootAuthoring'),
      request: CanvasRootAuthoringRequestSchema,
    })
    .strict(),
  z
    .object({
      ...device,
      operation: z.literal('nextRootAuthoringTurn'),
      invocationId: SpecializedWorkInvocationIdSchema,
    })
    .strict(),
  z
    .object({
      ...device,
      operation: z.literal('submitRootAuthoringDecision'),
      invocationId: SpecializedWorkInvocationIdSchema,
      workUnitId,
      step,
      promptHash,
      decision: RootAuthoringDecisionSchema,
    })
    .strict(),
  z
    .object({
      ...device,
      operation: z.literal('rootAuthoringImage'),
      invocationId: SpecializedWorkInvocationIdSchema,
      workUnitId,
      step,
      promptHash,
    })
    .strict(),
]);
export type LocalAiCanvasRequest = z.infer<typeof LocalAiCanvasRequestSchema>;
