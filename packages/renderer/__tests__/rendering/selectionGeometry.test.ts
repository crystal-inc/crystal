import { describe, it, expect } from 'vitest';
import {
  HANDLE_BIT,
  ALL_HANDLES_MASK,
  handleMaskForNode,
  screenBoxFromWorld,
  rotatedScreenCorners,
  handlePointsFromCorners,
} from '../../src/rendering/helpers/selectionGeometry';
import type { BaseNode } from '@repo/engine/nodes';

function textNode(autoResize: 'fixed' | 'auto-width' | 'auto-height'): BaseNode {
  return {
    id: 't',
    type: 'text',
    name: 'T',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      text: { autoResize } as never,
    },
  } as unknown as BaseNode;
}

function rectNode(): BaseNode {
  return {
    id: 'r',
    type: 'rect',
    name: 'R',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  } as unknown as BaseNode;
}

describe('selectionGeometry', () => {
  describe('handleMaskForNode', () => {
    it('returns all 8 handles for a non-text node', () => {
      expect(handleMaskForNode(rectNode())).toBe(ALL_HANDLES_MASK);
    });

    it('returns all 8 handles for a fixed-size text node', () => {
      expect(handleMaskForNode(textNode('fixed'))).toBe(ALL_HANDLES_MASK);
    });

    it('returns only the e/w side handles for auto-width text', () => {
      const mask = handleMaskForNode(textNode('auto-width'));
      expect(mask).toBe(HANDLE_BIT.e | HANDLE_BIT.w);
    });

    it('returns sides + corners (no n/s mid) for auto-height text', () => {
      const mask = handleMaskForNode(textNode('auto-height'));
      const expected =
        HANDLE_BIT.e | HANDLE_BIT.w | HANDLE_BIT.nw | HANDLE_BIT.ne | HANDLE_BIT.se | HANDLE_BIT.sw;
      expect(mask).toBe(expected);
    });
  });

  describe('screenBoxFromWorld', () => {
    it('projects a world box through scale + pan', () => {
      const box = screenBoxFromWorld(
        { x: 10, y: 20, width: 100, height: 50, rotation: 30, skew: -12 },
        { x: 5, y: 7, scale: 2 },
      );
      // Both angles survive the projection unchanged — a uniform scale plus a
      // translation cannot turn or shear anything.
      expect(box).toEqual({ x: 25, y: 47, w: 200, h: 100, rotation: 30, skew: -12 });
    });
  });

  describe('rotatedScreenCorners', () => {
    it('gives 4 axis-aligned corners for a 0-rotation box', () => {
      const corners = rotatedScreenCorners({ x: 10, y: 20, w: 40, h: 30, rotation: 0, skew: 0 });
      // nw, ne, se, sw
      expect(corners[0]).toEqual({ x: 10, y: 20 });
      expect(corners[1]).toEqual({ x: 50, y: 20 });
      expect(corners[2]).toEqual({ x: 50, y: 50 });
      expect(corners[3]).toEqual({ x: 10, y: 50 });
    });
  });

  describe('handlePointsFromCorners', () => {
    it('produces the 8 handle screen points in nw,n,ne,e,se,s,sw,w order', () => {
      const corners = rotatedScreenCorners({ x: 0, y: 0, w: 40, h: 20, rotation: 0, skew: 0 });
      const pts = handlePointsFromCorners(corners);
      expect(pts.nw).toEqual({ x: 0, y: 0 });
      expect(pts.n).toEqual({ x: 20, y: 0 });
      expect(pts.ne).toEqual({ x: 40, y: 0 });
      expect(pts.e).toEqual({ x: 40, y: 10 });
      expect(pts.se).toEqual({ x: 40, y: 20 });
      expect(pts.s).toEqual({ x: 20, y: 20 });
      expect(pts.sw).toEqual({ x: 0, y: 20 });
      expect(pts.w).toEqual({ x: 0, y: 10 });
    });
  });
});
