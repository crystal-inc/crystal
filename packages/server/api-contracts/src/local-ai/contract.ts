import { eventIterator, oc } from '@orpc/contract';
import { z } from 'zod';
import {
  AgentModelDiscoverySchema,
  CompleteConversationTurnInputSchema,
  ConversationTurnEventSchema,
  DeleteConversationSessionInputSchema,
  DeleteConversationSessionResultSchema,
  SendConversationMessageInputSchema,
  SendConversationMessageResultSchema,
  StopAgentNodeInputSchema,
} from '../ai/contract';
import {
  LocalAiAssignmentFenceSchema,
  LocalAiAssignmentStatusSchema,
  LocalAiDeviceFrameSchema,
  LocalAiIdSchema,
  LocalAiPublicationSchema,
} from './execution';
import { LocalAiCanvasRequestSchema } from './canvas';

const counter = z.number().int().nonnegative().safe();
const device = { deviceId: LocalAiIdSchema, connectionId: LocalAiIdSchema };
export const LocalAiConnectInputSchema = z
  .object({
    version: z.literal(1),
    deviceId: LocalAiIdSchema,
    publicKey: z.string().min(1).max(1024),
    challengeId: LocalAiIdSchema,
    signature: z.string().min(1).max(1024),
    discovery: AgentModelDiscoverySchema,
    lastAcknowledgedCursor: counter,
  })
  .strict();
export type LocalAiConnectInput = z.infer<typeof LocalAiConnectInputSchema>;
export const LocalAiConversationTurnInputSchema = z
  .object({ ...device, turn: CompleteConversationTurnInputSchema })
  .strict();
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
  canvas: oc.input(LocalAiCanvasRequestSchema).output(z.unknown()),
  completeConversationTurn: oc
    .input(LocalAiConversationTurnInputSchema)
    .output(eventIterator(ConversationTurnEventSchema)),
  stopNode: oc
    .input(z.object({ ...device, input: StopAgentNodeInputSchema }).strict())
    .output(z.boolean()),
  sendMessage: oc
    .input(
      z
        .object({ ...device, input: SendConversationMessageInputSchema })
        .strict(),
    )
    .output(SendConversationMessageResultSchema),
  deleteConversationSession: oc
    .input(
      z
        .object({ ...device, input: DeleteConversationSessionInputSchema })
        .strict(),
    )
    .output(DeleteConversationSessionResultSchema),
};
