import { describe, expect, it } from 'vitest';
import { createTestNode } from '../../../src/testing';
import {
  canAcceptChild,
  canParentAcceptAnyChild,
  getAutoFitPadding,
  getParentingConfig,
} from '../../../src/nodes/typeConfig/accessors';
import { BASE_NODE_TYPE_DEFINITION } from '../../../src/nodes/typeConfig/baseDefinition';
import { NODE_TYPE_DEFINITIONS } from '../../../src/nodes/typeConfig/nodeDefinitions';

describe('container type policy', () => {
  it('scales descendants by default and leaves placement and wrapping opt-in', () => {
    expect(BASE_NODE_TYPE_DEFINITION.parenting).toMatchObject({
      allowedParentTypes: null,
      scalesDescendants: true,
      selectsAsUnit: false,
      absorbsSiblingsOnPlace: false,
      unwrappable: false,
    });
    expect(
      BASE_NODE_TYPE_DEFINITION.wrapping
        .removesDefaultFillsWhenWrappingExistingNodes,
    ).toBe(false);
  });

  it('selects groups as a unit and enters frames and sections directly', () => {
    expect(NODE_TYPE_DEFINITIONS.group.parenting.selectsAsUnit).toBe(true);
    expect(NODE_TYPE_DEFINITIONS.frame.parenting.selectsAsUnit).toBe(false);
    expect(NODE_TYPE_DEFINITIONS.section.parenting.selectsAsUnit).toBe(false);
  });

  it('can unwrap frames and removes default fills when wrapping existing nodes', () => {
    expect(NODE_TYPE_DEFINITIONS.frame.parenting).toMatchObject({
      absorbsSiblingsOnPlace: false,
      unwrappable: true,
    });
    expect(
      NODE_TYPE_DEFINITIONS.frame.wrapping
        .removesDefaultFillsWhenWrappingExistingNodes,
    ).toBe(true);
  });

  it('lets sections absorb siblings and unwrap while preserving child size and default fills', () => {
    expect(NODE_TYPE_DEFINITIONS.section.parenting).toMatchObject({
      acceptsChildren: true,
      allowedParentTypes: ['section'],
      absorbsSiblingsOnPlace: true,
      scalesDescendants: false,
      unwrappable: true,
    });
    expect(
      NODE_TYPE_DEFINITIONS.section.wrapping
        .removesDefaultFillsWhenWrappingExistingNodes,
    ).toBe(false);
  });
});

describe('child placement', () => {
  it('distinguishes an ordinary frame from a leaf or a read-only instance', () => {
    const parent = createTestNode('frame');
    expect(canParentAcceptAnyChild(parent)).toBe(true);
    expect(canParentAcceptAnyChild(createTestNode('rect'))).toBe(false);

    parent.components.instance = {
      componentSetId: 'set-1',
      variantId: 'variant-1',
    };
    expect(canParentAcceptAnyChild(parent)).toBe(false);
  });

  it('does not place children under leaves', () => {
    const rect = createTestNode('rect');
    const child = createTestNode('rect');
    const text = createTestNode('text');

    expect(canAcceptChild(rect, child)).toBe(false);
    expect(canAcceptChild(rect, text)).toBe(false);
    expect(canAcceptChild(createTestNode('ellipse'), child)).toBe(false);
    expect(canAcceptChild(text, child)).toBe(false);
  });

  it('does not place a root-only slice under a frame or section', () => {
    const slice = createTestNode('slice');
    expect(canAcceptChild(createTestNode('frame'), slice)).toBe(false);
    expect(canAcceptChild(createTestNode('section'), slice)).toBe(false);
  });

  it('accepts unrestricted children under frames or sections and nests sections only in sections', () => {
    const frame = createTestNode('frame');
    const section = createTestNode('section');
    const rect = createTestNode('rect');
    const text = createTestNode('text');
    const childFrame = createTestNode('frame');
    const childSection = createTestNode('section');

    for (const child of [
      rect,
      createTestNode('ellipse'),
      text,
      createTestNode('image'),
      childFrame,
    ]) {
      expect(canAcceptChild(frame, child), child.type).toBe(true);
    }
    for (const child of [rect, childFrame, text, childSection]) {
      expect(canAcceptChild(section, child), child.type).toBe(true);
    }
    expect(canAcceptChild(frame, childSection)).toBe(false);
  });
});

describe('auto-fit container policy', () => {
  it('gives groups and plain frames zero inset and only relaxes constraints for component sets', () => {
    const group = createTestNode('group');
    const frame = createTestNode('frame');
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: '', variantAxes: [] },
      componentVariant: { coordinates: {} },
    });

    expect(getAutoFitPadding(group)).toBe(0);
    expect(getAutoFitPadding(frame)).toBe(0);
    expect(getParentingConfig(frame).constrainsChildren).toBe(true);
    expect(getAutoFitPadding(set)).toBe(20);
    expect(getParentingConfig(set).constrainsChildren).toBe(false);
  });
});
