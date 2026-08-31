import { describe, it, expect } from 'vitest';
import {
  isLayerDropNoOp,
  layerDropIndex,
} from '@/features/editor/core/utils/layerDropIndex';

// Siblings ascending by sys:index; the Layers panel renders them reversed,
// so this list reads bottom-to-top on screen: A is the bottom row, E the top.
const SIBLINGS = ['A', 'B', 'C', 'D', 'E'];

describe('layerDropIndex', () => {
  it("'before' lands the node directly above the target row", () => {
    // Above C on screen = between C and D in index order.
    expect(layerDropIndex(SIBLINGS, 'before', 'C')).toBe(3);
  });

  it("'after' lands the node directly below the target row", () => {
    // Below C on screen = between B and C in index order.
    expect(layerDropIndex(SIBLINGS, 'after', 'C')).toBe(2);
  });

  it('measures against the list WITH the dragged node still in it', () => {
    // The regression this exists for: a remove-then-insert correction here
    // lands every upward drag one slot short. Dragging A (bottom row) below
    // D must resolve to 3 — the slot between C and D — not 2.
    expect(layerDropIndex(SIBLINGS, 'after', 'D')).toBe(3);
  });

  it('drops at the extremes', () => {
    expect(layerDropIndex(SIBLINGS, 'after', 'A')).toBe(0);
    expect(layerDropIndex(SIBLINGS, 'before', 'E')).toBe(5);
  });

  it('returns null for a target that is not a sibling', () => {
    expect(layerDropIndex(SIBLINGS, 'before', 'Z')).toBeNull();
  });
});

describe('isLayerDropNoOp', () => {
  it('treats both slots adjacent to the node itself as a no-op', () => {
    // C sits at index 2; slots 2 and 3 both leave the order unchanged.
    expect(isLayerDropNoOp(SIBLINGS, 'C', 2)).toBe(true);
    expect(isLayerDropNoOp(SIBLINGS, 'C', 3)).toBe(true);
  });

  it('is false for a slot that actually reorders', () => {
    expect(isLayerDropNoOp(SIBLINGS, 'C', 1)).toBe(false);
    expect(isLayerDropNoOp(SIBLINGS, 'C', 4)).toBe(false);
  });

  it('is false when the node is not in the list (a reparent)', () => {
    expect(isLayerDropNoOp(SIBLINGS, 'Z', 0)).toBe(false);
  });
});
