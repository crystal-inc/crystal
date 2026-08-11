import { describe, expect, it } from 'vitest';
import {
  getSelectionCapabilityVisibility,
  getSelectionConfig,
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
  it('returns the selection config for a text node (has capability visibility)', () => {
    const node = createTestNode('text');
    const cfg = getSelectionConfig(node);
    expect(typeof cfg.capabilityVisibility).toBe('function');
  });

  it('returns default capability visibility for rect', () => {
    const node = createTestNode('rect');
    const cfg = getSelectionConfig(node);
    expect(cfg.capabilityVisibility).toBeUndefined();
  });

  it('returns default capability visibility for frame', () => {
    const node = createTestNode('frame');
    const cfg = getSelectionConfig(node);
    expect(cfg.capabilityVisibility).toBeUndefined();
  });

  it('returns default capability visibility for ellipse', () => {
    const node = createTestNode('ellipse');
    const cfg = getSelectionConfig(node);
    expect(cfg.capabilityVisibility).toBeUndefined();
  });

  it('returns default capability visibility for section', () => {
    const node = createTestNode('section');
    const cfg = getSelectionConfig(node);
    expect(cfg.capabilityVisibility).toBeUndefined();
  });
});

describe('getSelectionCapabilityVisibility', () => {
  it('hides resize presentation for a text node while editing', () => {
    const textNode = createTestNode('text');
    const state: SelectionVisualState = {
      node: textNode,
      isSelected: true,
      isHovered: false,
      isEditing: true,
    };
    expect(getSelectionCapabilityVisibility(state)).toEqual({ resize: false });
  });

  it('leaves text resize visibility at its default outside editing', () => {
    const textNode = createTestNode('text');
    const state: SelectionVisualState = {
      node: textNode,
      isSelected: true,
      isHovered: false,
      isEditing: false,
    };
    expect(getSelectionCapabilityVisibility(state)).toEqual({});
  });

  it('does not couple hover to capability visibility', () => {
    const textNode = createTestNode('text');
    const state: SelectionVisualState = {
      node: textNode,
      isSelected: true,
      isHovered: true,
      isEditing: false,
    };
    expect(getSelectionCapabilityVisibility(state)).toEqual({});
  });

  it('returns false for rect node regardless of editing state', () => {
    expect(
      getSelectionCapabilityVisibility(
        makeState({ nodeType: 'rect', isEditing: true }),
      ),
    ).toEqual({});
    expect(
      getSelectionCapabilityVisibility(
        makeState({ nodeType: 'rect', isEditing: false }),
      ),
    ).toEqual({});
  });

  it('returns false for frame node regardless of editing state', () => {
    expect(
      getSelectionCapabilityVisibility(
        makeState({ nodeType: 'frame', isEditing: true }),
      ),
    ).toEqual({});
    expect(
      getSelectionCapabilityVisibility(
        makeState({ nodeType: 'frame', isEditing: false }),
      ),
    ).toEqual({});
  });

  it('returns false for ellipse node regardless of editing state', () => {
    expect(
      getSelectionCapabilityVisibility(
        makeState({ nodeType: 'ellipse', isEditing: true }),
      ),
    ).toEqual({});
  });

  it('returns false for section node regardless of editing state', () => {
    expect(
      getSelectionCapabilityVisibility(
        makeState({ nodeType: 'section', isEditing: true }),
      ),
    ).toEqual({});
  });

  it('evaluates the callback with the supplied state — custom scenario', () => {
    // Verify the callback receives and uses all state fields correctly.
    // We pass a text node with isEditing=true — only that field triggers hide.
    const textNode = createTestNode('text');
    const editingState: SelectionVisualState = {
      node: textNode,
      isSelected: true,
      isHovered: false,
      isEditing: true,
    };
    const idleState: SelectionVisualState = {
      node: textNode,
      isSelected: false,
      isHovered: true,
      isEditing: false,
    };

    expect(getSelectionCapabilityVisibility(editingState)).toEqual({
      resize: false,
    });
    expect(getSelectionCapabilityVisibility(idleState)).toEqual({});
  });
});
