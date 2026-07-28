import { describe, expect, it } from 'vitest'
import type { OwnerScopedArtifactRefV1 } from '@/contracts/frontier-run'
import { ArtifactAccessDeniedError } from '@/features/frontier-run/domain/frontier-run.errors'
import { assertArtifactReadable } from '@/features/frontier-run/domain/artifact-access'

const principal = {
  tenantId: 't1',
  workspaceId: 'w1',
  ownerId: 'o1',
  principalId: 'user-1',
}

const ref: OwnerScopedArtifactRefV1<'frontier-candidate'> = {
  tenantId: 't1',
  workspaceId: 'w1',
  ownerId: 'o1',
  runId: 'r1',
  artifactId: 'cand-1',
  kind: 'frontier-candidate',
  sha256: `sha256:${'a'.repeat(64)}`,
  byteLength: 10,
  expiresAt: '2026-08-01T00:00:00.000Z',
}

const base = {
  principal,
  ref,
  runId: 'r1',
  expectedKind: 'frontier-candidate' as const,
  expectedSha256: `sha256:${'a'.repeat(64)}`,
  nowIso: '2026-07-26T10:00:00.000Z',
}

describe('assertArtifactReadable', () => {
  it('allows a fully matching dereference', () => {
    expect(() => assertArtifactReadable(base)).not.toThrow()
  })

  it('denies a tenant mismatch', () => {
    expect(() =>
      assertArtifactReadable({
        ...base,
        principal: { ...principal, tenantId: 't2' },
      }),
    ).toThrow(/tenant/i)
  })

  it('denies a workspace mismatch', () => {
    expect(() =>
      assertArtifactReadable({
        ...base,
        principal: { ...principal, workspaceId: 'w2' },
      }),
    ).toThrow(/workspace/i)
  })

  it('denies an owner mismatch', () => {
    expect(() =>
      assertArtifactReadable({
        ...base,
        principal: { ...principal, ownerId: 'o2' },
      }),
    ).toThrow(/owner/i)
  })

  it('denies a run mismatch even when everything else matches', () => {
    expect(() => assertArtifactReadable({ ...base, runId: 'r2' })).toThrow(
      /run/i,
    )
  })

  it('denies a kind mismatch', () => {
    expect(() =>
      assertArtifactReadable({
        ...base,
        expectedKind: 'frontier-plan' as never,
      }),
    ).toThrow(/kind/i)
  })

  it('denies an expired artifact', () => {
    expect(() =>
      assertArtifactReadable({ ...base, nowIso: '2026-09-01T00:00:00.000Z' }),
    ).toThrow(/expired/i)
  })

  it('denies a hash mismatch', () => {
    expect(() =>
      assertArtifactReadable({
        ...base,
        expectedSha256: `sha256:${'b'.repeat(64)}`,
      }),
    ).toThrow(/hash/i)
  })

  it('is not satisfied by a matching ownerId alone', () => {
    // Same owner, different tenant AND different run — the spec's explicit non-authorization case.
    expect(() =>
      assertArtifactReadable({
        ...base,
        principal: { ...principal, tenantId: 'other' },
        runId: 'other-run',
      }),
    ).toThrow(ArtifactAccessDeniedError)
  })

  it('enforces the task target workspace for preview and commit', () => {
    expect(() =>
      assertArtifactReadable({
        ...base,
        purpose: 'commit',
        taskTargetWorkspaceId: 'w-other',
      }),
    ).toThrow(/target workspace/i)
    expect(() =>
      assertArtifactReadable({
        ...base,
        purpose: 'commit',
        taskTargetWorkspaceId: 'w1',
      }),
    ).not.toThrow()
  })

  it('denies preview and commit when the task target workspace is absent', () => {
    // Omitting it must not be an implicit pass — the clause is additive for these purposes.
    for (const purpose of ['preview', 'commit'] as const) {
      expect(() => assertArtifactReadable({ ...base, purpose })).toThrow(
        /requires the task target workspace/i,
      )
    }
  })
})
