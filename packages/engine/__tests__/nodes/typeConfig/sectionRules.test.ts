import { describe, expect, it } from 'vitest';
import { BASE_NODE_TYPE_DEFINITION } from '../../../src/nodes/typeConfig/baseDefinition';
import { canAcceptChild } from '../../../src/nodes/typeConfig/accessors';
import { createTestNode } from '../../../src/testing';
import { NODE_TYPE_DEFINITIONS } from '../../../src/nodes/typeConfig/nodeDefinitions';

describe('ParentingConfig defaults', () => {
  it('defaults allowedParentTypes to null', () => {
    expect(BASE_NODE_TYPE_DEFINITION.parenting.allowedParentTypes).toBeNull();
  });
  it('defaults scalesDescendants to true', () => {
    expect(BASE_NODE_TYPE_DEFINITION.parenting.scalesDescendants).toBe(true);
  });
});

describe('parenting.selectsAsUnit', () => {
  it('defaults to false', () => {
    expect(BASE_NODE_TYPE_DEFINITION.parenting.selectsAsUnit).toBe(false);
  });
  it('is true for group', () => {
    expect(NODE_TYPE_DEFINITIONS.group.parenting.selectsAsUnit).toBe(true);
  });
  it('is false for frame and section (click-into containers)', () => {
    expect(NODE_TYPE_DEFINITIONS.frame.parenting.selectsAsUnit).toBe(false);
    expect(NODE_TYPE_DEFINITIONS.section.parenting.selectsAsUnit).toBe(false);
  });
});

describe('parenting.absorbsSiblingsOnPlace', () => {
  it('defaults to false', () => {
    expect(BASE_NODE_TYPE_DEFINITION.parenting.absorbsSiblingsOnPlace).toBe(false);
  });
  it('is true for section', () => {
    expect(NODE_TYPE_DEFINITIONS.section.parenting.absorbsSiblingsOnPlace).toBe(true);
  });
  it('is false for frame', () => {
    expect(NODE_TYPE_DEFINITIONS.frame.parenting.absorbsSiblingsOnPlace).toBe(false);
  });
});

describe('parenting.unwrappable', () => {
  it('defaults to false', () => {
    expect(BASE_NODE_TYPE_DEFINITION.parenting.unwrappable).toBe(false);
  });
  it('is true for section', () => {
    expect(NODE_TYPE_DEFINITIONS.section.parenting.unwrappable).toBe(true);
  });
  it('is true for frame', () => {
    expect(NODE_TYPE_DEFINITIONS.frame.parenting.unwrappable).toBe(true);
  });
});

describe('wrapping.removesDefaultFillsWhenWrappingExistingNodes', () => {
  it('defaults to false', () => {
    expect(
      BASE_NODE_TYPE_DEFINITION.wrapping
        .removesDefaultFillsWhenWrappingExistingNodes,
    ).toBe(false);
  });
  it('is true for frame', () => {
    expect(
      NODE_TYPE_DEFINITIONS.frame.wrapping
        .removesDefaultFillsWhenWrappingExistingNodes,
    ).toBe(true);
  });
  it('is false for section', () => {
    expect(
      NODE_TYPE_DEFINITIONS.section.wrapping
        .removesDefaultFillsWhenWrappingExistingNodes,
    ).toBe(false);
  });
});

describe('NODE_TYPE_DEFINITIONS.section', () => {
  it('accepts children', () => {
    expect(NODE_TYPE_DEFINITIONS.section.parenting.acceptsChildren).toBe(true);
  });
  it('only allows section parents', () => {
    expect(NODE_TYPE_DEFINITIONS.section.parenting.allowedParentTypes).toEqual(['section']);
  });
  it('does not scale descendants on resize', () => {
    expect(NODE_TYPE_DEFINITIONS.section.parenting.scalesDescendants).toBe(false);
  });
  it('canAcceptChild allows section-in-section and rejects section-in-frame', () => {
    const outerSection = createTestNode('section');
    const innerSection = createTestNode('section');
    const frame = createTestNode('frame');
    expect(canAcceptChild(outerSection, innerSection)).toBe(true);
    expect(canAcceptChild(frame, innerSection)).toBe(false);
  });
  it('section accepts any non-rootOnly child type', () => {
    const section = createTestNode('section');
    expect(canAcceptChild(section, createTestNode('rect'))).toBe(true);
    expect(canAcceptChild(section, createTestNode('frame'))).toBe(true);
    expect(canAcceptChild(section, createTestNode('text'))).toBe(true);
  });
});
