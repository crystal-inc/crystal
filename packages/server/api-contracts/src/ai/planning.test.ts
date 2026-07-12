import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { generationBriefEnvelopeArbitrary } from './_arbitraries'
import { apiContract } from '../index'
import {
  CancelPlanRequestSchema,
  CancelPlanResultSchema,
  PlanTurnResultSchema,
  StartPlanRequestSchema,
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
    expect(PlanTurnResultSchema.safeParse({
      schemaVersion: 1,
      kind: 'complete',
      intent: validIntent(),
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      traceId: 'trace-1',
    }).success).toBe(true)
    expect(PlanTurnResultSchema.safeParse({ schemaVersion: 1, kind: 'condition-input-rejected', issues: [issue], traceId: 'trace-1' }).success).toBe(true)
    expect(PlanTurnResultSchema.safeParse({ schemaVersion: 1, kind: 'insufficient-context', issues: [issue], traceId: 'trace-1' }).success).toBe(true)
    expect(PlanTurnResultSchema.safeParse({ schemaVersion: 1, kind: 'needs-context', sessionId: 'session-1', requests: [], remainingBudget: { rounds: 1, bytes: 100, tokens: 100 } }).success).toBe(true)
  })

  it('uses a workspace-scoped idempotent cancellation shape', () => {
    const input = { schemaVersion: 1, workspaceId: 'workspace-1', runId: 'run-1' }
    expect(CancelPlanRequestSchema.parse(input)).toEqual(input)
    expect(CancelPlanResultSchema.parse({ ...input, kind: 'cancelled' })).toEqual({ ...input, kind: 'cancelled' })
  })

  it('rejects forbidden provider wire fields at every client-input level', () => {
    const forbiddenField = fc.constantFrom('provider', 'model', 'apiKey', 'rawProviderMessage', 'chainOfThought')
    fc.assert(
      fc.property(generationBriefEnvelopeArbitrary, forbiddenField, fc.string(), (envelope, field, value) => {
        const input = {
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
        const locations = [
          { ...input, [field]: value },
          { ...input, envelope: { ...envelope, [field]: value } },
          { ...input, envelope: { ...envelope, task: { ...envelope.task, [field]: value } } },
          { ...input, envelope: { ...envelope, task: { ...envelope.task, target: { ...envelope.task.target, [field]: value } } } },
          ...(envelope.evidence[0]
            ? [{ ...input, envelope: { ...envelope, evidence: [{ ...envelope.evidence[0], [field]: value }, ...envelope.evidence.slice(1)] } }]
            : []),
        ]
        for (const candidate of locations) expect(StartPlanRequestSchema.safeParse(candidate).success).toBe(false)
      }),
    )
  })

  it('rejects unknown fields and non-SHA-256 request hashes', () => {
    expect(CancelPlanRequestSchema.safeParse({ schemaVersion: 1, workspaceId: 'w', runId: 'r', extra: true }).success).toBe(false)
    const envelope = {
      schemaVersion: 1,
      task: {
        schemaVersion: 1,
        id: 'task-1',
        prompt: 'Create a card',
        intentMode: 'generate',
        target: { kind: 'document', id: 'document-1' },
        constraints: [],
      },
      evidence: [],
    }
    expect(StartPlanRequestSchema.safeParse({
      schemaVersion: 1,
      workspaceId: 'workspace-1',
      runId: 'run-1',
      idempotencyKey: 'idem-1',
      clientTraceId: 'trace-1',
      snapshotHash: 'A'.repeat(64),
      envelopeHash: HASH,
      executionPolicyId: 'policy-1',
      envelope,
    }).success).toBe(false)
  })
})

function validIntent() {
  return {
    schemaVersion: 1,
    evidenceIds: ['e-1'],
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
    materialBindings: [],
    citations: [{ id: 'citation-1', evidenceId: 'e-1', decision: 'Set hierarchy', subject: { kind: 'node', id: 'root' } }],
  }
}
