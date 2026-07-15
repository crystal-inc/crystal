import { describe, expect, it } from 'vitest'
import {
  CancelCandidateErrorMap,
  CancelPlanErrorMap,
  GenerateCandidateErrorMap,
  StartPlanErrorMap,
  aiContract,
} from './contract'
import { CancelCandidateRequestSchema, CandidateTurnResultSchema, GenerateCandidateRequestSchema } from './candidate'
import { StartPlanRequestSchema } from './planning'

describe('AI public contract compatibility', () => {
  it('exports exactly the two planning and two candidate procedures with closed stable failure maps', () => {
    expect(Object.keys(aiContract)).toEqual(['startPlan', 'cancelPlan', 'generateCandidate', 'cancelCandidate'])
    expect(StartPlanErrorMap).toEqual({
      PILOT_DISABLED: { status: 403, message: 'AI planning pilot is disabled' },
      PILOT_UNAUTHORIZED: { status: 403, message: 'Actor is not authorized for the AI planning pilot' },
      INVALID_GENERATION_ENVELOPE: { status: 400, message: 'Generation envelope is invalid' },
      INVALID_GENERATION_HASH: { status: 409, message: 'Generation hash does not match the authorized input' },
      IDEMPOTENCY_CONFLICT: { status: 409, message: 'Idempotency key conflicts with an existing planning request' },
      PLANNING_RATE_LIMITED: expect.objectContaining({ status: 429, message: 'Planning rate limit exceeded' }),
      PLANNING_CANCELLED: { status: 409, message: 'Planning request was cancelled' },
      PROVIDER_UNAVAILABLE: { status: 503, message: 'Planning provider is unavailable' },
      PROVIDER_SCHEMA_INVALID: { status: 502, message: 'Planning provider returned an invalid result' },
      CONTENT_BLOCKED: { status: 422, message: 'AI content was blocked' },
    })
    expect(Object.keys(CancelPlanErrorMap)).toEqual([
      'PILOT_DISABLED', 'PILOT_UNAUTHORIZED', 'INVALID_GENERATION_ENVELOPE',
      'INVALID_GENERATION_HASH', 'PROVIDER_UNAVAILABLE',
    ])
    expect(GenerateCandidateErrorMap).toEqual({
      PILOT_DISABLED: StartPlanErrorMap.PILOT_DISABLED,
      PILOT_UNAUTHORIZED: StartPlanErrorMap.PILOT_UNAUTHORIZED,
      INVALID_PLAN_ARTIFACT: { status: 400, message: 'Plan artifact is invalid' },
      PLAN_ARTIFACT_EXPIRED: { status: 410, message: 'Plan artifact has expired' },
      INVALID_PLAN_HASH: { status: 409, message: 'Plan hash does not match the stored artifact' },
      IDEMPOTENCY_CONFLICT: { status: 409, message: 'Idempotency key conflicts with an existing candidate request' },
      CANDIDATE_CANCELLED: { status: 409, message: 'Candidate request was cancelled' },
      CANDIDATE_RATE_LIMITED: expect.objectContaining({ status: 429, message: 'Candidate rate limit exceeded' }),
      CANDIDATE_BUDGET_EXCEEDED: { status: 422, message: 'Candidate cost budget exceeded' },
      PROVIDER_UNAVAILABLE: { status: 503, message: 'Candidate provider is unavailable' },
      PROVIDER_SCHEMA_INVALID: { status: 502, message: 'Candidate provider returned an invalid result' },
      CONTENT_BLOCKED: StartPlanErrorMap.CONTENT_BLOCKED,
    })
    expect(CancelCandidateErrorMap).toEqual({
      PILOT_DISABLED: StartPlanErrorMap.PILOT_DISABLED,
      PILOT_UNAUTHORIZED: StartPlanErrorMap.PILOT_UNAUTHORIZED,
      PROVIDER_UNAVAILABLE: { status: 503, message: 'Candidate provider is unavailable' },
    })
    expect(aiContract.generateCandidate['~orpc'].inputSchema).toBe(GenerateCandidateRequestSchema)
    expect(aiContract.generateCandidate['~orpc'].outputSchema).toBe(CandidateTurnResultSchema)
    expect(aiContract.cancelCandidate['~orpc'].inputSchema).toBe(CancelCandidateRequestSchema)
  })

  it('keeps the start input strict and free of provider-controlled transport fields', () => {
    const base = {
      schemaVersion: 1,
      workspaceId: 'workspace-1',
      runId: 'run-1',
      idempotencyKey: 'idem-1',
      clientTraceId: 'client-trace-1',
      snapshotHash: '1'.repeat(64),
      envelopeHash: '2'.repeat(64),
      executionPolicyId: 'pilot-v1',
      envelope: {
        schemaVersion: 1,
        task: {
          schemaVersion: 1,
          id: 'task-1',
          prompt: 'Design a page',
          intentMode: 'extend',
          target: { kind: 'document', id: 'document-1' },
          constraints: [],
        },
        evidence: [],
      },
    }
    expect(StartPlanRequestSchema.parse(base)).toEqual(base)
    for (const field of [
      'provider', 'model', 'apiKey', 'authorization', 'messages', 'base64Image',
      'reasoning', 'providerBoundHash', 'providerGenerationBrief',
    ]) expect(StartPlanRequestSchema.safeParse({ ...base, [field]: 'forbidden' }).success).toBe(false)
  })
})
