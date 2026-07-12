import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { generationBriefEnvelopeArbitrary } from './_arbitraries'
import { GenerationBriefEnvelopeSchema, canonicalizeGenerationBriefEnvelope } from './evidence'

const HASH = 'a'.repeat(64)
const INTENT_MODES = ['continue', 'extend', 'explore', 'break', 'reference-directed'] as const

describe('GenerationBriefEnvelopeSchema', () => {
  it('accepts exactly the five planning intent modes', () => {
    for (const intentMode of INTENT_MODES) {
      expect(GenerationBriefEnvelopeSchema.safeParse(envelope([], intentMode)).success).toBe(true)
    }
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([], 'generate')).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([], 'edit')).success).toBe(false)
  })

  it('accepts every strict typed local evidence payload', () => {
    for (const evidence of localEvidenceFixtures()) {
      expect(GenerationBriefEnvelopeSchema.safeParse(envelope([evidence])).success).toBe(true)
    }
  })

  it('rejects duplicate, unresolved, and cyclic structural subgraphs', () => {
    const structural = structuralEvidenceFixture()
    const node = structural.nodes[0]
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...structural, nodes: [node, node] }])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...structural, rootIds: ['missing'] }])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{
      ...structural,
      rootIds: ['a'],
      nodes: [
        { ...node, id: 'a', parentId: 'b' },
        { ...node, id: 'b', parentId: 'a' },
      ],
    }])).success).toBe(false)
  })

  it('rejects arbitrary payloads, raw image bytes, and unbounded local fields', () => {
    const image = localEvidenceFixtures()[4]!
    const content = localEvidenceFixtures()[3]!
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...image, dataUri: 'data:image/png;base64,AAAA' }])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...content, text: 'x'.repeat(20_001) }])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...content, payload: { arbitrary: true } }])).success).toBe(false)
  })

  it('roundtrips every bounded valid envelope through JSON', () => {
    fc.assert(
      fc.property(generationBriefEnvelopeArbitrary, (input) => {
        const parsed = GenerationBriefEnvelopeSchema.parse(input)
        expect(GenerationBriefEnvelopeSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
      }),
    )
  })

  it('canonicalizes arbitrary evidence and constraint permutations deterministically and immutably', () => {
    fc.assert(
      fc.property(generationBriefEnvelopeArbitrary, fc.nat(), (input, offset) => {
        const original = structuredClone(input)
        const permuted = {
          ...input,
          task: { ...input.task, constraints: rotate(input.task.constraints, offset) },
          evidence: rotate(input.evidence, offset + 1),
        }
        const canonical = canonicalizeGenerationBriefEnvelope(input)
        expect(canonicalizeGenerationBriefEnvelope(permuted)).toEqual(canonical)
        expect(canonicalizeGenerationBriefEnvelope(canonical)).toEqual(canonical)
        expect(input).toEqual(original)
      }),
    )
  })

  it('rejects duplicate evidence IDs and duplicate external references', () => {
    fc.assert(
      fc.property(generationBriefEnvelopeArbitrary, (input) => {
        expect(
          GenerationBriefEnvelopeSchema.safeParse({
            ...input,
            evidence: [...input.evidence, input.evidence[0]],
          }).success,
        ).toBe(false)
      }),
    )

    const first = externalEvidence('e-1', 'precedent-1', HASH)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([first, { ...first, id: 'e-2' }])).success).toBe(false)
    expect(
      GenerationBriefEnvelopeSchema.safeParse(
        envelope([first, externalEvidence('e-2', 'precedent-1', 'b'.repeat(64))]),
      ).success,
    ).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([first, { ...first }])).success).toBe(false)
  })

  it('rejects incomplete external ID/hash pairs and non-canonical hashes', () => {
    const external = externalEvidence('e-1', 'precedent-1', HASH)
    const { externalHash: _hash, ...withoutHash } = external
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([withoutHash])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...external, externalHash: 'A'.repeat(64) }])).success).toBe(false)
  })
})

function envelope(evidence: readonly unknown[], intentMode: string = 'explore') {
  return {
    schemaVersion: 1,
    task: {
      schemaVersion: 1,
      id: 'task-1',
      prompt: 'Create a card',
      intentMode,
      target: { kind: 'document', id: 'document-1' },
      constraints: ['Preserve content'],
    },
    evidence,
  }
}

function localEvidenceFixtures() {
  const common = localEvidenceCommon()
  return [
    structuralEvidenceFixture(),
    {
      ...common,
      evidenceType: 'component',
      componentId: 'component-1',
      variants: [{ id: 'variant-1', name: 'Default', properties: [{ name: 'state', value: 'default' }] }],
    },
    { ...common, evidenceType: 'variable', variableId: 'variable-1', path: 'theme.color', valueType: 'color', serializedValue: '#ffffff' },
    { ...common, evidenceType: 'content', contentId: 'content-1', text: 'Hello' },
    { ...common, evidenceType: 'image', assetId: 'asset-1', mimeType: 'image/png', dimensions: { width: 640, height: 480 } },
    { ...common, evidenceType: 'paint', paintId: 'paint-1', paintKind: 'solid' },
    { ...common, evidenceType: 'project-context', clusterId: 'cluster-1', medium: 'web', principles: ['Clear hierarchy'] },
    { ...common, evidenceType: 'taste', dimensions: [{ name: 'density', preference: 'balanced', confidence: 0.8 }] },
    { ...common, evidenceType: 'quality-gate', gateId: 'gate-1', metric: 'contrast-ratio', comparator: 'gte', threshold: 4.5 },
  ]
}

function localEvidenceCommon() {
  return {
    id: 'e-1',
    kind: 'local',
    origin: 'project',
    summary: 'Local evidence',
    resourceId: 'resource-1',
    contentHash: HASH,
  }
}

function structuralEvidenceFixture() {
  const common = localEvidenceCommon()
  const node = {
    id: 'node-1',
    parentId: null,
    role: 'root',
    nativeType: 'frame',
    dimensions: { width: 320, height: 240 },
  }
  return { ...common, evidenceType: 'structural-subgraph', rootIds: ['node-1'], nodes: [node] }
}

function externalEvidence(id: string, externalId: string, externalHash: string) {
  return {
    id,
    kind: 'external',
    origin: 'precedent',
    summary: 'External evidence',
    externalId,
    externalHash,
    rationale: 'Provides a structural precedent',
  }
}

function rotate<T>(items: readonly T[], offset: number): T[] {
  if (items.length === 0) return []
  const start = offset % items.length
  return [...items.slice(start), ...items.slice(0, start)]
}
