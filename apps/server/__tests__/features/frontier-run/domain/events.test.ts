import { describe, expect, it } from 'vitest'
import type { FrontierRunEventV1 } from '@/features/frontier-run/domain/events'
import {
  GENESIS_EVENT_HASH,
  hashEvent,
  hashEventChain,
} from '@/features/frontier-run/domain/events'

const started: FrontierRunEventV1 = {
  type: 'run-started',
  at: '2026-07-26T10:00:00.000Z',
  runId: 'r1',
  tenantId: 't1',
  workspaceId: 'w1',
  ownerId: 'o1',
  idempotencyKey: 'idem-run-1',
  taskRef: {
    tenantId: 't1',
    workspaceId: 'w1',
    ownerId: 'o1',
    runId: 'r1',
    artifactId: 'task-1',
    kind: 'frontier-task',
    sha256: `sha256:${'a'.repeat(64)}`,
    byteLength: 4,
    expiresAt: '2026-08-01T00:00:00.000Z',
  },
  contextRef: {
    tenantId: 't1',
    workspaceId: 'w1',
    ownerId: 'o1',
    runId: 'r1',
    artifactId: 'ctx-1',
    kind: 'frontier-context',
    sha256: `sha256:${'b'.repeat(64)}`,
    byteLength: 4,
    expiresAt: '2026-08-01T00:00:00.000Z',
  },
  finalGenerationPathManifestHash: 'manifest',
  policyHash: 'policy',
  maxCostUsd: 5,
  deadlineAt: '2026-08-01T00:00:00.000Z',
}

const cancelled: FrontierRunEventV1 = {
  type: 'cancellation-requested',
  at: '2026-07-26T10:01:00.000Z',
  runId: 'r1',
}

describe('event hash chain', () => {
  it('starts from a fixed genesis hash', () => {
    expect(GENESIS_EVENT_HASH).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(hashEventChain([])).toBe(GENESIS_EVENT_HASH)
  })

  it('produces a sha256-shaped head for a non-empty chain', () => {
    expect(hashEventChain([started])).toMatch(/^sha256:[a-f0-9]{64}$/)
  })

  it('is deterministic for the same sequence', () => {
    expect(hashEventChain([started, cancelled])).toBe(
      hashEventChain([started, cancelled]),
    )
  })

  it('changes when the order changes', () => {
    expect(hashEventChain([started, cancelled])).not.toBe(
      hashEventChain([cancelled, started]),
    )
  })

  it('changes when any field changes', () => {
    const tweaked = { ...started, policyHash: 'policy-2' }
    expect(hashEventChain([started])).not.toBe(hashEventChain([tweaked]))
  })

  it('chains: appending one event equals hashing that event onto the previous head', () => {
    const head1 = hashEventChain([started])
    expect(hashEventChain([started, cancelled])).toBe(
      hashEvent(head1, cancelled),
    )
  })

  it('is insensitive to key insertion order within one event', () => {
    const reordered = {
      runId: 'r1',
      at: '2026-07-26T10:01:00.000Z',
      type: 'cancellation-requested',
    } as FrontierRunEventV1
    expect(hashEventChain([reordered])).toBe(hashEventChain([cancelled]))
  })
})
