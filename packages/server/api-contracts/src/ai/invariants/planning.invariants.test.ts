import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { PlanTurnResultSchema, StartPlanRequestSchema } from '../planning'
import { forbiddenWireKeyArbitrary, generationBriefEnvelopeArbitrary, unknownWireKeyArbitrary } from './_arbitraries'

const HASH = 'a'.repeat(64)

describe('planning wire invariants', () => {
  it('rejects unknown fields at every nested client-request boundary', () => {
    fc.assert(fc.property(fc.oneof(forbiddenWireKeyArbitrary, unknownWireKeyArbitrary), fc.string(), (field, value) => {
      const input = startRequest(securityEnvelope())
      const paths = [[], ['envelope'], ['envelope', 'task'], ['envelope', 'task', 'target'], ['envelope', 'evidence', 0], ['envelope', 'evidence', 0, 'variants', 0], ['envelope', 'evidence', 0, 'variants', 0, 'properties', 0]] as const
      for (const path of paths) expect(StartPlanRequestSchema.safeParse(injectAtPath(input, path, field, value)).success).toBe(false)
    }))
  })

  it('rejects unknown fields at every nested result boundary', () => {
    fc.assert(fc.property(fc.oneof(forbiddenWireKeyArbitrary, unknownWireKeyArbitrary), fc.string(), (field, value) => {
      const complete = completeResult()
      const paths = [[], ['intent'], ['intent', 'composition'], ['intent', 'composition', 'nodes', 0], ['intent', 'composition', 'nodes', 0, 'size'], ['intent', 'composition', 'nodes', 0, 'size', 'width'], ['intent', 'materialBindings'], ['intent', 'materialBindings', 'items', 0], ['intent', 'citations'], ['intent', 'citations', 'items', 0], ['intent', 'citations', 'items', 0, 'subject'], ['usage']] as const
      for (const path of paths) expect(PlanTurnResultSchema.safeParse(injectAtPath(complete, path, field, value)).success).toBe(false)
      const context = needsContextResult()
      for (const path of [[], ['requests', 0], ['remainingBudget']] as const) expect(PlanTurnResultSchema.safeParse(injectAtPath(context, path, field, value)).success).toBe(false)
    }))
  })

  it('roundtrips valid bounded start requests', () => {
    fc.assert(fc.property(generationBriefEnvelopeArbitrary, (envelope) => {
      const parsed = StartPlanRequestSchema.parse(startRequest(envelope))
      expect(StartPlanRequestSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
    }))
  })
})

function startRequest(envelope: unknown) {
  return { schemaVersion: 1, workspaceId: 'workspace-1', runId: 'run-1', idempotencyKey: 'idem-1', clientTraceId: 'trace-1', snapshotHash: HASH, envelopeHash: HASH, executionPolicyId: 'policy-1', envelope }
}

function securityEnvelope() {
  return { schemaVersion: 1, task: { schemaVersion: 1, id: 'task-1', prompt: 'Create', intentMode: 'explore', target: { kind: 'document', id: 'doc-1' }, constraints: [] }, evidence: [{ id: 'e-component', kind: 'local', origin: 'project', summary: 'Component', resourceId: 'resource-1', contentHash: HASH, evidenceType: 'component', componentId: 'component-1', variants: [{ id: 'variant-1', name: 'Default', properties: [{ name: 'state', value: 'default' }] }] }] }
}

function completeResult() {
  return { schemaVersion: 1, kind: 'complete', intent: { schemaVersion: 1, composition: { schemaVersion: 1, nodes: [{ id: 'root', role: 'page', parentId: null, placement: 'root', layout: 'none', size: { width: { min: 1, max: 10 }, height: { min: 1, max: 10 } } }] }, materialBindings: { schemaVersion: 1, items: [{ id: 'binding-1', nodeId: 'root', kind: 'paint', refId: 'paint-1' }] }, citations: { schemaVersion: 1, items: [{ id: 'citation-1', evidenceId: 'e-1', decision: 'Decision', subject: { kind: 'node', id: 'root' } }] } }, usage: { schemaVersion: 1, inputTokens: 1, outputTokens: 1, totalTokens: 2 }, traceId: 'trace-1', planHash: HASH, planArtifactId: 'artifact-1', planArtifactHash: 'b'.repeat(64), planArtifactExpiresAtEpochMs: 10_000 }
}

function needsContextResult() {
  return { schemaVersion: 1, kind: 'needs-context', sessionId: 'session-1', requests: [{ schemaVersion: 1, id: 'request-1', kind: 'component-variants', resourceId: 'component-1', fields: ['variants'], reason: 'Needed' }], remainingBudget: { rounds: 1, bytes: 100, tokens: 100 } }
}

function injectAtPath(input: unknown, path: readonly (string | number)[], key: string, value: unknown): unknown {
  const clone = structuredClone(input) as Record<string | number, unknown>
  let target = clone
  for (const segment of path) target = target[segment] as Record<string | number, unknown>
  target[key] = value
  return clone
}
