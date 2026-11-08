import { LocalAiNativeToolActivitySchema } from './native-tool-activity';
export {
  LocalAiNativeToolActivitySchema,
  LocalAiImageObservationSchema,
  type LocalAiNativeToolActivity,
  type LocalAiImageObservation,
} from './native-tool-activity';
import {
  NativeUserContentPartSchema,
  NativeTurnEventSchema,
} from './native-turn';
import { AgentFileMentionSchema } from '../agent/fileMentions';
import { ContextCompactionActivitySchema } from '../agent/context-compaction';
import { z } from 'zod';
import { AgentLocalFileSchema } from './files';
import { BrowserCallSchema, BrowserExecutionWireSchema } from './browser-wire';
import {
  CodeProjectCallSchema,
  CodeProjectWireResultSchema,
} from './code-project-wire';
import { AgentModelDiscoverySchema } from './discovery';
import { AiOfferingIdSchema } from './offering';
import { LocalAiIdSchema } from './id';
import { LocalAiCanvasRequestSchema } from './canvas';
import { ManagedProviderSchema } from './providers/identity';

export { LocalAiIdSchema } from './id';

export const LOCAL_AI_LIMITS = Object.freeze({
  protocolVersion: 1,
  envelopeBytes: 48 * 1024 * 1024,
  chunkBytes: 64 * 1024,
  textCharacters: 1_000_000,
  // Shared design policy accompanies native turns; syntax and examples remain on demand.
  nativeInstructionsCharacters: 32_000,
});
const counter = z.number().int().nonnegative().safe();
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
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
            fileMentions: z
              .array(AgentFileMentionSchema)
              .max(8)
              .readonly()
              .optional(),
            localFiles: z
              .array(AgentLocalFileSchema)
              .max(8)
              .readonly()
              .optional(),
            images: z
              .array(
                z
                  .object({
                    mediaType: z.enum([
                      'image/png',
                      'image/jpeg',
                      'image/webp',
                    ]),
                    base64: z
                      .string()
                      .min(1)
                      .max(14 * 1024 * 1024),
                  })
                  .strict(),
              )
              .max(8)
              .readonly()
              .optional(),
            toolCallId: LocalAiIdSchema.optional(),
            toolResultIsError: z.boolean().optional(),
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
export const LocalAiSessionContinuitySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ephemeral') }).strict(),
  z.object({ kind: z.literal('conversation'), id: LocalAiIdSchema }).strict(),
]);
export type LocalAiSessionContinuity = z.infer<
  typeof LocalAiSessionContinuitySchema
>;

export const LocalAiCommandSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('agent-turn'),
      workspaceId: LocalAiIdSchema,
      sessionId: LocalAiIdSchema,
      inputId: LocalAiIdSchema,
      // Accepted from older backends for compatibility; native helpers ignore this task deadline.
      deadlineAtMs: z.number().int().positive().safe().optional(),
      conversation: LocalAiIdSchema.optional(),
      handoffContext: z.string().max(32_000).optional(),
      userContent: z.array(NativeUserContentPartSchema).max(1024).readonly(),
      appendInstructions: z.string().max(LOCAL_AI_LIMITS.nativeInstructionsCharacters),
      activityReports: z.object({ enabled: z.literal(true) }).strict().optional(),
      model: LocalAiIdSchema,
      effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
      toolSession: z
        .object({
          url: z
            .string()
            .url()
            .max(4096)
            .refine((value) => {
              const url = new URL(value);
              return (
                (url.protocol === 'https:' ||
                  (url.protocol === 'http:' &&
                    ['localhost', '127.0.0.1', '[::1]'].includes(
                      url.hostname,
                    ))) &&
                !url.username &&
                !url.password &&
                !url.search &&
                !url.hash
              );
            }),
          bearer: z.string().min(1).max(512),
          toolNames: z.array(LocalAiIdSchema).max(128).readonly().optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({ kind: z.literal('agent-turn.cancel'), inputId: LocalAiIdSchema })
    .strict(),
  z
    .object({
      kind: z.literal('agent-turn.steer'),
      inputId: LocalAiIdSchema,
      messageId: LocalAiIdSchema,
      userContent: z.array(NativeUserContentPartSchema).max(1024).readonly(),
    })
    .strict(),
  BrowserCallSchema.extend({ kind: z.literal('browser.execute') }),
  CodeProjectCallSchema.extend({ kind: z.literal('project.execute') }),
  z
    .object({
      kind: z.literal('file.read'),
      workspaceId: LocalAiIdSchema,
      file: AgentLocalFileSchema.pick({ deviceId: true, path: true }),
    })
    .strict(),
  z
    .object({
      kind: z.literal('session.open'),
      workspaceId: LocalAiIdSchema,
      continuity: LocalAiSessionContinuitySchema,
      interaction: z.literal('bounded-turn'),
      displayName: LocalAiIdSchema.optional(),
      tools: LocalAiTurnSchema.shape.tools,
      projectWorkspaceId: z.string().min(1).max(512).optional(),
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
      kind: z.literal('session.steer'),
      sessionHandle: LocalAiIdSchema,
      requestId: LocalAiIdSchema,
      messages: LocalAiTurnSchema.shape.messages,
    })
    .strict(),
  z
    .object({
      kind: z.literal('session.close'),
      sessionHandle: LocalAiIdSchema,
    })
    .strict(),
]);
export type LocalAiCommand = z.infer<typeof LocalAiCommandSchema>;
export const LocalAiBoundedEventSchema = z.discriminatedUnion('kind', [
  ContextCompactionActivitySchema,
  LocalAiNativeToolActivitySchema,
  z
    .object({
      kind: z.literal('input.ready'),
      mode: z.enum(['context', 'continuation']),
    })
    .strict(),
  z
    .object({
      kind: z.literal('input.deferred'),
      messageIds: z.array(LocalAiIdSchema).min(1).max(64).readonly(),
    })
    .strict(),
  z.object({ kind: z.literal('session.opened') }).strict(),
  z.object({ kind: z.literal('turn.started') }).strict(),
  z.object({ kind: z.literal('attempt.started') }).strict(),
  z
    .object({
      kind: z.literal('message.delta'),
      delta: chunk,
      messageId: LocalAiIdSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('object.delta'),
      delta: chunk,
      messageId: LocalAiIdSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('tool.requested'),
      callId: LocalAiIdSchema,
      name: LocalAiIdSchema,
      arguments: document,
    })
    .strict(),
  z
    .object({
      kind: z.literal('message.completed'),
      messageId: LocalAiIdSchema.optional(),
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
]);
export const LocalAiEventSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('native-input-deferred'),
      messageIds: z.array(LocalAiIdSchema).min(1).max(64).readonly(),
    })
    .strict(),
  z
    .object({ kind: z.literal('native-event'), event: NativeTurnEventSchema })
    .strict(),
  z
    .object({ kind: z.literal('file.chunk'), base64: z.string().max(400_000) })
    .strict(),
  z.object({ kind: z.literal('file.end'), available: z.boolean() }).strict(),
  z
    .object({
      kind: z.literal('steering-result'),
      result: z.enum(['accepted', 'idle']),
    })
    .strict(),
  z
    .object({
      kind: z.literal('browser-result'),
      result: BrowserExecutionWireSchema,
    })
    .strict(),
  z
    .object({ kind: z.literal('browser-error'), message: z.string().max(2000) })
    .strict(),
  z
    .object({
      kind: z.literal('project-result'),
      result: CodeProjectWireResultSchema,
    })
    .strict(),
  z
    .object({ kind: z.literal('project-error'), message: z.string().max(2000) })
    .strict(),
  z
    .object({
      kind: z.literal('opened'),
      sessionHandle: LocalAiIdSchema,
      continuationReference: LocalAiIdSchema.nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('bounded-event'),
      event: LocalAiBoundedEventSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('control-result'),
      result: z.boolean(),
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
      ]),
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
          kind: z.literal('discover'),
          provider: ManagedProviderSchema.optional(),
        })
        .strict(),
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
      z
        .object({
          kind: z.literal('ok'),
          legacyHistoryRetained: z.literal(true).optional(),
        })
        .strict(),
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
            'TOO_LARGE',
            'NOT_OPEN',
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
