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
