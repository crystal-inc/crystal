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
