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
