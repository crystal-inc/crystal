import { eventIterator, oc } from '@orpc/contract';
import { z } from 'zod';
import { AgentModelDiscoverySchema } from './discovery';
import {
  LocalAiAssignmentFenceSchema,
  LocalAiAssignmentStatusSchema,
  LocalAiDeviceFrameSchema,
  LocalAiIdSchema,
  LocalAiPublicationSchema,
} from './execution';

const counter = z.number().int().nonnegative().safe();
export const LOCAL_AI_BACKGROUND_PREVIEW = 'background-preview.v1';

/** The released client signs these opaque bytes without interpreting this field. */
export function advertisesLocalAiBackgroundPreview(bytes: string): boolean {
  try {
    const challenge: unknown = JSON.parse(atob(bytes));
    return (
      typeof challenge === 'object' &&
      challenge !== null &&
      'backgroundPreview' in challenge &&
      challenge.backgroundPreview === LOCAL_AI_BACKGROUND_PREVIEW
    );
  } catch {
    return false;
  }
}

export const LocalAiConnectInputSchema = z
  .object({
    version: z.literal(1),
    deviceId: LocalAiIdSchema,
    publicKey: z.string().min(1).max(1024),
    challengeId: LocalAiIdSchema,
    signature: z.string().min(1).max(1024),
    discovery: AgentModelDiscoverySchema,
    lastAcknowledgedCursor: counter,
    backgroundPreview: z.literal(LOCAL_AI_BACKGROUND_PREVIEW).optional(),
  })
  .strict();
export type LocalAiConnectInput = z.infer<typeof LocalAiConnectInputSchema>;
const device = { deviceId: LocalAiIdSchema, connectionId: LocalAiIdSchema };
export const localAiDiscoveryContract = {
  updateDiscovery: oc
    .input(
      z
        .object({
          ...device,
          revision: z.number().int().positive().safe(),
          discovery: AgentModelDiscoverySchema,
        })
        .strict(),
    )
    .output(z.boolean()),
};
export const localAiContract = {
  ...localAiDiscoveryContract,
  deviceChallenge: oc
    .input(
      z
        .object({
          deviceId: LocalAiIdSchema,
          publicKey: z.string().min(1).max(1024),
        })
        .strict(),
    )
    .output(
      z
        .object({
          challengeId: LocalAiIdSchema,
          bytes: z.string().min(1).max(8192),
          expiresAtMs: counter,
        })
        .strict(),
    ),
  connect: oc
    .input(LocalAiConnectInputSchema)
    .output(eventIterator(LocalAiDeviceFrameSchema)),
  claim: oc
    .input(LocalAiAssignmentFenceSchema)
    .output(LocalAiAssignmentStatusSchema),
  started: oc
    .input(LocalAiAssignmentFenceSchema)
    .output(LocalAiAssignmentStatusSchema),
  executionFailed: oc
    .input(LocalAiAssignmentFenceSchema)
    .output(LocalAiAssignmentStatusSchema),
  publish: oc
    .input(LocalAiPublicationSchema)
    .output(z.object({ lastSequence: counter }).strict()),
  assignmentStatus: oc
    .input(
      z
        .object({
          assignmentId: LocalAiIdSchema,
          connectionId: LocalAiIdSchema,
        })
        .strict(),
    )
    .output(
      z
        .object({
          status: LocalAiAssignmentStatusSchema,
          fence: LocalAiAssignmentFenceSchema,
        })
        .strict()
        .nullable(),
    ),
  disconnect: oc
    .input(z.object({ connectionId: LocalAiIdSchema }).strict())
    .output(z.boolean()),
};
