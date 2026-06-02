import { describe, expect, it } from 'vitest'
import { WebImportLayerTreeSchema, type WebImportAsset } from '@repo/api-contracts'
import { normalizeLayerTree } from '@/features/capture/adapters/outbound/normalize'
import sample from './fixtures/builder-layernode.sample.json'

// The single image URL present in the fixture (the IMAGE rectangle's fill).
const FIXTURE_IMAGE_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const assetsForFixture: WebImportAsset[] = [
  { id: FIXTURE_IMAGE_URL, dataUrl: 'data:image/png;base64,AAAA' },
]

describe('normalizeLayerTree', () => {
  it('produces a layer tree that parses against WebImportLayerTreeSchema', () => {
    const { layerTree } = normalizeLayerTree(sample, assetsForFixture)
    // Strongest correctness check: the output must validate against the contract schema.
    expect(() => WebImportLayerTreeSchema.parse(layerTree)).not.toThrow()
  })

  it('maps the synthetic root FRAME to a frame node with all others as direct children', () => {
    const { layerTree } = normalizeLayerTree(sample, assetsForFixture)
    expect(layerTree.root.kind).toBe('frame')
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    // fixture has 4 nodes: root + 3 -> 3 direct children, none nested.
    expect(layerTree.root.children).toHaveLength(sample.length - 1)
    for (const child of layerTree.root.children) {
      if (child.kind === 'frame') expect(child.children).toEqual([])
    }
  })

  it('always clips the page root, and carries each sub-frame’s real clipsContent through', () => {
    const flat = [
      // body overflow:visible — the page root clips ANYWAY (nothing sits outside the page).
      { type: 'FRAME', x: 0, y: 0, width: 400, height: 400, clipsContent: false },
      { type: 'FRAME', name: 'clipper', x: 10, y: 10, width: 200, height: 200, clipsContent: true },
      { type: 'FRAME', name: 'open', x: 220, y: 10, width: 100, height: 100, clipsContent: false },
    ]
    const { layerTree } = normalizeLayerTree(flat, [])
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    expect(layerTree.root.clipsContent).toBe(true) // forced — the page always clips
    expect(layerTree.root.children.find((c) => c.name === 'clipper')?.clipsContent).toBe(true)
    expect(layerTree.root.children.find((c) => c.name === 'open')?.clipsContent).toBe(false)
  })

  it('does not nest a child that overflows a CLIPPING frame (clip would hide it) — but a non-clipping frame adopts it', () => {
    // kid overflows the 0..200 container on the right by 10px → ~95% contained.
    const kid = { type: 'RECTANGLE', name: 'kid', x: 20, y: 10, width: 190, height: 50 }

    const clips = normalizeLayerTree(
      [
        { type: 'FRAME', x: 0, y: 0, width: 400, height: 400, clipsContent: false }, // root
        { type: 'FRAME', name: 'box', x: 0, y: 0, width: 200, height: 200, clipsContent: true },
        kid,
      ],
      [],
    ).layerTree
    if (clips.root.kind !== 'frame') throw new Error('root not a frame')
    const clipBox = clips.root.children.find((c) => c.name === 'box')
    // Clipping box only ~95% contains the kid → kid bubbles to root, not into box.
    expect(clipBox?.kind === 'frame' && clipBox.children.length).toBe(0)
    expect(clips.root.children.some((c) => c.name === 'kid')).toBe(true)

    const open = normalizeLayerTree(
      [
        { type: 'FRAME', x: 0, y: 0, width: 400, height: 400, clipsContent: false }, // root
        { type: 'FRAME', name: 'box', x: 0, y: 0, width: 200, height: 200, clipsContent: false },
        kid,
      ],
      [],
    ).layerTree
    if (open.root.kind !== 'frame') throw new Error('root not a frame')
    const openBox = open.root.children.find((c) => c.name === 'box')
    // Non-clipping box keeps the lenient 0.9 rule → the same kid nests inside it.
    expect(openBox?.kind === 'frame' && openBox.children.some((c) => c.name === 'kid')).toBe(true)
  })

  // Two overlapping siblings (neither contains the other → both stay top-level under root).
  // DOM order is content-then-gradient, but the gradient paints BEHIND.
  const overlappingSiblings = [
    { type: 'FRAME', x: 0, y: 0, width: 400, height: 400 }, // root
    { type: 'RECTANGLE', name: 'content', x: 0, y: 0, width: 250, height: 200 }, // DOM idx 1
    { type: 'RECTANGLE', name: 'gradient', x: 150, y: 0, width: 250, height: 200 }, // DOM idx 2, later
  ]

  it('orders siblings by captured paint rank, not DOM order (a later-DOM background paints behind)', () => {
    const paintRanks = [
      { x: 150, y: 0, width: 250, height: 200, rank: 0 }, // gradient → behind
      { x: 0, y: 0, width: 250, height: 200, rank: 1 }, // content → in front
    ]
    const { layerTree } = normalizeLayerTree(overlappingSiblings, [], [], paintRanks)
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    // gradient first → painted first → behind; content second → on top. Reversed vs DOM order.
    expect(layerTree.root.children.map((c) => c.name)).toEqual(['gradient', 'content'])
  })

  it('falls back to DOM order when no paint ranks are supplied', () => {
    const { layerTree } = normalizeLayerTree(overlappingSiblings, [])
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    expect(layerTree.root.children.map((c) => c.name)).toEqual(['content', 'gradient'])
  })

  it('keeps DOM order for siblings absent from the paint map (rank inherited from the previous element)', () => {
    // Only the gradient is in the paint map; content has no entry → inherits, ties → DOM order.
    const paintRanks = [{ x: 150, y: 0, width: 250, height: 200, rank: 7 }]
    const { layerTree } = normalizeLayerTree(overlappingSiblings, [], [], paintRanks)
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    expect(layerTree.root.children.map((c) => c.name)).toEqual(['content', 'gradient'])
  })

  it('keeps coordinates relative to the root', () => {
    const { layerTree } = normalizeLayerTree(sample, assetsForFixture)
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    // Root in the fixture sits at (0,0), so relative == absolute here; assert the mapping anyway.
    const text = layerTree.root.children.find((c) => c.kind === 'text')
    expect(text?.rect.x).toBe(16 - layerTree.root.rect.x)
    expect(text?.rect.y).toBe(16 - layerTree.root.rect.y)
  })

  it('maps a TEXT node to kind:text with the right characters', () => {
    const { layerTree } = normalizeLayerTree(sample, assetsForFixture)
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    const text = layerTree.root.children.find((c) => c.kind === 'text')
    expect(text).toBeDefined()
    if (text?.kind !== 'text') throw new Error('expected text node')
    expect(text.text.characters).toBe('Hello Spike')
    expect(text.text.fontSize).toBe(32)
    expect(text.text.fontFamily).toBe('Arial, sans-serif')
    // color comes from the text node's SOLID fill (~0.1 grey)
    expect(text.text.color.a).toBe(1)
    expect(text.text.color.r).toBeCloseTo(0.101, 2)
  })

  it('maps the IMAGE rectangle to kind:image with the matching assetId and empty fills', () => {
    const { layerTree } = normalizeLayerTree(sample, assetsForFixture)
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    const image = layerTree.root.children.find((c) => c.kind === 'image')
    expect(image).toBeDefined()
    if (image?.kind !== 'image') throw new Error('expected image node')
    expect(image.assetId).toBe(FIXTURE_IMAGE_URL)
    expect(image.fills).toEqual([])
  })

  it('maps a styled RECTANGLE with a SOLID fill and corner radius', () => {
    const { layerTree } = normalizeLayerTree(sample, assetsForFixture)
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    const rect = layerTree.root.children.find(
      (c) => c.kind === 'rect' && c.fills.some((f) => f.type === 'solid'),
    )
    expect(rect).toBeDefined()
    if (rect?.kind !== 'rect') throw new Error('expected rect node')
    expect(rect.cornerRadius).toBe(12)
    const solid = rect.fills[0]
    expect(solid?.type).toBe('solid')
    if (solid?.type !== 'solid') throw new Error('expected solid fill')
    expect(solid.color.a).toBe(1)
    expect(solid.color.r).toBeCloseTo(0.309, 2)
  })

  it('does not emit warnings for a fully-supported fixture', () => {
    const { warnings } = normalizeLayerTree(sample, assetsForFixture)
    expect(warnings).toEqual([])
  })

  it('emits an UNSUPPORTED_NODE warning for an unknown node type (falls back to rect)', () => {
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 100, height: 100 },
      { type: 'STAR', x: 10, y: 10, width: 20, height: 20, name: 'mystery' },
    ]
    const { layerTree, warnings } = normalizeLayerTree(flat, [])
    expect(() => WebImportLayerTreeSchema.parse(layerTree)).not.toThrow()
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    expect(layerTree.root.children[0]?.kind).toBe('rect')
    const warn = warnings.find((w) => w.code === 'UNSUPPORTED_NODE')
    expect(warn).toBeDefined()
    expect(warn?.severity).toBe('warning')
    expect(warn?.message).toContain('STAR')
    expect(warn?.path).toEqual(['mystery'])
  })

  it('maps a SVG node to kind:svg carrying the markup, with no warning', () => {
    const markup = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M0 0 L24 24"/></svg>'
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 100, height: 100 },
      { type: 'SVG', x: 10, y: 20, width: 24, height: 24, svg: markup },
    ]
    const { layerTree, warnings } = normalizeLayerTree(flat, [])
    expect(() => WebImportLayerTreeSchema.parse(layerTree)).not.toThrow()
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    const node = layerTree.root.children[0]
    expect(node?.kind).toBe('svg')
    if (node?.kind !== 'svg') throw new Error('expected svg node')
    expect(node.svg).toBe(markup)
    expect(node.rect).toMatchObject({ x: 10, y: 20, width: 24, height: 24 })
    // SVG is a first-class supported kind — no fidelity warning.
    expect(warnings).toEqual([])
  })

  it('warns and falls back to rect for a SVG node with no markup', () => {
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 100, height: 100 },
      { type: 'SVG', x: 0, y: 0, width: 24, height: 24, name: 'empty-svg' },
    ]
    const { layerTree, warnings } = normalizeLayerTree(flat, [])
    expect(() => WebImportLayerTreeSchema.parse(layerTree)).not.toThrow()
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    expect(layerTree.root.children[0]?.kind).toBe('rect')
    const warn = warnings.find((w) => w.code === 'EXTRACTOR_PARTIAL' && w.message.includes('svg markup missing'))
    expect(warn).toBeDefined()
    expect(warn?.path).toEqual(['empty-svg'])
  })

  it('reconstructs nesting by containment: a child rect inside a div becomes its child', () => {
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 400, height: 400 },                                  // root
      { type: 'RECTANGLE', x: 50, y: 50, width: 200, height: 200, name: 'card', fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }] },
      { type: 'TEXT', x: 70, y: 70, width: 100, height: 24, characters: 'inside', fontSize: 16, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }] },
    ]
    const { layerTree } = normalizeLayerTree(flat, [])
    expect(() => WebImportLayerTreeSchema.parse(layerTree)).not.toThrow()
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    // The card is the only top-level child; the text nested inside it.
    expect(layerTree.root.children).toHaveLength(1)
    const card = layerTree.root.children[0]
    if (card?.kind !== 'frame') throw new Error('the containing rect should be promoted to a frame')
    expect(card.children).toHaveLength(1)
    const text = card.children[0]
    expect(text?.kind).toBe('text')
    // Child coordinates are relative to the card, not the page: (70,70) - (50,50) = (20,20).
    expect(text?.rect).toMatchObject({ x: 20, y: 20 })
    // The card keeps its own fill after promotion.
    expect(card.fills.some((f) => f.type === 'solid')).toBe(true)
  })

  it('keeps non-overlapping siblings flat under root', () => {
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 400, height: 400 },
      { type: 'RECTANGLE', x: 10, y: 10, width: 50, height: 50 },
      { type: 'RECTANGLE', x: 200, y: 200, width: 50, height: 50 },
    ]
    const { layerTree } = normalizeLayerTree(flat, [])
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    expect(layerTree.root.children).toHaveLength(2)
    // Neither gained children → both stay leaf rects, not promoted.
    expect(layerTree.root.children.every((c) => c.kind === 'rect')).toBe(true)
  })

  it('does not nest a node that only partially overlaps another (not contained)', () => {
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 400, height: 400 },
      { type: 'RECTANGLE', x: 0, y: 0, width: 100, height: 100, name: 'a' },
      // Overlaps 'a' by only a corner (25%) — below the containment threshold.
      { type: 'RECTANGLE', x: 75, y: 75, width: 100, height: 100, name: 'b' },
    ]
    const { layerTree } = normalizeLayerTree(flat, [])
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    expect(layerTree.root.children).toHaveLength(2)
  })

  it('maps strokes, drop-shadow effects, and per-corner radius on a rectangle', () => {
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 100, height: 100 },
      {
        type: 'RECTANGLE', x: 0, y: 0, width: 50, height: 50, name: 'card',
        strokes: [{ type: 'SOLID', color: { r: 0, g: 0.6, b: 0 }, opacity: 1 }],
        strokeWeight: 3,
        effects: [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 0.4 }, radius: 12, offset: { x: 0, y: 4 }, visible: true }],
        topLeftRadius: 8, topRightRadius: 16, bottomRightRadius: 24, bottomLeftRadius: 32,
      },
    ]
    const { layerTree } = normalizeLayerTree(flat, [])
    expect(() => WebImportLayerTreeSchema.parse(layerTree)).not.toThrow()
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    const node = layerTree.root.children[0]
    expect(node?.strokes).toEqual([{ color: { r: 0, g: 0.6, b: 0, a: 1 }, weight: 3 }])
    expect(node?.effects).toEqual([
      { type: 'drop-shadow', color: { r: 0, g: 0, b: 0, a: 0.4 }, offset: { x: 0, y: 4 }, blur: 12, spread: 0 },
    ])
    // Asymmetric corners → per-corner tuple [tl, tr, br, bl].
    expect(node?.cornerRadius).toEqual([8, 16, 24, 32])
  })

  it('collapses equal per-corner radii to a single number', () => {
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 100, height: 100 },
      { type: 'RECTANGLE', x: 0, y: 0, width: 50, height: 50, topLeftRadius: 10, topRightRadius: 10, bottomRightRadius: 10, bottomLeftRadius: 10 },
    ]
    const { layerTree } = normalizeLayerTree(flat, [])
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    expect(layerTree.root.children[0]?.cornerRadius).toBe(10)
  })

  it('attaches font weight + italic from the supplementary text styles (smallest enclosing wins)', () => {
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 400, height: 200 },
      { type: 'TEXT', x: 10, y: 10, width: 100, height: 40, characters: 'Heading', fontSize: 32, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }] },
      { type: 'TEXT', x: 10, y: 60, width: 60, height: 20, characters: 'word', fontSize: 16, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }] },
    ]
    const textStyles = [
      { x: 0, y: 0, width: 400, height: 200, fontWeight: 400, italic: false }, // outer container
      { x: 0, y: 0, width: 200, height: 50, fontWeight: 700, italic: false },  // the heading element
      { x: 5, y: 55, width: 80, height: 30, fontWeight: 600, italic: true },   // the inner word element
    ]
    const { layerTree } = normalizeLayerTree(flat, [], textStyles)
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    const heading = layerTree.root.children.find((c) => c.kind === 'text' && c.text.characters === 'Heading')
    const word = layerTree.root.children.find((c) => c.kind === 'text' && c.text.characters === 'word')
    if (heading?.kind !== 'text' || word?.kind !== 'text') throw new Error('expected two text nodes')
    expect(heading.text.fontWeight).toBe(700)
    expect(heading.text.fontStyle).toBeUndefined()
    expect(word.text.fontWeight).toBe(600)
    expect(word.text.fontStyle).toBe('italic')
  })

  it('omits a redundant 400 weight / leaves weight undefined when no style matches', () => {
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 100, height: 100 },
      { type: 'TEXT', x: 0, y: 0, width: 80, height: 20, characters: 'plain', fontSize: 16, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }] },
    ]
    const { layerTree } = normalizeLayerTree(flat, [], [{ x: 0, y: 0, width: 80, height: 20, fontWeight: 400, italic: false }])
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    const text = layerTree.root.children[0]
    if (text?.kind !== 'text') throw new Error('expected text node')
    expect(text.text.fontWeight).toBeUndefined()
    expect(text.text.fontStyle).toBeUndefined()
  })

  it('maps text typography fields (lineHeight, letterSpacing, align, case, decoration)', () => {
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 200, height: 100 },
      {
        type: 'TEXT', x: 0, y: 0, width: 200, height: 40, characters: 'Hi', fontSize: 40, fontFamily: 'Arial',
        fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }],
        lineHeight: { unit: 'PIXELS', value: 60 }, letterSpacing: { unit: 'PIXELS', value: 2 },
        textAlignHorizontal: 'CENTER', textCase: 'UPPER', textDecoration: 'UNDERLINE',
      },
    ]
    const { layerTree } = normalizeLayerTree(flat, [])
    expect(() => WebImportLayerTreeSchema.parse(layerTree)).not.toThrow()
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    const text = layerTree.root.children[0]
    if (text?.kind !== 'text') throw new Error('expected text node')
    expect(text.text.lineHeight).toEqual({ unit: 'px', value: 60 })
    expect(text.text.letterSpacing).toEqual({ unit: 'px', value: 2 })
    expect(text.text.textAlign).toBe('center')
    expect(text.text.textCase).toBe('upper')
    expect(text.text.textDecoration).toBe('underline')
  })

  it('warns and falls back to rect when an image fill has no matching asset', () => {
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 100, height: 100 },
      {
        type: 'RECTANGLE',
        x: 10,
        y: 10,
        width: 20,
        height: 20,
        name: 'IMAGE',
        fills: [{ type: 'IMAGE', url: 'data:image/png;base64,MISSING', scaleMode: 'FILL', imageHash: null }],
      },
    ]
    const { layerTree, warnings } = normalizeLayerTree(flat, [])
    expect(() => WebImportLayerTreeSchema.parse(layerTree)).not.toThrow()
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    // No asset -> never silently dropped: falls back to a plain rect, fills emptied.
    const node = layerTree.root.children[0]
    expect(node?.kind).toBe('rect')
    expect(node?.fills).toEqual([])
    const warn = warnings.find((w) => w.message.includes('data:image/png;base64,MISSING'))
    expect(warn).toBeDefined()
    expect(warn?.severity).toBe('warning')
  })

  it('passes the provided assets through unchanged', () => {
    const { layerTree } = normalizeLayerTree(sample, assetsForFixture)
    expect(layerTree.assets).toEqual(assetsForFixture)
  })

  it('handles an empty flat array by producing an empty frame root', () => {
    const { layerTree, warnings } = normalizeLayerTree([], [])
    expect(() => WebImportLayerTreeSchema.parse(layerTree)).not.toThrow()
    expect(layerTree.root.kind).toBe('frame')
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    expect(layerTree.root.children).toEqual([])
    expect(warnings).toEqual([])
  })

  it('clamps out-of-range opacity (node + color alpha) so output stays schema-valid', () => {
    // The two rects sit apart (not one inside the other) so they stay siblings under root.
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 100, height: 100, opacity: 5 },
      {
        type: 'RECTANGLE', x: 0, y: 0, width: 10, height: 10, opacity: 1.5,
        fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 2 }],
      },
      { type: 'RECTANGLE', x: 50, y: 50, width: 10, height: 10, opacity: -0.2 },
    ]
    const { layerTree } = normalizeLayerTree(flat, [])
    expect(() => WebImportLayerTreeSchema.parse(layerTree)).not.toThrow()
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    expect(layerTree.root.opacity).toBe(1)
    expect(layerTree.root.children[0]?.opacity).toBe(1)
    expect(layerTree.root.children[1]?.opacity).toBe(0)
    const solid = layerTree.root.children[0]?.fills.find((f) => f.type === 'solid')
    if (solid?.type === 'solid') expect(solid.color.a).toBe(1)
  })

  it('maps a background IMAGE fill on a non-image node when the asset exists', () => {
    const url = 'data:image/png;base64,BG'
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 100, height: 100 },
      { type: 'FRAME', x: 0, y: 0, width: 50, height: 50, name: 'card', fills: [{ type: 'IMAGE', url, scaleMode: 'FILL', imageHash: null }] },
    ]
    const { layerTree, warnings } = normalizeLayerTree(flat, [{ id: url, dataUrl: 'data:image/png;base64,AAAA' }])
    expect(() => WebImportLayerTreeSchema.parse(layerTree)).not.toThrow()
    if (layerTree.root.kind !== 'frame') throw new Error('root not a frame')
    expect(layerTree.root.children[0]?.fills).toContainEqual({ type: 'image', assetId: url })
    expect(warnings).toEqual([])
  })

  it('warns (never silently drops) when a background fill cannot be mapped', () => {
    const flat = [
      { type: 'FRAME', x: 0, y: 0, width: 100, height: 100 },
      { type: 'FRAME', x: 0, y: 0, width: 50, height: 50, name: 'noasset', fills: [{ type: 'IMAGE', url: 'data:image/png;base64,GONE' }] },
      { type: 'FRAME', x: 0, y: 0, width: 50, height: 50, name: 'grad', fills: [{ type: 'GRADIENT_LINEAR' }] },
    ]
    const { warnings } = normalizeLayerTree(flat, [])
    expect(warnings.some((w) => w.code === 'EXTRACTOR_PARTIAL' && w.message.includes('GONE'))).toBe(true)
    expect(warnings.some((w) => w.code === 'STYLE_UNSUPPORTED' && w.message.includes('GRADIENT_LINEAR'))).toBe(true)
  })
})
