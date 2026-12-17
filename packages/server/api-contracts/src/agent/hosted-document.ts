import { oc } from '@orpc/contract';
import { z } from 'zod';
import { validateProgramDefinition } from '@repo/paint';
import {
  AGENT_MAX_UNDOABLE_TURNS,
  AgentTurnIdSchema,
  AgentUndoTurnResultSchema,
} from './contract';

export const HOSTED_AGENT_DOCUMENT_MAX_PATCH_BYTES = 2 * 1024 * 1024;
export const HOSTED_AGENT_DOCUMENT_MAX_PROJECTION_BYTES = 32 * 1024 * 1024;
const MAX_IMAGE_BASE64_CHARS = Math.ceil((8 * 1024 * 1024) / 3) * 4;
/**
 * The images one write carries, all together: what four full-size images
 * always were. Their number is not limited, so many small files (an agent's
 * folder of icons) fit one write.
 */
const MAX_IMAGES_BASE64_CHARS = 4 * MAX_IMAGE_BASE64_CHARS;
export const HOSTED_AGENT_DOCUMENT_MAX_REQUEST_BYTES =
  MAX_IMAGES_BASE64_CHARS + HOSTED_AGENT_DOCUMENT_MAX_PATCH_BYTES + 64 * 1024;

const safeSequence = z.number().int().nonnegative();
const stateHash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const jsonRecord = z.record(z.string(), z.unknown());
const ids = z.array(z.string());
const documentId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const commandId = z.string().min(1).max(512);
const turnIds = z.array(AgentTurnIdSchema).max(AGENT_MAX_UNDOABLE_TURNS);

export const HostedAgentDocumentHeadSchema = z
  .object({
    generation: safeSequence,
    serverSequence: safeSequence,
    stateHash,
  })
  .strict();

const hostedProgramEntry = z
  .tuple([z.string(), jsonRecord])
  .superRefine(([id, definition], context) => {
    const result = validateProgramDefinition(definition);
    if (!result.ok) {
      for (const error of result.errors)
        context.addIssue({ code: 'custom', message: error, path: [1] });
    } else if (result.value.id !== id) {
      context.addIssue({
        code: 'custom',
        message: 'program key must equal its definition id',
        path: [0],
      });
    }
  });

/**
 * The hosted document as the on-device agent receives it.
 *
 * `programs` (`[id, definition][]`, each checked by `validateProgramDefinition`)
 * is emitted ONLY when the document has at least one program, so the projection
 * of a document without programs is byte-identical to what shipped clients
 * produce. A document with programs is schema 6 or later and already requires the new
 * client (forced-update decision), so `version` stays 1.
 */
export const HostedAgentDocumentProjectionSchema = z
  .object({
    version: z.literal(1),
    baseFontSize: z.number().positive(),
    tokenSets: z.array(jsonRecord),
    themeGroups: z.array(jsonRecord),
    pages: z.array(jsonRecord),
    nodes: z.array(z.tuple([z.string(), jsonRecord])),
    childOrder: z.array(z.tuple([z.string(), ids])),
    programs: z.array(hostedProgramEntry).optional(),
  })
  .strict();

const hostedAgentWrite = z
  .object({
    documentId,
    turnId: AgentTurnIdSchema,
    commandId,
    expected: HostedAgentDocumentHeadSchema,
    patch: z.array(jsonRecord).min(1).max(10_000),
    label: z.string().min(1).max(80),
    /** Opt in so older helpers keep receiving their existing strict response shape. */
    includeResolvedNodes: z.literal(true).optional(),
    images: z
      .array(
        z
          .object({
            hash: z.string().regex(/^[a-f0-9]{64}$/),
            bytesBase64: z.string().base64().min(4).max(MAX_IMAGE_BASE64_CHARS),
          })
          .strict(),
      )
      .refine(
        (images) =>
          images.reduce((sum, image) => sum + image.bytesBase64.length, 0) <=
          MAX_IMAGES_BASE64_CHARS,
        'The images of one write are too large together',
      )
      .optional(),
    scopeRootId: z.string().min(1).max(512).optional(),
    scopeRootIds: z
      .array(z.string().min(1).max(512))
      .refine(
        (ids) => new Set(ids).size === ids.length,
        'Frame scopes must be unique',
      )
      .optional(),
    scopeTokenSets: z
      .array(
        z
          .object({
            id: z.string().min(1).max(512),
            allowChanges: z.boolean().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(64)
      .refine(
        (grants) =>
          new Set(grants.map((grant) => grant.id)).size === grants.length,
        'Token-set grants must be unique',
      )
      .optional(),
  })
  .strict();

const externalOwner = z
  .object({
    source: z.literal('mcp'),
    externalOwnerId: z.string().min(1).max(512),
  })
  .strict();
const hostedExternalWrite = hostedAgentWrite
  .omit({ turnId: true })
  .extend({ externalOwner });

const agentDocumentRequest = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('read'),
      documentId,
      known: HostedAgentDocumentHeadSchema.optional(),
    })
    .strict(),
  hostedAgentWrite
    .omit({ images: true })
    .extend({ action: z.literal('prepare-write') }),
  hostedAgentWrite.extend({ action: z.literal('write') }),
  z
    .object({
      action: z.literal('find-write'),
      documentId,
      turnId: AgentTurnIdSchema,
      commandId,
    })
    .strict(),
  z
    .object({
      action: z.literal('list-undoable'),
      documentId,
      turnIds,
    })
    .strict(),
  z
    .object({
      action: z.literal('undo'),
      documentId,
      turnId: AgentTurnIdSchema,
    })
    .strict(),
]);
const externalDocumentRequest = z.discriminatedUnion('action', [
  hostedExternalWrite
    .omit({ images: true })
    .extend({ action: z.literal('prepare-write') }),
  hostedExternalWrite.extend({ action: z.literal('write') }),
  z
    .object({
      action: z.literal('find-write'),
      documentId,
      externalOwner,
      commandId,
    })
    .strict(),
]);

function validateWriteScope(
  input:
    | z.infer<typeof agentDocumentRequest>
    | z.infer<typeof externalDocumentRequest>,
  context: z.RefinementCtx,
): void {
  if (
    'scopeRootId' in input &&
    input.scopeRootId !== undefined &&
    'scopeRootIds' in input &&
    input.scopeRootIds !== undefined
  )
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Supply either scopeRootId or scopeRootIds',
      path: ['scopeRootIds'],
    });
  if (
    'scopeTokenSets' in input &&
    input.scopeTokenSets !== undefined &&
    input.scopeRootId === undefined &&
    input.scopeRootIds === undefined
  )
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Token-set grants require an explicit frame scope',
      path: ['scopeTokenSets'],
    });
  if (
    'scopeRootIds' in input &&
    input.scopeRootIds?.length === 0 &&
    input.scopeTokenSets === undefined
  )
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Empty frame scope requires token-set grants',
      path: ['scopeRootIds'],
    });
}

/** The shipped agent endpoint always owns mutations by an actual agent turn. */
export const HostedAgentDocumentRequestSchema =
  agentDocumentRequest.superRefine(validateWriteScope);
export const HostedExternalDocumentRequestSchema =
  externalDocumentRequest.superRefine(validateWriteScope);
/** Internal editor transport accepts either owner; HTTP keeps their contracts separate. */
export const HostedDocumentRequestSchema = z.union([
  HostedAgentDocumentRequestSchema,
  HostedExternalDocumentRequestSchema,
]);

export const HostedAgentDocumentWriteAcceptanceSchema = z
  .object({
    applied: z.number().int().positive(),
    rejected: z.array(
      z
        .object({
          opIndex: safeSequence,
          id: z.string().optional(),
          reason: z.enum([
            'cannot-accept-child',
            'missing-node',
            'missing-parent',
            'missing-page',
            'invalid-attrs',
            'id-collision',
            'engine-error',
            'not-allowed',
            'outside-scope',
          ]),
          message: z.string(),
        })
        .strict(),
    ),
    createdRootIds: ids,
    resolvedNodes: z.array(jsonRecord).optional(),
    effects: z
      .object({
        pageId: z.string().nullable(),
        nodeIds: ids,
        createdIds: ids,
        removedIds: ids,
      })
      .strict(),
  })
  .strict();

const writeReceipt = HostedAgentDocumentHeadSchema.pick({
  serverSequence: true,
  stateHash: true,
});
const replayedWrite = z
  .object({
    kind: z.literal('replayed'),
    receipt: writeReceipt,
  })
  .strict();

export const HostedAgentDocumentResultSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('read'),
      head: HostedAgentDocumentHeadSchema,
      document: HostedAgentDocumentProjectionSchema.nullable(),
    })
    .strict(),
  z
    .object({
      action: z.literal('prepare-write'),
      outcome: z.discriminatedUnion('kind', [
        HostedAgentDocumentWriteAcceptanceSchema.extend({
          kind: z.literal('prepared'),
        }),
        replayedWrite,
      ]),
    })
    .strict(),
  z
    .object({
      action: z.literal('write'),
      outcome: z.discriminatedUnion('kind', [
        HostedAgentDocumentWriteAcceptanceSchema.extend({
          kind: z.literal('committed'),
          head: HostedAgentDocumentHeadSchema,
        }),
        replayedWrite,
      ]),
    })
    .strict(),
  z
    .object({
      action: z.literal('find-write'),
      receipt: HostedAgentDocumentHeadSchema.pick({
        serverSequence: true,
        stateHash: true,
      }).nullable(),
    })
    .strict(),
  z
    .object({
      action: z.literal('list-undoable'),
      turnIds,
      receipts: z
        .array(
          z
            .object({
              turnId: AgentTurnIdSchema,
              documentId,
              commandId,
              serverSequence: safeSequence,
              result: z.enum(['undone', 'partial']),
              reverted: safeSequence,
              skipped: safeSequence,
            })
            .strict(),
        )
        .max(AGENT_MAX_UNDOABLE_TURNS),
    })
    .strict(),
  z
    .object({
      action: z.literal('undo'),
      result: AgentUndoTurnResultSchema,
    })
    .strict(),
]);

export type HostedAgentDocumentHead = z.infer<
  typeof HostedAgentDocumentHeadSchema
>;
export type HostedAgentDocumentProjection = z.infer<
  typeof HostedAgentDocumentProjectionSchema
>;
export type HostedAgentDocumentRequest = z.infer<
  typeof HostedAgentDocumentRequestSchema
>;
export type HostedDocumentRequest = z.infer<typeof HostedDocumentRequestSchema>;
export type HostedAgentDocumentResult = z.infer<
  typeof HostedAgentDocumentResultSchema
>;
export type HostedAgentDocumentWriteAcceptance = z.infer<
  typeof HostedAgentDocumentWriteAcceptanceSchema
>;

export const hostedAgentDocumentContract = {
  execute: oc
    .route({ method: 'POST' })
    .input(HostedAgentDocumentRequestSchema)
    .output(HostedAgentDocumentResultSchema),
};

export const hostedExternalDocumentContract = {
  execute: oc
    .route({ method: 'POST' })
    .input(HostedExternalDocumentRequestSchema)
    .output(HostedAgentDocumentResultSchema),
};
