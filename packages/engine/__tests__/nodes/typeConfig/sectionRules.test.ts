import { describe, expect, it } from 'vitest';
import type { NodeType } from '../../../src/nodes/types';

describe('NodeType', () => {
  it('includes "section"', () => {
    const t: NodeType = 'section';
    expect(t).toBe('section');
  });
});

import type { SectionNode } from '../../../src/nodes/aliases';

describe('SectionNode alias', () => {
  it('narrows BaseNode to type "section"', () => {
    const node = { type: 'section' } as SectionNode;
    expect(node.type).toBe('section');
  });
});

import { DEFAULT_NODE_TYPE_CONFIG } from '../../../src/nodes/typeConfig/defaults';

describe('ParentingConfig defaults', () => {
  it('defaults allowedParentTypes to null', () => {
    expect(DEFAULT_NODE_TYPE_CONFIG.parenting.allowedParentTypes).toBeNull();
  });
  it('defaults scalesDescendants to true', () => {
    expect(DEFAULT_NODE_TYPE_CONFIG.parenting.scalesDescendants).toBe(true);
  });
});

import { canAcceptChild } from '../../../src/nodes/typeConfig/accessors';
import { createNode } from '../../../src/nodes/factory';
import { NODE_TYPE_CONFIG } from '../../../src/nodes/typeConfig/typeRegistry';

describe('canAcceptChild — allowedParentTypes', () => {
  it('rejects when parent.type is not in child.allowedParentTypes', () => {
    const restore = NODE_TYPE_CONFIG.rect.parenting.allowedParentTypes;
    NODE_TYPE_CONFIG.rect.parenting.allowedParentTypes = ['section'];
    try {
      const frame = createNode('frame');
      const rectChild = createNode('rect');
      expect(canAcceptChild(frame, rectChild)).toBe(false);
    } finally {
      NODE_TYPE_CONFIG.rect.parenting.allowedParentTypes = restore;
    }
  });
  it('accepts when allowedParentTypes is null (default)', () => {
    const frame = createNode('frame');
    const rect = createNode('rect');
    expect(canAcceptChild(frame, rect)).toBe(true);
  });
});
