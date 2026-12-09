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
export const LOCAL_AI_LONG_NATIVE_INPUT = 'long-native-input.v1';

const LocalAiCapabilitiesSchema = z.object({
  backgroundPreview: z.literal(LOCAL_AI_BACKGROUND_PREVIEW).optional(),
  longNativeInput: z.literal(LOCAL_AI_LONG_NATIVE_INPUT).optional(),
});
export type LocalAiCapabilities = Readonly<
  z.infer<typeof LocalAiCapabilitiesSchema>
>;

/** The released client signs these opaque bytes without reading the capability fields. */
export function readLocalAiCapabilities(bytes: string): LocalAiCapabilities {
  try {
    const advertised: unknown = JSON.parse(atob(bytes));
    if (!advertised || typeof advertised !== 'object') return {};
    return {
      ...('backgroundPreview' in advertised &&
      advertised.backgroundPreview === LOCAL_AI_BACKGROUND_PREVIEW
        ? { backgroundPreview: LOCAL_AI_BACKGROUND_PREVIEW }
        : {}),
      ...('longNativeInput' in advertised &&
      advertised.longNativeInput === LOCAL_AI_LONG_NATIVE_INPUT
        ? { longNativeInput: LOCAL_AI_LONG_NATIVE_INPUT }
        : {}),
    };
  } catch {
    return {};
  }
}

export function advertisesLocalAiBackgroundPreview(bytes: string): boolean {
  return (
    readLocalAiCapabilities(bytes).backgroundPreview ===
    LOCAL_AI_BACKGROUND_PREVIEW
  );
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
    ...LocalAiCapabilitiesSchema.shape,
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
