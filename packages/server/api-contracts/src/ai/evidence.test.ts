import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { generationBriefEnvelopeArbitrary } from './_arbitraries'
import { GenerationBriefEnvelopeSchema, canonicalizeGenerationBriefEnvelope } from './evidence'

describe('GenerationBriefEnvelopeSchema', () => {
  it('roundtrips every bounded valid envelope through JSON', () => {
    fc.assert(
      fc.property(generationBriefEnvelopeArbitrary, (envelope) => {
        const parsed = GenerationBriefEnvelopeSchema.parse(envelope)
        expect(GenerationBriefEnvelopeSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
      }),
    )
  })

  it('canonical ordering is deterministic and idempotent', () => {
    fc.assert(
      fc.property(generationBriefEnvelopeArbitrary, (envelope) => {
        const reversed = { ...envelope, evidence: [...envelope.evidence].reverse() }
        const canonical = canonicalizeGenerationBriefEnvelope(envelope)
        expect(canonicalizeGenerationBriefEnvelope(reversed)).toEqual(canonical)
        expect(canonicalizeGenerationBriefEnvelope(canonical)).toEqual(canonical)
        expect(canonical.evidence.map(({ id }) => id)).toEqual([...canonical.evidence.map(({ id }) => id)].sort())
      }),
    )
  })

  it('rejects duplicate evidence IDs', () => {
    fc.assert(
      fc.property(generationBriefEnvelopeArbitrary, (envelope) => {
        expect(
          GenerationBriefEnvelopeSchema.safeParse({
            ...envelope,
            evidence: [...envelope.evidence, envelope.evidence[0]],
          }).success,
        ).toBe(false)
      }),
    )
  })

  it('rejects incomplete external ID/hash pairs and non-canonical hashes', () => {
    const base = {
      schemaVersion: 1,
      task: {
        schemaVersion: 1,
        id: 'task-1',
        prompt: 'Create a card',
        intentMode: 'generate',
        target: { kind: 'document', id: 'document-1' },
        constraints: [],
      },
    }
    expect(
      GenerationBriefEnvelopeSchema.safeParse({
        ...base,
        evidence: [{ id: 'e-1', kind: 'external', origin: 'precedent', summary: 'A', externalId: 'p-1' }],
      }).success,
    ).toBe(false)
    expect(
      GenerationBriefEnvelopeSchema.safeParse({
        ...base,
        evidence: [
          {
            id: 'e-1', kind: 'external', origin: 'precedent', summary: 'A', externalId: 'p-1',
            externalHash: 'A'.repeat(64),
          },
        ],
      }).success,
    ).toBe(false)
  })

  it('accepts an empty evidence set as a bounded brief edge case', () => {
    expect(
      GenerationBriefEnvelopeSchema.safeParse({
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
      }).success,
    ).toBe(true)
  })
})
