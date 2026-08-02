import { describe, it, expect } from 'vitest'
import  type { BaseNode } from '@repo/engine/nodes'
import {
  ELEMENT_SECTIONS,
  hasFill,
  hasStroke,
  hasCornerRadius,
  hasText,
  hasEffects,
  hasArrowheads,
  hasImage,
} from '@/features/editor/core/constants/elementSections'
import { hasAutoLayout } from '@repo/engine/layout'

import { createTestNode } from '@repo/engine/testing';

function fakeNode(type: string): BaseNode {
  return { id: 'test', type, name: 'Test', parentId: null, components: {} } as BaseNode
}

describe('ELEMENT_SECTIONS', () => {
  it('defines sections for all node types', () => {
    const expectedTypes = ['rect', 'ellipse', 'frame', 'text', 'line', 'arrow', 'image', 'slice']
    for (const type of expectedTypes) {
      expect(ELEMENT_SECTIONS[type as keyof typeof ELEMENT_SECTIONS]).toBeDefined()
    }
  })

  it('every node type has transform + appearance', () => {
    for (const [, sections] of Object.entries(ELEMENT_SECTIONS)) {
      const types = sections.map((s) => s.type)
      expect(types).toContain('transform')
      expect(types).toContain('appearance')
    }
  })
})

describe('node type discriminators', () => {
  it('rect has fill, stroke, cornerRadius, effects — no text, arrowheads, image', () => {
    const node = fakeNode('rect')
    expect(hasFill(node)).toBe(true)
    expect(hasStroke(node)).toBe(true)
    expect(hasCornerRadius(node)).toBe(true)
    expect(hasEffects(node)).toBe(true)
    expect(hasText(node)).toBe(false)
    expect(hasArrowheads(node)).toBe(false)
    expect(hasImage(node)).toBe(false)
  })

  it('text has fill, stroke, text, effects — no cornerRadius, arrowheads, image', () => {
    const node = fakeNode('text')
    expect(hasFill(node)).toBe(true)
    expect(hasStroke(node)).toBe(true)
    expect(hasText(node)).toBe(true)
    expect(hasEffects(node)).toBe(true)
    expect(hasCornerRadius(node)).toBe(false)
    expect(hasArrowheads(node)).toBe(false)
    expect(hasImage(node)).toBe(false)
  })

  it('line has stroke only — no fill, cornerRadius, text, effects, arrowheads, image', () => {
    const node = fakeNode('line')
    expect(hasStroke(node)).toBe(true)
    expect(hasFill(node)).toBe(false)
    expect(hasCornerRadius(node)).toBe(false)
    expect(hasText(node)).toBe(false)
    expect(hasEffects(node)).toBe(false)
    expect(hasArrowheads(node)).toBe(false)
    expect(hasImage(node)).toBe(false)
  })

  it('arrow has stroke + arrowheads — no fill, cornerRadius, text, effects, image', () => {
    const node = fakeNode('arrow')
    expect(hasStroke(node)).toBe(true)
    expect(hasArrowheads(node)).toBe(true)
    expect(hasFill(node)).toBe(false)
    expect(hasCornerRadius(node)).toBe(false)
    expect(hasText(node)).toBe(false)
    expect(hasEffects(node)).toBe(false)
    expect(hasImage(node)).toBe(false)
  })

  it('image has image only — no fill, stroke, cornerRadius, text, effects, arrowheads', () => {
    const node = fakeNode('image')
    expect(hasImage(node)).toBe(true)
    expect(hasFill(node)).toBe(false)
    expect(hasStroke(node)).toBe(false)
    expect(hasCornerRadius(node)).toBe(false)
    expect(hasText(node)).toBe(false)
    expect(hasEffects(node)).toBe(false)
    expect(hasArrowheads(node)).toBe(false)
  })

  it('frame matches rect (fill, stroke, cornerRadius, effects)', () => {
    const node = fakeNode('frame')
    expect(hasFill(node)).toBe(true)
    expect(hasStroke(node)).toBe(true)
    expect(hasCornerRadius(node)).toBe(true)
    expect(hasEffects(node)).toBe(true)
  })

  it('returns false for unknown node type', () => {
    const node = fakeNode('unknown')
    expect(hasFill(node)).toBe(false)
    expect(hasStroke(node)).toBe(false)
  })
})

describe('hasAutoLayout', () => {
  it('returns false for non-frame nodes', () => {
    expect(hasAutoLayout(createTestNode('rect'))).toBe(false)
  })

  it('returns false for frames without children.layout', () => {
    const base = createTestNode('frame')
    const frame: BaseNode = {
      ...base,
      components: { ...base.components, children: { clipContent: true } },
    }
    expect(hasAutoLayout(frame)).toBe(false)
  })

  it('returns true for frames with children.layout set', () => {
    const base = createTestNode('frame')
    const frame: BaseNode = {
      ...base,
      components: {
        ...base.components,
        children: {
          clipContent: true,
          layout: {
            mode: 'horizontal',
            primaryAxisAlign: 'min',
            crossAxisAlign: 'min',
            paddingTop: 0,
            paddingRight: 0,
            paddingBottom: 0,
            paddingLeft: 0,
            gap: 8,
            itemReverseZIndex: false,
            widthSizing: 'hug',
            heightSizing: 'hug',
          },
        },
      },
    }
    expect(hasAutoLayout(frame)).toBe(true)
  })
})
