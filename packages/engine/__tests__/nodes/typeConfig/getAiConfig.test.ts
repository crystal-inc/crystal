import { describe, it, expect } from 'vitest';
import { getAiConfig } from '../../../src/nodes/typeConfig/accessors';
import { createNode } from '../../../src/nodes/factory';

describe('getAiConfig.layoutButton', () => {
  it('frame opts into the AI layout button', () => {
    const node = createNode('frame', {});
    expect(getAiConfig(node).layoutButton).toBe(true);
  });

  it('section stays false (only frame proposes alternative layouts)', () => {
    const node = createNode('section', {});
    expect(getAiConfig(node).layoutButton).toBe(false);
  });

  it('primitive types inherit the default false', () => {
    for (const type of ['rect', 'ellipse', 'text', 'image'] as const) {
      expect(getAiConfig(createNode(type, {})).layoutButton).toBe(false);
    }
  });
});
