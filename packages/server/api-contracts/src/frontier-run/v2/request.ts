import { DeviceAgentAdapterIdSchema } from '../../local-ai/providers/identity';
import { z } from 'zod';
import { RequestEvidenceRefSchema } from './evidence';
import {
  IdSchema,
  MAX_USER_TEXT_LENGTH,
  Sha256Schema,
  SequenceSchema,
  VersionSchema,
} from './identity';

const NewArtboardDestinationSchema = z
  .object({
    kind: z.literal('NEW_ARTBOARD'),
    parentId: IdSchema.nullable(),
  })
  .strict();

const ExistingArtboardDestinationSchema = z
  .object({
    kind: z.literal('EXISTING_ARTBOARD'),
    artboardId: IdSchema,
  })
  .strict();

const NewDocumentDestinationSchema = z
  .object({
    kind: z.literal('NEW_DOCUMENT'),
  })
  .strict();

export const RunDestinationSchema = z.discriminatedUnion('kind', [
  NewArtboardDestinationSchema,
  ExistingArtboardDestinationSchema,
  NewDocumentDestinationSchema,
]);

export const RequestedDesignScopeSchema = z
  .object({
    mode: z.enum([
      'GREENFIELD',
      'EXTEND',
      'LOCAL_EDIT',
      'REPAIR',
      'REDESIGN',
      'MIGRATE',
    ]),
    entityIds: z.array(IdSchema).max(10_000),
  })
  .strict();

const PointSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
  })
  .strict();

export const GestureInputSchema = z
  .object({
    gestureId: IdSchema,
    kind: z.enum(['POINT', 'RECTANGLE', 'LASSO']),
    points: z.array(PointSchema).min(1).max(4_096),
    entityIds: z.array(IdSchema).max(10_000),
  })
  .strict();

const ReferenceScopeFields = {
  referenceId: IdSchema,
  regionScope: z.array(IdSchema).max(1_024),
  attributeScope: z.array(z.string().min(1).max(255)).max(256),
  negativeScope: z.array(z.string().min(1).max(1_000)).max(256),
};

const DirectionReferenceUseRequestSchema = z
  .object({
    ...ReferenceScopeFields,
    use: z.literal('DIRECTION'),
  })
  .strict();

const ElementTreatmentReferenceUseRequestSchema = z
  .object({
    ...ReferenceScopeFields,
    use: z.literal('ELEMENT_TREATMENT'),
  })
  .strict();

const ExactReproductionReferenceUseRequestSchema = z
  .object({
    ...ReferenceScopeFields,
    use: z.literal('EXACT_REPRODUCTION'),
    policyPurpose: z.string().min(1).max(2_000),
  })
  .strict();

export const ReferenceUseRequestSchema = z.discriminatedUnion('use', [
  DirectionReferenceUseRequestSchema,
  ElementTreatmentReferenceUseRequestSchema,
  ExactReproductionReferenceUseRequestSchema,
]);

export const UserConstraintSchema = z
  .object({
    constraintId: IdSchema,
    text: z.string().min(1).max(10_000),
    strength: z.enum(['MUST', 'SHOULD', 'PREFERENCE']),
  })
  .strict();

export const RunBudgetSchema = z
  .object({
    /** Legacy run-wide stops. New runs omit these fields. */
    wallClockMs: z.number().int().positive().safe().optional(),
    providerAttempts: z.number().int().nonnegative().safe().optional(),
    generatedCandidates: z.number().int().positive().safe(),
    outputBytes: z.number().int().positive().safe(),
  })
  .strict();

export const ClientCapabilitiesSchema = z
  .object({
    checkpointSchemaVersions: z
      .array(z.number().int().positive().safe())
      .min(1)
      .max(32),
    maxCheckpointBytes: z.number().int().positive().safe(),
    supportsAtomicProjection: z.boolean(),
  })
  .strict();

export const RunRequestSchema = z
  .object({
    schemaVersion: z.literal(1),
    requestId: IdSchema,
    canvasInvocation: z
      .object({
        invocationId: IdSchema,
        conversationId: IdSchema,
        rootRunId: IdSchema,
      })
      .strict()
      .optional(),
    workspaceId: IdSchema,
    projectId: IdSchema.optional(),
    documentId: IdSchema,
    logicalPageId: IdSchema.optional(),
    destination: RunDestinationSchema,
    observedDocumentHead: z
      .object({
        serverSequence: SequenceSchema,
        stateHash: Sha256Schema,
      })
      .strict(),
    requestedScope: RequestedDesignScopeSchema,
    userText: z.string().min(1).max(MAX_USER_TEXT_LENGTH),
    /** Native conversation model; selection remains subject to server policy. */
    requestedModel: z.string().trim().min(1).max(128).optional(),
    localDevice: z.object({ deviceId: z.string().min(1).max(512), connectionId: z.string().min(1).max(512) }).strict().optional(),
    /** Server-resolved catalog fact. Inbound start ignores any client value and writes its own. */
    resolvedModel: z.object({ provider: z.enum([...DeviceAgentAdapterIdSchema.options, 'google-vertex']), model: z.string().min(1).max(128) }).strict().optional(),
    /** ROOT reserves the design decisions for the owning conversation agent. */
    authoringMode: z.enum(['AUTO', 'SINGLE', 'ROOT']).optional(),
    /** Explicit per-run grant; omission retains preview-and-review behavior. */
    applicationMode: z.enum(['REVIEW', 'LIVE']).optional(),
    selectedEntityIds: z.array(IdSchema).max(10_000),
    gestureInputs: z.array(GestureInputSchema).max(256),
    attachments: z.array(RequestEvidenceRefSchema).max(32),
    references: z.array(ReferenceUseRequestSchema).max(32),
    protectedEntityIds: z.array(IdSchema).max(10_000),
    explicitConstraints: z.array(UserConstraintSchema).max(256),
    autonomy: z.enum(['SUGGEST', 'DRAFT', 'DELEGATED_SCOPED']),
    latencyPriority: z.enum(['INTERACTIVE', 'BALANCED', 'QUALITY']),
    requestedDiversity: z.enum(['NONE', 'LOW', 'MEDIUM', 'HIGH']),
    explanationDepth: z.enum(['BASIC', 'EXPANDED', 'DIAGNOSTIC']),
    budget: RunBudgetSchema,
    clientCapabilities: ClientCapabilitiesSchema,
    /**
     * Digest of the server-published start policy this request was built
     * against. The server re-verifies it and rejects a request assembled from
     * stale budget or policy ranges, so the client never invents them.
     */
    policyDefaultsHash: Sha256Schema,
    /** `crystal`: the run reads and writes the document as `.crystal` text in its owned frames. */
    authoring: z.enum(['candidate', 'crystal']).default('candidate'),
    /** Page roots the user handed the run at start (crystal only). Validated against the page by the server. */
    ownedRootIds: z.array(IdSchema).max(256).default([]),
  })
  .strict()
  .superRefine((request, context) => {
    if (request.authoring === 'crystal' && !request.logicalPageId)
      context.addIssue({
        code: 'custom',
        path: ['logicalPageId'],
        message: 'crystal authoring needs a page',
      });
    if (
      request.authoringMode === 'ROOT' &&
      (!request.canvasInvocation || !request.logicalPageId)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['authoringMode'],
        message: 'Root authoring requires an owning canvas invocation and page',
      });
    }
    if (
      (request.authoringMode === 'SINGLE' ||
        request.authoringMode === 'ROOT') &&
      request.requestedDiversity !== 'NONE'
    ) {
      context.addIssue({
        code: 'custom',
        path: ['requestedDiversity'],
        message: 'Single authoring requires one design direction',
      });
    }
    if (
      request.applicationMode === 'LIVE' &&
      (request.requestedDiversity !== 'NONE' ||
        request.requestedScope.mode !== 'GREENFIELD' ||
        request.destination.kind !== 'NEW_ARTBOARD' ||
        request.destination.parentId !== null ||
        !request.logicalPageId)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['applicationMode'],
        message:
          'LIVE requires one greenfield design on a named page in a new root artboard',
      });
    }
    request.attachments.forEach((attachment, index) => {
      if (
        attachment.ownerScope.requestId !== request.requestId ||
        attachment.ownerScope.workspaceId !== request.workspaceId ||
        attachment.ownerScope.documentId !== request.documentId
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['attachments', index, 'ownerScope'],
          message:
            'attachment owner scope must match the enclosing request, workspace and document',
        });
      }
    });
  });

/**
 * Read the server-published start policy for one document.
 *
 * Budget and the legal policy ranges are deployment configuration. Publishing
 * them keeps the client from inventing a budget, and hash-binding them keeps a
 * request built against an older policy from being accepted silently.
 */
export const ReadStartPolicyInputSchema = z
  .object({
    schemaVersion: z.literal(1),
    workspaceId: IdSchema,
    documentId: IdSchema,
  })
  .strict();

export const RunRecommendedPreferencesSchema = z
  .object({
    autonomy: z.enum(['SUGGEST', 'DRAFT', 'DELEGATED_SCOPED']),
    latencyPriority: z.enum(['INTERACTIVE', 'BALANCED', 'QUALITY']),
    requestedDiversity: z.enum(['NONE', 'LOW', 'MEDIUM', 'HIGH']),
    explanationDepth: z.enum(['BASIC', 'EXPANDED', 'DIAGNOSTIC']),
  })
  .strict();

export const RunStartPolicySchema = z
  .object({
    schemaVersion: z.literal(1),
    policyVersion: VersionSchema,
    policyHash: Sha256Schema,
    policyDefaultsHash: Sha256Schema,
    budget: RunBudgetSchema,
    autonomyOptions: z
      .array(z.enum(['SUGGEST', 'DRAFT', 'DELEGATED_SCOPED']))
      .min(1)
      .max(3),
    latencyOptions: z
      .array(z.enum(['INTERACTIVE', 'BALANCED', 'QUALITY']))
      .min(1)
      .max(3),
    diversityOptions: z
      .array(z.enum(['NONE', 'LOW', 'MEDIUM', 'HIGH']))
      .min(1)
      .max(4),
    explanationOptions: z
      .array(z.enum(['BASIC', 'EXPANDED', 'DIAGNOSTIC']))
      .min(1)
      .max(3),
    recommendedPreferences: RunRecommendedPreferencesSchema.optional(),
    maxEvidenceCount: z.number().int().nonnegative().safe(),
    /**
     * The `RunRequest.authoring` values this deployment admits. `crystal` is
     * published only where the crystal agent is composed (its model key is
     * configured); absent means `['candidate']`, as every policy published
     * before crystal authoring was.
     */
    authoringOptions: z
      .array(z.enum(['candidate', 'crystal']))
      .min(1)
      .max(2)
      .optional(),
  })
  .strict()
  .refine(
    (policy) => {
      const recommended = policy.recommendedPreferences;
      return (
        !recommended ||
        (policy.autonomyOptions.includes(recommended.autonomy) &&
          policy.latencyOptions.includes(recommended.latencyPriority) &&
          policy.diversityOptions.includes(recommended.requestedDiversity) &&
          policy.explanationOptions.includes(recommended.explanationDepth))
      );
    },
    {
      message:
        'Recommended preferences must be permitted by the published policy',
    },
  );

export type RunDestinationV1 = z.infer<typeof RunDestinationSchema>;
export type RequestedDesignScopeV1 = z.infer<typeof RequestedDesignScopeSchema>;
export type GestureInputV1 = z.infer<typeof GestureInputSchema>;
export type ReferenceUseRequestV1 = z.infer<typeof ReferenceUseRequestSchema>;
export type UserConstraintV1 = z.infer<typeof UserConstraintSchema>;
export type RunBudgetV1 = z.infer<typeof RunBudgetSchema>;
export type ClientCapabilitiesV1 = z.infer<typeof ClientCapabilitiesSchema>;
export type RunRequestV1 = z.infer<typeof RunRequestSchema>;
export type ReadStartPolicyInputV1 = z.infer<typeof ReadStartPolicyInputSchema>;
export type RunStartPolicyV1 = z.infer<typeof RunStartPolicySchema>;
