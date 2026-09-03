import { describe, expect, it } from 'vitest'
import { FrontierDraftProjectionEventSchema } from './projection'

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

describe('frontier draft projection contract', () => {
  it('rejects application events without ordered run identity', () => {
    expect(
      FrontierDraftProjectionEventSchema.safeParse({
        kind: 'planned',
        sections: [{ id: 'hero', intent: 'Introduce the product' }],
      }).success,
    ).toBe(false)
  })

  it('accepts richer server progress members while projecting only public fields', () => {
    expect(
      FrontierDraftProjectionEventSchema.parse({
        kind: 'planned',
        runId: 'run-1',
        seq: 1,
        itemId: 'planning-1',
        provenance: 'host',
        screenName: 'Home',
        sections: [
          { id: 'hero', intent: 'Introduce the product', role: 'hero' },
        ],
      }),
    ).toEqual({
      kind: 'planned',
      runId: 'run-1',
      seq: 1,
      itemId: 'planning-1',
      provenance: 'host',
      sections: [{ id: 'hero', intent: 'Introduce the product' }],
    })
    expect(
      FrontierDraftProjectionEventSchema.parse({
        kind: 'section-complete',
        runId: 'run-1',
        seq: 2,
        itemId: 'section-hero',
        provenance: 'host',
        sectionId: 'hero',
        ordinal: 0,
      }),
    ).toEqual({
      kind: 'section-complete',
      runId: 'run-1',
      seq: 2,
      itemId: 'section-hero',
      provenance: 'host',
      sectionId: 'hero',
    })
    expect(
      FrontierDraftProjectionEventSchema.parse({
        kind: 'failed',
        runId: 'run-1',
        seq: 3,
        itemId: 'terminal-1',
        provenance: 'host',
        stage: 'realization',
      }),
    ).toEqual({
      kind: 'failed',
      runId: 'run-1',
      seq: 3,
      itemId: 'terminal-1',
      provenance: 'host',
    })
  })

  it('requires every opaque candidate payload at the shared boundary', () => {
    const missingResources = revision(1, null) as Record<string, unknown>
    delete missingResources.resources
    expect(
      FrontierDraftProjectionEventSchema.safeParse(missingResources).success,
    ).toBe(false)
  })

  it('requires canonical plan and attempt identity on every candidate revision', () => {
    const missingPlanIdentity = revision(1, null) as Record<string, unknown>
    delete missingPlanIdentity.plannedSectionCount
    delete missingPlanIdentity.sectionPreviews

    expect(
      FrontierDraftProjectionEventSchema.safeParse(missingPlanIdentity).success,
    ).toBe(false)
  })

  it('preserves canonical section preview identities for client-side planned-slot projection', () => {
    const projected = FrontierDraftProjectionEventSchema.parse({
      ...revision(1, null),
      plannedSectionCount: 3,
      sectionPreviews: [
        {
          sectionId: 'footer',
          ordinal: 2,
          attemptId: 'attempt-footer-1',
          fragmentHash: DIGEST,
          rootNodeId: 'draft:footer',
          sectionComplete: false,
        },
      ],
    })

    expect(projected).toMatchObject({
      plannedSectionCount: 3,
      sectionPreviews: [
        {
          sectionId: 'footer',
          ordinal: 2,
          attemptId: 'attempt-footer-1',
          rootNodeId: 'draft:footer',
          sectionComplete: false,
        },
      ],
    })
    expect(
      FrontierDraftProjectionEventSchema.safeParse({
        ...revision(1, null),
        plannedSectionCount: 3,
        sectionPreviews: [
          {
            sectionId: 'footer',
            ordinal: 2,
            attemptId: 'attempt-footer-1',
            fragmentHash: DIGEST,
            rootNodeId: 'draft:footer',
            sectionComplete: false,
          },
          {
            sectionId: 'plans',
            ordinal: 1,
            attemptId: 'attempt-plans-1',
            fragmentHash: DIGEST,
            rootNodeId: 'draft:plans',
            sectionComplete: false,
          },
        ],
      }).success,
    ).toBe(false)
  })

  it('accepts only assistant text as a model message and keeps activity host-owned', () => {
    expect(
      FrontierDraftProjectionEventSchema.parse({
        kind: 'model-message',
        contentKind: 'assistant-text',
        runId: 'run-1',
        seq: 1,
        itemId: 'message-1',
        provenance: 'model',
        messageId: 'message-1',
        phase: 'delta',
        text: 'Building the page',
      }),
    ).toMatchObject({ kind: 'model-message', provenance: 'model' })
    expect(
      FrontierDraftProjectionEventSchema.safeParse({
        kind: 'model-message',
        contentKind: 'reasoning',
        runId: 'run-1',
        seq: 2,
        itemId: 'message-1',
        provenance: 'model',
        messageId: 'message-1',
        phase: 'delta',
        text: 'private reasoning',
      }).success,
    ).toBe(false)
  })

  it('carries one provider-neutral run output completion milestone', () => {
    expect(
      FrontierDraftProjectionEventSchema.parse({
        kind: 'model-output-ended',
        runId: 'run-1',
        seq: 3,
        itemId: 'run-1:activity:model-output-ended',
        provenance: 'host',
      }),
    ).toMatchObject({ kind: 'model-output-ended', provenance: 'host' })
  })
})
