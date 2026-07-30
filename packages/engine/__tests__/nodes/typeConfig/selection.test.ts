import { describe, expect, it } from 'vitest';
import {
  getSelectionConfig,
  shouldHideSelectionHandles,
} from '../../../src/nodes/typeConfig/accessors';
import { createTestNode } from '../../../src/testing';
import type { SelectionVisualState } from '../../../src/nodes/typeConfig/types';

function makeState(
  overrides: Partial<Omit<SelectionVisualState, 'node'>> & {
    nodeType?: Parameters<typeof createTestNode>[0];
  } = {},
): SelectionVisualState {
  const { nodeType = 'rect', ...rest } = overrides;
  return {
    node: createTestNode(nodeType),
    isSelected: true,
    isHovered: false,
    isEditing: false,
    ...rest,
  };
}

describe('getSelectionConfig', () => {
  it('returns the selection config for a text node (has hideHandles)', () => {
    const node = createTestNode('text');
    const cfg = getSelectionConfig(node);
    expect(typeof cfg.hideHandles).toBe('function');
  });

  it('returns empty selection config for rect (no hideHandles)', () => {
    const node = createTestNode('rect');
    const cfg = getSelectionConfig(node);
    expect(cfg.hideHandles).toBeUndefined();
  });

  it('returns empty selection config for frame (no hideHandles)', () => {
    const node = createTestNode('frame');
    const cfg = getSelectionConfig(node);
    expect(cfg.hideHandles).toBeUndefined();
  });

  it('returns empty selection config for ellipse (no hideHandles)', () => {
    const node = createTestNode('ellipse');
    const cfg = getSelectionConfig(node);
    expect(cfg.hideHandles).toBeUndefined();
  });

  it('returns empty selection config for section (no hideHandles)', () => {
    const node = createTestNode('section');
    const cfg = getSelectionConfig(node);
    expect(cfg.hideHandles).toBeUndefined();
  });
});

describe('shouldHideSelectionHandles', () => {
  it('returns true for text node when isEditing is true', () => {
    const textNode = createTestNode('text');
    const state: SelectionVisualState = {
      node: textNode,
      isSelected: true,
      isHovered: false,
      isEditing: true,
    };
    expect(shouldHideSelectionHandles(state)).toBe(true);
  });

  it('returns false for text node when isEditing is false', () => {
    const textNode = createTestNode('text');
    const state: SelectionVisualState = {
      node: textNode,
      isSelected: true,
      isHovered: false,
      isEditing: false,
    };
    expect(shouldHideSelectionHandles(state)).toBe(false);
  });

  it('returns false for text node when hovered but not editing', () => {
    const textNode = createTestNode('text');
    const state: SelectionVisualState = {
      node: textNode,
      isSelected: true,
      isHovered: true,
      isEditing: false,
    };
    expect(shouldHideSelectionHandles(state)).toBe(false);
  });

  it('returns false for rect node regardless of editing state', () => {
    expect(shouldHideSelectionHandles(makeState({ nodeType: 'rect', isEditing: true }))).toBe(false);
    expect(shouldHideSelectionHandles(makeState({ nodeType: 'rect', isEditing: false }))).toBe(false);
  });

  it('returns false for frame node regardless of editing state', () => {
    expect(shouldHideSelectionHandles(makeState({ nodeType: 'frame', isEditing: true }))).toBe(false);
    expect(shouldHideSelectionHandles(makeState({ nodeType: 'frame', isEditing: false }))).toBe(false);
  });

  it('returns false for ellipse node regardless of editing state', () => {
    expect(shouldHideSelectionHandles(makeState({ nodeType: 'ellipse', isEditing: true }))).toBe(false);
  });

  it('returns false for section node regardless of editing state', () => {
    expect(shouldHideSelectionHandles(makeState({ nodeType: 'section', isEditing: true }))).toBe(false);
  });

  it('evaluates the callback with the supplied state — custom scenario', () => {
    // Verify the callback receives and uses all state fields correctly.
    // We pass a text node with isEditing=true — only that field triggers hide.
    const textNode = createTestNode('text');
    const editingState: SelectionVisualState = { node: textNode, isSelected: true, isHovered: false, isEditing: true };
    const idleState: SelectionVisualState = { node: textNode, isSelected: false, isHovered: true, isEditing: false };

    expect(shouldHideSelectionHandles(editingState)).toBe(true);
    expect(shouldHideSelectionHandles(idleState)).toBe(false);
  });
});
