import { describe, expect, it } from 'vitest'
import { FrontierDraftProjectionEventSchema } from './projection'

const DIGEST = `sha256:${'a'.repeat(64)}`

function revision(revision: number, baseRevision: number | null) {
  return {
    kind: 'candidate-revision',
    runId: 'run-1',
    candidateId: 'candidate-1',
    revision,
    baseRevision,
    sourceHash: DIGEST,
    revisionDigest: DIGEST,
    rootIds: ['root-1'],
    operations: [],
    snapshot: {},
    resources: {},
    diagnostics: [],
  }
}

describe('frontier draft projection contract', () => {
  it('accepts richer server progress members while projecting only public fields', () => {
    expect(
      FrontierDraftProjectionEventSchema.parse({
        kind: 'planned',
        screenName: 'Home',
        sections: [
          { id: 'hero', intent: 'Introduce the product', role: 'hero' },
        ],
      }),
    ).toEqual({
      kind: 'planned',
      sections: [{ id: 'hero', intent: 'Introduce the product' }],
    })
    expect(
      FrontierDraftProjectionEventSchema.parse({
        kind: 'section-complete',
        sectionId: 'hero',
        ordinal: 0,
      }),
    ).toEqual({ kind: 'section-complete', sectionId: 'hero' })
    expect(
      FrontierDraftProjectionEventSchema.parse({
        kind: 'failed',
        stage: 'realization',
      }),
    ).toEqual({ kind: 'failed' })
  })

  it('requires every opaque candidate payload at the shared boundary', () => {
    const missingResources = revision(1, null) as Record<string, unknown>
    delete missingResources.resources
    expect(
      FrontierDraftProjectionEventSchema.safeParse(missingResources).success,
    ).toBe(false)
  })
})
