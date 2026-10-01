import { describe, expect, it } from 'vitest';
import { createNode, getInlineEditMode } from '@repo/engine/nodes';

describe('getInlineEditMode', () => {
  it('preserves the current text and authored-path editors', () => {
    expect(getInlineEditMode(createNode('text'))).toBe('text');
    expect(getInlineEditMode(createNode('path'))).toBe('contour');
  });

  it('does not enable vertex editing for parametric shapes yet', () => {
    for (const type of [
      'rect',
      'ellipse',
      'polygon',
      'star',
      'line',
      'arrow',
    ] as const) {
      expect(getInlineEditMode(createNode(type))).toBeNull();
    }
  });

  it('requires path data and accepts a missing node', () => {
    expect(
      getInlineEditMode(createNode('path', { path: undefined })),
    ).toBeNull();
    expect(getInlineEditMode(undefined)).toBeNull();
  });
});
