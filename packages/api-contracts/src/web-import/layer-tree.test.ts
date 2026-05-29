import { describe, expect, it } from 'vitest'
import { WebImportLayerTreeSchema } from './layer-tree'

describe('WebImportLayerTreeSchema', () => {
  it('accepts a minimal frame with a text child', () => {
    const tree = {
      root: {
        kind: 'frame', name: 'Body', rect: { x: 0, y: 0, width: 1440, height: 800 },
        fills: [{ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } }],
        children: [
          { kind: 'text', name: 'h1', rect: { x: 0, y: 0, width: 200, height: 40 },
            text: { characters: 'Hello', fontSize: 32, fontFamily: 'Inter', color: { r: 0, g: 0, b: 0, a: 1 } } },
        ],
      },
      assets: [],
    }
    expect(() => WebImportLayerTreeSchema.parse(tree)).not.toThrow()
  })

  it('rejects an unknown node kind', () => {
    const bad = { root: { kind: 'wormhole', name: 'x', rect: { x: 0, y: 0, width: 1, height: 1 } }, assets: [] }
    expect(() => WebImportLayerTreeSchema.parse(bad)).toThrow()
  })
})
