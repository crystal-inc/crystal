import { describe, expect, it } from 'vitest';
import {
  canAcceptChild,
  canParentAcceptAnyChild,
} from '../../../src/nodes/typeConfig/accessors';
import { createNode } from '../../../src/nodes/factory';
import { createTestNode } from '../../../src/testing';

describe('canParentAcceptAnyChild', () => {
  it('classifies ordinary containers and leaf parents without inspecting a child kind', () => {
    expect(canParentAcceptAnyChild(createNode('frame'))).toBe(true);
    expect(canParentAcceptAnyChild(createNode('rect'))).toBe(false);
  });

  it('changes when a container becomes a read-only instance', () => {
    const parent = createNode('frame');
    expect(canParentAcceptAnyChild(parent)).toBe(true);

    parent.components.instance = {
      componentSetId: 'set-1',
      variantId: 'variant-1',
    };

    expect(canParentAcceptAnyChild(parent)).toBe(false);
  });
});

describe('canAcceptChild — allowedParentTypes', () => {
  it('accepts when allowedParentTypes is null (default)', () => {
    const frame = createTestNode('frame');
    const rect = createTestNode('rect');
    expect(canAcceptChild(frame, rect)).toBe(true);
  });
});

// ─── First-principles rejection matrix ──────────────────────────────────────
// `canAcceptChild` is the single source of truth for placement legality, yet
// the file above tested only ONE accept case. Each rule below is derived from
// the type config, independent of the implementation:
//   1. parent.parenting.acceptsChildren === false  → block (leaf can't parent)
//   2. child.parenting.rootOnly === true           → block under any non-root
//   3. child.allowedParentTypes non-null & parent.type ∉ list → block
describe('canAcceptChild — type-static rejection matrix', () => {
  it('rule 1: a leaf type (rect) never accepts children', () => {
    expect(canAcceptChild(createTestNode('rect'), createTestNode('rect'))).toBe(false);
    expect(canAcceptChild(createTestNode('rect'), createTestNode('text'))).toBe(false);
    expect(canAcceptChild(createTestNode('ellipse'), createTestNode('rect'))).toBe(false);
    expect(canAcceptChild(createTestNode('text'), createTestNode('rect'))).toBe(false);
  });

  it('rule 2: a rootOnly child (slice) is rejected by every container', () => {
    expect(canAcceptChild(createTestNode('frame'), createTestNode('slice'))).toBe(false);
    expect(canAcceptChild(createTestNode('section'), createTestNode('slice'))).toBe(false);
  });

  it('rule 3: a section is rejected by a frame parent (allowedParentTypes = [section])', () => {
    expect(canAcceptChild(createTestNode('frame'), createTestNode('section'))).toBe(false);
  });

  it('frame (a container with no restrictions) accepts every non-rootOnly leaf type', () => {
    const frame = createTestNode('frame');
    expect(canAcceptChild(frame, createTestNode('rect'))).toBe(true);
    expect(canAcceptChild(frame, createTestNode('ellipse'))).toBe(true);
    expect(canAcceptChild(frame, createTestNode('text'))).toBe(true);
    expect(canAcceptChild(frame, createTestNode('image'))).toBe(true);
    expect(canAcceptChild(frame, createTestNode('frame'))).toBe(true);
  });
});
