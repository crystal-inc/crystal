import { describe, expect, it } from 'vitest';
import { canAcceptChild } from '../../../src/nodes/typeConfig/accessors';
import { createNode } from '../../../src/nodes/factory';

describe('canAcceptChild — allowedParentTypes', () => {
  it('accepts when allowedParentTypes is null (default)', () => {
    const frame = createNode('frame');
    const rect = createNode('rect');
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
    expect(canAcceptChild(createNode('rect'), createNode('rect'))).toBe(false);
    expect(canAcceptChild(createNode('rect'), createNode('text'))).toBe(false);
    expect(canAcceptChild(createNode('ellipse'), createNode('rect'))).toBe(false);
    expect(canAcceptChild(createNode('text'), createNode('rect'))).toBe(false);
  });

  it('rule 2: a rootOnly child (slice) is rejected by every container', () => {
    expect(canAcceptChild(createNode('frame'), createNode('slice'))).toBe(false);
    expect(canAcceptChild(createNode('section'), createNode('slice'))).toBe(false);
  });

  it('rule 3: a section is rejected by a frame parent (allowedParentTypes = [section])', () => {
    expect(canAcceptChild(createNode('frame'), createNode('section'))).toBe(false);
  });

  it('frame (a container with no restrictions) accepts every non-rootOnly leaf type', () => {
    const frame = createNode('frame');
    expect(canAcceptChild(frame, createNode('rect'))).toBe(true);
    expect(canAcceptChild(frame, createNode('ellipse'))).toBe(true);
    expect(canAcceptChild(frame, createNode('text'))).toBe(true);
    expect(canAcceptChild(frame, createNode('image'))).toBe(true);
    expect(canAcceptChild(frame, createNode('frame'))).toBe(true);
  });
});
