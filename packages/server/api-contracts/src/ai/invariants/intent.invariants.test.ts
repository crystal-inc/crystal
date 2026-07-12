import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { DesignIntentGraphWireSchema } from '../intent'
import { designIntentGraphArbitrary } from './_arbitraries'

describe('DesignIntentGraph invariants', () => {
  it('roundtrips valid graphs and canonicalizes every collection permutation', () => {
    fc.assert(
      fc.property(designIntentGraphArbitrary, fc.nat(), (intent, offset) => {
        const canonical = DesignIntentGraphWireSchema.parse(intent)
        const permuted = {
          ...intent,
          composition: { ...intent.composition, nodes: rotate(intent.composition.nodes, offset) },
          materialBindings: { ...intent.materialBindings, items: rotate(intent.materialBindings.items, offset + 1) },
          citations: { ...intent.citations, items: rotate(intent.citations.items, offset + 2) },
        }
        expect(DesignIntentGraphWireSchema.parse(permuted)).toEqual(canonical)
        expect(DesignIntentGraphWireSchema.parse(JSON.parse(JSON.stringify(canonical)))).toEqual(canonical)
      }),
    )
  })
})

function rotate<T>(items: readonly T[], offset: number): T[] {
  if (items.length === 0) return []
  const start = offset % items.length
  return [...items.slice(start), ...items.slice(0, start)]
}
