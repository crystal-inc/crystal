import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { GenerationBriefEnvelopeSchema, canonicalizeGenerationBriefEnvelope } from '../evidence'
import {
  componentEvidenceArbitrary,
  forbiddenWireKeyArbitrary,
  generationBriefEnvelopeArbitrary,
  unknownWireKeyArbitrary,
} from './_arbitraries'

const HASH = 'a'.repeat(64)

describe('GenerationBriefEnvelope invariants', () => {
  it('roundtrips every bounded valid envelope through JSON', () => {
    fc.assert(fc.property(generationBriefEnvelopeArbitrary, (input) => {
      const parsed = GenerationBriefEnvelopeSchema.parse(input)
      expect(GenerationBriefEnvelopeSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
    }))
  })

  it('canonicalizes arbitrary evidence and constraint permutations deterministically and immutably', () => {
    fc.assert(fc.property(generationBriefEnvelopeArbitrary, fc.nat(), (input, offset) => {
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
    }))
  })

  it('canonicalizes generated component permutations with at least two properties per variant', () => {
    fc.assert(fc.property(componentEvidenceArbitrary, (component) => {
      expect(component.variants.length).toBeGreaterThanOrEqual(2)
      for (const variant of component.variants) expect(variant.properties.length).toBeGreaterThanOrEqual(2)
      const raw = envelope([component]) as unknown as Parameters<typeof canonicalizeGenerationBriefEnvelope>[0]
      const canonical = canonicalizeGenerationBriefEnvelope(raw)
      expect(canonical).toEqual(GenerationBriefEnvelopeSchema.parse(raw))
      expect(canonicalizeGenerationBriefEnvelope(canonical)).toEqual(canonical)
    }))
  })

  it('rejects duplicate evidence IDs for every generated valid envelope', () => {
    fc.assert(fc.property(generationBriefEnvelopeArbitrary, (input) => {
      expect(GenerationBriefEnvelopeSchema.safeParse({
        ...input,
        evidence: [...input.evidence, input.evidence[0]],
      }).success).toBe(false)
    }))
  })

  it('rejects arbitrary unknown and forbidden keys at every local/external strict object level', () => {
    const fixtures = [...localEvidenceFixtures(), externalEvidence()]
    const nestedPaths: readonly (readonly (readonly (string | number)[])[])[] = [
      [['nodes', 0], ['nodes', 0, 'dimensions']],
      [['variants', 0], ['variants', 0, 'properties', 0]],
      [], [], [['dimensions']], [], [], [['dimensions', 0]], [], [],
    ]
    fc.assert(fc.property(fc.oneof(unknownWireKeyArbitrary, forbiddenWireKeyArbitrary), fc.string(), (key, value) => {
      for (const [index, fixture] of fixtures.entries()) {
        const paths = [[], ...(nestedPaths[index] ?? [])] as readonly (readonly (string | number)[])[]
        for (const nestedPath of paths) {
          expect(GenerationBriefEnvelopeSchema.safeParse(
            injectAtPath(envelope([fixture]), ['evidence', 0, ...nestedPath], key, value),
          ).success).toBe(false)
        }
      }
    }))
  })
})

function envelope(evidence: readonly unknown[]) {
  return {
    schemaVersion: 1,
    task: { schemaVersion: 1, id: 'task-1', prompt: 'Create', intentMode: 'explore', target: { kind: 'document', id: 'doc-1' }, constraints: [] },
    evidence,
  }
}

function common() {
  return { id: 'e-1', kind: 'local', origin: 'project', summary: 'Evidence', resourceId: 'resource-1', contentHash: HASH }
}

function localEvidenceFixtures() {
  const base = common()
  return [
    { ...base, evidenceType: 'structural-subgraph', rootIds: ['node-1'], nodes: [{ id: 'node-1', parentId: null, role: 'root', nativeType: 'frame', dimensions: { width: 10, height: 10 } }] },
    { ...base, evidenceType: 'component', componentId: 'component-1', variants: [{ id: 'variant-1', name: 'Default', properties: [{ name: 'state', value: 'default' }] }] },
    { ...base, evidenceType: 'variable', variableId: 'variable-1', path: 'theme.color', valueType: 'color', serializedValue: '#fff' },
    { ...base, evidenceType: 'content', contentId: 'content-1', text: 'Hello' },
    { ...base, evidenceType: 'image', assetId: 'asset-1', mimeType: 'image/png', dimensions: { width: 10, height: 10 } },
    { ...base, evidenceType: 'paint', paintId: 'paint-1', paintKind: 'solid' },
    { ...base, evidenceType: 'project-context', clusterId: 'cluster-1', medium: 'web', principles: ['Hierarchy'] },
    { ...base, evidenceType: 'taste', dimensions: [{ name: 'density', preference: 'balanced', confidence: 0.8 }] },
    { ...base, evidenceType: 'quality-gate', gateId: 'gate-1', metric: 'contrast', comparator: 'gte', threshold: 4.5 },
  ]
}

function externalEvidence() {
  return { id: 'e-external', kind: 'external', origin: 'precedent', summary: 'External', externalId: 'precedent-1', externalHash: HASH }
}

function rotate<T>(items: readonly T[], offset: number): T[] {
  if (items.length === 0) return []
  const start = offset % items.length
  return [...items.slice(start), ...items.slice(0, start)]
}

function injectAtPath(input: unknown, path: readonly (string | number)[], key: string, value: unknown): unknown {
  const clone = structuredClone(input) as Record<string | number, unknown>
  let target = clone
  for (const segment of path) target = target[segment] as Record<string | number, unknown>
  target[key] = value
  return clone
}
