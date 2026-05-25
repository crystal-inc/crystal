import { describe, it, expect } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import type { Fill, Stroke, RGBA } from '@repo/paint';
import { resolveNodeTextPaint } from '../../../../src/shapes/text/render/resolveNodeTextPaint';

/**
 * `resolveNodeTextPaint` is the v1 bridge from a text node's `fills` /
 * `strokes` components onto the single-tint `PIXI.BitmapText` per run. v1
 * intentionally honours only the FIRST visible solid entry on each side —
 * gradients, multi-fill stacking, and stroke positions (inside/center/outside)
 * are out of scope. The contract:
 *
 *   - First visible solid fill → override tint + composed alpha for the run.
 *   - First visible solid stroke with width > 0 → ghost-outline tint + alpha.
 *   - Composed alpha = rgba.a * component.opacity (clamped to [0, 1]).
 *   - Anything else (missing component, empty array, all hidden, gradient
 *     first, width=0) → null tint and width=0; the caller falls back to the
 *     per-run mark color and skips ghost outlines.
 */

function makeNode(components: Partial<BaseNode['components']>): BaseNode {
  return {
    id: 'n1',
    type: 'text',
    name: 'text',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      ...components,
    },
  } as BaseNode;
}

const solid = (r: number, g: number, b: number, a = 1): { type: 'solid'; color: RGBA } => ({
  type: 'solid',
  color: { r, g, b, a },
});

describe('resolveNodeTextPaint', () => {
  describe('fills', () => {
    it('returns null fillTint when the fills component is missing', () => {
      const result = resolveNodeTextPaint(makeNode({}));
      expect(result.fillTint).toBeNull();
    });

    it('returns null fillTint when the fills array is empty', () => {
      const result = resolveNodeTextPaint(makeNode({ fills: { fills: [] } }));
      expect(result.fillTint).toBeNull();
    });

    it('uses the first visible solid fill as tint + composed alpha', () => {
      const fills: Fill[] = [
        { paint: solid(1, 0, 0, 1), opacity: 0.5, visible: true },
      ];
      const result = resolveNodeTextPaint(makeNode({ fills: { fills } }));
      expect(result.fillTint).toBe(0xff0000);
      expect(result.fillAlpha).toBeCloseTo(0.5, 5);
    });

    it('composes rgba.a with fill.opacity', () => {
      const fills: Fill[] = [
        { paint: solid(0, 1, 0, 0.4), opacity: 0.5, visible: true },
      ];
      const result = resolveNodeTextPaint(makeNode({ fills: { fills } }));
      expect(result.fillTint).toBe(0x00ff00);
      expect(result.fillAlpha).toBeCloseTo(0.2, 5);
    });

    it('clamps composed alpha into [0, 1]', () => {
      const fills: Fill[] = [
        { paint: solid(0, 0, 1, 1), opacity: 5, visible: true },
      ];
      const result = resolveNodeTextPaint(makeNode({ fills: { fills } }));
      expect(result.fillAlpha).toBe(1);
    });

    it('skips visible:false entries and falls through to the next visible solid', () => {
      const fills: Fill[] = [
        { paint: solid(1, 0, 0), opacity: 1, visible: false },
        { paint: solid(0, 1, 0), opacity: 1, visible: true },
      ];
      const result = resolveNodeTextPaint(makeNode({ fills: { fills } }));
      expect(result.fillTint).toBe(0x00ff00);
    });

    it('skips gradient paints silently and falls through to the next solid', () => {
      const fills: Fill[] = [
        {
          paint: {
            type: 'linear-gradient',
            angle: 0,
            stops: [
              { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
            ],
          },
          opacity: 1,
          visible: true,
        },
        { paint: solid(0, 1, 0), opacity: 1, visible: true },
      ];
      const result = resolveNodeTextPaint(makeNode({ fills: { fills } }));
      expect(result.fillTint).toBe(0x00ff00);
    });

    it('returns null when every visible fill is a gradient', () => {
      const fills: Fill[] = [
        {
          paint: {
            type: 'linear-gradient',
            angle: 0,
            stops: [
              { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
            ],
          },
          opacity: 1,
          visible: true,
        },
      ];
      const result = resolveNodeTextPaint(makeNode({ fills: { fills } }));
      expect(result.fillTint).toBeNull();
    });

    it('multiple visible solid fills use only the FIRST', () => {
      const fills: Fill[] = [
        { paint: solid(1, 0, 0), opacity: 1, visible: true },
        { paint: solid(0, 1, 0), opacity: 1, visible: true },
      ];
      const result = resolveNodeTextPaint(makeNode({ fills: { fills } }));
      expect(result.fillTint).toBe(0xff0000);
    });
  });

  describe('strokes', () => {
    it('returns null strokeTint + zero width when the strokes component is missing', () => {
      const result = resolveNodeTextPaint(makeNode({}));
      expect(result.strokeTint).toBeNull();
      expect(result.strokeWidth).toBe(0);
    });

    it('returns null strokeTint when the strokes array is empty', () => {
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes: [] } }));
      expect(result.strokeTint).toBeNull();
      expect(result.strokeWidth).toBe(0);
    });

    it('uses the first visible solid stroke with width > 0', () => {
      const strokes: Stroke[] = [
        {
          paint: solid(0, 0, 0),
          opacity: 1,
          width: 2,
          visible: true,
          position: 'center',
        },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokeTint).toBe(0x000000);
      expect(result.strokeAlpha).toBe(1);
      expect(result.strokeWidth).toBe(2);
    });

    it('composes stroke alpha = rgba.a * stroke.opacity', () => {
      const strokes: Stroke[] = [
        {
          paint: solid(0, 0, 0, 0.6),
          opacity: 0.5,
          width: 1,
          visible: true,
          position: 'center',
        },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokeAlpha).toBeCloseTo(0.3, 5);
    });

    it('skips visible:false strokes', () => {
      const strokes: Stroke[] = [
        { paint: solid(1, 0, 0), opacity: 1, width: 2, visible: false, position: 'center' },
        { paint: solid(0, 1, 0), opacity: 1, width: 3, visible: true, position: 'center' },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokeTint).toBe(0x00ff00);
      expect(result.strokeWidth).toBe(3);
    });

    it('skips strokes with width <= 0', () => {
      const strokes: Stroke[] = [
        { paint: solid(1, 0, 0), opacity: 1, width: 0, visible: true, position: 'center' },
        { paint: solid(0, 1, 0), opacity: 1, width: 4, visible: true, position: 'center' },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokeTint).toBe(0x00ff00);
      expect(result.strokeWidth).toBe(4);
    });

    it('skips gradient strokes silently', () => {
      const strokes: Stroke[] = [
        {
          paint: {
            type: 'linear-gradient',
            angle: 0,
            stops: [
              { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
            ],
          },
          opacity: 1,
          width: 2,
          visible: true,
          position: 'center',
        },
        { paint: solid(0, 1, 0), opacity: 1, width: 3, visible: true, position: 'center' },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokeTint).toBe(0x00ff00);
      expect(result.strokeWidth).toBe(3);
    });

    it('ignores stroke.position (inside/center/outside) in v1', () => {
      // v1 always paints 4-direction ghost outline regardless of position.
      // This test pins the behavior — when a future SDF-shader-based outline
      // honors position, update this test.
      const strokes: Stroke[] = [
        { paint: solid(0, 0, 0), opacity: 1, width: 2, visible: true, position: 'inside' },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokeWidth).toBe(2);
    });
  });
});
