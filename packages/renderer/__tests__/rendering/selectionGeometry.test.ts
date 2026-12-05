import { describe, it, expect } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  HANDLE_BIT,
  ALL_HANDLES_MASK,
  handleMaskForNode,
  screenBoxFromWorld,
  rotatedScreenCorners,
  handlePointsFromCorners,
  maskOverlappingCornerHandles,
} from '../../src/rendering/helpers/selectionGeometry';

const SIDES = HANDLE_BIT.e | HANDLE_BIT.w;
const ALL_SIDES = SIDES | HANDLE_BIT.n | HANDLE_BIT.s;

describe('selectionGeometry', () => {
  it('keeps the handle policy for drawing nodes and each text sizing mode', () => {
    const rect = createNode('rect');
    const text = createNode('text');
    expect(handleMaskForNode(rect)).toBe(ALL_HANDLES_MASK);

    text.components.text!.autoResize = 'fixed';
    expect(handleMaskForNode(text)).toBe(ALL_HANDLES_MASK);
    text.components.text!.autoResize = 'auto-width';
    expect(handleMaskForNode(text)).toBe(SIDES);
    text.components.text!.autoResize = 'auto-height';
    expect(handleMaskForNode(text)).toBe(
      SIDES | HANDLE_BIT.nw | HANDLE_BIT.ne | HANDLE_BIT.se | HANDLE_BIT.sw,
    );

    const tiny = rotatedScreenCorners({
      x: 50,
      y: 60,
      w: 2,
      h: 2,
      rotation: 0,
      skew: 0,
    });
    expect(maskOverlappingCornerHandles(SIDES, tiny)).toBe(SIDES);
  });

  it('hides corner handles only when their projected squares overlap', () => {
    for (const [width, height, rotation, expected] of [
      [8, 24, 0, ALL_HANDLES_MASK],
      [24, 8, 0, ALL_HANDLES_MASK],
      [7.99, 24, 0, ALL_SIDES],
      [24, 7.99, 0, ALL_SIDES],
      [10, 24, 45, ALL_SIDES],
      [12, 24, 45, ALL_HANDLES_MASK],
    ] as const) {
      const corners = rotatedScreenCorners({
        x: 50,
        y: 60,
        w: width,
        h: height,
        rotation,
        skew: 0,
      });
      expect(maskOverlappingCornerHandles(ALL_HANDLES_MASK, corners)).toBe(
        expected,
      );
    }
  });

  it('projects pan and zoom before testing the selection handles in screen pixels', () => {
    const box = screenBoxFromWorld(
      { x: 10, y: 20, width: 100, height: 50, rotation: 30, skew: -12 },
      { x: 5, y: 7, scale: 2 },
    );
    expect(box).toEqual({
      x: 25,
      y: 47,
      w: 200,
      h: 100,
      rotation: 30,
      skew: -12,
    });

    for (const [width, scale, pan] of [
      [16, 0.49, 0],
      [32, 0.245, 500],
    ] as const) {
      const projected = screenBoxFromWorld(
        { x: 10, y: 20, width, height: 40 / scale, rotation: 0, skew: 0 },
        { x: pan, y: -pan, scale },
      );
      expect(
        maskOverlappingCornerHandles(
          ALL_HANDLES_MASK,
          rotatedScreenCorners(projected),
        ),
      ).toBe(ALL_SIDES);
    }
  });

  it('returns the corner and side handle coordinates in the frame of the box', () => {
    const corners = rotatedScreenCorners({
      x: 10,
      y: 20,
      w: 40,
      h: 30,
      rotation: 0,
      skew: 0,
    });
    expect(corners).toEqual([
      { x: 10, y: 20 },
      { x: 50, y: 20 },
      { x: 50, y: 50 },
      { x: 10, y: 50 },
    ]);
    expect(handlePointsFromCorners(corners)).toEqual({
      nw: { x: 10, y: 20 },
      n: { x: 30, y: 20 },
      ne: { x: 50, y: 20 },
      e: { x: 50, y: 35 },
      se: { x: 50, y: 50 },
      s: { x: 30, y: 50 },
      sw: { x: 10, y: 50 },
      w: { x: 10, y: 35 },
    });
  });
});
