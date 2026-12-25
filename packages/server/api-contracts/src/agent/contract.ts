import { AgentCanvasCommitReceiptSchema } from './canvas-commit';
import { AgentFileMentionSchema } from './fileMentions';
import { ContextCompactionActivitySchema } from './context-compaction';
import { DeviceRecoveryActivitySchema } from './device-recovery';
import { eventIterator, oc } from '@orpc/contract';
import { z } from 'zod';
import { AgentTurnFailureCodeSchema } from './turn-failure';
export * from './turn-failure';
import { ProductAnalyticsEventSchema } from '../product-analytics/contract';
import { StockImageWireSchema } from '../image-search/contract';
import { AgentLocalFileSchema } from '../local-ai/files';
import { LocalAiIdSchema } from '../local-ai/id';
import { UsageLimitResetsAtSchema } from '../local-ai/native-turn';
import {
  AiAvailabilityDiagnosticCodeSchema,
  AiExecutionLocationSchema,
  AiOfferingIdSchema,
} from '../local-ai/offering';
import { AgentArtifactSchema, AgentImageAssetRefSchema } from './artifacts';
import { upgradeAgentEditorContext } from './compatibility/editor-context/index';
import { agentAttachmentProcedures } from './attachments';

/**
 * The unified design agent (`/rpc/agent/*`): sessions on one document, turns the server runs, and the
 * per-session event log the chat is a view of. This module is the ONE statement of the wire
 * vocabulary: the server's agent domain imports these schemas instead of restating them. Events
 * carry codes, ids, counts and names the model or the user wrote; the client owns every word.
 */

/** No ':': a turn id is the run segment of the `crystal:<turnId>:<toolCallId>` command ids its writes carry. */
export const AGENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const AgentSessionIdSchema = z.string().regex(AGENT_ID_PATTERN);
export const AgentTurnIdSchema = z.string().regex(AGENT_ID_PATTERN);
/** An attachment of this session, created by completing an upload or attaching a URL. */
export const AgentAttachmentIdSchema = z.string().regex(AGENT_ID_PATTERN);

export const AGENT_MESSAGE_MAX_CHARS = 1_048_576;
export const AGENT_MAX_ATTACHMENTS = 8;
export const AGENT_MAX_SELECTED_IDS = 256;
export const AGENT_MAX_UNDOABLE_TURNS = 10_000;

export function hasAtMostCodePoints(text: string, limit: number): boolean {
  if (text.length <= limit) return true;
  if (text.length > limit * 2) return false;
  let count = 0;
  for (const _character of text) {
    if (++count > limit) return false;
  }
  return true;
}

const messageTextFits = (text: string) =>
  hasAtMostCodePoints(text, AGENT_MESSAGE_MAX_CHARS);

const DocumentIdSchema = z.string().trim().min(1).max(512);
const NodeIdSchema = z.string().min(1).max(512);
const ModelIdSchema = z.string().trim().min(1).max(256);
const Step = z.number().int().min(0);
const Count = z.number().int().min(0);
const UndoCount = Count.max(1_000_000);
const PositiveUndoCount = UndoCount.min(1);
const ToolName = z.string().min(1).max(64);
const ToolCallId = z.string().min(1).max(512);
const Subject = z.string().max(200).nullable();
const UserMcpToolDetailSchema = z.string().min(1).max(240);
export const UserMcpToolRefSchema = z
  .object({
    server: z.string().min(1).max(128),
    tool: z.string().min(1).max(128),
  })
  .strict();
export type UserMcpToolRef = z.infer<typeof UserMcpToolRefSchema>;
export const USER_MCP_TOOL_NAME = 'user-mcp';
export const USER_MCP_SIGN_IN_CODES = {
  required: 'mcp-sign-in-required',
  signedOut: 'mcp-signed-out',
} as const;
const Lint = z.object({ errorCount: Count, warningCount: Count }).strict();
const AgentPhotoCreditSchema = z
  .object({
    credit: z.string().min(1).max(200),
    pageUrl: z
      .string()
      .url()
      .max(2048)
      .refine((value) => new URL(value).protocol === 'https:'),
  })
  .strict();
const AgentPhotoAttributionSchema = AgentPhotoCreditSchema.extend({
  thumbnailUrl: StockImageWireSchema.shape.thumbnailUrl.optional(),
});
export type AgentPhotoAttribution = z.infer<typeof AgentPhotoAttributionSchema>;

/** Validated canvas work, scoped to its real nodes rather than the model's raw tool input. */
export const AgentCanvasTargetSchema = z
  .object({
    operation: z.enum(['create', 'edit', 'read', 'remove']),
    pageId: NodeIdSchema,
    nodeIds: z.array(NodeIdSchema).max(4096),
    removedGeometry: z
      .array(
        z
          .object({
            nodeId: NodeIdSchema,
            points: z
              .array(
                z
                  .object({ x: z.number().finite(), y: z.number().finite() })
                  .strict(),
              )
              .length(4),
          })
          .strict(),
      )
      .max(4096)
      .optional(),
  })
  .strict()
  .superRefine((target, context) => {
    if (target.removedGeometry === undefined) return;
    if (target.operation !== 'remove')
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Only removals carry retained geometry',
      });
    if (
      target.removedGeometry.some(
        (geometry) => !target.nodeIds.includes(geometry.nodeId),
      )
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Retained geometry must belong to a target node',
      });
  });
export interface AgentCanvasTarget {
  readonly operation: z.infer<typeof AgentCanvasTargetSchema>['operation'];
  readonly pageId: string;
  readonly nodeIds: readonly string[];
  readonly removedGeometry?: readonly Readonly<{
    nodeId: string;
    points: readonly Readonly<{ x: number; y: number }>[];
  }>[];
}

/** The caller's connected device, as `localAi.connect` established it. */
export const AgentDeviceRefSchema = z
  .object({ deviceId: LocalAiIdSchema, connectionId: LocalAiIdSchema })
  .strict();
export type AgentDeviceRef = z.infer<typeof AgentDeviceRefSchema>;

/** What a new session is pinned to. A device model runs on the user's own CLI through their Mac. */
export const AgentSessionModelChoiceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('crystal'), modelId: ModelIdSchema }).strict(),
  z
    .object({
      kind: z.literal('device'),
      offeringId: AiOfferingIdSchema,
      device: AgentDeviceRefSchema,
    })
    .strict(),
]);
export type AgentSessionModelChoice = z.infer<
  typeof AgentSessionModelChoiceSchema
>;

export const AgentSessionModelOptionSchema = z
  .object({
    id: ModelIdSchema,
    displayName: z.string().min(1).max(200),
    executionLocation: AiExecutionLocationSchema,
    availability: z.enum(['available', 'unavailable']),
    unavailableReason: AiAvailabilityDiagnosticCodeSchema.optional(),
    vision: z.boolean(),
  })
  .strict();
export type AgentSessionModelOption = z.infer<
  typeof AgentSessionModelOptionSchema
>;

export const AgentTurnStatusSchema = z.enum([
  'queued',
  'running',
  'paused',
  'completed',
  'failed',
  'cancelled',
]);
export type AgentTurnStatus = z.infer<typeof AgentTurnStatusSchema>;

/** Undo is a separate result, never a terminal execution status. Counts describe inverse patch operations. */
export const AgentUndoTurnResultSchema = z.discriminatedUnion('result', [
  z
    .object({
      result: z.literal('undone'),
      reverted: PositiveUndoCount,
      skipped: z.literal(0),
    })
    .strict(),
  z
    .object({
      result: z.literal('partial'),
      reverted: PositiveUndoCount,
      skipped: PositiveUndoCount,
    })
    .strict(),
  z
    .object({
      result: z.literal('conflict'),
      reverted: z.literal(0),
      skipped: PositiveUndoCount,
    })
    .strict(),
  /** A retry reports the counts saved in a full or partial receipt. */
  z
    .object({
      result: z.literal('already-undone'),
      reverted: PositiveUndoCount,
      skipped: UndoCount,
    })
    .strict(),
  z
    .object({
      result: z.literal('no-writes'),
      reverted: z.literal(0),
      skipped: z.literal(0),
    })
    .strict(),
]);
export type AgentUndoTurnResult = z.infer<typeof AgentUndoTurnResultSchema>;

export const AgentUndoReceiptResultSchema = z.enum(['undone', 'partial']);

/** One session in a document's list. `title` is the user's first message, shortened. */
export const AgentSessionSummarySchema = z
  .object({
    sessionId: AgentSessionIdSchema,
    documentId: DocumentIdSchema,
    model: z
      .object({
        id: ModelIdSchema,
        executionLocation: AiExecutionLocationSchema,
        canPauseTurn: z.literal(true).optional(),
        /** The server takes `sendNow` and `delivery: 'now'` for this session; absent on older servers. */
        canSendNow: z.literal(true).optional(),
        /**
         * The server holds `delivery: 'queue'` messages behind the running turn; absent on older
         * servers, whose clients hold such a message themselves until the turn ends.
         */
        canQueue: z.literal(true).optional(),
      })
      .strict(),
    title: z.string().max(80).nullable(),
    lastTurn: z
      .object({ turnId: AgentTurnIdSchema, status: AgentTurnStatusSchema })
      .strict()
      .nullable(),
    createdAt: z.string().min(1).max(64),
  })
  .strict();
export type AgentSessionSummary = z.infer<typeof AgentSessionSummarySchema>;

/** Where the user is when the message was sent: the page and its selection. */
export const AgentEditorContextSchema = z
  .object({
    pageId: NodeIdSchema.nullable(),
    selectedIds: z.array(NodeIdSchema).max(AGENT_MAX_SELECTED_IDS),
  })
  .strict();
export type AgentEditorContext = z.infer<typeof AgentEditorContextSchema>;
/** Received or journalled contexts: also admits the 1.0.0 shape, upgraded. */
const AgentEditorContextIngressSchema = z
  .custom<AgentEditorContext>(
    (value) =>
      AgentEditorContextSchema.safeParse(upgradeAgentEditorContext(value))
        .success,
  )
  .transform((value) =>
    AgentEditorContextSchema.parse(upgradeAgentEditorContext(value)),
  );

export const AgentSendMessageInputSchema = z
  .object({
    sessionId: AgentSessionIdSchema,
    model: AgentSessionModelChoiceSchema.optional(),
    text: z.string().trim().min(1).refine(messageTextFits),
    attachmentIds: z
      .array(AgentAttachmentIdSchema)
      .max(AGENT_MAX_ATTACHMENTS)
      .default([]),
    fileMentions: z.array(AgentFileMentionSchema).max(8).readonly().optional(),
    localFiles: z
      .array(AgentLocalFileSchema)
      .max(AGENT_MAX_ATTACHMENTS)
      .optional(),
    editorContext: AgentEditorContextIngressSchema,
    /**
     * `now`: a message that steers a running turn is delivered as soon as the agent can take
     * it in (Send now), not at its next boundary. Send only to a session whose summary has
     * `model.canSendNow`: older servers refuse the field.
     *
     * `queue`: a message sent while a turn runs waits for that turn to end and starts the next
     * one, on its own `model` if it names one (`agentMessageDelivery`). With no running turn it
     * starts one at once. Send only to a session whose summary has `model.canQueue`.
     */
    delivery: z.enum(['now', 'queue']).optional(),
  })
  .strict();
export type AgentSendMessageInput = z.input<typeof AgentSendMessageInputSchema>;

/** Send now: deliver a queued message to the running turn as soon as the agent can take it in. */
export const AgentSendNowInputSchema = z
  .object({
    turnId: AgentTurnIdSchema,
    /** The queued message; absent: every message queued for the turn. */
    messageId: AgentTurnIdSchema.optional(),
  })
  .strict();
export const AgentSendNowResultSchema = z
  .object({
    result: z.enum(['requested', 'nothing-waiting', 'already-ended']),
  })
  .strict();
export type AgentSendNowResult = z.infer<typeof AgentSendNowResultSchema>;

/** Non-fatal facts the chat may show where they happened (a review step skipped, …). */
export const AGENT_SESSION_NOTICE_CODES = [
  'lint-unavailable',
  'look-unavailable',
  'output-truncated',
  'history-compacted',
  'attachments-not-visible',
  'attachment-unavailable',
] as const;
export const AgentSessionNoticeCodeSchema = z.enum(AGENT_SESSION_NOTICE_CODES);
export type AgentSessionNoticeCode =
  (typeof AGENT_SESSION_NOTICE_CODES)[number];

export const AgentCanvasActivitySchema = z
  .object({
    kind: z.literal('canvas.activity'),
    activityId: ToolCallId,
    phase: z.enum(['started', 'committed', 'completed']),
    operation: z.enum(['read', 'look', 'edit', 'review']),
    pageId: NodeIdSchema.nullable(),
    nodeIds: z.array(NodeIdSchema).max(4096),
    receipt: AgentCanvasCommitReceiptSchema.optional(),
    createdIds: z.array(NodeIdSchema).max(4096).optional(),
    removedIds: z.array(NodeIdSchema).max(4096).optional(),
  })
  .strict();
export type AgentCanvasActivity = z.infer<typeof AgentCanvasActivitySchema>;

/** The closed event vocabulary (spec §8 + `turn.queued`, which carries the user's own message). */
export const AgentSessionEventPayloadSchema = z
  .discriminatedUnion('kind', [
    /** Transient stream replay boundary; never appended to the durable journal. */
    z.object({ kind: z.literal('stream.ready') }).strict(),
    AgentCanvasActivitySchema,
    ContextCompactionActivitySchema,
    DeviceRecoveryActivitySchema,
    z
      .object({
        kind: z.literal('turn.queued'),
        editorContext: AgentEditorContextIngressSchema.optional(),
        ordinal: z.number().int().min(1),
        text: z.string().refine(messageTextFits),
        fileMentions: z
          .array(AgentFileMentionSchema)
          .max(8)
          .readonly()
          .optional(),
        localFiles: z
          .array(AgentLocalFileSchema)
          .max(AGENT_MAX_ATTACHMENTS)
          .optional(),
        attachmentIds: z
          .array(AgentAttachmentIdSchema)
          .max(AGENT_MAX_ATTACHMENTS),
      })
      .strict(),
    z
      .object({
        kind: z.literal('message.received'),
        pending: z.literal(true).optional(),
        messageId: AgentTurnIdSchema,
        text: z.string().refine(messageTextFits),
        fileMentions: z
          .array(AgentFileMentionSchema)
          .max(8)
          .readonly()
          .optional(),
        localFiles: z
          .array(AgentLocalFileSchema)
          .max(AGENT_MAX_ATTACHMENTS)
          .optional(),
        attachmentIds: z
          .array(AgentAttachmentIdSchema)
          .max(AGENT_MAX_ATTACHMENTS),
      })
      .strict(),
    z
      .object({
        kind: z.literal('message.delivered'),
        messageId: AgentTurnIdSchema,
      })
      .strict(),
    z
      .object({
        kind: z.literal('turn.started'),
        fileDeviceId: LocalAiIdSchema.optional(),
        ordinal: z.number().int().min(1),
      })
      .strict(),
    /** Bounded operational metadata; provider messages and error text never enter this event. */
    z
      .object({
        kind: z.literal('turn.retry'),
        attempt: z.number().int().min(1),
        phase: z.enum(['starting', 'access', 'document', 'execution']),
        category: z.enum(['model', 'editor', 'infrastructure', 'unexpected']),
        code: z
          .enum([
            'timeout',
            'busy',
            'unavailable',
            'too-large',
            'failed',
            'cancelled',
          ])
          .optional(),
      })
      .strict(),
    z
      .object({
        kind: z.literal('agent.interrupted'),
        source: z.enum(['parent-abort', 'worker-error']),
        attempt: z.number().int().min(1),
        childTurnId: AgentTurnIdSchema.optional(),
        category: z.enum([
          'lease-lost',
          'model',
          'editor',
          'infrastructure',
          'cancelled',
          'unexpected',
        ]),
        code: z
          .enum([
            'timeout',
            'busy',
            'unavailable',
            'too-large',
            'failed',
            'cancelled',
          ])
          .optional(),
      })
      .strict(),
    z.object({ kind: z.literal('turn.paused') }).strict(),
    z.object({ kind: z.literal('turn.resumed') }).strict(),
    z.object({ kind: z.literal('turn.completed') }).strict(),
    z
      .object({
        kind: z.literal('turn.failed'),
        code: AgentTurnFailureCodeSchema,
        failureMessage: z.string().trim().min(1).max(500).optional(),
        usageLimitResetsAt: UsageLimitResetsAtSchema.optional(),
      })
      .strict(),
    z.object({ kind: z.literal('turn.cancelled') }).strict(),
    z
      .object({
        kind: z.literal('turn.undone'),
        result: AgentUndoReceiptResultSchema,
        reverted: UndoCount,
        skipped: UndoCount,
      })
      .strict(),
    z
      .object({
        kind: z.literal('message.delta'),
        step: Step,
        attempt: z.number().int().min(1),
        messageId: z.string().min(1).max(256).optional(),
        delta: z.string().max(65_536),
      })
      .strict(),
    z
      .object({
        kind: z.literal('message.completed'),
        step: Step,
        text: z.string().max(200_000),
      })
      .strict(),
    z.object({ kind: z.literal('message.retracted'), step: Step }).strict(),
    z
      .object({
        kind: z.literal('tool.started'),
        step: Step,
        toolCallId: ToolCallId,
        name: ToolName,
        subject: Subject,
        count: Count,
        // Only the local helper writes user MCP fields.
        mcp: UserMcpToolRefSchema.optional(),
      })
      .strict(),
    z
      .object({
        kind: z.literal('tool.canvas-targets'),
        toolCallId: ToolCallId,
        targets: z.array(AgentCanvasTargetSchema).min(1).max(4096),
      })
      .strict(),
    z
      .object({
        kind: z.literal('tool.canvas-committed'),
        toolCallId: ToolCallId,
        createdIds: z.array(NodeIdSchema).max(4096).optional(),
        createdRootIds: z.array(NodeIdSchema).max(4096).optional(),
        serverSequence: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      })
      .strict(),
    z
      .object({
        kind: z.literal('tool.completed'),
        toolCallId: ToolCallId,
        name: ToolName,
        subject: Subject,
        count: Count,
        changedIds: z.array(NodeIdSchema).max(4096),
        createdIds: z.array(NodeIdSchema).max(4096).optional(),
        createdRootIds: z.array(NodeIdSchema).max(4096).optional(),
        serverSequence: z
          .number()
          .int()
          .min(0)
          .max(Number.MAX_SAFE_INTEGER)
          .optional(),
        lint: Lint.nullable(),
        photoAttribution: AgentPhotoCreditSchema.optional(),
        photoAttributions: z
          .array(AgentPhotoAttributionSchema)
          .min(1)
          .max(8)
          .optional(),
        detail: UserMcpToolDetailSchema.optional(),
      })
      .strict(),
    z
      .object({
        kind: z.literal('tool.failed'),
        toolCallId: ToolCallId,
        name: ToolName,
        code: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/),
        detail: UserMcpToolDetailSchema.optional(),
      })
      .strict(),
    z
      .object({
        kind: z.literal('artifact.available'),
        toolCallId: ToolCallId,
        artifact: AgentArtifactSchema,
      })
      .strict(),
    z
      .object({
        kind: z.literal('review.lint'),
        round: z.number().int().min(1),
        errorCount: Count,
        warningCount: Count,
      })
      .strict(),
    z
      .object({
        kind: z.literal('agent.spawned'),
        childSessionId: AgentSessionIdSchema,
        childTurnId: AgentTurnIdSchema,
        /** The parent's host tool-call id, so its tool card can show the child. */
        toolCallId: ToolCallId,
        index: z.number().int().min(0).max(63),
        frameId: NodeIdSchema.nullable(),
        frameIds: NodeIdSchema.array().optional(),
        name: z.string().max(80).nullable(),
        brief: z.string().min(1).max(8_000),
        modelId: z.string().min(1).max(200),
      })
      .strict(),
    z
      .object({
        kind: z.literal('agent.completed'),
        childSessionId: AgentSessionIdSchema,
        childTurnId: AgentTurnIdSchema,
        frameId: NodeIdSchema.nullable(),
        frameIds: NodeIdSchema.array().optional(),
        status: z.enum(['completed', 'failed', 'cancelled']),
        code: AgentTurnFailureCodeSchema.nullable(),
      })
      .strict(),
    z
      .object({
        kind: z.literal('notice'),
        code: AgentSessionNoticeCodeSchema,
        severity: z.enum(['info', 'warning', 'error']),
      })
      .strict(),
  ])
  .superRefine((payload, context) => {
    if (payload.kind !== 'turn.undone') return;
    const result = AgentUndoTurnResultSchema.safeParse({
      result: payload.result,
      reverted: payload.reverted,
      skipped: payload.skipped,
    });
    if (!result.success)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Undo receipt counts must match the result',
      });
  });
export type AgentSessionEventPayload = z.infer<
  typeof AgentSessionEventPayloadSchema
>;
export type AgentSessionEventKind = AgentSessionEventPayload['kind'];

/** Durable seqs are positive; a transient ready marker repeats the replay cursor (possibly zero). */
export const AgentSessionEventSchema = z
  .object({
    seq: z.number().int().min(0),
    turnId: AgentTurnIdSchema.nullable(),
    sessionPath: z.array(AgentSessionIdSchema).max(4),
    payload: AgentSessionEventPayloadSchema,
    createdAt: z.string().min(1).max(64),
  })
  .strict()
  .superRefine((event, context) => {
    if (event.payload.kind === 'stream.ready') {
      if (event.turnId !== null || event.sessionPath.length > 0)
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Stream readiness is not a turn or child event',
        });
    } else if (event.seq < 1)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['seq'],
        message: 'Durable events require a positive sequence',
      });
  });
export type AgentSessionEvent = z.infer<typeof AgentSessionEventSchema>;

/** Connection control, emitted once after journal history has drained; never persisted. */
export const AgentSessionStreamItemSchema = z.union([
  AgentSessionEventSchema,
  z.object({ kind: z.literal('caught-up'), seq: Count }).strict(),
]);
export type AgentSessionStreamItem = z.infer<
  typeof AgentSessionStreamItemSchema
>;

/** One request captures one API/resource authority; each root retains its own cursor. */
export const AgentSessionsEventsInputSchema = z
  .object({
    sessions: z
      .array(
        z
          .object({
            sessionId: AgentSessionIdSchema,
            sinceSeq: z.number().int().min(0),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict()
  .superRefine(({ sessions }, context) => {
    const seen = new Set<string>();
    sessions.forEach(({ sessionId }, index) => {
      if (seen.has(sessionId))
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sessions', index, 'sessionId'],
          message: 'Each root session may appear only once',
        });
      seen.add(sessionId);
    });
  });
export type AgentSessionsEventsInput = z.infer<
  typeof AgentSessionsEventsInputSchema
>;

export const AgentSessionsStreamItemSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('event'),
      sessionId: AgentSessionIdSchema,
      item: AgentSessionStreamItemSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('error'),
      sessionId: AgentSessionIdSchema,
      code: z.enum([
        'AGENT_ACCESS_DENIED',
        'AGENT_NOT_FOUND',
        'INTERNAL_SERVER_ERROR',
      ]),
    })
    .strict(),
]);
export type AgentSessionsStreamItem = z.infer<
  typeof AgentSessionsStreamItemSchema
>;

export const AgentLookImageSchema = z
  .object({
    mediaType: z.enum(['image/png', 'image/jpeg']),
    base64: z.string().min(1).max(16_000_000),
  })
  .strict();
export type AgentLookImage = z.infer<typeof AgentLookImageSchema>;

export const agentContract = {
  ...agentAttachmentProcedures,
  createSession: oc
    .input(
      z
        .object({
          documentId: DocumentIdSchema,
          model: AgentSessionModelChoiceSchema.optional(),
        })
        .strict(),
    )
    .output(AgentSessionSummarySchema),
  listSessions: oc
    .input(z.object({ documentId: DocumentIdSchema }).strict())
    .output(
      z
        .object({ sessions: z.array(AgentSessionSummarySchema).max(200) })
        .strict(),
    ),
  /** Refresh a pinned device model after the same Mac opens a new authenticated connection. */
  rebindSession: oc
    .input(
      z
        .object({
          sessionId: AgentSessionIdSchema,
          device: AgentDeviceRefSchema,
        })
        .strict(),
    )
    .output(z.object({ connected: z.literal(true) }).strict()),
  sendMessage: oc
    .input(AgentSendMessageInputSchema)
    .output(z.object({ turnId: AgentTurnIdSchema }).strict()),
  pendingAnalytics: oc.input(z.object({}).strict()).output(
    z
      .object({
        events: z.array(ProductAnalyticsEventSchema).max(20),
      })
      .strict(),
  ),
  acknowledgeAnalytics: oc
    .input(z.object({ eventIds: z.array(z.string().uuid()).max(20) }).strict())
    .output(z.object({ acknowledged: z.literal(true) }).strict()),
  /** Every event after `sinceSeq`, then live ones until the caller aborts; resume with the last `seq` seen. */
  events: oc
    .input(
      z
        .object({
          sessionId: AgentSessionIdSchema,
          sinceSeq: z.number().int().min(0),
        })
        .strict(),
    )
    .output(eventIterator(AgentSessionStreamItemSchema)),
  eventsMany: oc
    .input(AgentSessionsEventsInputSchema)
    .output(eventIterator(AgentSessionsStreamItemSchema)),
  cancelTurn: oc
    .input(z.object({ turnId: AgentTurnIdSchema }).strict())
    .output(
      z.object({ result: z.enum(['requested', 'already-ended']) }).strict(),
    ),
  /** Only for a session whose summary has `model.canSendNow`; older servers lack the procedure. */
  sendNow: oc.input(AgentSendNowInputSchema).output(AgentSendNowResultSchema),
  pauseTurn: oc
    .input(z.object({ turnId: AgentTurnIdSchema }).strict())
    .output(
      z.object({ result: z.enum(['requested', 'already-ended']) }).strict(),
    ),
  resumeTurn: oc
    .input(z.object({ turnId: AgentTurnIdSchema }).strict())
    .output(
      z.object({ result: z.enum(['requested', 'already-ended']) }).strict(),
    ),
  listUndoableTurns: oc
    .input(z.object({ sessionId: AgentSessionIdSchema }).strict())
    .output(
      z
        .object({
          turnIds: z.array(AgentTurnIdSchema).max(AGENT_MAX_UNDOABLE_TURNS),
        })
        .strict(),
    ),
  undoTurn: oc
    .input(z.object({ turnId: AgentTurnIdSchema }).strict())
    .output(AgentUndoTurnResultSchema),
  listModels: oc
    .input(z.object({ device: AgentDeviceRefSchema.optional() }).strict())
    .output(
      z
        .object({ models: z.array(AgentSessionModelOptionSchema).max(200) })
        .strict(),
    ),
  readLookImage: oc
    .input(
      z
        .object({
          sessionId: AgentSessionIdSchema,
          assetRef: AgentImageAssetRefSchema,
        })
        .strict(),
    )
    .output(AgentLookImageSchema),
};
