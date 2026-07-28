import { describe, expect, it } from 'vitest'
import {
  FRONTIER_ARTIFACT_KINDS,
  OwnerScopedArtifactRefSchema,
  ownerScopedArtifactRefSchema,
} from '@/contracts/frontier-run/artifact-ref'

const validRef = {
  tenantId: 't1',
  workspaceId: 'w1',
  ownerId: 'o1',
  runId: 'r1',
  artifactId: 'a1',
  kind: 'frontier-task',
  sha256: `sha256:${'a'.repeat(64)}`,
  byteLength: 12,
  expiresAt: '2026-08-01T00:00:00.000Z',
}

describe('OwnerScopedArtifactRefSchema', () => {
  it('accepts a well-formed reference', () => {
    expect(OwnerScopedArtifactRefSchema.parse(validRef)).toEqual(validRef)
  })

  it('declares all 33 artifact kinds from the spec, each exactly once', () => {
    // §10.7:1818-1851 enumerates 33 kinds. The count is asserted so silently
    // dropping one is a test failure rather than an authorization hole, and the
    // uniqueness check catches a duplicate that would mask an omission.
    expect(FRONTIER_ARTIFACT_KINDS).toHaveLength(33)
    expect(new Set(FRONTIER_ARTIFACT_KINDS).size).toBe(
      FRONTIER_ARTIFACT_KINDS.length,
    )
    expect(FRONTIER_ARTIFACT_KINDS).toContain('professional-readiness-decision')
    expect(FRONTIER_ARTIFACT_KINDS).toContain('native-candidate-patch')
  })

  it('rejects an unknown field (strict)', () => {
    expect(() =>
      OwnerScopedArtifactRefSchema.parse({ ...validRef, extra: 1 }),
    ).toThrow()
  })

  it('rejects a bare hex digest without the sha256: prefix', () => {
    expect(() =>
      OwnerScopedArtifactRefSchema.parse({ ...validRef, sha256: 'a'.repeat(64) }),
    ).toThrow()
  })

  it('rejects a negative byteLength', () => {
    expect(() =>
      OwnerScopedArtifactRefSchema.parse({ ...validRef, byteLength: -1 }),
    ).toThrow()
  })

  it('narrows kind with ownerScopedArtifactRefSchema', () => {
    const taskRef = ownerScopedArtifactRefSchema('frontier-task')
    expect(taskRef.parse(validRef).kind).toBe('frontier-task')
    expect(() => taskRef.parse({ ...validRef, kind: 'frontier-plan' })).toThrow()
  })
})
