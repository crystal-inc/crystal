import fc from 'fast-check'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { AuthorizedPlanTurnResult, PlanTurnResult } from './index'
import {
  forbiddenWireKeyArbitrary,
  generationBriefEnvelopeArbitrary,
  unknownWireKeyArbitrary,
} from './_arbitraries'
import { apiContract } from '../index'
import * as planningSchemas from './index'
import {
  CancelPlanRequestSchema,
  CancelPlanResultSchema,
  ContextRequestSchema,
  PlanTurnResultSchema,
  StartPlanRequestSchema,
  UsageSummarySchema,
  aiContract,
} from './index'

const HASH = 'a'.repeat(64)

describe('AI planning transport', () => {
  it('registers exactly the public start and cancel procedures', () => {
    expect(aiContract).toEqual({ startPlan: expect.anything(), cancelPlan: expect.anything() })
    expect(apiContract.ai).toBe(aiContract)
  })

  it('accepts the four terminal planning result variants including condition rejection', () => {
    const issue = { code: 'invalid-evidence', message: 'Evidence is not eligible' }
    expect(PlanTurnResultSchema.safeParse(completeResult()).success).toBe(true)
    expect(PlanTurnResultSchema.safeParse({ schemaVersion: 1, kind: 'condition-input-rejected', issues: [issue], traceId: 'trace-1' }).success).toBe(true)
    expect(PlanTurnResultSchema.safeParse({ schemaVersion: 1, kind: 'insufficient-context', issues: [issue], traceId: 'trace-1' }).success).toBe(true)
    expect(PlanTurnResultSchema.safeParse(needsContextResult()).success).toBe(true)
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

  it('rejects forbidden fields at every nested client-request boundary', () => {
    fc.assert(
      fc.property(fc.oneof(forbiddenWireKeyArbitrary, unknownWireKeyArbitrary), fc.string(), (field, value) => {
        const input = startRequest(securityEnvelope())
        const paths = [
          [],
          ['envelope'],
          ['envelope', 'task'],
          ['envelope', 'task', 'target'],
          ['envelope', 'evidence', 0],
          ['envelope', 'evidence', 0, 'variants', 0],
          ['envelope', 'evidence', 0, 'variants', 0, 'properties', 0],
        ] as const
        for (const path of paths) {
          expect(StartPlanRequestSchema.safeParse(injectAtPath(input, path, field, value)).success).toBe(false)
        }
      }),
    )
  })

  it('rejects forbidden fields at every nested result boundary', () => {
    fc.assert(
      fc.property(fc.oneof(forbiddenWireKeyArbitrary, unknownWireKeyArbitrary), fc.string(), (field, value) => {
        const complete = completeResult()
        const completePaths = [
          [],
          ['intent'],
          ['intent', 'composition'],
          ['intent', 'composition', 'nodes', 0],
          ['intent', 'composition', 'nodes', 0, 'size'],
          ['intent', 'composition', 'nodes', 0, 'size', 'width'],
          ['intent', 'materialBindings'],
          ['intent', 'materialBindings', 'items', 0],
          ['intent', 'citations'],
          ['intent', 'citations', 'items', 0],
          ['intent', 'citations', 'items', 0, 'subject'],
          ['usage'],
        ] as const
        for (const path of completePaths) {
          expect(PlanTurnResultSchema.safeParse(injectAtPath(complete, path, field, value)).success).toBe(false)
        }

        const context = needsContextResult()
        for (const path of [[], ['requests', 0], ['remainingBudget']] as const) {
          expect(PlanTurnResultSchema.safeParse(injectAtPath(context, path, field, value)).success).toBe(false)
        }

        const rejected = {
          schemaVersion: 1,
          kind: 'condition-input-rejected',
          issues: [{ code: 'invalid-evidence', message: 'Rejected' }],
          traceId: 'trace-1',
        }
        expect(PlanTurnResultSchema.safeParse(injectAtPath(rejected, ['issues', 0], field, value)).success).toBe(false)
      }),
    )
  })

  it('roundtrips valid bounded start requests and rejects non-SHA-256 hashes', () => {
    fc.assert(
      fc.property(generationBriefEnvelopeArbitrary, (envelope) => {
        const parsed = StartPlanRequestSchema.parse(startRequest(envelope))
        expect(StartPlanRequestSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
      }),
    )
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

function injectAtPath(input: unknown, path: readonly (string | number)[], key: string, value: unknown): unknown {
  const clone = structuredClone(input) as Record<string | number, unknown>
  let target = clone
  for (const segment of path) target = target[segment] as Record<string | number, unknown>
  target[key] = value
  return clone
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
