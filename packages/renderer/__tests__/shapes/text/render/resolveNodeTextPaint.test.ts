import { describe, it, expect } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { uniformStrokeWeight, type Fill, type Stroke, type RGBA } from '@repo/paint';
import { resolveNodeTextPaint } from '../../../../src/shapes/text/render/resolveNodeTextPaint';

/**
 * `resolveNodeTextPaint` bridges a text node's `fills` / `strokes` components
 * onto the renderer pipelines:
 *
 *   - First visible solid fill → override tint + composed alpha for the BitmapText.
 *   - Each visible solid stroke (width > 0) → one entry in `strokes[]`, capped
 *     at 3. Position carried through to drive PIXI alignment in
 *     `buildStrokeGraphics`.
 *   - Composed alpha = rgba.a * component.opacity (clamped to [0, 1]).
 *   - Anything else (missing component, empty array, all hidden, gradient,
 *     width=0) → fill null / strokes empty; caller falls back to per-run mark
 *     color and skips stroke compositing.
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
              { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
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
              { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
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
    it('returns empty strokes when the strokes component is missing', () => {
      const result = resolveNodeTextPaint(makeNode({}));
      expect(result.strokes).toEqual([]);
    });

    it('returns empty strokes when the strokes array is empty', () => {
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes: [] } }));
      expect(result.strokes).toEqual([]);
    });

    it('emits one entry per visible solid stroke (width > 0)', () => {
      const strokes: Stroke[] = [
        {
          paint: solid(0, 0, 0),
          opacity: 1,
          weight: uniformStrokeWeight(2),
          visible: true,
          position: 'center',
        },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokes).toHaveLength(1);
      expect(result.strokes[0]).toMatchObject({
        tint: 0x000000,
        alpha: 1,
        width: 2,
        position: 'center',
      });
    });

    it('composes stroke alpha = rgba.a * stroke.opacity', () => {
      const strokes: Stroke[] = [
        {
          paint: solid(0, 0, 0, 0.6),
          opacity: 0.5,
          weight: uniformStrokeWeight(1),
          visible: true,
          position: 'center',
        },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokes[0]!.alpha).toBeCloseTo(0.3, 5);
    });

    it('skips visible:false strokes', () => {
      const strokes: Stroke[] = [
        { paint: solid(1, 0, 0), opacity: 1, weight: uniformStrokeWeight(2), visible: false, position: 'center' },
        { paint: solid(0, 1, 0), opacity: 1, weight: uniformStrokeWeight(3), visible: true, position: 'center' },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokes).toHaveLength(1);
      expect(result.strokes[0]).toMatchObject({ tint: 0x00ff00, width: 3 });
    });

    it('skips strokes with width <= 0', () => {
      const strokes: Stroke[] = [
        { paint: solid(1, 0, 0), opacity: 1, weight: uniformStrokeWeight(0), visible: true, position: 'center' },
        { paint: solid(0, 1, 0), opacity: 1, weight: uniformStrokeWeight(4), visible: true, position: 'center' },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokes).toHaveLength(1);
      expect(result.strokes[0]).toMatchObject({ tint: 0x00ff00, width: 4 });
    });

    it('skips gradient strokes silently', () => {
      const strokes: Stroke[] = [
        {
          paint: {
            type: 'linear-gradient',
            angle: 0,
            stops: [
              { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
              { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
            ],
          },
          opacity: 1,
          weight: uniformStrokeWeight(2),
          visible: true,
          position: 'center',
        },
        { paint: solid(0, 1, 0), opacity: 1, weight: uniformStrokeWeight(3), visible: true, position: 'center' },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokes).toHaveLength(1);
      expect(result.strokes[0]).toMatchObject({ tint: 0x00ff00, width: 3 });
    });

    it('returns up to 3 strokes in node order, preserving each position', () => {
      const strokes: Stroke[] = [
        { paint: solid(1, 0, 0), opacity: 1, weight: uniformStrokeWeight(1), visible: true, position: 'center' },
        { paint: solid(0, 1, 0), opacity: 1, weight: uniformStrokeWeight(2), visible: true, position: 'outside' },
        { paint: solid(0, 0, 1), opacity: 1, weight: uniformStrokeWeight(3), visible: true, position: 'inside' },
        { paint: solid(1, 1, 0), opacity: 1, weight: uniformStrokeWeight(4), visible: true, position: 'center' },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      // Cap at 3 — additional strokes past index 2 are dropped silently.
      expect(result.strokes).toHaveLength(3);
      expect(result.strokes[0]!.tint).toBe(0xff0000);
      expect(result.strokes[0]!.position).toBe('center');
      expect(result.strokes[1]!.tint).toBe(0x00ff00);
      expect(result.strokes[1]!.position).toBe('outside');
      expect(result.strokes[2]!.tint).toBe(0x0000ff);
      expect(result.strokes[2]!.position).toBe('inside');
    });

    it('carries through inside/center/outside position to each entry', () => {
      // Pins the position pass-through — the renderer's stroke pipeline now
      // honors position via PIXI Graphics `alignment` (0 / 0.5 / 1).
      const strokes: Stroke[] = [
        { paint: solid(0, 0, 0), opacity: 1, weight: uniformStrokeWeight(2), visible: true, position: 'inside' },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokes[0]!.position).toBe('inside');
    });

    it('skips a mix of invisible / gradient / zero-width strokes', () => {
      const strokes: Stroke[] = [
        { paint: solid(1, 0, 0), opacity: 1, weight: uniformStrokeWeight(1), visible: false, position: 'center' },
        {
          paint: {
            type: 'linear-gradient',
            angle: 0,
            stops: [
              { id: 'stop-0', position: 0, color: { r: 0, g: 0, b: 0, a: 1 } },
              { id: 'stop-1', position: 1, color: { r: 1, g: 1, b: 1, a: 1 } },
            ],
          },
          opacity: 1,
          weight: uniformStrokeWeight(2),
          visible: true,
          position: 'center',
        },
        { paint: solid(0, 1, 0), opacity: 1, weight: uniformStrokeWeight(0), visible: true, position: 'center' },
        { paint: solid(0, 0, 1), opacity: 1, weight: uniformStrokeWeight(2), visible: true, position: 'center' },
      ];
      const result = resolveNodeTextPaint(makeNode({ strokes: { strokes } }));
      expect(result.strokes).toHaveLength(1);
      expect(result.strokes[0]!.tint).toBe(0x0000ff);
    });
  });
});
