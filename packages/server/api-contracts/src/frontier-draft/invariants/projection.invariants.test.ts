import { fc, it } from '@fast-check/vitest'
import { expect } from 'vitest'
import { FrontierDraftProjectionEventSchema } from '../projection'

const DIGEST = `sha256:${'a'.repeat(64)}`

function revision(revision: number, baseRevision: number | null) {
  return {
    kind: 'candidate-revision',
    runId: 'run-1',
    seq: 1,
    itemId: 'artifact-1',
    provenance: 'model',
    candidateId: 'candidate-1',
    revision,
    baseRevision,
    sourceHash: DIGEST,
    revisionDigest: DIGEST,
    plannedSectionCount: 1,
    sectionPreviews: [
      {
        sectionId: 'hero',
        ordinal: 0,
        attemptId: 'attempt-hero-1',
        fragmentHash: DIGEST,
        rootNodeId: 'root-1',
        sectionComplete: true,
      },
    ],
    rootIds: ['root-1'],
    operations: [],
    snapshot: {},
    resources: {},
    diagnostics: [],
  }
}

it.prop([fc.integer({ min: 1, max: 1_000_000 })])(
  'accepts every valid revision lineage and rejects a base at or beyond its revision',
  (number) => {
    const validBase = number === 1 ? null : number - 1
    expect(
      FrontierDraftProjectionEventSchema.safeParse(revision(number, validBase))
        .success,
    ).toBe(true)
    expect(
      FrontierDraftProjectionEventSchema.safeParse(revision(number, number))
        .success,
    ).toBe(false)
  },
)
