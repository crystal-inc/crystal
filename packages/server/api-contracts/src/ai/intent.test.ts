import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { designIntentGraphArbitrary } from './_arbitraries'
import { DesignIntentGraphSchema } from './intent'

describe('DesignIntentGraphSchema', () => {
  it('roundtrips valid bounded graphs and canonicalizes every ID-bearing collection', () => {
    fc.assert(
      fc.property(designIntentGraphArbitrary, (intent) => {
        const parsed = DesignIntentGraphSchema.parse(intent)
        expect(DesignIntentGraphSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
        expect(parsed.composition.nodes.map(({ id }) => id)).toEqual([...parsed.composition.nodes.map(({ id }) => id)].sort())
      }),
    )
  })

  it.each([
    ['duplicate node IDs', (intent: ReturnType<typeof validIntent>) => ({ ...intent, composition: { ...intent.composition, nodes: [...intent.composition.nodes, intent.composition.nodes[0]] } })],
    ['unresolved parents', (intent: ReturnType<typeof validIntent>) => ({ ...intent, composition: { ...intent.composition, nodes: intent.composition.nodes.map((node, index) => index === 1 ? { ...node, parentId: 'missing' } : node) } })],
    ['parent cycles', (intent: ReturnType<typeof validIntent>) => ({ ...intent, composition: { ...intent.composition, nodes: intent.composition.nodes.map((node, index) => index === 0 ? { ...node, parentId: 'child', placement: 'flow' } : { ...node, layout: 'flow' }) } })],
    ['invalid placement/container-layout pairs', (intent: ReturnType<typeof validIntent>) => ({ ...intent, composition: { ...intent.composition, nodes: intent.composition.nodes.map((node, index) => index === 1 ? { ...node, placement: 'grid' } : node) } })],
    ['unknown evidence citations', (intent: ReturnType<typeof validIntent>) => ({ ...intent, citations: [{ id: 'c-bad', evidenceId: 'unknown', decision: 'Copy', subject: { kind: 'node', id: 'root' } }] })],
  ])('rejects %s', (_name, mutate) => {
    expect(DesignIntentGraphSchema.safeParse(mutate(validIntent())).success).toBe(false)
  })

  it('rejects arbitrary model-authored patches', () => {
    expect(DesignIntentGraphSchema.safeParse({ ...validIntent(), patches: [{ op: 'replace', path: '/nodes/0', value: {} }] }).success).toBe(false)
  })
})

function validIntent() {
  return {
    schemaVersion: 1 as const,
    evidenceIds: ['e-1'],
    composition: {
      schemaVersion: 1 as const,
      nodes: [
        { id: 'root', role: 'page', parentId: null, placement: 'root' as const, layout: 'flow' as const, size: { width: { min: 1, max: 1200 }, height: { min: 1, max: 1200 } } },
        { id: 'child', role: 'hero', parentId: 'root', placement: 'flow' as const, layout: 'none' as const, size: { width: { min: 1, max: 1200 }, height: { min: 1, max: 1200 } } },
      ],
    },
    materialBindings: [{ id: 'binding-1', nodeId: 'child', kind: 'paint' as const, refId: 'paint-1' }],
    citations: [{ id: 'citation-1', evidenceId: 'e-1', decision: 'Use contrast', subject: { kind: 'binding' as const, id: 'binding-1' } }],
  }
}
