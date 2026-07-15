import { describe, expect, expectTypeOf, it } from 'vitest'
import type { AuthorizedPlanTurnResult, PlanTurnResult } from './index'
import { apiContract } from '../index'
import * as planningSchemas from './index'
import {
  CancelPlanRequestSchema,
  CancelPlanResultSchema,
  ContextRequestSchema,
  PlanTurnResultSchema,
  PlanningRetryDataSchema,
  StartPlanRequestSchema,
  UsageSummarySchema,
  aiContract,
} from './index'

const HASH = 'a'.repeat(64)

describe('AI planning transport', () => {
  it('registers exactly the public planning and candidate procedures', () => {
    expect(aiContract).toEqual({
      startPlan: expect.anything(),
      cancelPlan: expect.anything(),
      generateCandidate: expect.anything(),
      cancelCandidate: expect.anything(),
    })
    expect(apiContract.ai).toBe(aiContract)
  })

  it('accepts the terminal planning result variants including durable outcome unknown', () => {
    const issue = { code: 'invalid-evidence', message: 'Evidence is not eligible' }
    expect(PlanTurnResultSchema.safeParse(completeResult()).success).toBe(true)
    expect(PlanTurnResultSchema.safeParse({ schemaVersion: 1, kind: 'condition-input-rejected', issues: [issue], traceId: 'trace-1' }).success).toBe(true)
    expect(PlanTurnResultSchema.safeParse({ schemaVersion: 1, kind: 'insufficient-context', issues: [issue], traceId: 'trace-1' }).success).toBe(true)
    expect(PlanTurnResultSchema.safeParse(needsContextResult()).success).toBe(true)
    expect(PlanTurnResultSchema.safeParse({
      schemaVersion: 1,
      kind: 'outcome-unknown',
      code: 'OUTCOME_UNKNOWN',
      runId: 'run-1',
      traceId: 'trace-1',
    }).success).toBe(true)
  })

  it('scopes complete plan results to the actual envelope and returns an authorized result type', () => {
    const scopedSchema = createScopedResultSchema(securityEnvelope())
    expect(scopedSchema).toBeDefined()
    if (!scopedSchema) return

    const forged = scopedCompleteResult('invented-evidence')
    expect(PlanTurnResultSchema.safeParse(forged).success).toBe(true)
    expect(scopedSchema.safeParse(forged).success).toBe(false)
    const authorized = scopedSchema.safeParse(scopedCompleteResult('e-component'))
    expect(authorized.success).toBe(true)
    if (authorized.success) expectTypeOf(authorized.data).toMatchTypeOf<AuthorizedPlanTurnResult>()
    expectTypeOf<PlanTurnResult>().not.toMatchTypeOf<AuthorizedPlanTurnResult>()
  })

  it('requires versioned usage and exact token totals', () => {
    expect(UsageSummarySchema.safeParse({ schemaVersion: 1, inputTokens: 10, outputTokens: 5, totalTokens: 15 }).success).toBe(true)
    expect(UsageSummarySchema.safeParse({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }).success).toBe(false)
    expect(UsageSummarySchema.safeParse({ schemaVersion: 1, inputTokens: 10, outputTokens: 5, totalTokens: 14 }).success).toBe(false)
  })

  it('returns an opaque expiring plan artifact separately from the canonical plan hash', () => {
    const result = completeResult()
    expect(PlanTurnResultSchema.parse(result)).toMatchObject({
      planHash: HASH,
      planArtifactId: 'plan-artifact-1',
      planArtifactHash: 'b'.repeat(64),
      planArtifactExpiresAtEpochMs: 10_000,
    })
    expect(PlanTurnResultSchema.safeParse({ ...result, planArtifactExpiresAtEpochMs: 0 }).success).toBe(false)
    expect(PlanTurnResultSchema.safeParse({ ...result, planArtifactHash: result.planHash, planHash: undefined }).success).toBe(false)
  })

  it('requires versioned context requests with unique fields', () => {
    const request = contextRequest()
    expect(ContextRequestSchema.safeParse(request).success).toBe(true)
    expect(ContextRequestSchema.safeParse({ ...request, schemaVersion: undefined }).success).toBe(false)
    expect(ContextRequestSchema.safeParse({ ...request, fields: ['variants', 'variants'] }).success).toBe(false)
  })

  it('requires at least one context request and unique request IDs', () => {
    const result = needsContextResult()
    expect(PlanTurnResultSchema.safeParse({ ...result, requests: [] }).success).toBe(false)
    expect(PlanTurnResultSchema.safeParse({ ...result, requests: [contextRequest(), contextRequest()] }).success).toBe(false)
  })

  it('uses a workspace-scoped idempotent cancellation shape', () => {
    const input = { schemaVersion: 1, workspaceId: 'workspace-1', runId: 'run-1' }
    expect(CancelPlanRequestSchema.parse(input)).toEqual(input)
    expect(CancelPlanResultSchema.parse({ ...input, kind: 'cancelled' })).toEqual({ ...input, kind: 'cancelled' })
  })

  it('contracts a strict, versioned and bounded planning retry payload', () => {
    const retry = { schemaVersion: 1, retryAfterMs: 2_000, resetAtEpochMs: 10_000 }

    expect(PlanningRetryDataSchema.parse(retry)).toEqual(retry)
    expect(PlanningRetryDataSchema.safeParse({ ...retry, providerRequestId: 'secret' }).success).toBe(false)
    expect(PlanningRetryDataSchema.safeParse({ ...retry, retryAfterMs: -1 }).success).toBe(false)
    expect(PlanningRetryDataSchema.safeParse({ ...retry, resetAtEpochMs: Number.MAX_SAFE_INTEGER + 1 }).success).toBe(false)

    const errorDefinition = aiContract.startPlan['~orpc'].errorMap.PLANNING_RATE_LIMITED
    expect(errorDefinition).toMatchObject({ status: 429, message: 'Planning rate limit exceeded' })
    expect(errorDefinition?.data).toBe(PlanningRetryDataSchema)
  })

  it('publishes closed per-procedure planner error maps', () => {
    expect(Object.keys(aiContract.startPlan['~orpc'].errorMap).sort()).toEqual([
      'CONTENT_BLOCKED',
      'IDEMPOTENCY_CONFLICT',
      'INVALID_GENERATION_ENVELOPE',
      'INVALID_GENERATION_HASH',
      'PILOT_DISABLED',
      'PILOT_UNAUTHORIZED',
      'PLANNING_CANCELLED',
      'PLANNING_RATE_LIMITED',
      'PROVIDER_SCHEMA_INVALID',
      'PROVIDER_UNAVAILABLE',
    ])
    expect(Object.keys(aiContract.cancelPlan['~orpc'].errorMap).sort()).toEqual([
      'INVALID_GENERATION_ENVELOPE',
      'INVALID_GENERATION_HASH',
      'PILOT_DISABLED',
      'PILOT_UNAUTHORIZED',
      'PROVIDER_UNAVAILABLE',
    ])
    expect(aiContract.startPlan['~orpc'].errorMap).toMatchObject({
      PILOT_DISABLED: { status: 403, message: 'AI planning pilot is disabled' },
      PILOT_UNAUTHORIZED: { status: 403, message: 'Actor is not authorized for the AI planning pilot' },
      INVALID_GENERATION_ENVELOPE: { status: 400, message: 'Generation envelope is invalid' },
      INVALID_GENERATION_HASH: { status: 409, message: 'Generation hash does not match the authorized input' },
      IDEMPOTENCY_CONFLICT: { status: 409, message: 'Idempotency key conflicts with an existing planning request' },
      PLANNING_CANCELLED: { status: 409, message: 'Planning request was cancelled' },
      PROVIDER_UNAVAILABLE: { status: 503, message: 'Planning provider is unavailable' },
      PROVIDER_SCHEMA_INVALID: { status: 502, message: 'Planning provider returned an invalid result' },
      CONTENT_BLOCKED: { status: 422, message: 'AI content was blocked' },
    })
  })

  it('rejects non-SHA-256 hashes', () => {
    expect(StartPlanRequestSchema.safeParse({ ...startRequest(securityEnvelope()), snapshotHash: 'A'.repeat(64) }).success).toBe(false)
  })
})

function startRequest(envelope: unknown) {
  return {
    schemaVersion: 1,
    workspaceId: 'workspace-1',
    runId: 'run-1',
    idempotencyKey: 'idem-1',
    clientTraceId: 'trace-1',
    snapshotHash: HASH,
    envelopeHash: HASH,
    executionPolicyId: 'policy-1',
    envelope,
  }
}

function completeResult() {
  return {
    schemaVersion: 1,
    kind: 'complete',
    intent: {
      schemaVersion: 1,
      composition: {
        schemaVersion: 1,
        nodes: [{
          id: 'root',
          role: 'page',
          parentId: null,
          placement: 'root',
          layout: 'none',
          size: { width: { min: 1, max: 1200 }, height: { min: 1, max: 1200 } },
        }],
      },
      materialBindings: {
        schemaVersion: 1,
        items: [{ id: 'binding-1', nodeId: 'root', kind: 'paint', refId: 'paint-1' }],
      },
      citations: {
        schemaVersion: 1,
        items: [{ id: 'citation-1', evidenceId: 'e-1', decision: 'Set hierarchy', subject: { kind: 'node', id: 'root' } }],
      },
    },
    usage: { schemaVersion: 1, inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    traceId: 'trace-1',
    planHash: HASH,
    planArtifactId: 'plan-artifact-1',
    planArtifactHash: 'b'.repeat(64),
    planArtifactExpiresAtEpochMs: 10_000,
  }
}

function scopedCompleteResult(evidenceId: string) {
  const result = completeResult()
  return {
    ...result,
    intent: {
      ...result.intent,
      materialBindings: {
        schemaVersion: 1,
        items: [{ id: 'binding-1', nodeId: 'root', kind: 'local-component', refId: 'component-1' }],
      },
      citations: {
        schemaVersion: 1,
        items: [{ id: 'citation-1', evidenceId, decision: 'Reuse component', subject: { kind: 'binding', id: 'binding-1' } }],
      },
    },
  }
}

function contextRequest() {
  return {
    schemaVersion: 1,
    id: 'request-1',
    kind: 'component-variants',
    resourceId: 'component-1',
    fields: ['variants'],
    reason: 'Variants are required',
  }
}

function needsContextResult() {
  return {
    schemaVersion: 1,
    kind: 'needs-context',
    sessionId: 'session-1',
    requests: [contextRequest()],
    remainingBudget: { rounds: 1, bytes: 100, tokens: 100 },
  }
}

function securityEnvelope() {
  return {
    schemaVersion: 1,
    task: {
      schemaVersion: 1,
      id: 'task-1',
      prompt: 'Create a card',
      intentMode: 'explore',
      target: { kind: 'document', id: 'document-1' },
      constraints: [],
    },
    evidence: [{
      id: 'e-component',
      kind: 'local',
      origin: 'project',
      summary: 'Card component',
      resourceId: 'resource-component',
      contentHash: HASH,
      evidenceType: 'component',
      componentId: 'component-1',
      variants: [{ id: 'variant-1', name: 'Default', properties: [{ name: 'state', value: 'default' }] }],
    }],
  }
}

function createScopedResultSchema(input: unknown): {
  safeParse(value: unknown): { success: false } | { success: true; data: AuthorizedPlanTurnResult }
} | undefined {
  const create = (planningSchemas as unknown as {
    createPlanTurnResultSchema?: (brief: unknown) => {
      safeParse(value: unknown): { success: false } | { success: true; data: AuthorizedPlanTurnResult }
    }
  }).createPlanTurnResultSchema
  return create?.(input)
}
