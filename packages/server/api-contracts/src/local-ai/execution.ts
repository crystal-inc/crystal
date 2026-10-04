import {
  ProviderConnectionRequestSchema,
  ProviderConnectionResultSchema,
} from './provider-connection';
import { z } from 'zod';
import {
  AgentModelDiscoverySchema,
  AgentRunEventSchema,
  DeleteConversationSessionResultSchema,
  SendConversationMessageInputSchema,
  SendConversationMessageResultSchema,
  StopAgentNodeInputSchema,
} from '../ai/contract';
import { SpecializedWorkInvocationCapabilitySchema } from '../specialized-work/contract';
import { CHECKPOINT_OBSERVATION_LIMITS } from '../frontier-run/v2/checkpoint-observation';
import { AiOfferingIdSchema } from './offering';
import { LocalAiCanvasRequestSchema } from './canvas';
import { LocalAiIdSchema } from './id';

export { LocalAiIdSchema } from './id';

export const LOCAL_AI_LIMITS = Object.freeze({
  protocolVersion: 1,
  envelopeBytes: 8 * 1024 * 1024,
  chunkBytes: 64 * 1024,
  textCharacters: 1_000_000,
});
const counter = z.number().int().nonnegative().safe();
const text = z.string().max(LOCAL_AI_LIMITS.textCharacters);
const chunk = z
  .string()
  .refine(
    (value) =>
      new TextEncoder().encode(value).byteLength <= LOCAL_AI_LIMITS.chunkBytes,
    'Local AI chunk exceeds byte limit',
  );
const document = z.record(z.unknown());
const usage = z
  .object({
    promptTokens: counter,
    completionTokens: counter,
    totalTokens: counter,
    reasoningTokens: counter.optional(),
  })
  .strict();
export const LocalAiTurnSchema = z
  .object({
    requestId: LocalAiIdSchema,
    messages: z
      .array(
        z
          .object({
            role: z.enum(['system', 'user', 'assistant', 'tool']),
            content: text,
            toolCallId: LocalAiIdSchema.optional(),
            name: LocalAiIdSchema.optional(),
          })
          .strict(),
      )
      .readonly(),
    params: z
      .object({
        maxTokens: z.number().int().positive().safe(),
        temperature: z.number().finite().optional(),
        topP: z.number().finite().optional(),
        stop: z.array(text).readonly().optional(),
      })
      .strict(),
    tools: z
      .array(
        z
          .object({
            name: LocalAiIdSchema,
            description: text,
            parameters: document,
          })
          .strict(),
      )
      .readonly()
      .optional(),
    executionProfile: z
      .object({
        timeoutMs: z.number().int().positive().safe(),
        reasoningEffort: z
          .enum(['low', 'medium', 'high', 'xhigh', 'max'])
          .optional(),
      })
      .strict(),
    output: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('text') }).strict(),
      z.object({ kind: z.literal('object'), schema: document }).strict(),
    ]),
  })
  .strict();
export type LocalAiTurn = z.infer<typeof LocalAiTurnSchema>;
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const LocalAiImageSchema = z.union([
  z
    .object({
      mediaType: z.literal('image/png'),
      base64: z
        .string()
        .min(44)
        .max(Math.ceil(CHECKPOINT_OBSERVATION_LIMITS.maxBytes / 3) * 4)
        .regex(/^[A-Za-z0-9+/]*={0,2}$/),
    })
    .strict(),
  z
    .object({
      mediaType: z.literal('image/png'),
      sha256,
      byteLength: z
        .number()
        .int()
        .min(33)
        .max(CHECKPOINT_OBSERVATION_LIMITS.maxBytes),
    })
    .strict(),
]);
export const LocalAiCommandSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('session.open'),
      workspaceId: LocalAiIdSchema,
      continuity: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('ephemeral') }).strict(),
        z.object({ kind: z.literal('new') }).strict(),
        z
          .object({ kind: z.literal('resume'), reference: LocalAiIdSchema })
          .strict(),
      ]),
      interaction: z.enum(['bounded-turn', 'live-run']),
      displayName: LocalAiIdSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('session.run-turn'),
      sessionHandle: LocalAiIdSchema,
      turn: LocalAiTurnSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('session.open-run'),
      sessionHandle: LocalAiIdSchema,
      runId: LocalAiIdSchema,
      rootNodeId: LocalAiIdSchema,
      rootTurnId: LocalAiIdSchema,
      prompt: text,
      specializedWorkCapability: SpecializedWorkInvocationCapabilitySchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('session.close'),
      sessionHandle: LocalAiIdSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('session.delete'),
      workspaceId: LocalAiIdSchema,
      continuationReference: LocalAiIdSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('node.stop'),
      sessionHandle: LocalAiIdSchema,
      input: StopAgentNodeInputSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('node.send-message'),
      sessionHandle: LocalAiIdSchema,
      input: SendConversationMessageInputSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('inference.run'),
      prompt: text,
      instruction: text,
      outputSchema: document.nullable(),
      outputKind: z.enum(['json', 'text', 'patches']),
      images: z.array(LocalAiImageSchema).max(1).readonly().optional(),
    })
    .strict(),
]);
export type LocalAiCommand = z.infer<typeof LocalAiCommandSchema>;
export const LocalAiBoundedEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session.opened') }).strict(),
  z.object({ kind: z.literal('turn.started') }).strict(),
  z.object({ kind: z.literal('attempt.started') }).strict(),
  z.object({ kind: z.literal('message.delta'), delta: chunk }).strict(),
  z.object({ kind: z.literal('object.delta'), delta: chunk }).strict(),
  z
    .object({
      kind: z.literal('message.completed'),
      content: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('text'), text }).strict(),
        z
          .object({
            kind: z.literal('object'),
            value: document,
            structuredOutputMode: z
              .enum(['native-response-format', 'prompted-json'])
              .optional(),
          })
          .strict(),
      ]),
    })
    .strict(),
  z.object({ kind: z.literal('usage.updated'), usage }).strict(),
  z
    .object({
      kind: z.literal('turn.completed'),
      provider: LocalAiIdSchema,
      model: LocalAiIdSchema,
      finishReason: z.enum([
        'stop',
        'length',
        'toolCalls',
        'contentFilter',
        'error',
      ]),
    })
    .strict(),
  z.object({ kind: z.literal('turn.failed'), message: text }).strict(),
  z.object({ kind: z.literal('turn.interrupted') }).strict(),
]);
export type LocalAiBoundedEvent = z.infer<typeof LocalAiBoundedEventSchema>;
export const LocalAiFailureCodeSchema = z.enum([
  'AUTH',
  'POLICY',
  'RATE_LIMIT',
  'TRANSIENT_DISCONNECT',
  'MALFORMED_PROVIDER_FRAME',
  'PROVIDER_ERROR',
  'STALE_CONTROL_FENCE',
  'COMPILER_INTEGRITY',
  'STALE_PLAN',
  'FOOTPRINT_COLLISION',
]);
export const LocalAiEventSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('opened'),
      sessionHandle: LocalAiIdSchema,
      continuationReference: LocalAiIdSchema.nullable(),
    })
    .strict(),
  z
    .object({ kind: z.literal('semantic-event'), event: AgentRunEventSchema })
    .strict(),
  z
    .object({
      kind: z.literal('bounded-event'),
      event: LocalAiBoundedEventSchema,
    })
    .strict(),
  z.object({ kind: z.literal('json-result'), document }).strict(),
  z.object({ kind: z.literal('patch'), document }).strict(),
  z.object({ kind: z.literal('text-chunk'), text: chunk }).strict(),
  z.object({ kind: z.literal('activity') }).strict(),
  z
    .object({
      kind: z.literal('usage'),
      inputTokens: counter,
      outputTokens: counter,
      costUsd: z.number().finite().nonnegative().nullable().optional(),
      billingSource: z.literal('CHATGPT_SUBSCRIPTION').optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('control-result'),
      result: z.union([
        z.boolean(),
        SendConversationMessageResultSchema,
        DeleteConversationSessionResultSchema,
      ]),
    })
    .strict(),
  z
    .object({ kind: z.literal('failed'), code: LocalAiFailureCodeSchema })
    .strict(),
  z
    .object({
      kind: z.literal('completed'),
      outcome: z.enum([
        'completed',
        'interrupted',
        'unavailable',
        'account-changed',
        'uncertain',
        'truncated',
        'invalid-output',
      ]),
      diagnosticCode: z
        .enum([
          'JSON_SYNTAX',
          'JSON_RECORD_REQUIRED',
          'FRAME_ID_REQUIRED',
          'EMPTY_OUTPUT',
          'OUTPUT_RECORD_TOO_LARGE',
        ])
        .optional(),
    })
    .strict(),
]);
export type LocalAiEvent = z.infer<typeof LocalAiEventSchema>;
export const LocalAiAssignmentFenceSchema = z
  .object({
    assignmentId: LocalAiIdSchema,
    connectionId: LocalAiIdSchema,
    generation: z.number().int().positive().safe(),
  })
  .strict();
export type LocalAiAssignmentFence = z.infer<
  typeof LocalAiAssignmentFenceSchema
>;
export const LocalAiAssignmentSchema = z
  .object({
    fence: LocalAiAssignmentFenceSchema,
    principalId: LocalAiIdSchema,
    deviceId: LocalAiIdSchema,
    offeringId: AiOfferingIdSchema,
    command: LocalAiCommandSchema,
    settlementOnly: z.literal(true).optional(),
  })
  .strict();
export type LocalAiAssignment = z.infer<typeof LocalAiAssignmentSchema>;
export const LocalAiPublicationSchema = z
  .object({
    fence: LocalAiAssignmentFenceSchema,
    sequence: z.number().int().positive().safe(),
    event: LocalAiEventSchema,
  })
  .strict();
export type LocalAiPublication = z.infer<typeof LocalAiPublicationSchema>;
export const LocalAiAssignmentStatusSchema = z
  .object({
    stage: z.enum(['accepted', 'started', 'uncertain', 'terminal']),
    lastSequence: counter,
  })
  .strict();
export type LocalAiAssignmentStatus = z.infer<
  typeof LocalAiAssignmentStatusSchema
>;
export const LocalAiMediaChunkSchema = z
  .object({
    fence: LocalAiAssignmentFenceSchema,
    sha256,
    index: counter,
    count: z.number().int().positive().max(64),
    base64: z
      .string()
      .min(1)
      .max(LOCAL_AI_LIMITS.chunkBytes)
      .regex(/^[A-Za-z0-9+/]*={0,2}$/),
  })
  .strict()
  .refine((value) => value.index < value.count, 'Invalid media chunk index');
export type LocalAiMediaChunk = z.infer<typeof LocalAiMediaChunkSchema>;
export const LocalAiDeviceFrameSchema = z.union([
  z
    .object({
      kind: z.literal('connected'),
      connectionId: LocalAiIdSchema,
      generation: z.number().int().positive().safe(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('assignment'),
      assignment: LocalAiAssignmentSchema,
    })
    .strict(),
  z
    .object({ kind: z.literal('media-chunk'), chunk: LocalAiMediaChunkSchema })
    .strict(),
]);
export type LocalAiDeviceFrame = z.infer<typeof LocalAiDeviceFrameSchema>;
export const LocalAiEnvelopeSchema = z
  .object({
    version: z.literal(1),
    requestId: LocalAiIdSchema,
    sequence: counter,
    payload: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('provider-connect'),
          provider: z.enum(['codex', 'claude']),
          request: ProviderConnectionRequestSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('provider-connection'),
          result: ProviderConnectionResultSchema,
        })
        .strict(),
      // Internal native/helper binding; paths come only from the native verifier.
      z.object({ kind: z.literal('provider-auth-startup') }).strict(),
      z
        .object({
          kind: z.literal('provider-binaries'),
          codex: z.string().startsWith('/').max(4096),
          claude: z.string().startsWith('/').max(4096),
        })
        .strict(),
      z.object({ kind: z.literal('discover') }).strict(),
      z
        .object({
          kind: z.literal('discovered'),
          discovery: AgentModelDiscoverySchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('bind-principal'),
          principalId: LocalAiIdSchema.nullable(),
        })
        .strict(),
      z.object({ kind: z.literal('device-identity') }).strict(),
      z
        .object({
          kind: z.literal('identity'),
          deviceId: LocalAiIdSchema,
          publicKey: z.string().max(1024),
        })
        .strict(),
      z
        .object({
          kind: z.literal('sign-challenge'),
          bytes: z.string().min(1).max(8192),
        })
        .strict(),
      z
        .object({
          kind: z.literal('signature'),
          signature: z.string().min(1).max(1024),
        })
        .strict(),
      z
        .object({
          kind: z.literal('execute'),
          assignment: LocalAiAssignmentSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('publication'),
          publication: LocalAiPublicationSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('media-chunk'),
          chunk: LocalAiMediaChunkSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('cancel'),
          fence: LocalAiAssignmentFenceSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('acknowledge'),
          fence: LocalAiAssignmentFenceSchema,
          sequence: counter,
        })
        .strict(),
      z
        .object({
          kind: z.literal('status'),
          fence: LocalAiAssignmentFenceSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('assignment-status'),
          status: LocalAiAssignmentStatusSchema.nullable(),
        })
        .strict(),
      z.object({ kind: z.literal('dispose') }).strict(),
      z
        .object({
          kind: z.literal('canvas-request'),
          request: LocalAiCanvasRequestSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('canvas-response'),
          result: z.unknown().optional(),
          error: z.literal('UNAVAILABLE').optional(),
        })
        .strict(),
      z.object({ kind: z.literal('ok') }).strict(),
      z
        .object({
          kind: z.literal('error'),
          code: z.enum([
            'AUTH_STORE_UNAVAILABLE',
            'AUTH_FAILED',
            'INVALID_PROTOCOL',
            'UNAVAILABLE',
            'UNCERTAIN',
            'UNAUTHORIZED',
          ]),
        })
        .strict(),
    ]),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.payload.kind === 'canvas-response' &&
      (value.payload.result === undefined) ===
        (value.payload.error === undefined)
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Canvas response requires one result or error',
      });
    if (
      new TextEncoder().encode(JSON.stringify(value)).byteLength >
      LOCAL_AI_LIMITS.envelopeBytes
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Local AI envelope exceeds byte limit',
      });
  });
export type LocalAiEnvelope = z.infer<typeof LocalAiEnvelopeSchema>;
