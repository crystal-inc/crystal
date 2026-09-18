import { describe, expect, it } from 'vitest'
import {
  CanvasAutocompleteRequestSchema,
  canvasAutocompleteContract,
} from './contract'

const validRequest = {
  workspaceId: 'workspace-1',
  requestId: 'request-1',
  context: 'The user set two sibling cards to the same width.',
  candidates: [
    { id: 'continue_width', description: 'Set card C width from 120 to 160.' },
  ],
}

describe('canvas autocomplete selector contract', () => {
  it('publishes a select procedure and accepts the bounded request shape', () => {
    expect(canvasAutocompleteContract).toHaveProperty('select')
    expect(CanvasAutocompleteRequestSchema.parse(validRequest)).toEqual(validRequest)
  })

  it('rejects duplicate and reserved candidate IDs', () => {
    expect(
      CanvasAutocompleteRequestSchema.safeParse({
        ...validRequest,
        candidates: [
          { id: 'repeat', description: 'First operation.' },
          { id: 'repeat', description: 'Second operation.' },
        ],
      }).success,
    ).toBe(false)
    expect(
      CanvasAutocompleteRequestSchema.safeParse({
        ...validRequest,
        candidates: [{ id: 'none', description: 'Reserved provider abstention.' }],
      }).success,
    ).toBe(false)
  })

  it('rejects invalid candidate IDs and candidate-count violations', () => {
    expect(
      CanvasAutocompleteRequestSchema.safeParse({ ...validRequest, candidates: [] }).success,
    ).toBe(false)
    expect(
      CanvasAutocompleteRequestSchema.safeParse({
        ...validRequest,
        candidates: Array.from({ length: 13 }, (_, index) => ({
          id: `candidate_${index}`,
          description: 'A bounded candidate.',
        })),
      }).success,
    ).toBe(false)
    expect(
      CanvasAutocompleteRequestSchema.safeParse({
        ...validRequest,
        candidates: [{ id: 'not valid', description: 'Contains whitespace.' }],
      }).success,
    ).toBe(false)
  })

  it('rejects requests above the 24 KiB UTF-8 wire budget', () => {
    const oversized = {
      workspaceId: 'ł'.repeat(6_000),
      requestId: 'request-1',
      context: 'x'.repeat(12_000),
      candidates: Array.from({ length: 6 }, (_, index) => ({
        id: `candidate_${index}`,
        description: 'y'.repeat(2_000),
      })),
    }

    expect(new TextEncoder().encode(JSON.stringify(oversized)).byteLength).toBeGreaterThan(24 * 1024)
    expect(CanvasAutocompleteRequestSchema.safeParse(oversized).success).toBe(false)
  })
})
